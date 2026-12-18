package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

const spotifyAudioLimit = 36 << 20

type spotifyAsset struct{ file, url, sha, title, artist, album string }

// Only sources individually checked against the public catalog are eligible.
// IDs or URLs supplied by a client can never add to or modify this allowlist.
var spotifyAssets = map[string]spotifyAsset{
	"109080145": {"Unmute 109080145.mp3", "https://raw.githubusercontent.com/fcensor-data/FkCensorData_22/refs/heads/main/tracks/109080145?v=1796837623", "f755ace08b487bdaa3e79e496ed8305fba807124906ba007177154256902e0de", "Шизоид", "Серега Пират", "Unmute 109080145"},
	"144098512": {"Unmute 144098512.mp3", "https://raw.githubusercontent.com/fcensor-data/FkCensorData_03/refs/heads/main/tracks/144098512?v=1796677350", "a9c6f85410d8746a2fed137a9dc85b79455b45fed1fb19fdef8cfc1c51be37f0", "famous", "9mice", "Unmute 144098512"},
	"144098513": {"Unmute 144098513.mp3", "https://raw.githubusercontent.com/fcensor-data/FkCensorData_10/refs/heads/main/tracks/144098513", "fbc62defdbec4b5467b41211f7e85de3f8533cb022abd6a8ac29a90ba21fb2e1", "humble", "9mice", "Unmute 144098513"},
	"144098514": {"Unmute 144098514.mp3", "https://raw.githubusercontent.com/fcensor-data/FkCensorData_02/refs/heads/main/tracks/144098514", "3ffa20ced264409cfc9d0891b1f637fb2ae582760349f3c0507369762aef42f5", "dry lips freestyle", "9mice", "Unmute 144098514"},
	"123382745": {"Unmute 123382745.mp3", "https://raw.githubusercontent.com/fcensor-data/FkCensorData_01/refs/heads/main/tracks/123382745", "b5be447c8a8e22fd7c2eeef45adb1c0917c819bf117d353570b7bfbd62df97df", "В этой траве", "Серега Пират", "Unmute 123382745"},
	"125996700": {"Unmute 125996700.mp3", "https://raw.githubusercontent.com/fcensor-data/FkCensorData_02/refs/heads/main/tracks/125996700?v=1796332323", "db1eee264c357b8a5ae72c9626724dd7c35f53501c9ae083d1a795451e6ec8ef", "Narcotic", "9mice", "Unmute 125996700"},
}

type spotifyPrepareJob struct {
	running bool
	done    chan struct{}
	failed  time.Time
}

var spotifyPrepare struct {
	sync.Mutex
	jobs map[string]spotifyPrepareJob
}

func spotifyCacheFile(dir, file string) (bool, error) {
	info, err := os.Lstat(filepath.Join(dir, file))
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !info.Mode().IsRegular() || info.Size() < 10 || info.Size() > spotifyAudioLimit+4096 {
		return false, fmt.Errorf("existing cache entry is not a suitable file")
	}
	return true, nil
}

