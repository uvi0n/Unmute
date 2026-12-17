//go:build windows

package app

import (
	"golang.org/x/sys/windows"
	"path/filepath"
)

func spotifyMusicDir() (string, error) {
	dir, err := windows.KnownFolderPath(windows.FOLDERID_Music, 0)
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Unmute"), nil
}

func spotifyPublishFile(from, to string) error {
	src, err := windows.UTF16PtrFromString(from)
	if err != nil {
		return err
	}
	dst, err := windows.UTF16PtrFromString(to)
	if err != nil {
		return err
	}
	return windows.MoveFile(src, dst)
}
