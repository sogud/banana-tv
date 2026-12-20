package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/MoeForge/moejs"
	"github.com/egoist/mygo"
)

//go:embed m3u.js
var m3uCode string

//go:embed direct.js
var directCode string

//go:embed cms.js
var cmsCode string

type subscription struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	URL    string `json:"url"`
	Plugin string `json:"plugin"`
}

type sourceResult struct {
	Source subscription `json:"source"`
	Items  []channel    `json:"items"`
}

type sourceCategory struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type pluginInfo struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Removable bool   `json:"removable"`
}

type sourcePlugin struct {
	pluginInfo
	Code string `json:"code"`
}

var bundledPlugins = []sourcePlugin{
	{pluginInfo: pluginInfo{ID: "m3u", Name: "M3U 直播"}, Code: m3uCode},
	{pluginInfo: pluginInfo{ID: "direct", Name: "视频直链"}, Code: directCode},
	{pluginInfo: pluginInfo{ID: "cms", Name: "影视 CMS"}, Code: cmsCode},
}

func (l *Library) Plugins() []pluginInfo {
	l.mu.Lock()
	defer l.mu.Unlock()
	list := make([]pluginInfo, 0, len(bundledPlugins)+len(l.plugins))
	for _, p := range bundledPlugins {
		list = append(list, p.pluginInfo)
	}
	for _, p := range l.plugins {
		list = append(list, p.pluginInfo)
	}
	return list
}

func (l *Library) pluginLocked(id string) (sourcePlugin, bool) {
	for _, p := range bundledPlugins {
		if p.ID == id {
			return p, true
		}
	}
	for _, p := range l.plugins {
		if p.ID == id {
			return p, true
		}
	}
	return sourcePlugin{}, false
}

func (l *Library) InstallPlugin(ctx context.Context) (*pluginInfo, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:      mygo.CallerWindow(ctx),
		Title:       "安装来源插件",
		ButtonLabel: "安装",
		Filters:     []mygo.FileFilter{{Name: "JavaScript", Extensions: []string{"js"}}},
	})
	if err != nil {
		return nil, errors.New("无法打开插件选择器。")
	}
	if len(paths) == 0 {
		return nil, nil
	}
	path := paths[0]
	if filepath.Ext(path) != ".js" {
		return nil, errors.New("请选择 .js 插件。")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, errors.New("无法读取所选插件。")
	}
	defer file.Close()
	const maxPluginBytes = 128 << 10
	code, err := io.ReadAll(io.LimitReader(file, maxPluginBytes+1))
	if err != nil {
		return nil, errors.New("无法读取所选插件。")
	}
	if len(code) == 0 || len(code) > maxPluginBytes {
		return nil, errors.New("请选择不超过 128 KB 的 .js 插件。")
	}
	id := fmt.Sprintf("local-%x", sha256.Sum256(code))
	name := strings.TrimSpace(strings.TrimSuffix(filepath.Base(path), ".js"))
	if name == "" || len(name) > 240 {
		return nil, errors.New("插件文件名无效。")
	}
	p := sourcePlugin{pluginInfo: pluginInfo{ID: id, Name: name, Removable: true}, Code: string(code)}
	if _, err := runPlugin(ctx, p, nil); err != nil {
		return nil, err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if existing, ok := l.pluginLocked(id); ok {
		return &existing.pluginInfo, nil
	}
	next := append(slices.Clone(l.plugins), p)
	if err := saveJSON(l.pluginsFile, next); err != nil {
		return nil, errors.New("插件未保存，请检查磁盘权限。")
	}
	l.plugins = next
	return &p.pluginInfo, nil
}

func (l *Library) RemovePlugin(id string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, s := range l.prefs.Sources {
		if s.Plugin == id {
			return errors.New("请先移除或更改使用此插件的订阅。")
		}
	}
	index := slices.IndexFunc(l.plugins, func(p sourcePlugin) bool { return p.ID == id })
	if index < 0 {
		return errors.New("此插件无法移除。")
	}
	next := slices.Delete(slices.Clone(l.plugins), index, index+1)
	if err := saveJSON(l.pluginsFile, next); err != nil {
		return errors.New("插件未移除，请检查磁盘权限。")
	}
	l.plugins = next
	return nil
}

