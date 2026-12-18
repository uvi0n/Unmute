package app

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestSpotifyManagedCachePreservesForeignAndActive(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("durable Windows file identity only")
	}
	root := t.TempDir()
	const oldID = "123382745"
	const newID = "144098514"
	asset := spotifyAssets[oldID]
	now := time.Now()
	old := now.Add(-80 * time.Hour)
	audio := []byte(strings.Repeat("test-owned-frame", 12))
	if err := spotifyStoreManaged(root, oldID, asset, audio, old, nil, false); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, spotifyCacheFolder)
	owned := filepath.Join(dir, asset.file)
	foreign := filepath.Join(dir, "foreign user track (123400000).mp3")
	if err := os.WriteFile(foreign, []byte("existing independent MP3"), 0600); err != nil {
		t.Fatal(err)
	}
	proof, err := spotifyLoadCacheRecord(dir, oldID, asset.file)
	if err != nil || proof.record.Identity.Index == 0 {
		t.Fatalf("durable ownership missing: %v", err)
	}
	room := func(at time.Time, active *SpotifyNowPlayingView, connected bool) error {
		spotifyManaged.Lock()
		defer spotifyManaged.Unlock()
		return spotifyCacheMakeRoom(dir, newID, 48, at, active, connected, 2, 4096)
	}
	if err := room(now, nil, false); err == nil {
		t.Fatal("pruning without an active-playing snapshot")
	}
	if err := room(now, &SpotifyNowPlayingView{Title: asset.title, Artist: asset.artist}, true); err == nil {
		t.Fatal("evicted the current track")
	}
	if ok, err := spotifyManagedReady(root, oldID, asset.file, now); err != nil || !ok {
		t.Fatalf("owned media not found: %v", err)
	}
	if err := room(now, nil, true); err == nil {
		t.Fatal("recent request lease not respected")
	}
	if err := room(now.Add(7*time.Hour), nil, true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(owned); !os.IsNotExist(err) {
		t.Fatalf("old managed data survived: %v", err)
	}
	if _, err := os.Stat(proof.path); !os.IsNotExist(err) {
		t.Fatalf("owned sidecar survived: %v", err)
	}
	if _, err := os.Stat(foreign); err != nil {
		t.Fatalf("foreign file was removed: %v", err)
	}
}

