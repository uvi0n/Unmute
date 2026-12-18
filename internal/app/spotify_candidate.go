package app

import (
	"bytes"
	"crypto/sha1"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

const spotifyPilotMaxManifestBytes = 3 << 20
const spotifyPilotSourceManifest = "58dfe456713db1a8026f0a616a9eb7334a086ed3"
const spotifyPilotMaxEntries = 5000

var spotifyIDPattern = regexp.MustCompile("^[A-Za-z0-9]{22}$")
var spotifyGitOID = regexp.MustCompile("^[0-9a-f]{40}$")
var spotifyBucket = regexp.MustCompile("^FkCensorData_(0[1-9]|1[0-9]|2[0-3])$")

// Avoid collisions with either input edition for any original SHA-256 pin.
var spotifyLegacyIDs = map[string]bool{
	"0LYoJFmWc8CCevMA0kklBa": true, "4FC3B2ogUmH7TJVo9gHNZC": true, "3kkA5knVG6LY5SsicXkNL1": true, "2H2ekprtLWD4djsHw7Aa2Q": true,
	"3uk94w4QHZK3aOIWeDXjMx": true, "7yvAx9Sd4TVYUGQDBIT1t6": true, "5M38NdFJmZ7mgsJOq8J7EE": true,
}

type spotifyPilotManifest struct {
	Schema                           int
	Policy, SourceManifest, BlobHash string
	Entries                          []spotifyPilotRow
	Omitted                          []struct{ YandexID, Reason string }
}
type spotifyPilotRow struct {
	YandexID, SpotifyID, Bucket, Commit, BlobOID, Title, Artist string
	Size                                                        int64
	SourceDurationMs, SpotifyDurationMs                         int
	CatalogMatch                                                bool
}
type spotifyPilotEntry struct {
	asset     spotifyAsset
	spotifyID string
	blobOID   string
	bytes     int64
}
type spotifyPrepareSource struct {
	asset spotifyAsset
	pilot *spotifyPilotEntry
}

func validSpotifyPilotLabel(value string) bool {
	if value == "" || strings.TrimSpace(value) != value || len([]rune(value)) > 256 {
		return false
	}
	for _, r := range value {
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf) {
			return false
		}
	}
	return true
}
func spotifyPilotName(id, oid string) string { return "Unmute " + id + ".mp3" }

