package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoginRepair(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "Spotify")
	ui := filepath.Join(root, "Apps", "xpui")
	js := filepath.Join(ui, "extensions", extFile)
	write := func(path string, data []byte) {
		if e := os.MkdirAll(filepath.Dir(path), 0700); e != nil {
			t.Fatal(e)
		}
		if e := os.WriteFile(path, data, 0600); e != nil {
			t.Fatal(e)
		}
	}
	if !spotifyNeedsRepair(base) {
		t.Fatal("missing client")
	}
	write(filepath.Join(root, "Spotify.exe"), []byte("client"))
	t.Setenv("APPDATA", base)
	write(filepath.Join(ui, "index.html"), []byte("extensions/unmute-spotify-262.js"))
	if !spotifyLegacyActive() {
		t.Fatal("old extension was not detected")
	}
	write(filepath.Join(ui, "index.html"), []byte("extensions/"+extFile))
	if spotifyLegacyActive() {
		t.Fatal("new extension was not recognized")
	}
	write(js, []byte("old"))
	if !spotifyNeedsRepair(base) {
		t.Fatal("outdated extension")
	}
	write(js, extensionJS)
	if spotifyNeedsRepair(base) {
		t.Fatal("healthy offline client")
	}
	write(filepath.Join(ui, "index.html"), []byte("stock"))
	if !spotifyNeedsRepair(base) {
		t.Fatal("missing extension reference")
	}
}