func TestSpotifyManagedCacheRejectsModifiedAndUnsafeFiles(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("durable Windows file identity only")
	}
	root := t.TempDir()
	const id = "109080145"
	asset := spotifyAssets[id]
	now := time.Now()
	old := now.Add(-80 * time.Hour)
	audio := []byte(strings.Repeat("original-frame", 16))
	if err := spotifyStoreManaged(root, id, asset, audio, old, nil, false); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, spotifyCacheFolder)
	path := filepath.Join(dir, asset.file)
	mutated := []byte(strings.Repeat("modified-frame", 16))
	if len(mutated) != len(audio) {
		t.Fatal("fixture changed length")
	}
	if err := os.WriteFile(path, mutated, 0600); err != nil {
		t.Fatal(err)
	}
	spotifyManaged.Lock()
	err := spotifyCacheMakeRoom(dir, "144098512", 80, now, nil, true, 1, 1<<20)
	spotifyManaged.Unlock()
	if err == nil {
		t.Fatal("modified user file evicted")
	}
	if b, e := os.ReadFile(path); e != nil || string(b) != string(mutated) {
		t.Fatalf("modified data not preserved: %v", e)
	}
	if validSpotifyManagedName(id, "../"+asset.file) || validSpotifyManagedName(id, "C:\\dir\\"+asset.file) {
		t.Fatal("unsafe name accepted")
	}
	unsafeRoot := t.TempDir()
	if err := os.WriteFile(filepath.Join(unsafeRoot, spotifyCacheFolder), []byte("not a folder"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := spotifyStoreManaged(unsafeRoot, id, asset, audio, old, nil, false); err == nil {
		t.Fatal("non-directory cache used")
	}
}

func TestIdleCacheCleanup(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip()
	}
	root := t.TempDir()
	now := time.Now()
	dir := filepath.Join(root, spotifyCacheFolder)
	for _, id := range []string{"123382745", "125996700", "144098514"} {
		if err := spotifyStoreManaged(root, id, spotifyAssets[id], []byte("sample audio for test"), now.Add(-time.Hour), nil, false); err != nil {
			t.Fatal(err)
		}
	}
	other := filepath.Join(dir, "other.mp3")
	if err := os.WriteFile(other, []byte("foreign"), 0600); err != nil {
		t.Fatal(err)
	}
	sweep := func(at time.Time, v *SpotifyNowPlayingView, connected bool) {
		spotifyManaged.Lock()
		defer spotifyManaged.Unlock()
		if err := spotifyPrune(dir, "", 0, at, v, connected, 5, spotifyOwnedMaxBytes, true); err != nil {
			t.Fatal(err)
		}
	}
	check := func(id string, exists bool) {
		_, err := os.Stat(filepath.Join(dir, spotifyAssets[id].file))
		if (err == nil) != exists {
			t.Fatal(id, err)
		}
	}
	sweep(now, nil, false)
	check("144098514", true)
	sweep(now, &SpotifyNowPlayingView{Title: "paused", CurrentCache: "123382745", NextCache: "125996700"}, true)
	check("144098514", false)
	check("123382745", true)
	check("125996700", true)
	sweep(now.Add(45*time.Second), &SpotifyNowPlayingView{Title: "other"}, true)
	check("123382745", true)
	sweep(now.Add(76*time.Second), &SpotifyNowPlayingView{Title: "other"}, true)
	check("123382745", false)
	check("125996700", false)
	if _, err := os.Stat(other); err != nil {
		t.Fatal(err)
	}
}

func TestSpotifySavedSurvivesPrune(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows identity")
	}
	root := t.TempDir()
	id := "144098514"
	asset := spotifyAssets[id]
	now := time.Now()
	if spotifySaveLocal(root, id, asset) == nil {
		t.Fatal("missing saved")
	}
	if err := spotifyStoreManaged(root, id, asset, []byte(strings.Repeat("audio", 100)), now, nil, false); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := spotifySaveLocal(root, id, asset); err != nil {
			t.Fatal(err)
		}
	}
	dir := filepath.Join(root, spotifyCacheFolder)
	for _, idle := range []bool{false, true} {
		spotifyManaged.Lock()
		err := spotifyPrune(dir, "", 20, now.Add(90*time.Hour), nil, true, 1, 1024, idle)
		spotifyManaged.Unlock()
		if err != nil {
			t.Fatal(err)
		}
		if ok, e := spotifyManagedVerifiedReady(root, id, asset, now); !ok || e != nil || !spotifyIsSaved(root, asset.file) {
			t.Fatal("lost saved track", e)
		}
	}
}

func TestMissingProofRecovery(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("Windows identity")
	}
	root := t.TempDir()
	id := "144098514"
	asset := spotifyAssets[id]
	dir, e := spotifyCacheDirectory(root, true)
	if e != nil {
		t.Fatal(e)
	}
	data := []byte(strings.Repeat("track", 100))
	if e = os.WriteFile(filepath.Join(dir, asset.file), data, 0600); e != nil {
		t.Fatal(e)
	}
	now := time.Now()
	if e = spotifyStoreManaged(root, id, asset, []byte("different"), now, nil, false); e == nil {
		t.Fatal("adopted different bytes")
	}
	if e = spotifyStoreManaged(root, id, asset, data, now, nil, false); e != nil {
		t.Fatal(e)
	}
	spotifyManaged.Lock()
	e = spotifyPrune(dir, "", 0, now.Add(time.Hour), nil, true, 5, spotifyOwnedMaxBytes, true)
	spotifyManaged.Unlock()
	if ok, err := spotifyManagedVerifiedReady(root, id, asset, now); !ok || err != nil || e != nil {
		t.Fatal("lost file", err, e)
	}
}
