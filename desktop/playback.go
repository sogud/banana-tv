package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strings"
	"time"
)

type stream struct {
	URL       string `json:"url"`
	Name      string `json:"name,omitempty"`
	UserAgent string `json:"userAgent,omitempty"`
	Referer   string `json:"referer,omitempty"`
	Origin    string `json:"origin,omitempty"`
}

type episode struct {
	Name  string   `json:"name"`
	Lines []stream `json:"lines"`
}

type mediaRoute struct {
	stream
	Playlist bool
}

type mediaRelay struct {
	server *http.Server
	client *http.Client
	base   string
	key    [32]byte
}

type preparedMedia struct {
	URL   string `json:"url"`
	Index int    `json:"index"`
}

func startMediaRelay() (*mediaRelay, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 8 * time.Second
	relay := &mediaRelay{
		base: "http://" + listener.Addr().String(),
		client: &http.Client{Transport: transport, CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 8 {
				return errors.New("too many media redirects")
			}
			req.Header.Del("Referer")
			return nil
		}},
	}
	rand.Read(relay.key[:])
	relay.server = &http.Server{Handler: http.HandlerFunc(relay.serve), ReadHeaderTimeout: 3 * time.Second}
	go relay.server.Serve(listener)
	return relay, nil
}

func (l *Library) PreparePlayback(ctx context.Context, lines []stream) (preparedMedia, error) {
	if l.relay == nil {
		return preparedMedia{}, errors.New("本机播放器无法连接。")
	}
	if len(lines) > 8 {
		lines = lines[:8]
	}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	results := make(chan preparedMedia, len(lines))
	for index, line := range lines {
		go func() {
			route, ok := l.relay.probe(ctx, line)
			result := preparedMedia{Index: index}
			if ok {
				result.URL = l.relay.link(route)
			}
			results <- result
		}()
	}
	for range lines {
		select {
		case result := <-results:
			if result.URL != "" {
				return result, nil
			}
		case <-ctx.Done():
			return preparedMedia{}, errors.New("线路连接超时。")
		}
	}
	return preparedMedia{}, errors.New("这些线路没有返回可播放的视频。")
}

func (r *mediaRelay) request(ctx context.Context, method string, line stream, span string) (*http.Response, error) {
	address, err := mediaURL(line.URL)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, method, address.String(), nil)
	if err != nil {
		return nil, err
	}
	agent := line.UserAgent
	if agent == "" {
		agent = "Banana TV Desktop"
	}
	req.Header.Set("User-Agent", agent)
	if line.Referer != "" {
		req.Header.Set("Referer", line.Referer)
	}
	if line.Origin != "" {
		req.Header.Set("Origin", line.Origin)
	}
	if span != "" {
		req.Header.Set("Range", span)
	}
	return r.client.Do(req)
}

func (r *mediaRelay) probe(ctx context.Context, line stream) (mediaRoute, bool) {
	response, err := r.request(ctx, http.MethodGet, line, "bytes=0-511")
	if err != nil {
		return mediaRoute{}, false
	}
	if response.StatusCode == http.StatusRequestedRangeNotSatisfiable {
		response.Body.Close()
		response, err = r.request(ctx, http.MethodGet, line, "")
		if err != nil {
			return mediaRoute{}, false
		}
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusPartialContent {
		return mediaRoute{}, false
	}
	var prefix [512]byte
	n, _ := io.ReadFull(response.Body, prefix[:])
	data := bytes.TrimSpace(prefix[:n])
	if len(data) == 0 {
		return mediaRoute{}, false
	}
	hls := bytes.HasPrefix(bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf}), []byte("#EXTM3U"))
	detected := http.DetectContentType(data)
	contentType := response.Header.Get("Content-Type")
	video := strings.HasPrefix(detected, "video/") || strings.HasPrefix(detected, "audio/") ||
		!strings.HasPrefix(detected, "text/") && (strings.HasPrefix(contentType, "video/") || strings.HasPrefix(contentType, "audio/") || data[0] == 0x47)
	return mediaRoute{stream: line, Playlist: hls}, hls || video
}

