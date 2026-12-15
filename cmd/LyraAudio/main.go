package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	_ "embed"
	"github.com/jchv/go-webview2"
)

const version = "0.1.0-preview.1"

//go:embed observer.js
var observer string

//go:embed preview.html
var page string

func observerBlock() (string, error) {
	if !strings.Contains(observer, "function scheduleMenus()") || !strings.Contains(observer, "new MutationObserver") ||
		strings.Count(page, "/* EMBEDDED_OBSERVER */") != 1 {
		return "", fmt.Errorf("verified renderer observer missing")
	}
	return observer, nil
}

func report(path string, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, 10), 0600)
}

func smoke(result string, js string) int {
	got := fmt.Sprintf("%x", sha256.Sum256([]byte(js)))
	if len(js) < 800 || !strings.Contains(js, "requestAnimationFrame(run)") || !strings.Contains(js, "new MutationObserver") {
		return 2
	}
	if report(result, map[string]any{"status": "PASS", "version": version, "embeddedAssetSha256": got, "nativeClientStarted": false, "telemetryEnabled": false, "updateFeed": false}) != nil {
		return 3
	}
	return 0
}

func runFixture(js string, result string) int {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	local, err := os.UserCacheDir()
	if err != nil {
		return 3
	}
	path := filepath.Join(local, "LyraAudio", "preview", "webview")
	if result != "" {
		path = filepath.Join(filepath.Dir(result), "webview-smoke")
	}
	_ = os.Setenv("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "FF11182A")
	wv := webview2.NewWithOptions(webview2.WebViewOptions{
		DataPath: path, AutoFocus: result == "",
		WindowOptions: webview2.WindowOptions{Title: "Lyra Audio · стенд производительности", Width: 900, Height: 650, Center: true},
	})
	if wv == nil {
		return 4
	}

	done := make(chan fixtureResult, 1)
	if result != "" {
		if err := wv.Bind("lyraSmoke", func(v fixtureResult) {
			select {
			case done <- v:
			default:
			}
		}); err != nil {
			return 5
		}
		go func() {
			select {
			case v := <-done:
				_ = report(result, v)
			case <-time.After(22 * time.Second):
				_ = report(result, map[string]any{"status": "TIMEOUT"})
			}
			wv.Dispatch(wv.Destroy)
		}()
	}
	wv.SetHtml(strings.Replace(page, "/* EMBEDDED_OBSERVER */", js, 1))
	wv.Run()
	return 0
}

type fixtureResult struct {
	Status  string `json:"status"`
	Batches int    `json:"batches"`
	Before  int    `json:"before"`
	After   int    `json:"after"`
	Frames  int    `json:"frames"`
}

func main() {
	js, err := observerBlock()
	if err != nil {
		os.Exit(1)
	}
	if len(os.Args) == 3 && os.Args[1] == "--verify-observer" {
		os.Exit(smoke(os.Args[2], js))
	}
	if len(os.Args) == 3 && os.Args[1] == "--smoke-ui" {
		os.Exit(runFixture(js, os.Args[2]))
	}
	if len(os.Args) > 1 {
		os.Exit(6)
	}
	os.Exit(runFixture(js, ""))
}
