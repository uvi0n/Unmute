package app

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const spotifyNowTimeout = 10 * time.Second
const spotifyNowMaxBytes = 8192

type SpotifyNowPlayingView struct {
	CurrentCache string `json:"currentCache,omitempty"`
	NextCache    string `json:"nextCache,omitempty"`
	Title        string `json:"title"`
	Artist       string `json:"artist"`
	Artwork      string `json:"artwork"`
	Playing      bool   `json:"playing"`
	Replaced     bool   `json:"replaced"`
}

var spotifyArtworkPath = regexp.MustCompile("^/image/[0-9a-fA-F]{16,128}$")

func spotifyCleanLabel(s string) string {
	var text strings.Builder
	space := false
	n := 0
	for _, r := range s {
		if unicode.IsSpace(r) {
			if n > 0 {
				space = true
			}
			continue
		}
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf) {
			continue
		}
		if n >= 256 {
			break
		}
		if space && n < 255 {
			text.WriteByte(' ')
			n++
		}
		space = false
		text.WriteRune(r)
		n++
	}
	return text.String()
}

func spotifyCleanArtwork(s string) string {
	s = strings.TrimSpace(s)
	if len(s) > 250 || strings.ContainsAny(s, "?#\\") {
		return ""
	}
	u, err := url.Parse(s)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" || u.RawPath != "" || !spotifyArtworkPath.MatchString(u.Path) {
		return ""
	}
	switch u.Host {
	case "i.scdn.co", "image-cdn-ak.spotifycdn.com", "image-cdn-fa.spotifycdn.com":
		return u.String()
	}
	return ""
}

// Caller holds a.mu; an expired snapshot cannot reveal previously reported tracks.
func (a *App) spotifyNowLocked(now time.Time) (*SpotifyNowPlayingView, bool) {
	if a.spotifyNowAt.IsZero() {
		return nil, false
	}
	if now.Sub(a.spotifyNowAt) >= spotifyNowTimeout {
		a.spotifyNowAt = time.Time{}
		a.spotifyNow = nil
		return nil, false
	}
	if a.spotifyNow == nil {
		return nil, true
	}
	clone := *a.spotifyNow
	return &clone, true
}

func (a *App) spotifyNowHandler(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" {
		http.NotFound(w, r)
		return
	}
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Methods", "POST")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		w.WriteHeader(http.StatusUnsupportedMediaType)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, spotifyNowMaxBytes))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
		} else {
			w.WriteHeader(http.StatusBadRequest)
		}
		return
	}
	if !utf8.Valid(body) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	d := json.NewDecoder(bytes.NewReader(body))
	d.DisallowUnknownFields()
	var in *SpotifyNowPlayingView
	if d.Decode(&in) != nil || in == nil || d.Decode(new(any)) != io.EOF {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if (in.CurrentCache != "" && !cacheID.MatchString(in.CurrentCache)) || (in.NextCache != "" && !cacheID.MatchString(in.NextCache)) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	in.Title = spotifyCleanLabel(in.Title)
	in.Artist = spotifyCleanLabel(in.Artist)
	in.Artwork = spotifyCleanArtwork(in.Artwork)
	if in.Title == "" {
		in = nil
	}
	now := time.Now()
	a.mu.Lock()
	old, connected := a.spotifyNowLocked(now)
	changed := !connected || (old == nil) != (in == nil) || (old != nil && in != nil && *old != *in)
	if in != nil && in.Playing && in.Replaced && (old == nil || !old.Replaced || old.Title != in.Title || old.Artist != in.Artist || !old.Playing) {
		label := in.Artist + " — " + in.Title
		if len(a.spotifyRecent) == 0 || a.spotifyRecent[0] != label {
			a.spotifyRecent = append([]string{label}, a.spotifyRecent...)
			if len(a.spotifyRecent) > 8 {
				a.spotifyRecent = a.spotifyRecent[:8]
			}
		}
	}
	a.spotifyNow = in
	a.spotifyNowAt = now
	a.mu.Unlock()
	if changed {
		a.changed()
	}
	w.WriteHeader(http.StatusNoContent)
}