func (l *Library) SaveSource(ctx context.Context, draft subscription) (sourceResult, error) {
	address, err := mediaURL(draft.URL)
	if err != nil {
		return sourceResult{}, err
	}
	draft.URL = address.String()
	draft.Name = strings.TrimSpace(draft.Name)
	if draft.Name == "" {
		draft.Name = address.Hostname()
	}
	if len(draft.Name) > 240 {
		return sourceResult{}, errors.New("订阅名称过长。")
	}
	items, err := l.readSource(ctx, draft.Plugin, address)
	if err != nil {
		return sourceResult{}, err
	}
	adding := draft.ID == ""
	if adding {
		draft.ID = rand.Text()
	}
	err = l.update(func(p *preferences) error {
		if _, ok := l.pluginLocked(draft.Plugin); !ok {
			return errors.New("订阅插件已移除。")
		}
		if adding {
			p.Sources = append(p.Sources, draft)
			return nil
		}
		index := slices.IndexFunc(p.Sources, func(s subscription) bool { return s.ID == draft.ID })
		if index < 0 {
			return errors.New("订阅已移除。")
		}
		p.Sources[index] = draft
		return nil
	})
	return sourceResult{Source: draft, Items: items}, err
}

func (l *Library) RemoveSource(id string) error {
	return l.update(func(p *preferences) error {
		p.Sources = slices.DeleteFunc(p.Sources, func(s subscription) bool { return s.ID == id })
		return nil
	})
}

func (l *Library) ReadSource(ctx context.Context, id string) ([]channel, error) {
	for _, s := range l.State().Sources {
		if s.ID != id {
			continue
		}
		address, err := mediaURL(s.URL)
		if err != nil {
			return nil, err
		}
		return l.readSource(ctx, s.Plugin, address)
	}
	return nil, errors.New("找不到此订阅。")
}

func (l *Library) cmsAddress(id string) (*url.URL, error) {
	for _, source := range l.State().Sources {
		if source.ID == id && source.Plugin == "cms" {
			return mediaURL(source.URL)
		}
	}
	return nil, errors.New("找不到此影视订阅。")
}

func (l *Library) ReadCategories(ctx context.Context, id string) ([]sourceCategory, error) {
	address, err := l.cmsAddress(id)
	if err != nil {
		return nil, err
	}
	query := address.Query()
	query.Set("ac", "list")
	query.Del("t")
	query.Del("pg")
	address.RawQuery = query.Encode()
	_, result, err := l.runSource(ctx, "cms", address)
	return result.Categories, err
}

func (l *Library) ReadCategory(ctx context.Context, id, category string) ([]channel, error) {
	address, err := l.cmsAddress(id)
	if err != nil {
		return nil, err
	}
	query := address.Query()
	query.Set("ac", "detail")
	query.Set("t", category)
	query.Del("pg")
	address.RawQuery = query.Encode()
	return l.readSource(ctx, "cms", address)
}

func (l *Library) OpenVideo(ctx context.Context, rawURL string) (channel, error) {
	address, err := mediaURL(rawURL)
	if err != nil {
		return channel{}, err
	}
	items, err := l.readSource(ctx, "direct", address)
	if err != nil {
		return channel{}, err
	}
	return items[0], nil
}

func (l *Library) runSource(ctx context.Context, id string, address *url.URL) (*url.URL, pluginResult, error) {
	l.mu.Lock()
	p, ok := l.pluginLocked(id)
	l.mu.Unlock()
	if !ok {
		return nil, pluginResult{}, errors.New("请先安装此订阅需要的插件。")
	}
	base, body := address, ""
	if id != "direct" {
		var err error
		base, body, err = l.fetchSubscription(ctx, address)
		if err != nil {
			return nil, pluginResult{}, err
		}
	}
	result, err := runPlugin(ctx, p, map[string]any{"url": base.String(), "body": body})
	if err != nil {
		return nil, pluginResult{}, err
	}
	if result.Error != "" {
		return nil, pluginResult{}, errors.New(result.Error)
	}
	return base, result, nil
}

