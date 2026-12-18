package app

import (
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

// Metadata-only routes never authorize arbitrary URLs or substitute for pinned editions.
//
//go:embed spotify_metadata.json
var matchBytes []byte

type matchedRow struct {
	ID, Bucket, Commit, OID string
	MS, LocalMS             int
	Size                    int64
	Labels                  []string
}

var metadataRoutes = func() map[string]matchedRow {
	if fmt.Sprintf("%x", sha256.Sum256(matchBytes)) != "d92b9c894fc56fce9c3d948038dfe474c8250a9930774447f741b902713f96f7" {
		return nil
	}
	var list []matchedRow
	if json.Unmarshal(matchBytes, &list) != nil {
		return nil
	}
	m := map[string]matchedRow{}
	for _, r := range list {
		if !spotifyBucket.MatchString(r.Bucket) || !cacheID.MatchString(r.ID) || !spotifyGitOID.MatchString(r.Commit) || !spotifyGitOID.MatchString(r.OID) || r.Size < 1024 || r.Size > spotifyAudioLimit || r.MS <= 0 || len(r.Labels) < 2 || m[r.ID].ID != "" {
			return nil
		}
		for _, l := range r.Labels {
			if !validSpotifyPilotLabel(l) {
				return nil
			}
		}
		m[r.ID] = r
	}
	return m
}()

func matchSource(query string) (string, spotifyPrepareSource, bool) {
	var zero spotifyPrepareSource
	if len(spotifyPilotAssets) == 0 || len(query) > 8192 {
		return "", zero, false
	}
	q, err := url.ParseQuery(query)
	if err != nil || len(q) != 4 || len(q["id"]) != 1 || len(q["spotifyId"]) != 1 || len(q["ms"]) != 1 || len(q["labels"]) != 1 {
		return "", zero, false
	}
	r, ok := metadataRoutes[q.Get("id")]
	sp := q.Get("spotifyId")
	if !ok || !spotifyIDPattern.MatchString(sp) || spotifyLegacyIDs[sp] {
		return "", zero, false
	}
	for _, p := range spotifyPilotAssets {
		if sp == p.spotifyID {
			return "", zero, false
		}
	}
	ms, err := strconv.Atoi(q.Get("ms"))
	if err != nil || ms < r.MS-400 || ms > r.MS+400 {
		return "", zero, false
	}
	var labels []string
	if json.Unmarshal([]byte(q.Get("labels")), &labels) != nil || len(labels) != len(r.Labels) {
		return "", zero, false
	}
	for i, s := range labels {
		if !strings.EqualFold(s, r.Labels[i]) {
			return "", zero, false
		}
	}
	asset := spotifyAsset{file: spotifyPilotName(r.ID, r.OID), url: "https://raw.githubusercontent.com/fcensor-data/" + r.Bucket + "/" + r.Commit + "/tracks/" + r.ID, title: r.Labels[0], artist: r.Labels[1], album: "Unmute FkCensor " + r.ID}
	entry := spotifyPilotEntry{asset: asset, spotifyID: sp, bytes: r.Size, blobOID: r.OID}
	return r.ID, spotifyPrepareSource{asset: asset, pilot: &entry}, true
}
