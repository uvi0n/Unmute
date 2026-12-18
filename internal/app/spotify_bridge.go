package app

import (
	"fmt"
	"net"
	"net/http"
	"runtime"
	"time"
)

const spotifyAddr = "127.0.0.1:47657"

func (a *App) spotifyModeLocked() string {
	if a.spotifyBindFailed {
		return "error"
	}
	if time.Since(a.spotifySeen) > 10*time.Second {
		return "offline"
	}
	return a.spotifyMode
}

// Loopback only: switch state and preparation of fixed, verified local files.
func (a *App) spotifyHandler(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	if r.Host != spotifyAddr || (r.URL.Path != "/v1/spotify" && r.URL.Path != "/v1/spotify/save" && r.URL.Path != "/v1/spotify/prepare" && r.URL.Path != "/v1/spotify/now") || (origin != "https://xpui.app.spotify.com" && origin != "https://open.spotify.com") {
		http.NotFound(w, r)
		return
	}
	if r.URL.Path == "/v1/spotify/now" && origin != "https://xpui.app.spotify.com" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Vary", "Origin")
	if r.URL.Path == "/v1/spotify/now" {
		a.spotifyNowHandler(w, r)
		return
	}
	if r.URL.Path == "/v1/spotify/prepare" || r.URL.Path == "/v1/spotify/save" {
		if origin != "https://xpui.app.spotify.com" {
			http.NotFound(w, r)
			return
		}
		a.spotifyPrepareHandler(w, r)
		return
	}
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Methods", "GET")
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	mode := r.URL.Query().Get("mode")
	switch mode {
	case "off", "ready", "search", "queued", "played", "limited", "miss", "missingLocal", "localRejected", "sourceError", "indexing", "preparing":
	default:
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	a.mu.Lock()
	changed := a.spotifyModeLocked() != mode
	a.spotifySeen = time.Now()
	a.spotifyMode = mode
	cat := a.catalog
	a.mu.Unlock()
	if changed {
		a.changed()
	}
	w.Header().Set("Content-Type", "application/json")
	if cat != nil && a.Settings().SpotifyAuto && origin == "https://xpui.app.spotify.com" && r.URL.Query().Get("catalog") != fmt.Sprint(cat.rev) {
		w.Write(cat.reply)
		return
	}
	fmt.Fprintf(w, `{"protocol":1,"enabled":%t}`, a.Settings().SpotifyAuto)
}

func (a *App) StartSpotifyBridge() func() {
	if runtime.GOOS != "windows" {
		return func() {}
	}
	ln, err := net.Listen("tcp4", spotifyAddr)
	if err != nil {
		a.mu.Lock()
		a.spotifyBindFailed = true
		a.mu.Unlock()
		return func() {}
	}
	srv := &http.Server{Handler: http.HandlerFunc(a.spotifyHandler), ReadHeaderTimeout: 2 * time.Second, WriteTimeout: 3 * time.Second, IdleTimeout: 10 * time.Second, MaxHeaderBytes: 8192}
	go srv.Serve(ln)
	stop := make(chan struct{})
	go func() {
		tick := time.NewTicker(15 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-stop:
				return
			case <-tick.C:
				root, err := spotifyMusicDir()
				if err != nil {
					continue
				}
				dir, err := spotifyCacheDirectory(root, false)
				if err != nil {
					continue
				}
				spotifyManaged.Lock()
				now := time.Now()
				a.mu.Lock()
				current, connected := a.spotifyNowLocked(now)
				a.mu.Unlock()
				if connected && current != nil {
					_ = spotifyPrune(dir, "", 0, now, current, true, spotifyOwnedMaxFiles, spotifyOwnedMaxBytes, true)
				}
				spotifyManaged.Unlock()
			}
		}
	}()
	return func() { close(stop); _ = srv.Close() }
}
