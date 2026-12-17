package app

import (
	"github.com/uvi0n/Unmute/internal/store"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSpotifyPreferenceAndBridge(t *testing.T) {
	tempDataDir(t)
	a := &App{store: store.Open()}
	original := a.Settings().Enabled
	req := func(method, origin, mode string, code int) string {
		r := httptest.NewRequest(method, "http://"+spotifyAddr+"/v1/spotify?mode="+mode, nil)
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		a.spotifyHandler(w, r)
		if w.Code != code {
			t.Fatal(w.Code)
		}
		return w.Body.String()
	}
	const origin = "https://xpui.app.spotify.com"
	req("GET", "https://example.org", "ready", 404)
	req("POST", origin, "ready", 405)
	req("GET", origin, "bad", 400)
	if req("GET", origin, "off", 200) != `{"protocol":1,"enabled":false}` {
		t.Fatal("default")
	}
	if err := a.SetSetting("spotifyAuto", true); err != nil {
		t.Fatal(err)
	}
	if !store.Open().Settings().SpotifyAuto || a.Settings().Enabled != original {
		t.Fatal("independent persistent setting")
	}
	if req("GET", origin, "ready", 200) != `{"protocol":1,"enabled":true}` {
		t.Fatal("toggle")
	}
	if a.spotifyModeLocked() != "ready" {
		t.Fatal("ack")
	}
	a.spotifySeen = time.Now().Add(-15 * time.Second)
	if a.spotifyModeLocked() != "offline" {
		t.Fatal("stale")
	}
	if err := a.SetSetting("spotifyAuto", false); err != nil || store.Open().Settings().SpotifyAuto {
		t.Fatal("off")
	}
}
