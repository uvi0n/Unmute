package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/uvi0n/Unmute/assets"
	"github.com/uvi0n/Unmute/internal/store"
)

type blockedTransport struct{ t *testing.T }

func (b blockedTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	b.t.Error("unexpected request", r.URL.Host)
	return nil, fmt.Errorf("offline")
}

func TestLocalReport(t *testing.T) {
	tempDataDir(t)
	old := http.DefaultTransport
	http.DefaultTransport = blockedTransport{t}
	defer func() { http.DefaultTransport = old }()
	if store.Open().Settings().LocalStats {
		t.Fatal("default enabled")
	}
	if err := os.MkdirAll(store.Dir(), 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(store.Dir(), "state.json")
	if err := os.WriteFile(path, []byte(`{"settings":{"metrics":true},"metrics":{"id":"OLD_ID","plays":{"OLD_TRACK":1}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	a := &App{store: store.Open()}
	var sequence int
	add := func(failed, original bool) {
		sequence++
		if !original {
			a.store.CountReplacement(fmt.Sprint("secret", sequence), failed, time.Now(), dedupeWindow)
		}
	}
	add(false, false)
	if a.Settings().LocalStats || a.store.LocalCounters() != (store.Counters{}) {
		t.Fatal("legacy consent inherited")
	}
	if err := a.SetSetting("localStats", true); err != nil {
		t.Fatal(err)
	}
	add(false, false)
	add(true, false)
	add(false, true)
	if err := a.SetSetting("localStats", false); err != nil {
		t.Fatal(err)
	}
	add(true, false)
	out, _ := json.Marshal(store.Open().LocalCounters())
	if string(out) != `{"replacements":1,"failures":1}` {
		t.Fatal(string(out))
	}
	data, err := os.ReadFile(path)
	if err != nil || strings.Contains(string(data), "OLD_") {
		t.Fatal("legacy data")
	}
	for _, pattern := range []string{"submit_metrics", "added_tracks", "client_id:", "fkc-client-id"} {
		if strings.Contains(string(assets.InjectJS), pattern) {
			t.Fatal(pattern)
		}
	}
}

func TestSpotifyLocation(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip()
	}
	dir := t.TempDir()
	for _, key := range []string{"APPDATA", "ProgramFiles", "ProgramFiles(x86)"} {
		t.Setenv(key, dir)
	}
	if spotifyFound() {
		t.Fatal("missing")
	}
	p := filepath.Join(dir, "Spotify", "Spotify.exe")
	if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	if !spotifyFound() {
		t.Fatal("not found")
	}
}
