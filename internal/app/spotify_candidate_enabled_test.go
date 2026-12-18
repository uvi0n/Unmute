//go:build spotify_catalog_pilot

package app

import "testing"

func TestSpotifyPilotEmbeddedManifestActiveOnlyInTaggedBuild(t *testing.T) {
	if len(spotifyPilotAssets) != 2144 {
		_, err := parseSpotifyPilotManifest(spotifyPilotManifestBytes)
		t.Fatalf("developer pilot manifest failed: loaded=%d parser=%v", len(spotifyPilotAssets), err)
	}
}
