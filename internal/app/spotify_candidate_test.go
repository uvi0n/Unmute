package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/uvi0n/Unmute/internal/store"
)

func TestSpotifyPilotExactSelectionAndManifest(t *testing.T) {
	raw, err := os.ReadFile("spotify_candidate_manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	entries, err := parseSpotifyPilotManifest(raw)
	if err != nil || len(entries) != 2144 {
		t.Fatalf("expected 2144 prepared candidates: count=%d, error=%v", len(entries), err)
	}
	for _, entry := range entries {
		if !strings.HasPrefix(entry.asset.url, "https://raw.githubusercontent.com/fcensor-data/FkCensorData_") || strings.Contains(entry.asset.url, "/main/") || entry.asset.sha != "" {
			t.Fatal("candidate is not an immutable Git-only source")
		}
	}
	var shape spotifyPilotManifest
	if err = json.Unmarshal(raw, &shape); err != nil {
		t.Fatal(err)
	}
	first := shape.Entries[0]
	exact := "id=" + first.YandexID + "&spotifyId=" + first.SpotifyID
	if _, p, ok := spotifyChooseSource(exact, entries); !ok || p.pilot == nil || p.pilot.blobOID != first.BlobOID {
		t.Fatal("exact pair not admitted to pilot")
	}
	for _, q := range []string{"id=" + first.YandexID, exact + "&spotifyId=other", exact + "&url=https://example.com", "id=1&x=3", "id=" + first.YandexID + "&spotifyId=" + strings.Repeat("Z", 22), exact + "&broken=%ZZ"} {
		if _, _, ok := spotifyChooseSource(q, entries); ok {
			t.Fatalf("Unexpected pair %q admitted", q)
		}
	}
	if _, s, ok := spotifyChooseSource("id=123382745", entries); !ok || s.pilot != nil || s.asset.sha == "" {
		t.Fatal("existing SHA-256 pin lost")
	}
	shape.Entries[0].SpotifyID = "4FC3B2ogUmH7TJVo9gHNZC"
	conflict, _ := json.Marshal(shape)
	if _, err = parseSpotifyPilotManifest(conflict); err == nil {
		t.Fatal("known Spotify edition collision accepted")
	}
	shape.Entries[0] = first
	shape.Entries[0].Bucket = "BadRepo"
	forged, _ := json.Marshal(shape)
	if _, err = parseSpotifyPilotManifest(forged); err == nil {
		t.Fatal("repo accepted outside allowlist")
	}
}

func TestSpotifyPilotGitObjectAndAudioValidation(t *testing.T) {
	if got := spotifyGitBlobOID(nil); got != "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391" {
		t.Fatalf("wrong Git object hash: %s", got)
	}
	frame := make([]byte, 417)
	copy(frame, []byte{0xff, 0xfb, 0x90, 0x64})
	sample := bytes.Repeat(frame, 3)
	content := sample
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(content) }))
	defer origin.Close()
	asset := spotifyAsset{url: origin.URL}
	entry := spotifyPilotEntry{asset: asset, bytes: int64(len(sample)), blobOID: spotifyGitBlobOID(sample)}
	test := func(want bool) {
		t.Helper()
		_, err := spotifyFetchSource(context.Background(), origin.Client(), spotifyPrepareSource{asset: asset, pilot: &entry})
		if (err == nil) != want {
			t.Fatalf("source accepted=%v expected=%v: %v", err == nil, want, err)
		}
	}
	test(true)
	content = append([]byte(nil), sample...)
	content[15] = 0x19
	test(false)
	content = sample[:len(sample)-1]
	test(false)
	content = bytes.Repeat([]byte{25}, len(sample))
	entry.blobOID = spotifyGitBlobOID(content)
	test(false)
	content = append([]byte(nil), sample...)
	content[417] = 0x19
	entry.blobOID = spotifyGitBlobOID(content)
	test(false)
	// A valid Git proof never substitutes for the six legacy sources' pinned SHA-256 check.
	content = sample
	if _, err := spotifyFetchAsset(context.Background(), origin.Client(), asset); err == nil {
		t.Fatal("legacy verification accepted an asset without SHA-256")
	}
}