func (a *App) spotifyPrepareHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodOptions {
		w.Header().Set("Access-Control-Allow-Methods", "POST")
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	id, source, ok := spotifyChooseSource(r.URL.RawQuery, spotifyPilotAssets)
	if !ok {
		a.mu.Lock()
		cat := a.catalog
		a.mu.Unlock()
		if cat != nil {
			id, source, ok = spotifyChooseSource(r.URL.RawQuery, cat.assets)
		}
	}
	if !ok {
		id, source, ok = matchSource(r.URL.RawQuery)
	}
	if !ok {
		http.NotFound(w, r)
		return
	}
	if !a.Settings().SpotifyAuto {
		w.WriteHeader(http.StatusConflict)
		return
	}
	if r.ContentLength != 0 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	dir, err := spotifyMusicDir()
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if info, err := os.Lstat(dir); err == nil && !info.IsDir() {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	save := r.URL.Path == "/v1/spotify/save"
	ready := func() {
		if save {
			if err := spotifySaveLocal(dir, id, source.asset); err != nil {
				w.WriteHeader(http.StatusConflict)
				return
			}
		}
		if spotifyIsSaved(dir, source.asset.file) {
			w.Header().Set("Access-Control-Expose-Headers", "X-Unmute-Saved")
			w.Header().Set("X-Unmute-Saved", "1")
		}
		w.WriteHeader(http.StatusNoContent)
	}
	var exists bool
	if save || source.pilot != nil {
		exists, err = spotifyManagedVerifiedReady(dir, id, source.asset, time.Now())
	} else {
		exists, err = spotifyCacheFile(dir, source.asset.file)
		if !exists && err == nil {
			exists, err = spotifyManagedReady(dir, id, source.asset.file, time.Now())
		}
	}
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if exists {
		ready()
		return
	}
	spotifyPrepare.Lock()
	if spotifyPrepare.jobs == nil {
		spotifyPrepare.jobs = make(map[string]spotifyPrepareJob)
	}
	job := spotifyPrepare.jobs[id]
	wait := func(done chan struct{}) {
		select {
		case <-done:
			spotifyPrepare.Lock()
			failed := !spotifyPrepare.jobs[id].failed.IsZero()
			spotifyPrepare.Unlock()
			if failed {
				w.WriteHeader(http.StatusBadGateway)
			} else {
				ready()
			}
		case <-time.After(1200 * time.Millisecond):
			w.WriteHeader(http.StatusAccepted)
		case <-r.Context().Done():
			return
		}
	}
	if job.running {
		spotifyPrepare.Unlock()
		wait(job.done)
		return
	}
	if !job.failed.IsZero() && time.Since(job.failed) < 3*time.Second {
		spotifyPrepare.Unlock()
		w.Header().Set("Retry-After", "3")
		w.WriteHeader(http.StatusBadGateway)
		return
	}
	// Reserve capacity for a manual selection during background preparation.
	running := 0
	for _, j := range spotifyPrepare.jobs {
		if j.running {
			running++
		}
		if running >= 2 {
			spotifyPrepare.Unlock()
			w.Header().Set("Retry-After", "2")
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
	}
	done := make(chan struct{})
	spotifyPrepare.jobs[id] = spotifyPrepareJob{running: true, done: done}
	spotifyPrepare.Unlock()
	go func() {
		defer close(done)
		err := a.spotifyDownload(id, source, dir)
		spotifyPrepare.Lock()
		defer spotifyPrepare.Unlock()
		if err != nil {
			spotifyPrepare.jobs[id] = spotifyPrepareJob{failed: time.Now()}
		} else {
			delete(spotifyPrepare.jobs, id)
		}
	}()
	wait(done)
}

func (a *App) spotifyDownload(id string, source spotifyPrepareSource, dir string) error {
	asset := source.asset
	if !a.Settings().SpotifyAuto {
		return fmt.Errorf("Spotify replacement disabled")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	cli := &http.Client{Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	raw, err := spotifyFetchSource(ctx, cli, source)
	if err != nil {
		return err
	}
	tagged, err := spotifyTagAsset(raw, asset)
	if err != nil {
		return err
	}
	if !a.Settings().SpotifyAuto {
		return fmt.Errorf("Spotify replacement disabled")
	}
	now := time.Now()
	a.mu.Lock()
	current, connected := a.spotifyNowLocked(now)
	a.mu.Unlock()
	return spotifyStoreManaged(dir, id, asset, tagged, now, current, connected)
}

func spotifyFetchAsset(ctx context.Context, cli *http.Client, asset spotifyAsset) ([]byte, error) {
	return spotifyFetchSource(ctx, cli, spotifyPrepareSource{asset: asset})
}
func spotifyFetchSource(ctx context.Context, cli *http.Client, source spotifyPrepareSource) ([]byte, error) {
	// Use the stable catalog URL if a pinned raw request stalls. Both must
	// match the same compiled Git object, byte length and MP3 frame checks.
	if source.pilot == nil || !strings.HasPrefix(source.asset.url, "https://raw.githubusercontent.com/fcensor-data/") {
		return spotifyFetchOne(ctx, cli, source, source.asset.url)
	}
	parts := strings.Split(source.asset.url, "/")
	if len(parts) != 8 || !spotifyBucket.MatchString(parts[4]) || !cacheID.MatchString(parts[7]) || !spotifyGitOID.MatchString(parts[5]) {
		return nil, fmt.Errorf("invalid source path")
	}
	base := "https://raw.githubusercontent.com/fcensor-data/" + parts[4] + "/"
	path := "/tracks/" + parts[7]
	catalog := base + "refs/heads/main" + path
	if v := audioVersions[parts[7]]; v != "" {
		catalog += "?v=" + v
	}
	if source.pilot.bytes >= 2<<20 {
		if raw, e := spotifyParts(ctx, cli, source); e == nil {
			return spotifyNormalizedAudio(ctx, raw)
		}
	}
	urls := []string{catalog, source.asset.url, base + "main" + path}
	parent := ctx
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	type result struct {
		body []byte
		err  error
	}
	ch := make(chan result, len(urls))
	for i, u := range urls {
		go func() {
			if i > 0 {
				select {
				case <-ctx.Done():
					return
				case <-time.After(time.Duration(i) * 1800 * time.Millisecond):
				}
			}
			b, e := spotifyFetchOne(ctx, cli, source, u)
			ch <- result{b, e}
		}()
	}
	var last error
	for range urls {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case r := <-ch:
			if r.err == nil {
				cancel()
				return spotifyNormalizedAudio(parent, r.body)
			}
			last = r.err
		}
	}
	return nil, last
}

// Assemble only verified byte ranges. Spotify sees one complete file after validation.
func spotifyParts(parent context.Context, cli *http.Client, src spotifyPrepareSource) ([]byte, error) {
	p := src.pilot
	if p == nil || p.asset != src.asset || p.bytes < 1024 || p.bytes > spotifyAudioLimit || !spotifyGitOID.MatchString(p.blobOID) {
		return nil, fmt.Errorf("invalid range source")
	}
	ctx, cancel := context.WithTimeout(parent, 8*time.Second)
	defer cancel()
	raw := make([]byte, p.bytes)
	const count = 4
	ch := make(chan error, count)
	part := func(start, end int64) error {
		req, e := http.NewRequestWithContext(ctx, http.MethodGet, src.asset.url, nil)
		if e != nil {
			return e
		}
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, end-1))
		req.Header.Set("Accept-Encoding", "identity")
		resp, e := cli.Do(req)
		if e != nil {
			return e
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusPartialContent || resp.Header.Get("Content-Range") != fmt.Sprintf("bytes %d-%d/%d", start, end-1, p.bytes) || (resp.ContentLength >= 0 && resp.ContentLength != end-start) {
			return fmt.Errorf("range unavailable")
		}
		_, e = io.ReadFull(resp.Body, raw[start:end])
		return e
	}
	for i := int64(0); i < count; i++ {
		go func(i int64) { ch <- part(p.bytes*i/count, p.bytes*(i+1)/count) }(i)
	}
	var first error
	for i := 0; i < count; i++ {
		if e := <-ch; e != nil && first == nil {
			first = e
			cancel()
		}
	}
	if first != nil {
		return nil, first
	}
	if spotifyGitBlobOID(raw) != p.blobOID || (!spotifyPilotMP3(raw) && string(raw[4:8]) != "ftyp") {
		return nil, fmt.Errorf("invalid assembled track")
	}
	return raw, nil
}

func spotifyFetchOne(ctx context.Context, cli *http.Client, source spotifyPrepareSource, endpoint string) ([]byte, error) {
	asset := source.asset
	limit := int64(spotifyAudioLimit)
	if source.pilot != nil {
		if asset != source.pilot.asset || !spotifyGitOID.MatchString(source.pilot.blobOID) ||
			source.pilot.bytes < 1024 || source.pilot.bytes > spotifyAudioLimit {
			return nil, fmt.Errorf("invalid pilot source proof")
		}
		limit = source.pilot.bytes
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/octet-stream, audio/mpeg")
	resp, err := cli.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.ContentLength > limit || (source.pilot != nil && resp.ContentLength >= 0 && resp.ContentLength != limit) {
		return nil, fmt.Errorf("unexpected source response")
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if source.pilot != nil {
		if int64(len(raw)) != limit || spotifyGitBlobOID(raw) != source.pilot.blobOID {
			return nil, fmt.Errorf("candidate Git object verification failed")
		}
		if !spotifyPilotMP3(raw) && (len(raw) < 1024 || string(raw[4:8]) != "ftyp") {
			return nil, fmt.Errorf("unknown format")
		}
	} else if len(raw) < 10 || len(raw) > spotifyAudioLimit || fmt.Sprintf("%x", sha256.Sum256(raw)) != asset.sha {
		return nil, fmt.Errorf("audio verification failed")
	}
	return raw, nil
}

func spotifyTagAsset(raw []byte, asset spotifyAsset) ([]byte, error) {
	raw = spotifyTrimDuplicateInfo(raw)
	// Rebuild only the ID3 header; leave the MP3 frames byte-for-byte unchanged.
	if len(raw) < 10 {
		return nil, fmt.Errorf("short audio")
	}
	if bytes.Equal(raw[:3], []byte("ID3")) {
		off := 10
		for i, b := range raw[6:10] {
			if b > 127 {
				return nil, fmt.Errorf("invalid ID3 size")
			}
			off += int(b) << uint(7*(3-i))
		}
		if raw[3] == 4 && raw[5]&16 != 0 {
			off += 10
		}
		if off > len(raw)-2 {
			return nil, fmt.Errorf("invalid ID3 header")
		}
		raw = raw[off:]
	}
	if raw[0] != 0xff || raw[1]&0xe0 != 0xe0 {
		return nil, fmt.Errorf("not MP3 frames")
	}
	var frames bytes.Buffer
	for _, fr := range [][2]string{{"TIT2", asset.title}, {"TPE1", asset.artist}, {"TALB", asset.album}} {
		data := []byte{1, 0xff, 0xfe}
		for _, u := range utf16.Encode([]rune(fr[1])) {
			data = binary.LittleEndian.AppendUint16(data, u)
		}
		frames.WriteString(fr[0])
		frames.Write(binary.BigEndian.AppendUint32(nil, uint32(len(data))))
		frames.Write([]byte{0, 0})
		frames.Write(data)
	}
	n := frames.Len()
	tagged := make([]byte, 0, len(raw)+n+10)
	tagged = append(tagged, 'I', 'D', '3', 3, 0, 0, byte(n>>21)&127, byte(n>>14)&127, byte(n>>7)&127, byte(n)&127)
	tagged = append(tagged, frames.Bytes()...)
	tagged = append(tagged, raw...)
	return tagged, nil
}

func spotifyWriteAsset(dir, file string, raw []byte) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	if info, err := os.Lstat(dir); err != nil || !info.IsDir() {
		return fmt.Errorf("not a cache directory")
	}
	if exists, err := spotifyCacheFile(dir, file); exists || err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".unmute-audio-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, err = f.Write(raw); err != nil {
		_ = f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = spotifyPublishFile(tmp, filepath.Join(dir, file)); err != nil {
		if exists, _ := spotifyCacheFile(dir, file); exists {
			return nil
		}
		return err
	}
	return nil
}
