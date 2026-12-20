package app

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/uvi0n/Unmute/internal/ym"
)

//go:embed unmute-spotify.js
var extensionJS []byte

const extFile = "unmute-spotify-264.js"

// Check the active entry rather than leftover files in the Spicetify profile.
func spotifyLegacyActive() bool {
	base := os.Getenv("APPDATA")
	if !filepath.IsAbs(base) {
		return false
	}
	html, e := os.ReadFile(filepath.Join(base, "Spotify", "Apps", "xpui", "index.html"))
	return e == nil && bytes.Contains(html, []byte("extensions/unmute-spotify-")) && !bytes.Contains(html, []byte("extensions/"+extFile))
}

const cliURL = "https://github.com/spicetify/cli/releases/download/v2.46.7/spicetify-2.46.7-windows-x64.zip"
const zipSHA = "c5a723d31eae529ba13f6922a7a027124238c7f3da7edd182a73eab03c447e9e"
const cliSHA = "de7db28c1dc2fd7d4c0ecdfd8f2eaa5809d677c86628c7ae290d3c11af000cf6"

func digestOf(b []byte) string { return fmt.Sprintf("%x", sha256.Sum256(b)) }
func unpackCLI(raw []byte, dir string) error {
	if digestOf(raw) != zipSHA {
		return fmt.Errorf("контрольная сумма Spicetify не совпала")
	}
	z, e := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if e != nil {
		return e
	}
	for _, f := range z.File {
		if f.FileInfo().IsDir() {
			continue
		}
		name := filepath.FromSlash(f.Name)
		if !filepath.IsLocal(name) || !f.Mode().IsRegular() || f.UncompressedSize64 > 64<<20 {
			return fmt.Errorf("неверный архив")
		}
		dst := filepath.Join(dir, name)
		if e = os.MkdirAll(filepath.Dir(dst), 0700); e != nil {
			return e
		}
		input, e := f.Open()
		if e != nil {
			return e
		}
		b, e := io.ReadAll(input)
		input.Close()
		if e != nil {
			return e
		}
		if e = os.WriteFile(dst, b, 0600); e != nil {
			return e
		}
	}
	return nil
}
func cliInstall(ctx context.Context) (string, error) {
	root := filepath.Join(os.Getenv("LOCALAPPDATA"), "Unmute", "Tools")
	if !filepath.IsAbs(root) {
		return "", fmt.Errorf("папка профиля недоступна")
	}
	if e := os.MkdirAll(root, 0700); e != nil {
		return "", e
	}
	dir := filepath.Join(root, "spicetify-2.46.7")
	exe := filepath.Join(dir, "spicetify.exe")
	if b, e := os.ReadFile(exe); e == nil && digestOf(b) == cliSHA {
		return exe, nil
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", cliURL, nil)
	resp, e := releaseClient.Do(req)
	if e != nil || resp.StatusCode != 200 {
		if resp != nil {
			resp.Body.Close()
		}
		return "", fmt.Errorf("не удалось скачать Spicetify с GitHub")
	}
	defer resp.Body.Close()
	raw, e := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if e != nil {
		return "", e
	}
	tmp, e := os.MkdirTemp(root, "setup-")
	if e != nil {
		return "", e
	}
	defer os.RemoveAll(tmp)
	if e = unpackCLI(raw, tmp); e != nil {
		return "", e
	}
	backup := ""
	if info, err := os.Lstat(dir); err == nil {
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return "", fmt.Errorf("проверьте папку Spicetify")
		}
		backup = tmp + "-previous"
		if e = os.Rename(dir, backup); e != nil {
			return "", fmt.Errorf("закройте Spicetify и повторите восстановление")
		}
	} else if !os.IsNotExist(err) {
		return "", err
	}
	if e = os.Rename(tmp, dir); e != nil {
		if backup != "" {
			if err := os.Rename(backup, dir); err != nil {
				return "", fmt.Errorf("резервная копия Spicetify сохранена в %s", backup)
			}
		}
		return "", fmt.Errorf("не удалось установить Spicetify. Проверьте папку %s", dir)
	}
	b, e := os.ReadFile(exe)
	if e != nil || digestOf(b) != cliSHA {
		return "", fmt.Errorf("Spicetify не прошёл проверку")
	}
	return exe, nil
}
func runHelper(ctx context.Context, path string, args ...string) (string, error) {
	if !filepath.IsAbs(path) {
		return "", fmt.Errorf("неверный путь")
	}
	c := exec.CommandContext(ctx, path, args...)
	c.Dir = filepath.Dir(path)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, e := c.CombinedOutput()
	return string(out), e
}
func playerInstall(ctx context.Context, id string) error {
	if id != "Yandex.Music" && id != "Spotify.Spotify" {
		return fmt.Errorf("неизвестный клиент")
	}
	path := filepath.Join(os.Getenv("LOCALAPPDATA"), "Microsoft", "WindowsApps", "winget.exe")
	if _, e := os.Stat(path); e != nil {
		return fmt.Errorf("нужен WinGet. Обновите «Установщик приложений» в Microsoft Store")
	}
	_, e := runHelper(ctx, path, "install", "--exact", "--id", id, "--source", "winget", "--silent", "--disable-interactivity", "--accept-source-agreements")
	if e != nil {
		return fmt.Errorf("WinGet не завершил установку %s. Проверьте подключение и повторите", id)
	}
	return nil
}
func (a *App) SetupYM() {
	a.run("устанавливаем Яндекс Музыку…", func() error {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Minute)
		defer cancel()
		if _, e := ym.FindDir(); e != nil {
			if e = playerInstall(ctx, "Yandex.Music"); e != nil {
				return e
			}
		}
		a.RefreshPatch()
		if a.PatchState() == PatchOK {
			return nil
		}
		return a.installYM()
	})
}

