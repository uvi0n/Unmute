//go:build !windows

package app

import (
	"os"
	"path/filepath"
)

func spotifyMusicDir() (string, error) {
	dir, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Music", "Unmute"), nil
}

func spotifyPublishFile(from, to string) error { return os.Link(from, to) }
