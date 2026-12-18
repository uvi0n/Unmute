//go:build spotify_catalog_pilot

package app

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"
	"testing"
)

func TestMetadataRequests(t *testing.T) {
	if len(metadataRoutes) != 1026 {
		t.Fatalf("metadata table loaded %d", len(metadataRoutes))
	}
	for id, r := range metadataRoutes {
		labels, _ := json.Marshal(r.Labels)
		q := url.Values{"id": {id}, "ms": {strconv.Itoa(r.MS)}, "labels": {string(labels)}, "spotifyId": {strings.Repeat("x", 22)}}
		got, s, ok := matchSource(q.Encode())
		if !ok || got != id || s.pilot.blobOID != r.OID {
			t.Fatal(id)
		}
		q.Set("ms", strconv.Itoa(r.MS+401))
		if _, _, ok := matchSource(q.Encode()); ok {
			t.Fatal("mismatch")
		}
		q.Set("ms", strconv.Itoa(r.MS))
		q.Set("spotifyId", "4FC3B2ogUmH7TJVo9gHNZC")
		if _, _, ok := matchSource(q.Encode()); ok {
			t.Fatal("collision")
		}
	}
}
