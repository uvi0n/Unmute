package app

import (
	"os"
	"path/filepath"
	"runtime"
)

func spotifyFound() bool {
	if runtime.GOOS != "windows" {
		return false
	}
	for _, dir := range []string{os.Getenv("APPDATA"), os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)")} {
		if !filepath.IsAbs(dir) {
			continue
		}
		info, err := os.Lstat(filepath.Join(dir, "Spotify", "Spotify.exe"))
		if err == nil && info.Mode().IsRegular() && info.Size() > 0 {
			return true
		}
	}
	return false
}
