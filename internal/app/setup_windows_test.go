package app

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestExtensionOptions(t *testing.T) {
	if _, e := extensionArgs("spotify_path = D:\\Other", "C:\\Spotify", false); e == nil {
		t.Fatal("foreign path")
	}
	args, e := extensionArgs("extensions = foreign.js|unmute-spotify-052.js|other.js", "C:\\Spotify", false)
	if e != nil || strings.Join(args, " ") != "-n config extensions unmute-spotify-052.js- extensions "+extFile {
		t.Fatal(args)
	}
	if unpackCLI([]byte("not trusted"), t.TempDir()) == nil {
		t.Fatal("digest")
	}
}
func TestClientCopy(t *testing.T) {
	src := os.Getenv("UM_TEST_STOCK_APPS")
	if src == "" {
		t.Skip("requires a stock local copy, no client login")
	}
	root := t.TempDir()
	base := filepath.Join(root, "Roaming")
	dir := filepath.Join(base, "Spotify")
	t.Setenv("APPDATA", base)
	t.Setenv("LOCALAPPDATA", filepath.Join(root, "Local"))
	t.Setenv("SPICETIFY_CONFIG", filepath.Join(base, "spicetify"))
	t.Setenv("USERPROFILE", root)
	if e := os.MkdirAll(filepath.Join(dir, "Apps"), 0700); e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"xpui.spa", "login.spa"} {
		b, e := os.ReadFile(filepath.Join(src, name))
		if e != nil {
			t.Fatal(e)
		}
		if e = os.WriteFile(filepath.Join(dir, "Apps", name), b, 0600); e != nil {
			t.Fatal(e)
		}
	}
	os.WriteFile(filepath.Join(dir, "prefs"), []byte("app.last-launched-version=\"1.3.14.3042.gfdd7fef95d9f\"\n"), 0600)
	os.WriteFile(filepath.Join(dir, "Spotify.exe"), []byte("fixture"), 0600)
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Second)
	defer cancel()
	exe, e := cliInstall(ctx)
	if e != nil {
		t.Fatal(e)
	}
	for _, remove := range []bool{false, false, true} {
		if e = configureSpotify(ctx, exe, base, remove, false, nil); e != nil {
			t.Fatal(remove, e)
		}
		t.Log("remove", remove)
	}
}
