//go:build windows && spotify_catalog_pilot

package app

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

func TestLiveCatalogAdditions(t *testing.T) {
	b, e := os.ReadFile("../../catalog/spotify.json")
	if e != nil {
		t.Fatal(e)
	}
	base, e := readCatalog(b, nil)
	if e != nil {
		t.Fatal(e)
	}
	previous, err := readCatalog([]byte(`{"revision":1,"entries":[]}`), nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = readCatalog(b, previous); err != nil {
		t.Fatal(err)
	}
	for id, item := range base.assets {
		if _, _, ok := spotifyChooseSource("id="+id+"&spotifyId="+item.spotifyID, base.assets); !ok {
			t.Fatal("unusable addition", id)
		}
	}
	t.Log("revision", base.rev, "entries", len(base.assets), "promoted", base.promoted)
	row := spotifyPilotRow{YandexID: "9876543210", SpotifyID: strings.Repeat("x", 22), Title: "Example", Artist: "Artist", Bucket: "FkCensorData_03", Commit: strings.Repeat("a", 40), BlobOID: strings.Repeat("b", 40), Size: 9000, SourceDurationMs: 133000, SpotifyDurationMs: 133100}
	f := catalogFeed{Revision: base.rev + 1, Entries: []spotifyPilotRow{row}}
	raw, _ := json.Marshal(f)
	n, e := readCatalog(raw, nil)
	if e != nil || len(n.assets) != 1 {
		t.Fatal(e)
	}
	if _, _, ok := spotifyChooseSource("id="+row.YandexID+"&spotifyId="+row.SpotifyID, n.assets); !ok {
		t.Fatal("unusable addition")
	}
	if _, e = readCatalog(b, n); e == nil {
		t.Fatal("rollback")
	}
	for _, bad := range []string{"../external", "FkCensorData_24", "https://example.org"} {
		f.Entries[0].Bucket = bad
		raw, _ = json.Marshal(f)
		if _, e = readCatalog(raw, nil); e == nil {
			t.Fatal("invalid source")
		}
	}
}
func TestManualUpgradeAndBetaSelection(t *testing.T) {
	body := []byte("checked")
	srv := fakeGitHub(t, "v2.6.1", body, sha(body), false)
	a, _, restarted := testApp(t, srv.URL+"/release")
	a.startup.Phase = "done"
	r, _, e := fetchRelease(context.Background())
	if e != nil {
		t.Fatal(e)
	}
	r.Prerelease = true
	r.Name = "Unmute 2.6.1 · Windows x64 · Бета"
	if _, _, e = selectRelease([]release{r}); e != nil {
		t.Fatal(e)
	}
	r.Name = "offline preview"
	if _, _, e = selectRelease([]release{r}); e == nil {
		t.Fatal("preview")
	}
	a.InstallAvailableUpdate()
	if a.startup.Phase != "done" {
		t.Fatal("unrequested download")
	}
	a.checkUpdate(false)
	a.InstallAvailableUpdate()
	select {
	case <-restarted:
	case <-time.After(4 * time.Second):
		t.Fatal("no restart")
	}
}