func TestSpotifyPilotDoesNotClaimForeignCache(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("authentic Windows file proof only")
	}
	root := t.TempDir()
	const id = "48592447"
	asset := spotifyAsset{file: "Unmute Pilot 0123456789ab (48592447).mp3", title: "Интро", artist: "Ноггано"}
	dir := filepath.Join(root, spotifyCacheFolder)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	foreign := filepath.Join(dir, asset.file)
	if err := os.WriteFile(foreign, []byte("existing independent file"), 0600); err != nil {
		t.Fatal(err)
	}
	if ok, _ := spotifyManagedVerifiedReady(root, id, asset, time.Now()); ok {
		t.Fatal("foreign cache audio accepted")
	}
	ptr, err := os.ReadFile(foreign)
	if err != nil || string(ptr) != "existing independent file" {
		t.Fatal("foreign file modified")
	}
	asset.file = "Unmute Pilot abcdef567890 (48592447).mp3"
	if err := spotifyStoreManaged(root, id, asset, []byte("owned synthetic cache fixture bytes"), time.Now(), nil, false); err != nil {
		t.Fatal(err)
	}
	if ok, err := spotifyManagedVerifiedReady(root, id, asset, time.Now()); !ok || err != nil {
		t.Fatalf("recorded managed ownership refused: %v", err)
	}
}

func TestSpotifyPilotPrepareCannotRunWithReplacementOff(t *testing.T) {
	tempDataDir(t)
	a := &App{store: store.Open()}
	const core = "http://" + spotifyAddr + "/v1/spotify/prepare"
	const id = "125249908"
	const sp = "6Y54TuG78JbdCjLHqgE6S1"
	for _, tc := range []struct {
		q, origin string
		status    int
	}{
		{"?id=" + id + "&spotifyId=" + sp, "https://open.spotify.com", 404},
		{"?id=" + id, "https://xpui.app.spotify.com", 404},
		{"?id=" + id + "&spotifyId=" + sp, "https://xpui.app.spotify.com", func() int {
			if spotifyPilotAssets == nil {
				return 404
			}
			return 409
		}()},
	} {
		r := httptest.NewRequest(http.MethodPost, core+tc.q, nil)
		r.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		a.spotifyHandler(w, r)
		if w.Code != tc.status {
			t.Fatal(fmt.Sprintf("%s returned %d, want %d", tc.q, w.Code, tc.status))
		}
	}
}

func TestSpotifyVerifiedParts(t *testing.T) {
	frame := make([]byte, 417)
	copy(frame, []byte{0xff, 0xfb, 0x90, 0x64})
	sample := bytes.Repeat(frame, 7)
	for _, mode := range []string{"valid", "corrupt", "wrong-offset", "no-range", "short"} {
		t.Run(mode, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var i, j int
				if _, e := fmt.Sscanf(r.Header.Get("Range"), "bytes=%d-%d", &i, &j); e != nil || mode == "no-range" {
					w.WriteHeader(200)
					return
				}
				b := append([]byte(nil), sample[i:j+1]...)
				if mode == "wrong-offset" {
					i++
				}
				if mode == "corrupt" {
					b[0] ^= 1
				}
				if mode == "short" {
					b = b[:len(b)-1]
				}
				w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", i, j, len(sample)))
				w.WriteHeader(206)
				_, _ = w.Write(b)
			}))
			defer srv.Close()
			a := spotifyAsset{url: srv.URL}
			src := spotifyPrepareSource{asset: a, pilot: &spotifyPilotEntry{asset: a, bytes: int64(len(sample)), blobOID: spotifyGitBlobOID(sample)}}
			data, e := spotifyParts(context.Background(), srv.Client(), src)
			if mode == "valid" {
				if e != nil || !bytes.Equal(data, sample) {
					t.Fatal(e)
				}
			} else if e == nil || data != nil {
				t.Fatal("invalid parts accepted")
			}
		})
	}
}
