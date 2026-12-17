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
const spotifyPilotManifestSHA256 = "a5497cbe425556e3c5aca997fb03047cee49c59e98482a9b47dd9e398cd68398"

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
