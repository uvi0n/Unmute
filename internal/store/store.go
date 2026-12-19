// Package store хранит настройки и сводную статистику в %LOCALAPPDATA%\F_ckCensor.
package store

import (
	"crypto/sha256"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

const recentReplacementLimit = 256

type Settings struct {
	LoginPlayers string `json:"loginPlayers"`
	SpotifyAuto  bool   `json:"spotifyAuto"`
	Enabled      bool   `json:"enabled"`
	Autostart    bool   `json:"autostart"`
	RestartYM    bool   `json:"restartYM"`
	AutoUpdate   bool   `json:"autoUpdate"`
	HideToTray   bool   `json:"hideToTray"`
	// Theme — тема окна: system (как в Windows), light или dark
	Theme string `json:"theme"`
	// Animations — анимации в окне программы (по умолчанию включены)
	Animations bool `json:"animations"`
	// UIScale — масштаб интерфейса в процентах поверх масштаба Windows: 100, 125, 150, 175, 200
	UIScale int    `json:"uiScale"`
	YMDir   string `json:"ymDir"`
	// LocalStats требует отдельного согласия, прежний флаг metrics игнорируется.
	LocalStats bool `json:"localStats"`
	// ShowMenuBar — значок в строке меню macOS. Выключен — программа работает в фоне,
	// окно открывается повторным запуском приложения
	ShowMenuBar bool `json:"showMenuBar"`
}

// Zoom — масштаб интерфейса долей (1 = 100%).
func (s Settings) Zoom() float64 {
	if s.UIScale < 100 || s.UIScale > 200 {
		return 1
	}
	return float64(s.UIScale) / 100
}

type Stats struct {
	Total     int    `json:"total"`
	Failed    int    `json:"failed"`
	Today     int    `json:"today"`
	TodayDate string `json:"todayDate"`
}

type data struct {
	Settings    Settings  `json:"settings"`
	Stats       Stats     `json:"stats"`
	LastUpdated time.Time `json:"lastUpdateCheck"`
	Counters    Counters  `json:"localCounters"`
	// Reports — отправленные сообщения о цензуре (см. reports.go)
	Reports []ReportEntry `json:"reports,omitempty"`
}

type Counters struct {
	Replacements uint64 `json:"replacements"`
	Failures     uint64 `json:"failures"`
}

type Store struct {
	mu     sync.Mutex
	path   string
	d      data
	recent map[[32]byte]time.Time // never serialized
}

// Dir — папка данных программы: %LOCALAPPDATA%\F_ckCensor в Windows,
// ~/Library/Application Support/F_ckCensor в macOS (там же её ищет скрипт в клиенте).
func Dir() string { return filepath.Join(baseDir(), "F_ckCensor") }

// LegacyDir — папка данных под старым названием программы (FkCensor).
func LegacyDir() string { return filepath.Join(baseDir(), "FkCensor") }

func baseDir() string {
	if runtime.GOOS == "darwin" {
		home, _ := os.UserHomeDir()
		return filepath.Join(home, "Library", "Application Support")
	}
	return os.Getenv("LOCALAPPDATA")
}

// RemoveLegacy удаляет папку старого названия, если в ней не осталось настроек
// (их уже перенесли): там лишь копия ipc.json и журнал старого патча.
func RemoveLegacy() {
	old := LegacyDir()
	if _, err := os.Stat(filepath.Join(old, "state.json")); err == nil {
		return
	}
	_ = os.RemoveAll(old)
}

// MigrateLegacy переносит данные из папки старого названия в новую: настройки, историю,
// кэш окна. Новая папка уже есть — ничего не делает. Если папку целиком не переименовать
// (файл занят), копирует главное: настройки и историю.
func MigrateLegacy() {
	newDir, oldDir := Dir(), LegacyDir()
	if _, err := os.Stat(newDir); err == nil {
		return
	}
	if _, err := os.Stat(oldDir); err != nil {
		return
	}
	if os.Rename(oldDir, newDir) == nil {
		return
	}
	_ = os.MkdirAll(newDir, 0755)
	for _, name := range []string{"state.json", "original_hash.txt"} {
		if data, err := os.ReadFile(filepath.Join(oldDir, name)); err == nil {
			_ = os.WriteFile(filepath.Join(newDir, name), data, 0644)
		}
	}
}

func Open() *Store {
	s := &Store{path: filepath.Join(Dir(), "state.json")}
	s.d.Settings = Settings{
		Enabled:     true,
		RestartYM:   true,
		AutoUpdate:  true,
		HideToTray:  true,
		Animations:  true,
		UIScale:     100,
		ShowMenuBar: true,
	}
	if raw, err := os.ReadFile(s.path); err == nil {
		if json.Unmarshal(raw, &s.d) == nil {
			removeHistoryField(s.path, raw)
		}
	}
	return s
}

// save пишет файл через временный, чтобы сбой посреди записи не стёр данные.
func (s *Store) save() {
	raw, err := json.MarshalIndent(s.d, "", "  ")
	if err != nil {
		return
	}
	writeState(s.path, raw)
}

// Remove only the obsolete field, preserving unrelated state.
func removeHistoryField(path string, raw []byte) {
	var state map[string]json.RawMessage
	if json.Unmarshal(raw, &state) != nil {
		return
	}
	if _, found := state["history"]; !found {
		return
	}
	delete(state, "history")
	if b, err := json.MarshalIndent(state, "", "  "); err == nil {
		writeState(path, b)
	}
}

func writeState(path string, raw []byte) {
	_ = os.MkdirAll(filepath.Dir(path), 0755)
	tmp := path + ".tmp"
	if os.WriteFile(tmp, raw, 0600) == nil {
		if err := os.Rename(tmp, path); err != nil {
			_ = os.Remove(tmp)
		}
	}
}

// LoginPlayers only affects a Windows sign-in, never a normal launch or an updater restart.
func (s *Store) WindowsStartup(login bool) {
	if _, err := os.Stat(s.path); os.IsNotExist(err) {
		s.UpdateSettings(func(cfg *Settings) { cfg.Autostart = true })
	}
	cfg := s.Settings()
	if !login || !cfg.Autostart {
		return
	}
	var ym, sp bool
	switch cfg.LoginPlayers {
	case "both":
		ym, sp = true, true
	case "spotify":
		sp = true
	case "yandex":
		ym = true
	case "off":
	default:
		return
	}
	if cfg.Enabled != ym || cfg.SpotifyAuto != sp {
		s.UpdateSettings(func(c *Settings) { c.Enabled = ym; c.SpotifyAuto = sp })
	}
}

func (s *Store) Settings() Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.d.Settings
}

