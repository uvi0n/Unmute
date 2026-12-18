//go:build spotify_catalog_pilot

package app

import (
	"crypto/sha256"
	_ "embed"
	"fmt"
)

//go:embed spotify_candidate_manifest.json
var spotifyPilotManifestBytes []byte

// The compact artifact is intentionally inert unless this developer-only tag is supplied.
const spotifyPilotManifestSHA256 = "a724ddba0dc0d0f514ea8d260ea148d677a815a358dc0298bf4acaa0a000059f"

var spotifyPilotAssets = func() map[string]spotifyPilotEntry {
	if fmt.Sprintf("%x", sha256.Sum256(spotifyPilotManifestBytes)) != spotifyPilotManifestSHA256 {
		return nil
	}
	out, err := parseSpotifyPilotManifest(spotifyPilotManifestBytes)
	if err != nil {
		return nil
	}
	return out
}()
