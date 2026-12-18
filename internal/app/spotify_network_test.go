//go:build windows && spotify_catalog_pilot

package app

import (
	"context"
	"net/http"
	"os"
	"testing"
	"time"
)

func TestSpotifyColdWarm(t *testing.T) {
	if os.Getenv("UM_AUDIO_TEST") != "1" {
		t.Skip("opt-in network test")
	}
	for _, id := range []string{"79932386", "48127370", "50526702", "125535667"} {
		t.Run(id, func(t *testing.T) {
			root := t.TempDir()
			_, source, ok := spotifyChooseSource("id="+id+"&spotifyId="+spotifyPilotAssets[id].spotifyID, spotifyPilotAssets)
			if !ok {
				t.Fatal("mapping")
			}
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			start := time.Now()
			raw, e := spotifyFetchSource(ctx, &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, source)
			if e != nil {
				t.Fatal(e)
			}
			tagged, e := spotifyTagAsset(raw, source.asset)
			if e != nil {
				t.Fatal(e)
			}
			if e = spotifyStoreManaged(root, id, source.asset, tagged, time.Now(), nil, false); e != nil {
				t.Fatal(e)
			}
			warm := time.Now()
			ok, e = spotifyManagedVerifiedReady(root, id, source.asset, warm)
			if e != nil || !ok {
				t.Fatal(e)
			}
			t.Log("cold", warm.Sub(start), "warm", time.Since(warm))
		})
	}
}