func (s *Store) UpdateSettings(f func(*Settings)) Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	f(&s.d.Settings)
	s.save()
	return s.d.Settings
}

func (s *Store) rollDay(now time.Time) {
	if day := now.Format("2006-01-02"); s.d.Stats.TodayDate != day {
		s.d.Stats.TodayDate = day
		s.d.Stats.Today = 0
	}
}

func (s *Store) Stats() Stats {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rollDay(time.Now())
	return s.d.Stats
}

// CountReplacement updates aggregate counters only. Duplicate suppression
// uses bounded, ephemeral hashes that are never written to disk.
func (s *Store) CountReplacement(trackID string, failed bool, now time.Time, window time.Duration) {
	if trackID == "" {
		return
	}
	id := sha256.Sum256([]byte(trackID))
	s.mu.Lock()
	defer s.mu.Unlock()
	if age := now.Sub(s.recent[id]); age >= 0 && age < window {
		return
	}
	if s.recent == nil {
		s.recent = make(map[[32]byte]time.Time)
	}
	for key, prev := range s.recent {
		if now.Sub(prev) >= window {
			delete(s.recent, key)
		}
	}
	if len(s.recent) >= recentReplacementLimit {
		for key := range s.recent {
			delete(s.recent, key)
			break
		}
	}
	s.recent[id] = now
	s.rollDay(now)
	if failed {
		s.d.Stats.Failed++
		if s.d.Settings.LocalStats {
			s.d.Counters.Failures++
		}
	} else {
		s.d.Stats.Total++
		s.d.Stats.Today++
		if s.d.Settings.LocalStats {
			s.d.Counters.Replacements++
		}
	}
	s.save()
}

func (s *Store) LastUpdateCheck() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.d.LastUpdated
}

func (s *Store) SetLastUpdateCheck(t time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.LastUpdated = t
	s.save()
}

func (s *Store) LocalCounters() Counters {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.d.Counters
}
