//go:build windows

package app

import (
	"crypto/sha256"
	"io"
	"os"
	"strings"

	"golang.org/x/sys/windows"
)

func spotifyOpenedPath(s string) string {
	if strings.HasPrefix(s, "\\\\?\\UNC\\") {
		return "\\\\" + s[len("\\\\?\\UNC\\"):]
	}
	return strings.TrimPrefix(s, "\\\\?\\")
}

func spotifyOpenOwned(path string, allowDelete bool) (*os.File, spotifyFileIdentity, error) {
	var identity spotifyFileIdentity
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, identity, err
	}
	access := uint32(windows.FILE_READ_DATA | windows.FILE_READ_ATTRIBUTES)
	if allowDelete {
		access |= windows.DELETE
	}
	// Do not share writes/deletes while verifying and disposing a file.
	h, err := windows.CreateFile(p, access, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, identity, err
	}
	fail := func() (*os.File, spotifyFileIdentity, error) {
		_ = windows.CloseHandle(h)
		return nil, identity, os.ErrPermission
	}
	var data windows.ByHandleFileInformation
	if windows.GetFileInformationByHandle(h, &data) != nil ||
		data.FileAttributes&(windows.FILE_ATTRIBUTE_REPARSE_POINT|windows.FILE_ATTRIBUTE_DIRECTORY) != 0 ||
		data.NumberOfLinks != 1 {
		return fail()
	}
	var canonical [32768]uint16
	n, err := windows.GetFinalPathNameByHandle(h, &canonical[0], uint32(len(canonical)), 0)
	if err != nil || n == 0 || n >= uint32(len(canonical)) || !strings.EqualFold(spotifyOpenedPath(windows.UTF16ToString(canonical[:n])), path) {
		return fail()
	}
	identity = spotifyFileIdentity{
		Volume:  data.VolumeSerialNumber,
		Index:   uint64(data.FileIndexHigh)<<32 | uint64(data.FileIndexLow),
		Created: uint64(data.CreationTime.HighDateTime)<<32 | uint64(data.CreationTime.LowDateTime),
		Size:    uint64(data.FileSizeHigh)<<32 | uint64(data.FileSizeLow),
	}
	f := os.NewFile(uintptr(h), path)
	if f == nil {
		return fail()
	}
	return f, identity, nil
}
func spotifyRemoveOwned(path string, expected spotifyFileIdentity, digest [32]byte) bool {
	f, i, err := spotifyOpenOwned(path, true)
	if err != nil {
		return false
	}
	defer f.Close()
	if i != expected || i.Size == 0 || i.Size > spotifyAudioLimit+4096 {
		return false
	}
	h := sha256.New()
	size, err := io.Copy(h, io.LimitReader(f, int64(i.Size)+1))
	if err != nil || uint64(size) != i.Size || string(h.Sum(nil)) != string(digest[:]) {
		return false
	}
	// Dispose this exact handle, without reopening the path after verification.
	deleteFile := byte(1)
	return windows.SetFileInformationByHandle(windows.Handle(f.Fd()), windows.FileDispositionInfo, &deleteFile, 1) == nil
}