func (l *Library) readSource(ctx context.Context, id string, address *url.URL) ([]channel, error) {
	base, result, err := l.runSource(ctx, id, address)
	if err != nil {
		return nil, err
	}
	items := make([]channel, 0, len(result.Items))
	for _, item := range result.Items {
		if item.Kind != "live" && item.Kind != "video" {
			continue
		}
		raw, err := url.Parse(strings.TrimSpace(item.URL))
		if err != nil || raw.String() == "" {
			continue
		}
		resolved, err := mediaURL(base.ResolveReference(raw).String())
		if err != nil {
			continue
		}
		item.URL = resolved.String()
		item.Lines = resolveLines(base, item.Lines)
		episodes := item.Episodes[:0]
		for _, episode := range item.Episodes {
			episode.Lines = resolveLines(base, episode.Lines)
			if len(episode.Lines) != 0 {
				episodes = append(episodes, episode)
			}
		}
		item.Episodes = episodes
		poster, err := url.Parse(strings.TrimSpace(item.Poster))
		item.Poster = ""
		if err == nil && poster.String() != "" {
			if picture, err := mediaURL(base.ResolveReference(poster).String()); err == nil {
				item.Poster = picture.String()
			}
		}
		item.Name = strings.TrimSpace(item.Name)
		if item.Name == "" {
			item.Name = resolved.Hostname()
		}
		items = append(items, item)
	}
	if len(items) == 0 {
		return nil, errors.New("订阅里没有可播放的 HTTP 或 HTTPS 地址。")
	}
	return items, nil
}

func resolveLines(base *url.URL, lines []stream) []stream {
	valid := lines[:0]
	for _, line := range lines {
		ref, err := base.Parse(strings.TrimSpace(line.URL))
		if err != nil {
			continue
		}
		address, err := mediaURL(ref.String())
		if err != nil {
			continue
		}
		line.URL = address.String()
		valid = append(valid, line)
	}
	return valid
}

func (l *Library) fetchSubscription(ctx context.Context, address *url.URL) (*url.URL, string, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address.String(), nil)
	if err != nil {
		return nil, "", errors.New("订阅地址无效。")
	}
	request.Header.Set("User-Agent", "Banana TV Desktop")
	response, err := l.client.Do(request)
	if err != nil {
		return nil, "", errors.New("无法连接订阅，请检查地址和网络。")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("订阅服务器返回 HTTP %d。", response.StatusCode)
	}
	const maxSize = 4 << 20
	data, err := io.ReadAll(io.LimitReader(response.Body, maxSize+1))
	if err != nil {
		return nil, "", errors.New("订阅下载失败，请重试。")
	}
	if len(data) > maxSize {
		return nil, "", errors.New("订阅超过 4 MB。")
	}
	return response.Request.URL, string(data), nil
}

type pluginResult struct {
	Items      []channel        `json:"items"`
	Categories []sourceCategory `json:"categories"`
	Error      string           `json:"error"`
}

func runPlugin(ctx context.Context, plugin sourcePlugin, input map[string]any) (pluginResult, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	module, err := moejs.CompileWith(plugin.ID+".js", plugin.Code, moejs.CompileOptions{Context: ctx})
	if err != nil {
		return pluginResult{}, errors.New("插件无法编译，请检查 JavaScript 语法。")
	}
	hook, err := module.Hook("load")
	if err != nil {
		return pluginResult{}, errors.New("插件需要导出 load 函数。")
	}
	rt := moejs.NewRuntime(moejs.Options{DisableDynamicCode: true, MemoryLimit: 48 << 20})
	stop := context.AfterFunc(ctx, func() { rt.Interrupt(ctx.Err()) })
	defer stop()
	if err := rt.Load(module); err != nil {
		return pluginResult{}, errors.New("插件无法启动，请检查导入和顶层代码。")
	}
	if input == nil {
		ok, err := rt.Has(hook)
		if err != nil || !ok {
			return pluginResult{}, errors.New("插件需要导出 load 函数。")
		}
		return pluginResult{}, nil
	}
	arg, err := rt.FromGo(input)
	if err != nil {
		return pluginResult{}, errors.New("插件无法读取订阅内容。")
	}
	value, err := rt.Call(hook, arg)
	if err != nil {
		if ctx.Err() != nil {
			return pluginResult{}, errors.New("插件处理超时。")
		}
		return pluginResult{}, errors.New("插件处理订阅失败。")
	}
	var result pluginResult
	if err := rt.UnmarshalWith(value, &result, moejs.DecodeOptions{MaxBytes: 4 << 20, MaxNodes: 100_000}); err != nil {
		return pluginResult{}, errors.New("插件返回的列表格式无效或过大。")
	}
	return result, nil
}