func parseSpotifyPilotManifest(raw []byte) (map[string]spotifyPilotEntry, error) {
	if len(raw) == 0 || len(raw) > spotifyPilotMaxManifestBytes {
		return nil, fmt.Errorf("candidate manifest size")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	var m spotifyPilotManifest
	if err := dec.Decode(&m); err != nil {
		return nil, err
	}
	if dec.Decode(new(any)) != io.EOF || m.Schema != 1 || m.Policy != "on-demand-exact" ||
		m.SourceManifest != spotifyPilotSourceManifest || m.BlobHash != "git-sha1" ||
		len(m.Entries) == 0 || len(m.Entries)+len(m.Omitted) > spotifyPilotMaxEntries {
		return nil, fmt.Errorf("unsupported candidate manifest")
	}
	out := make(map[string]spotifyPilotEntry, len(m.Entries))
	input := make(map[string]bool, len(m.Entries))
	omitted := make(map[string]bool, len(m.Omitted))
	for _, r := range m.Omitted {
		if !cacheID.MatchString(r.YandexID) || r.Reason != "outside_size_policy" || omitted[r.YandexID] {
			return nil, fmt.Errorf("invalid omitted id")
		}
		if _, ok := spotifyAssets[r.YandexID]; ok {
			return nil, fmt.Errorf("omitted collides with existing pin")
		}
		omitted[r.YandexID] = true
	}
	for _, r := range m.Entries {
		_, legacy := spotifyAssets[r.YandexID]
		if !cacheID.MatchString(r.YandexID) || !spotifyIDPattern.MatchString(r.SpotifyID) || !spotifyBucket.MatchString(r.Bucket) ||
			!spotifyGitOID.MatchString(r.Commit) || !spotifyGitOID.MatchString(r.BlobOID) || r.Size < 1024 || r.Size > spotifyAudioLimit ||
			!validSpotifyPilotLabel(r.Title) || !validSpotifyPilotLabel(r.Artist) || legacy || spotifyLegacyIDs[r.SpotifyID] ||
			out[r.YandexID].spotifyID != "" || input[r.SpotifyID] || omitted[r.YandexID] {
			return nil, fmt.Errorf("invalid or conflicting candidate")
		}
		if r.SourceDurationMs <= 0 || r.SourceDurationMs > 7200000 || (r.CatalogMatch && r.SpotifyDurationMs != 0) || (!r.CatalogMatch && (r.SpotifyDurationMs <= 0 || r.SpotifyDurationMs > 7200000 ||
			r.SpotifyDurationMs-r.SourceDurationMs > 400 || r.SourceDurationMs-r.SpotifyDurationMs > 400)) {
			return nil, fmt.Errorf("candidate duration disagreement")
		}
		file := spotifyPilotName(r.YandexID, r.BlobOID)
		if !validSpotifyManagedName(r.YandexID, file) {
			return nil, fmt.Errorf("unexpected generated filename")
		}
		input[r.SpotifyID] = true
		out[r.YandexID] = spotifyPilotEntry{spotifyID: r.SpotifyID, blobOID: r.BlobOID, bytes: r.Size, asset: spotifyAsset{
			file: file, url: "https://raw.githubusercontent.com/fcensor-data/" + r.Bucket + "/" + r.Commit + "/tracks/" + r.YandexID,
			title: r.Title, artist: r.Artist, album: "Unmute " + r.YandexID,
		}}
	}
	return out, nil
}
func spotifyGitBlobOID(raw []byte) string {
	h := sha1.New() // Git object format, not a substitute for the original SHA-256 pins.
	_, _ = io.WriteString(h, "blob "+strconv.Itoa(len(raw))+"\x00")
	_, _ = h.Write(raw)
	return fmt.Sprintf("%x", h.Sum(nil))
}
func spotifyChooseSource(rawQuery string, pilot map[string]spotifyPilotEntry) (string, spotifyPrepareSource, bool) {
	q, err := url.ParseQuery(rawQuery)
	var source spotifyPrepareSource
	if err != nil || len(q["id"]) != 1 {
		return "", source, false
	}
	id := q["id"][0]
	if !cacheID.MatchString(id) {
		return "", source, false
	}
	if asset, ok := spotifyAssets[id]; ok {
		if len(q) != 1 {
			return "", source, false
		}
		return id, spotifyPrepareSource{asset: asset}, true
	}
	match, ok := pilot[id]
	if !ok || len(q) != 2 || len(q["spotifyId"]) != 1 || q["spotifyId"][0] != match.spotifyID {
		return "", source, false
	}
	return id, spotifyPrepareSource{asset: match.asset, pilot: &match}, true
}

// After Git verification, require at least two valid consecutive MPEG Layer III frames.
// Some exports prepend a second ID3 + MPEG Info header. Never skip audio frames.
func spotifyTrimDuplicateInfo(raw []byte) []byte {
	info := func(b []byte) (int, int) {
		if len(b) < 10 || string(b[:3]) != "ID3" || (b[3] != 3 && b[3] != 4) {
			return 0, 0
		}
		off := 10
		for i, v := range b[6:10] {
			if v > 127 {
				return 0, 0
			}
			off += int(v) << uint(7*(3-i))
		}
		if b[3] == 4 && b[5]&16 != 0 {
			off += 10
		}
		if off > len(b)-40 || string(b[off+36:off+40]) != "Info" {
			return 0, 0
		}
		n, rate := spotifyMPEGFrame(b[off:])
		if n < 40 || n > len(b)-off {
			return 0, 0
		}
		return off + n, rate
	}
	if n, r := info(raw); n > 0 {
		if m, q := info(raw[n:]); m > 0 && q == r {
			return raw[n:]
		}
	}
	return raw
}

func spotifyPilotMP3(audio []byte) bool {
	audio = spotifyTrimDuplicateInfo(audio)
	if len(audio) < 1024 {
		return false
	}
	if bytes.Equal(audio[:3], []byte("ID3")) {
		off := 10
		for i, b := range audio[6:10] {
			if b > 127 {
				return false
			}
			off += int(b) << uint(7*(3-i))
		}
		if audio[3] == 4 && audio[5]&16 != 0 {
			off += 10
		}
		if off > len(audio)-8 {
			return false
		}
		audio = audio[off:]
	}
	first, rate := spotifyMPEGFrame(audio)
	if first < 4 || first > len(audio)-4 {
		return false
	}
	second, secondRate := spotifyMPEGFrame(audio[first:])
	return second > 0 && first+second <= len(audio) && rate == secondRate
}

func spotifyMPEGFrame(b []byte) (length, rate int) {
	if len(b) < 4 || b[0] != 255 || b[1]&224 != 224 {
		return 0, 0
	}
	version := int((b[1] >> 3) & 3)
	if version == 1 || ((b[1]>>1)&3) != 1 {
		return 0, 0
	}
	bitrateIndex := int(b[2] >> 4)
	rateIndex := int((b[2] >> 2) & 3)
	if bitrateIndex == 0 || bitrateIndex == 15 || rateIndex == 3 {
		return 0, 0
	}
	rate = [3]int{44100, 48000, 32000}[rateIndex]
	bitrate := [15]int{0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320}[bitrateIndex]
	coeff := 144000
	if version != 3 {
		bitrate = [15]int{0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160}[bitrateIndex]
		coeff = 72000
		rate /= 2
		if version == 0 {
			rate /= 2
		}
	}
	return coeff*bitrate/rate + int((b[2]>>1)&1), rate
}
