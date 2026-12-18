package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

// Called only after byte count and the pinned Git object have been verified.
func spotifyNormalizedAudio(ctx context.Context, raw []byte) ([]byte, error) {
	if spotifyPilotMP3(raw) {
		return raw, nil
	}
	if runtime.GOOS != "windows" || len(raw) < 1024 || !bytes.Equal(raw[4:8], []byte("ftyp")) {
		return nil, fmt.Errorf("unknown audio format")
	}
	root := os.Getenv("LOCALAPPDATA")
	if !filepath.IsAbs(root) {
		return nil, fmt.Errorf("no local profile")
	}
	exe := filepath.Join(root, "Microsoft", "WinGet", "Links", "ffmpeg.exe")
	f, err := os.Open(exe)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	h := sha256.New()
	if _, err = io.Copy(h, f); err != nil || fmt.Sprintf("%x", h.Sum(nil)) != "589e50b766d251afdf181dd664d40bd94407e200b019989fd7468c7d118a28d0" {
		return nil, fmt.Errorf("unverified converter")
	}
	dir, err := os.MkdirTemp("", "unmute-audio-")
	if err != nil {
		return nil, err
	}
	defer os.Remove(dir)
	src := filepath.Join(dir, "input.m4a")
	defer os.Remove(src)
	if err = os.WriteFile(src, raw, 0600); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 18*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-c:a", "aac", "-i", src, "-map", "0:a:0", "-map_metadata", "-1", "-vn", "-t", "1200", "-c:a", "libmp3lame", "-compression_level", "2", "-b:a", "224k", "-write_xing", "0", "-f", "mp3", "pipe:1")
	cmd.Dir = dir
	hideConverter(cmd)
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		return nil, err
	}
	data, err := io.ReadAll(io.LimitReader(pipe, spotifyAudioLimit+1))
	if err != nil || len(data) > spotifyAudioLimit {
		cancel()
	}
	if e := cmd.Wait(); e != nil || err != nil || len(data) > spotifyAudioLimit || !spotifyPilotMP3(data) {
		return nil, fmt.Errorf("conversion failed")
	}
	return data, nil
}
