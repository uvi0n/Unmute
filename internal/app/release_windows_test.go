//go:build windows

package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestClosedRepository(t *testing.T) {
	for _, code := range []int{401, 403, 404} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(code) }))
		a, path, _ := testApp(t, srv.URL+"/release")
		a.checkUpdate(false)
		check := func() {
			u := a.Snapshot().Update
			if !strings.Contains(u.Message, "недоступен") || u.Newer || u.URL != "" {
				t.Fatalf("%d: %+v", code, u)
			}
		}
		check()
		a.runUpdate(context.Background(), time.Second, false)
		check()
		if data, _ := os.ReadFile(path); string(data) != "old" {
			t.Fatal("changed")
		}
		srv.Close()
	}
}

func TestReleaseFilter(t *testing.T) {
	srv := fakeGitHub(t, "v2.4.1", []byte("body"), sha([]byte("body")), false)
	testApp(t, srv.URL+"/release")
	good, _, e := fetchRelease(context.Background())
	if e != nil {
		t.Fatal(e)
	}
	data, _ := json.Marshal(good)
	for label, mutate := range map[string]func(*release){
		"draft":      func(r *release) { r.Draft = true },
		"prerelease": func(r *release) { r.Prerelease = true },
		"offline":    func(r *release) { r.Name = "Lyra Audio Offline Preview" },
		"previewTag": func(r *release) {
			r.TagName = "v9.0.0-preview.1"
			r.HTMLURL = RepoURL + "/releases/tag/" + r.TagName
			r.Assets[0].URL = RepoURL + "/releases/download/" + r.TagName + "/Unmute.exe"
		},
		"missingDigest":   func(r *release) { r.Assets[0].Digest = "" },
		"wrongDigestType": func(r *release) { r.Assets[0].Digest = "sha1:0000" },
		"source":          func(r *release) { r.Assets[0].Name = "Source code.zip" },
		"noAssets":        func(r *release) { r.Assets = nil },
		"legacy":          func(r *release) { r.Assets[0].Name = "F_ckCensor.exe" },
		"renamed":         func(r *release) { r.Assets[0].Name = "LyraAudio.exe" },
		"ambiguous":       func(r *release) { r.Assets = append(r.Assets, r.Assets[0]) },
		"foreign": func(r *release) {
			r.Assets[0].URL = "https://github.com/other/repo/releases/download/v2.4.1/Unmute.exe"
		},
		"html": func(r *release) { r.HTMLURL = "https://example.invalid" },
		"size": func(r *release) { r.Assets[0].Size = 0 },
	} {
		t.Run(label, func(t *testing.T) {
			var r release
			if err := json.Unmarshal(data, &r); err != nil {
				t.Fatal(err)
			}
			mutate(&r)
			if validateRelease(r) == nil {
				t.Fatal("accepted")
			}
		})
	}
	for _, s := range []string{"https://example.invalid/", "http://release-assets.githubusercontent.com/file", "https://release-assets.githubusercontent.com.evil.invalid/"} {
		from, _ := http.NewRequest("GET", good.Assets[0].URL, nil)
		to, _ := http.NewRequest("GET", s, nil)
		if releaseClient.CheckRedirect(to, []*http.Request{from}) == nil {
			t.Fatal(s)
		}
	}
}

func TestNoDowngrade(t *testing.T) {
	srv := fakeGitHub(t, "v2.4.0", []byte("older"), sha([]byte("older")), false)
	a, path, ch := testApp(t, srv.URL+"/release")
	a.Version = "v2.4.1"
	a.runUpdate(context.Background(), time.Second, false)
	if d, _ := os.ReadFile(path); string(d) != "old" || len(ch) > 0 || a.Snapshot().Update.Newer {
		t.Fatal("downgrade")
	}
}

// UNMUTE_OLD_EXE and UNMUTE_NEW_EXE are read-only input fixtures. Nothing is launched.
func TestCandidateFiles(t *testing.T) {
	old, newer := os.Getenv("UNMUTE_OLD_EXE"), os.Getenv("UNMUTE_NEW_EXE")
	if old == "" || newer == "" {
		t.Skip("requires v2.4.0 and v2.4.1 fixtures")
	}
	prev, err := os.ReadFile(old)
	if err != nil {
		t.Fatal(err)
	}
	next, err := os.ReadFile(newer)
	if err != nil {
		t.Fatal(err)
	}
	if sha(prev) != "sha256:6fbbca2ff9a11b59ae96f339244277ca4f8064967d66235a15ad22fba81ee16d" {
		t.Fatal("wrong v2.4.0")
	}
	if verifyWindowsArtifact(old, "v2.4.1") == nil || verifyWindowsArtifact(newer, "v2.4.2") == nil {
		t.Fatal("wrong identity")
	}
	for _, mode := range []string{"swap", "rollback", "badHash", "renamedSource", "renamedOld"} {
		t.Run(mode, func(t *testing.T) {
			payload := next
			if mode == "renamedSource" {
				payload = []byte("PK source archive")
			}
			if mode == "renamedOld" {
				payload = prev
			}
			digest := sha(payload)
			if mode == "badHash" {
				digest = sha(prev)
			}
			srv := fakeGitHub(t, "v2.4.1", payload, digest, false)
			a, path, _ := testApp(t, srv.URL+"/release")
			verifyArtifact = verifyWindowsArtifact
			a.Version = "v2.4.0"
			if err := os.WriteFile(path, prev, 0600); err != nil {
				t.Fatal(err)
			}
			match := func(p string, b []byte) {
				d, e := os.ReadFile(p)
				if e != nil || sha(d) != sha(b) {
					t.Fatalf("unexpected file %s %v", p, e)
				}
			}
			called := false
			a.OnRestart = func(p string) error {
				called = true
				match(p, next)
				match(p+"~", prev)
				if mode == "rollback" {
					return errors.New("simulated launch failure")
				}
				return nil
			}
			a.runUpdate(context.Background(), 5*time.Second, false)
			if called != (mode == "swap" || mode == "rollback") {
				t.Fatal(a.Snapshot().Update.Message)
			}
			if mode == "swap" {
				match(path, next)
			} else {
				match(path, prev)
			}
			if _, err := os.Stat(path + ".new"); !os.IsNotExist(err) {
				t.Fatal("stale download")
			}
			if mode == "badHash" && !strings.Contains(a.Snapshot().Update.Message, "контрольная сумма") {
				t.Fatal(a.Snapshot().Update.Message)
			}
		})
	}
}
