package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMigrateLegacy(t *testing.T) {
	tempDataDir(t)
	old := LegacyDir()
	_ = os.MkdirAll(filepath.Join(old, "webview"), 0755)
	_ = os.WriteFile(filepath.Join(old, "state.json"), []byte(`{"settings":{"theme":"dark"}}`), 0644)

	MigrateLegacy()
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("старая папка должна переехать целиком")
	}
	if got := Open().Settings().Theme; got != "dark" {
		t.Fatalf("настройки не переехали: тема %q", got)
	}
	if _, err := os.Stat(filepath.Join(Dir(), "webview")); err != nil {
		t.Fatal("кэш окна не переехал")
	}

	// новая папка уже есть — повторный переезд ничего не трогает
	_ = os.MkdirAll(old, 0755)
	_ = os.WriteFile(filepath.Join(old, "state.json"), []byte(`{"settings":{"theme":"light"}}`), 0644)
	MigrateLegacy()
	if got := Open().Settings().Theme; got != "dark" {
		t.Fatal("переезд не должен затирать уже новую папку")
	}
	// в старой папке ещё есть настройки — не удаляем
	RemoveLegacy()
	if _, err := os.Stat(old); err != nil {
		t.Fatal("папку с настройками удалять нельзя")
	}
	_ = os.Remove(filepath.Join(old, "state.json"))
	_ = os.WriteFile(filepath.Join(old, "ipc.json"), []byte("{}"), 0600)
	RemoveLegacy()
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("папку только с ipc.json и журналом нужно убирать")
	}
}

func TestHistoryMigrationPreservesState(t *testing.T) {
	tempDataDir(t)
	if err := os.MkdirAll(Dir(), 0700); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(Dir(), "state.json")
	legacy := "{\"settings\":{\"theme\":\"dark\",\"spotifyAuto\":true},\"stats\":{\"total\":17,\"failed\":2},\"localCounters\":{\"replacements\":12},\"history\":[{\"trackId\":\"private\",\"title\":\"private\"}],\"future\":{\"keep\":true}}"
	if err := os.WriteFile(p, []byte(legacy), 0600); err != nil {
		t.Fatal(err)
	}
	s := Open()
	if !s.Settings().SpotifyAuto || s.Settings().Theme != "dark" || s.Stats().Total != 17 || s.Stats().Failed != 2 || s.LocalCounters().Replacements != 12 {
		t.Fatal("unrelated state was lost")
	}
	buf, err := os.ReadFile(p)
	if err != nil || strings.Contains(string(buf), "private") || strings.Contains(string(buf), "\"history\"") || !strings.Contains(string(buf), "\"future\"") {
		t.Fatalf("unexpected migrated state: %s (%v)", buf, err)
	}
}
