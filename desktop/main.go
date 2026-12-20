package main

import (
	"embed"
	"encoding/json"
	"errors"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
)

//go:embed index.html style.css app.js home-fuji.webp
var frontend embed.FS

type channel struct {
	Name     string    `json:"name"`
	URL      string    `json:"url"`
	Kind     string    `json:"kind,omitempty"`
	Group    string    `json:"group,omitempty"`
	Poster   string    `json:"poster,omitempty"`
	Lines    []stream  `json:"lines,omitempty"`
	Episodes []episode `json:"episodes,omitempty"`
}

type resume struct {
	channel
	Seconds     float64 `json:"seconds"`
	SourceID    string  `json:"sourceId,omitempty"`
	EpisodeName string  `json:"episodeName,omitempty"`
}

const recentLimit = 24

type preferences struct {
	Playlist string         `json:"playlist,omitempty"` // Used only to migrate the preview.
	Sources  []subscription `json:"sources"`
	Last     *resume        `json:"last,omitempty"`
	Recent   []resume       `json:"recent"`
	Theme    string         `json:"theme"`
	Accent   string         `json:"accent"`
}

type Library struct {
	mu          sync.Mutex
	file        string
	prefs       preferences
	client      *http.Client
	pluginsFile string
	plugins     []sourcePlugin
	relay       *mediaRelay
}

func main() {
	mygo.App.SetName("Banana TV Desktop")
	dir := os.Getenv("BANANA_TV_DESKTOP_DATA_DIR")
	if dir == "" {
		var err error
		dir, err = mygo.App.Path(mygo.PathUserData)
		if err != nil {
			log.Fatal("cannot locate desktop app data")
		}
	}
	library := &Library{
		file:        filepath.Join(dir, "preferences.json"),
		pluginsFile: filepath.Join(dir, "plugins.json"),
		client:      &http.Client{Timeout: 12 * time.Second},
	}
	if relay, err := startMediaRelay(); err == nil {
		library.relay = relay
		defer relay.server.Close()
	}
	if err := loadJSON(library.file, &library.prefs); err != nil {
		log.Fatal("cannot read desktop preferences")
	}
	if err := loadJSON(library.pluginsFile, &library.plugins); err != nil {
		log.Fatal("cannot read installed source plugins")
	}
	if library.prefs.Playlist != "" {
		library.prefs.Sources = append(library.prefs.Sources, subscription{
			ID: "preview-playlist", Name: "直播订阅", Plugin: "m3u", URL: library.prefs.Playlist,
		})
		library.prefs.Playlist = ""
	}
	if last := library.prefs.Last; last != nil && last.URL != "" && len(library.prefs.Recent) == 0 {
		if last.Kind == "" {
			last.Kind = "video"
		}
		library.prefs.Recent = []resume{*last}
	}
	library.prefs.Last = nil
	mygo.SetFrontend(frontend)
	mygo.Bind(library)
	mygo.App.WhenReady(func() {
		win := mygo.NewWindow(mygo.WindowOptions{
			Title: "Banana TV", URL: "/", Width: 1080, Height: 700,
			MinWidth: 680, MinHeight: 490, TitleBarStyle: mygo.TitleBarHidden,
			TrafficLightPosition: &mygo.Point{X: 20, Y: 18},
			TitleBarHeight:       48,
			Page:                 mygo.PageOptions{Session: mygo.NewEphemeralSession(), Autoplay: mygo.AutoplayAllow},
		})
		win.Page().SetWindowOpenHandler(func(mygo.WindowOpenRequest) *mygo.WindowOptions { return nil })
		win.Page().OnWillNavigate(func(event *mygo.NavigateEvent) {
			if event.URL != "mygo://localhost/" {
				event.PreventDefault()
			}
		})
	})
	mygo.App.OnWindowAllClosed(func() { mygo.App.Quit() })
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}

func (l *Library) State() preferences {
	l.mu.Lock()
	defer l.mu.Unlock()
	next := l.prefs
	next.Sources = slices.Clone(next.Sources)
	next.Recent = slices.Clone(next.Recent)
	return next
}

func mediaURL(address string) (*url.URL, error) {
	parsed, err := url.Parse(strings.TrimSpace(address))
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, errors.New("请输入完整的 HTTP 或 HTTPS 地址。")
	}
	return parsed, nil
}

func (l *Library) SaveResume(item resume) error {
	parsed, err := mediaURL(item.URL)
	if err != nil {
		return err
	}
	if item.Seconds < 0 || math.IsNaN(item.Seconds) || math.IsInf(item.Seconds, 0) {
		return errors.New("播放进度无效。")
	}
	item.URL = parsed.String()
	if item.Kind == "live" {
		item.Seconds = 0
	} else {
		item.Kind = "video"
	}
	if poster, err := mediaURL(item.Poster); err == nil {
		item.Poster = poster.String()
	} else {
		item.Poster = ""
	}
	return l.update(func(p *preferences) error {
		p.Recent = append([]resume{item}, slices.DeleteFunc(p.Recent, func(saved resume) bool {
			return saved.URL == item.URL && saved.Kind == item.Kind
		})...)
		if len(p.Recent) > recentLimit {
			p.Recent = p.Recent[:recentLimit]
		}
		return nil
	})
}

func (l *Library) Appearance(theme, accent string) error {
	if theme != "system" && theme != "light" && theme != "dark" {
		return errors.New("主题无效。")
	}
	if accent != "gold" && accent != "blue" && accent != "green" {
		return errors.New("强调色无效。")
	}
	return l.update(func(p *preferences) error {
		p.Theme = theme
		p.Accent = accent
		return nil
	})
}

func (l *Library) update(change func(*preferences) error) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	next := l.prefs
	next.Sources = slices.Clone(next.Sources)
	next.Recent = slices.Clone(next.Recent)
	if err := change(&next); err != nil {
		return err
	}
	if err := saveJSON(l.file, next); err != nil {
		return errors.New("本机设置未保存，请检查磁盘权限。")
	}
	l.prefs = next
	return nil
}

func loadJSON(path string, value any) error {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(data, value)
}

func saveJSON(path string, value any) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, ".preferences-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	writeErr := json.NewEncoder(file).Encode(value)
	closeErr := file.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}
