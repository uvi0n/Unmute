//go:build !windows

package app

import "os"

func spotifyOpenOwned(string, bool) (*os.File, spotifyFileIdentity, error) {
	return nil, spotifyFileIdentity{}, os.ErrPermission
}
func spotifyRemoveOwned(string, spotifyFileIdentity, [32]byte) bool { return false }