func (r *mediaRelay) signature(value string) []byte {
	mac := hmac.New(sha256.New, r.key[:])
	mac.Write([]byte(value))
	return mac.Sum(nil)
}

func (r *mediaRelay) link(route mediaRoute) string {
	wire, _ := json.Marshal(route)
	encoded := base64.RawURLEncoding.EncodeToString(wire)
	signed := base64.RawURLEncoding.EncodeToString(r.signature(encoded))
	name := "media"
	if route.Playlist {
		name = "stream.m3u8"
	} else if address, err := url.Parse(route.URL); err == nil {
		switch ext := strings.ToLower(path.Ext(address.Path)); ext {
		case ".ts", ".m4s", ".mp4", ".m4v", ".webm", ".aac", ".vtt":
			name += ext
		}
	}
	return r.base + "/" + signed + "/" + encoded + "/" + name
}

func (r *mediaRelay) serve(w http.ResponseWriter, req *http.Request) {
	parts := strings.Split(strings.TrimPrefix(req.URL.Path, "/"), "/")
	if len(parts) != 3 || len(parts[1]) > 24<<10 || (req.Method != http.MethodGet && req.Method != http.MethodHead) {
		http.NotFound(w, req)
		return
	}
	signature, _ := base64.RawURLEncoding.DecodeString(parts[0])
	var route mediaRoute
	wire, _ := base64.RawURLEncoding.DecodeString(parts[1])
	if !hmac.Equal(signature, r.signature(parts[1])) || json.Unmarshal(wire, &route) != nil {
		http.NotFound(w, req)
		return
	}
	span := req.Header.Get("Range")
	if route.Playlist {
		span = ""
	}
	response, err := r.request(req.Context(), req.Method, route.stream, span)
	if err != nil {
		w.WriteHeader(http.StatusBadGateway)
		return
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusPartialContent {
		w.WriteHeader(response.StatusCode)
		return
	}
	if route.Playlist || strings.Contains(strings.ToLower(response.Header.Get("Content-Type")), "mpegurl") {
		w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
		w.Header().Set("Cache-Control", "no-store")
		if req.Method == http.MethodHead {
			return
		}
		const maxPlaylist = 4 << 20
		data, err := io.ReadAll(io.LimitReader(response.Body, maxPlaylist+1))
		if err != nil || len(data) > maxPlaylist {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		io.WriteString(w, r.rewritePlaylist(string(data), response.Request.URL, route.stream))
		return
	}
	for _, key := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"} {
		if value := response.Header.Get(key); value != "" {
			w.Header().Set(key, value)
		}
	}
	w.WriteHeader(response.StatusCode)
	io.Copy(w, response.Body)
}

var playlistURI = regexp.MustCompile(`URI="([^"]+)"`)

func (r *mediaRelay) rewritePlaylist(body string, base *url.URL, line stream) string {
	link := func(raw string, playlist bool) string {
		address, err := base.Parse(raw)
		if err != nil {
			return raw
		}
		if _, err = mediaURL(address.String()); err != nil {
			return raw
		}
		next := line
		next.URL = address.String()
		return r.link(mediaRoute{stream: next, Playlist: playlist || strings.EqualFold(path.Ext(address.Path), ".m3u8")})
	}
	rows := strings.Split(strings.TrimPrefix(body, "\uFEFF"), "\n")
	nextPlaylist := false
	for index, raw := range rows {
		row := strings.TrimSpace(raw)
		if strings.HasPrefix(row, "#") {
			tagPlaylist := strings.HasPrefix(row, "#EXT-X-MEDIA:") || strings.HasPrefix(row, "#EXT-X-I-FRAME-STREAM-INF:")
			rows[index] = playlistURI.ReplaceAllStringFunc(raw, func(attribute string) string {
				return `URI="` + link(attribute[5:len(attribute)-1], tagPlaylist) + `"`
			})
			if strings.HasPrefix(row, "#EXT-X-STREAM-INF:") {
				nextPlaylist = true
			}
		} else if row != "" {
			rows[index] = link(row, nextPlaylist)
			nextPlaylist = false
		}
	}
	return strings.Join(rows, "\n")
}
