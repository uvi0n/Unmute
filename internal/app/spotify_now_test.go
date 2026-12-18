package app

import (
	"fmt"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/uvi0n/Unmute/internal/store"
)

func TestSpotifyNowLocalVolatileSnapshot(t *testing.T) {
	tempDataDir(t)
	a := &App{store: store.Open(), listeners: make(map[int]func())}
	initial := a.Snapshot()
	const origin = "https://xpui.app.spotify.com"
	const artwork = "https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e0256b325c0a270987d51e7146d"
	const route = "/v1/spotify/now"
	post := func(method, path, host, from, media, body string, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, "http://"+host+path, strings.NewReader(body))
		if from != "" {
			req.Header.Set("Origin", from)
		}
		if media != "" {
			req.Header.Set("Content-Type", media)
		}
		rr := httptest.NewRecorder()
		a.spotifyHandler(rr, req)
		if rr.Code != want {
			t.Fatalf("%s %s: got %d want %d", method, path, rr.Code, want)
		}
		return rr
	}
	if initial.SpotifyConnected || initial.SpotifyNowPlaying != nil {
		t.Fatal("must start absent")
	}
	if a.Settings().SpotifyAuto {
		t.Fatal("fixture should start with replacement off")
	}
	if got := post("OPTIONS", route, spotifyAddr, origin, "", "", 204).Header().Get("Access-Control-Allow-Headers"); got != "Content-Type" {
		t.Fatalf("invalid preflight: %q", got)
	}
	body := fmt.Sprintf("{\"title\":\" В этой\\tтраве \\u0000 \",\"artist\":\"Серега\\u202e   Пират\",\"artwork\":%q,\"playing\":true,\"replaced\":true}", artwork)
	for _, x := range []string{"", "https://open.spotify.com", "https://xpui.app.spotify.com.example", "null"} {
		rr := post("POST", route, spotifyAddr, x, "application/json", body, 404)
		if got := rr.Header().Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("unexpected CORS %q for %q", got, x)
		}
	}
	post("POST", route, "localhost:47657", origin, "application/json", body, 404)
	post("POST", route+"?x=1", spotifyAddr, origin, "application/json", body, 404)
	post("GET", route, spotifyAddr, origin, "application/json", body, 405)
	post("POST", route, spotifyAddr, origin, "text/plain", body, 415)
	post("POST", route, spotifyAddr, origin, "application/json", "{", 400)
	post("POST", route, spotifyAddr, origin, "application/json", "null", 400)
	post("POST", route, spotifyAddr, origin, "application/json", body+"{}", 400)
	post("POST", route, spotifyAddr, origin, "application/json", "{\"token\":\"not accepted\"}", 400)
	post("POST", route, spotifyAddr, origin, "application/json", strings.Repeat("x", spotifyNowMaxBytes+1), 413)
	changed := 0
	unsubscribe := a.Subscribe(func() { changed++ })
	defer unsubscribe()
	post("POST", route, spotifyAddr, origin, "application/json; charset=utf-8", body, 204)
	st := a.Snapshot()
	got := st.SpotifyNowPlaying
	if !st.SpotifyConnected || got == nil || got.Title != "В этой траве" || got.Artist != "Серега Пират" || got.Artwork != artwork || !got.Playing || !got.Replaced {
		t.Fatalf("unexpected view: %+v", got)
	}
	if st.NowPlaying != nil || st.Connected || !reflect.DeepEqual(st.Settings, initial.Settings) || !reflect.DeepEqual(st.Counters, initial.Counters) {
		t.Fatal("Spotify report affected existing player or persistent setting/counters")
	}
	got.Title = "mutated caller copy"
	if a.Snapshot().SpotifyNowPlaying.Title != "В этой траве" {
		t.Fatal("snapshot aliased session pointer")
	}
	post("POST", route, spotifyAddr, origin, "application/json", body, 204)
	if len(a.Snapshot().SpotifyRecent) != 1 {
		t.Fatal("duplicate or missing replacement")
	}
	if changed != 1 {
		t.Fatalf("unchanged heartbeat pushed UI %d times", changed)
	}
	post("POST", route, spotifyAddr, origin, "application/json", "{}", 204)
	st = a.Snapshot()
	if !st.SpotifyConnected || st.SpotifyNowPlaying != nil {
		t.Fatal("connected without a track not distinguished")
	}
	post("POST", route, spotifyAddr, origin, "application/json", body, 204)
	a.mu.Lock()
	a.spotifyNowAt = time.Now().Add(-spotifyNowTimeout - time.Second)
	a.mu.Unlock()
	st = a.Snapshot()
	if st.SpotifyConnected || st.SpotifyNowPlaying != nil || a.spotifyNow != nil {
		t.Fatal("stale track was not cleared")
	}
}

func TestSpotifyNowArtworkAllowlist(t *testing.T) {
	const suffix = "/image/ab67616d00001e0256b325c0a270987d51e7146d"
	for _, host := range []string{"i.scdn.co", "image-cdn-ak.spotifycdn.com", "image-cdn-fa.spotifycdn.com"} {
		s := "https://" + host + suffix
		if got := spotifyCleanArtwork(s); got != s {
			t.Fatalf("known artwork rejected: %s", got)
		}
	}
	for _, s := range []string{"http://i.scdn.co" + suffix, "https://i.scdn.co:443" + suffix, "https://i.scdn.co.example" + suffix, "https://x@i.scdn.co" + suffix, "https://i.scdn.co" + suffix + "?auth=x", "https://i.scdn.co" + suffix + "#x", "https://i.scdn.co/image/%61b67616d00001e0256b325c0a270987d51e7146d", "file:///tmp/x", "data:image/png;base64,abc"} {
		if got := spotifyCleanArtwork(s); got != "" {
			t.Fatalf("untrusted artwork accepted: %s", got)
		}
	}
	if n := len([]rune(spotifyCleanLabel(strings.Repeat("я", 300)))); n != 256 {
		t.Fatalf("label limit: %d", n)
	}
}
