package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestObserverAndOfflineDefaults(t *testing.T) {
	js, err := observerBlock()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(js, "fetch(") || !strings.Contains(page, "connect-src 'none'") {
		t.Fatal("offline contract not met")
	}
	out := filepath.Join(t.TempDir(), "receipt.json")
	if got := smoke(out, js); got != 0 {
		t.Fatalf("smoke exit code %d", got)
	}
	raw, err := os.ReadFile(out)
	if err != nil || !strings.Contains(string(raw), "\"nativeClientStarted\":false") {
		t.Fatalf("unexpected receipt: %q, %v", raw, err)
	}
}
