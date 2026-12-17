package app

import (
	"encoding/json"
	"github.com/uvi0n/Unmute/assets"
	"github.com/uvi0n/Unmute/internal/ipc"
	"github.com/uvi0n/Unmute/internal/store"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNoPlaybackHistory(t *testing.T) {
	tempDataDir(t)
	a := &App{store: store.Open(), listeners: map[int]func(){}, reachable: true}
	np := func(id string, replaced bool) *ipc.NowPlaying {
		return &ipc.NowPlaying{Title: "private " + id, Artist: "private artist", Playing: true, TrackID: id, Replaced: replaced}
	}
	a.YMSync(ipc.SyncRequest{Events: []ipc.Event{{Type: "replaced", TrackID: "private1"}}, NowPlaying: np("private1", true)})
	first := a.Snapshot()
	if first.NowPlaying == nil || !first.NowPlaying.Replaced || first.NowPlaying.Title != "private private1" {
		t.Fatalf("current playback: %+v", first.NowPlaying)
	}
	a.YMSync(ipc.SyncRequest{NowPlaying: np("private2", false)})
	a.YMSync(ipc.SyncRequest{NowPlaying: np("private1", true)})
	a.YMSync(ipc.SyncRequest{Events: []ipc.Event{{Type: "failed", TrackID: "private3"}}, NowPlaying: np("private3", false)})
	if st := a.store.Stats(); st.Total != 1 || st.Today != 1 || st.Failed != 1 {
		t.Fatalf("aggregate stats: %+v", st)
	}
	raw, err := os.ReadFile(filepath.Join(store.Dir(), "state.json"))
	if err != nil || strings.Contains(string(raw), "private") || strings.Contains(string(raw), "\"history\"") {
		t.Fatalf("persisted playback details: %s (%v)", raw, err)
	}
	snap, err := json.Marshal(a.Snapshot())
	if err != nil || strings.Contains(string(snap), "\"history\"") {
		t.Fatal("history is still exposed")
	}
	ui := assets.UIPage()
	if strings.Contains(ui, "data-tab=\"history\"") || strings.Contains(ui, "id=\"history\"") || strings.Contains(ui, "clearHistory") {
		t.Fatal("history controls present")
	}
}