var extPattern = regexp.MustCompile(`^unmute-spotify-[0-9]{2,6}\.js$`)

func extensionArgs(conf, root string, remove bool) ([]string, error) {
	args := []string{"-n", "config"}
	for _, line := range strings.Split(conf, "\n") {
		k, v, found := strings.Cut(line, "=")
		if !found {
			continue
		}
		v = strings.TrimSpace(v)
		switch strings.TrimSpace(k) {
		case "spotify_path":
			if v != "" && !strings.EqualFold(filepath.Clean(v), root) {
				return nil, fmt.Errorf("Spicetify настроен на другой клиент")
			}
		case "extensions":
			for _, name := range strings.Split(v, "|") {
				name = strings.TrimSpace(name)
				if extPattern.MatchString(name) {
					args = append(args, "extensions", name+"-")
				}
			}
		}
	}
	if !remove {
		args = append(args, "extensions", extFile)
	}
	return args, nil
}
func (a *App) SetupSpotify(remove bool) {
	label := "подключаем Spotify…"
	if remove {
		label = "отключаем расширение…"
	}
	a.run(label, func() error {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Minute)
		defer cancel()
		base := os.Getenv("APPDATA")
		if !filepath.IsAbs(base) {
			return fmt.Errorf("не найдена папка профиля")
		}
		root := filepath.Join(base, "Spotify")
		client := filepath.Join(root, "Spotify.exe")
		if _, e := os.Lstat(client); os.IsNotExist(e) && !remove {
			if spotifyFound() {
				return fmt.Errorf("нужен клиент Spotify Desktop в AppData")
			}
			if e = playerInstall(ctx, "Spotify.Spotify"); e != nil {
				return e
			}
		}
		if f, e := os.Lstat(client); e != nil || !f.Mode().IsRegular() {
			return fmt.Errorf("не найден Spotify Desktop для Windows")
		}
		if _, e := os.Stat(filepath.Join(root, "prefs")); e != nil {
			if !remove {
				cmd := exec.Command(client)
				cmd.Dir = root
				_ = cmd.Start()
			}
			for i := 0; i < 45; i++ {
				if _, e = os.Stat(filepath.Join(root, "prefs")); e == nil {
					break
				}
				time.Sleep(time.Second)
			}
			if e != nil {
				return fmt.Errorf("войдите в Spotify и нажмите «Подключить» ещё раз")
			}
		}
		exe, e := cliInstall(ctx)
		if e != nil {
			return e
		}
		return configureSpotify(ctx, exe, base, remove, true, a)
	})
}
func configureSpotify(ctx context.Context, exe, base string, remove, restart bool, a *App) error {
	root := filepath.Join(base, "Spotify")
	confRoot := filepath.Join(base, "spicetify")
	cfg := filepath.Join(confRoot, "config-xpui.ini")
	run := func(args ...string) error {
		_, e := runHelper(ctx, exe, args...)
		if e != nil {
			return fmt.Errorf("Spicetify не завершил %s. Проверьте версию Spotify", args[len(args)-1])
		}
		return nil
	}
	path, e := runHelper(ctx, exe, "-c")
	if e != nil || !strings.EqualFold(strings.TrimSpace(path), cfg) {
		return fmt.Errorf("нестандартный профиль Spicetify. Настройки не изменены")
	}
	if _, e = os.Stat(cfg); os.IsNotExist(e) {
		if e = run("-n", "config", "spotify_path", root, "prefs_path", filepath.Join(root, "prefs")); e != nil {
			return e
		}
	}
	original, e := os.ReadFile(cfg)
	if e != nil {
		return e
	}
	args, e := extensionArgs(string(original), root, remove)
	if e != nil {
		return e
	}
	if len(args) == 2 {
		return nil
	}
	ext := filepath.Join(confRoot, "Extensions", extFile)
	if !remove {
		if e = os.MkdirAll(filepath.Dir(ext), 0700); e != nil {
			return e
		}
		if b, err := os.ReadFile(ext); err == nil && !bytes.Equal(b, extensionJS) {
			return fmt.Errorf("имя расширения уже занято")
		}
		if e = os.WriteFile(ext, extensionJS, 0600); e != nil {
			return e
		}
	}
	if e = os.WriteFile(cfg+".unmute-backup", original, 0600); e != nil {
		return e
	}
	apps := filepath.Join(root, "Apps")
	_, spa := os.Stat(filepath.Join(apps, "xpui.spa"))
	rollback := func() error {
		if err := os.WriteFile(cfg, original, 0600); err != nil {
			return err
		}
		if spa == nil {
			return run("-n", "restore")
		}
		return run("-n", "apply")
	}
	if e = run(args...); e != nil {
		_ = os.WriteFile(cfg, original, 0600)
		return e
	}
	if spa == nil {
		e = run("-n", "backup", "apply")
	} else {
		e = run("-n", "apply")
	}
	html, err := os.ReadFile(filepath.Join(apps, "xpui", "index.html"))
	b, be := os.ReadFile(filepath.Join(apps, "xpui", "extensions", extFile))
	if e != nil || err != nil || bytes.Contains(html, []byte("extensions/"+extFile)) == remove || (!remove && (be != nil || !bytes.Equal(b, extensionJS))) {
		if rollback() != nil {
			return fmt.Errorf("сбой подключения и отката Spicetify. Резервная копия настроек сохранена")
		}
		return fmt.Errorf("Spotify не принял расширение. Предыдущая конфигурация восстановлена")
	}
	if a != nil {
		if e = a.SetSetting("spotifyAuto", !remove); e != nil {
			return e
		}
	}
	if restart {
		return run("restart")
	}
	return nil
}

// Check installed files, not a heartbeat. Spotify can be closed at login.
func spotifyNeedsRepair(base string) bool {
	if !filepath.IsAbs(base) {
		return true
	}
	root := filepath.Join(base, "Spotify")
	if i, e := os.Stat(filepath.Join(root, "Spotify.exe")); e != nil || !i.Mode().IsRegular() || i.Size() == 0 {
		return true
	}
	ui := filepath.Join(root, "Apps", "xpui")
	html, e := os.ReadFile(filepath.Join(ui, "index.html"))
	if e != nil || !bytes.Contains(html, []byte("extensions/"+extFile)) {
		return true
	}
	js, e := os.ReadFile(filepath.Join(ui, "extensions", extFile))
	return e != nil || !bytes.Equal(js, extensionJS)
}
func (a *App) StartupRepairNeeded() bool {
	cfg := a.Settings()
	return cfg.Enabled && PatchProblem(a.PatchState()) || cfg.SpotifyAuto && spotifyNeedsRepair(os.Getenv("APPDATA"))
}
