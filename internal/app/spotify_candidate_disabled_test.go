//go:build !spotify_catalog_pilot

package app

import "testing"

func TestSpotifyPilotOrdinaryBuildIsInert(t *testing.T) {
	if spotifyPilotAssets != nil {
		t.Fatal("ordinary build enabled candidates")
	}
}
