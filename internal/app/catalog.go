package app

import (
	"bytes"
	"encoding/json"
	"fmt"
	"github.com/uvi0n/Unmute/internal/store"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

const catalogURL = "https://raw.githubusercontent.com/uvi0n/Unmute/main/catalog/spotify.json"

type catalogFeed struct {
	Revision int               `json:"revision"`
	Entries  []spotifyPilotRow `json:"entries"`
}
type catalogState struct {
	rev, promoted int
	assets        map[string]spotifyPilotEntry
	reply         []byte
}

func readCatalog(raw []byte, old *catalogState) (*catalogState, error) {
	var f catalogFeed
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	bad := fmt.Errorf("некорректный каталог")
	if len(raw) > spotifyPilotMaxManifestBytes || d.Decode(&f) != nil || d.Decode(new(any)) != io.EOF || f.Revision < 1 || f.Entries == nil {
		return nil, bad
	}
	c := &catalogState{rev: f.Revision}
	if len(f.Entries) > 0 {
		b, _ := json.Marshal(spotifyPilotManifest{Schema: 1, Policy: "on-demand-exact", SourceManifest: spotifyPilotSourceManifest, BlobHash: "git-sha1", Entries: f.Entries})
		var err error
		c.assets, err = parseSpotifyPilotManifest(b)
		if err != nil {
			return nil, bad
		}
	}
	seen := map[string]bool{}
	for _, v := range spotifyPilotAssets {
		seen[v.spotifyID] = true
	}
	rows := [][]any{}
	for _, v := range f.Entries {
		if seen[v.SpotifyID] || spotifyPilotAssets[v.YandexID].spotifyID != "" {
			return nil, bad
		}
		if m, ok := metadataRoutes[v.YandexID]; ok {
			if m.OID != v.BlobOID || m.Labels[0] != v.Title || m.Labels[1] != v.Artist {
				return nil, bad
			}
			c.promoted++
		}
		ms := v.SpotifyDurationMs
		if ms == 0 {
			ms = v.SourceDurationMs
		}
		rows = append(rows, []any{v.YandexID, v.Title, v.Artist, ms, v.SourceDurationMs, v.SpotifyID})
	}
	c.reply, _ = json.Marshal(map[string]any{"protocol": 1, "enabled": true, "revision": c.rev, "additions": rows})
	if old != nil {
		if c.rev < old.rev || c.rev == old.rev && !bytes.Equal(c.reply, old.reply) {
			return nil, bad
		}
		for id, v := range old.assets {
			if c.assets[id] != v {
				return nil, bad
			}
		}
	}
	return c, nil
}
func catalogFile() string { return filepath.Join(store.Dir(), "spotify-catalog-v1.json") }
func (a *App) loadCatalog() {
	if b, e := os.ReadFile(catalogFile()); e == nil {
		if c, e := readCatalog(b, nil); e == nil {
			a.catalog = c
			a.catalogStatus = fmt.Sprintf("Каталог №%d", c.rev)
		}
	}
}
func (a *App) RefreshCatalog() {
	a.mu.Lock()
	if a.catalogBusy || len(spotifyPilotAssets) == 0 {
		a.mu.Unlock()
		return
	}
	old := a.catalog
	a.catalogBusy = true
	a.mu.Unlock()
	a.changed()
	msg := "Не удалось обновить каталог. Сохранена текущая версия."
	defer func() { a.mu.Lock(); a.catalogBusy = false; a.catalogStatus = msg; a.mu.Unlock(); a.changed() }()
	cli := http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	r, e := cli.Get(catalogURL)
	if e != nil {
		return
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return
	}
	b, e := io.ReadAll(io.LimitReader(r.Body, spotifyPilotMaxManifestBytes+1))
	if e != nil {
		return
	}
	c, e := readCatalog(b, old)
	if e != nil {
		return
	}
	if old == nil || old.rev != c.rev {
		tmp, e := os.CreateTemp(store.Dir(), "catalog-*.tmp")
		if e != nil {
			return
		}
		defer os.Remove(tmp.Name())
		_, e = tmp.Write(b)
		if tmp.Close() != nil || e != nil || os.Rename(tmp.Name(), catalogFile()) != nil {
			return
		}
		a.mu.Lock()
		a.catalog = c
		a.mu.Unlock()
	}
	msg = fmt.Sprintf("Каталог №%d · проверен в %s", c.rev, time.Now().Format("15:04"))
}
