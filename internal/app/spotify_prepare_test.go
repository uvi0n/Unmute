package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/uvi0n/Unmute/internal/store"
)

func TestSpotifyPrepareBridgeBoundaries(t *testing.T) {
	tempDataDir(t)
	a := &App{store: store.Open()}
	const desktop = "https://xpui.app.spotify.com"
	want := func(method, path, origin, host string, code int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, "http://"+host+path, nil)
		req.Header.Set("Origin", origin)
		rr := httptest.NewRecorder()
		a.spotifyHandler(rr, req)
		if rr.Code != code {
			t.Fatalf("%s %s: got %d want %d", method, path, rr.Code, code)
		}
		return rr
	}
	const route = "/v1/spotify/prepare?id=123382745"
	if got := want("OPTIONS", route, desktop, spotifyAddr, 204).Header().Get("Access-Control-Allow-Methods"); got != "POST" {
		t.Fatalf("methods: %q", got)
	}
	want("POST", route, "https://open.spotify.com", spotifyAddr, 404)
	want("POST", route, "https://bad.example", spotifyAddr, 404)
	want("POST", route, desktop, "localhost:47657", 404)
	want("GET", route, desktop, spotifyAddr, 405)
	want("POST", route, desktop, spotifyAddr, 409)
	want("POST", "/v1/spotify/prepare?id=123&url=https%3a%2f%2fexample.org", desktop, spotifyAddr, 404)
	want("POST", "/v1/spotify/prepare?id=123382745&id=125996700", desktop, spotifyAddr, 404)
	want("POST", "/v1/spotify/prepare?id=nonexistent", desktop, spotifyAddr, 404)
}

func TestSpotifyVerifyTagAndAtomicCache(t *testing.T) {
	frame := []byte{0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4, 5, 6}
	src := append([]byte{'I', 'D', '3', 3, 0, 0, 0, 0, 0, 2, 9, 9}, frame...)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(src) }))
	defer srv.Close()
	asset := spotifyAssets["123382745"]
	asset.url = srv.URL
	if _, err := spotifyFetchAsset(context.Background(), srv.Client(), asset); err == nil {
		t.Fatal("unverified audio accepted")
	}
	asset.sha = fmt.Sprintf("%x", sha256.Sum256(src))
	body, err := spotifyFetchAsset(context.Background(), srv.Client(), asset)
	if err != nil {
		t.Fatal(err)
	}
	tagged, err := spotifyTagAsset(body, asset)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.HasSuffix(tagged, frame) || !bytes.Contains(tagged, []byte("TALB")) || !bytes.Contains(tagged, []byte("TIT2")) {
		t.Fatal("invalid tags or altered frames")
	}
	if _, err := spotifyTagAsset([]byte{0, 0, 0, 0, 0, 0, 0, 0, 0, 0}, asset); err == nil {
		t.Fatal("non-MP3 accepted")
	}
	dir := filepath.Join(t.TempDir(), "cache")
	if err := spotifyWriteAsset(dir, asset.file, tagged); err != nil {
		t.Fatal(err)
	}
	if err := spotifyWriteAsset(dir, asset.file, []byte("DO NOT REPLACE")); err != nil {
		t.Fatal(err)
	}
	saved, err := os.ReadFile(filepath.Join(dir, asset.file))
	if err != nil || !bytes.Equal(saved, tagged) {
		t.Fatalf("cache overwritten: %v", err)
	}
	items, err := os.ReadDir(dir)
	if err != nil || len(items) != 1 {
		t.Fatalf("unexpected temp files: %v (%v)", items, err)
	}
}
