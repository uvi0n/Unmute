package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

func spotifyCacheUsage() int64 {
	root, err := spotifyMusicDir()
	if err != nil {
		return -1
	}
	dir, err := spotifyCacheDirectory(root, false)
	if os.IsNotExist(err) {
		return 0
	}
	if err != nil {
		return -1
	}
	files, err := spotifyListCache(dir)
	if err != nil {
		return -1
	}
	saved := spotifySavedNames(files)
	var total int64
	for _, f := range files {
		if saved[f.Name()] || !strings.HasSuffix(strings.ToLower(f.Name()), ".mp3") {
			continue
		}
		if info, e := f.Info(); e == nil && info.Mode().IsRegular() {
			total += info.Size()
		}
	}
	return total
}

func (a *App) ClearSpotifyCache() {
	a.run("очищаем кэш Spotify…", func() error {
		root, e := spotifyMusicDir()
		if e != nil {
			return e
		}
		dir, e := spotifyCacheDirectory(root, false)
		if os.IsNotExist(e) {
			return nil
		}
		if e != nil {
			return e
		}
		spotifyManaged.Lock()
		defer spotifyManaged.Unlock()
		now := time.Now()
		a.mu.Lock()
		current, connected := a.spotifyNowLocked(now)
		a.mu.Unlock()
		if !connected || current == nil {
			return fmt.Errorf("откройте Spotify и выберите трек для защиты текущей записи")
		}
		return spotifyPrune(dir, "", 0, now, current, true, spotifyOwnedMaxFiles, spotifyOwnedMaxBytes, true)
	})
}

const spotifyCacheFolder = "AutoCache"
const spotifyOwnedMaxBytes int64 = 96 << 20
const spotifyOwnedMaxFiles = 5
const spotifyOwnedMinAge = 15 * time.Second
const spotifyOwnedLease = 25 * time.Second

type spotifyFileIdentity struct {
	Volume  uint32
	Index   uint64
	Created uint64
	Size    uint64
}
type spotifyCacheOwnership struct {
	External                        bool `json:",omitempty"`
	Version                         int
	ID, File, Title, Artist, SHA256 string
	Identity                        spotifyFileIdentity
	Created                         time.Time
}
type spotifyCacheOwnerProof struct {
	record   spotifyCacheOwnership
	path     string
	identity spotifyFileIdentity
	sha      [32]byte
}

var spotifyManaged struct {
	sync.Mutex
	leases map[string]time.Time
}
var cacheID = regexp.MustCompile("^[1-9][0-9]{3,15}$")
var cacheHash = regexp.MustCompile("^[0-9a-f]{64}$")

func validSpotifyManagedName(id, file string) bool {
	return cacheID.MatchString(id) && len(file) < 145 && filepath.Base(file) == file &&
		!strings.ContainsAny(file, "/\\:*?<>|\"") && (file == "Unmute "+id+".mp3" || strings.HasSuffix(file, " ("+id+").mp3"))
}
func spotifyCacheDirectory(root string, create bool) (string, error) {
	if !filepath.IsAbs(root) || filepath.Clean(root) != root {
		return "", fmt.Errorf("invalid cache root")
	}
	path := filepath.Join(root, spotifyCacheFolder)
	for _, p := range []string{root, path} {
		i, err := os.Lstat(p)
		if os.IsNotExist(err) && create {
			if err = os.Mkdir(p, 0700); err != nil && !os.IsExist(err) {
				return "", err
			}
			i, err = os.Lstat(p)
		}
		if err != nil {
			return "", err
		}
		if !i.IsDir() || i.Mode()&os.ModeSymlink != 0 {
			return "", fmt.Errorf("unsafe cache directory")
		}
	}
	return path, nil
}
func spotifyManagedReady(root, id, file string, now time.Time) (bool, error) {
	if !validSpotifyManagedName(id, file) {
		return false, fmt.Errorf("unsafe replacement filename")
	}
	spotifyManaged.Lock()
	defer spotifyManaged.Unlock()
	path, err := spotifyCacheDirectory(root, false)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	ready, err := spotifyCacheFile(path, file)
	if ready {
		if spotifyManaged.leases == nil {
			spotifyManaged.leases = make(map[string]time.Time)
		}
		spotifyManaged.leases[filepath.Join(path, file)] = now.Add(spotifyOwnedLease)
	}
	return ready, err
}

// The pilot never treats a manually placed or changed file as a verified remote object.
func spotifyManagedVerifiedReady(root, id string, asset spotifyAsset, now time.Time) (bool, error) {
	spotifyManaged.Lock()
	defer spotifyManaged.Unlock()
	return spotifyVerifiedLocked(root, id, asset, now)
}
func spotifyVerifiedLocked(root, id string, asset spotifyAsset, now time.Time) (bool, error) {
	if !validSpotifyManagedName(id, asset.file) {
		return false, fmt.Errorf("unsafe filename")
	}
	path, err := spotifyCacheDirectory(root, false)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	ready, err := spotifyCacheFile(path, asset.file)
	if !ready || err != nil {
		return false, err
	}
	owner, err := spotifyLoadCacheRecord(path, id, asset.file)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, fmt.Errorf("candidate file lacks ownership proof")
	}
	target := filepath.Join(path, asset.file)
	f, i, err := spotifyOpenOwned(target, false)
	if err != nil {
		return false, err
	}
	defer f.Close()
	if i != owner.record.Identity {
		return false, fmt.Errorf("candidate file identity changed")
	}
	h := sha256.New()
	size, err := io.Copy(h, io.LimitReader(f, int64(i.Size)+1))
	if err != nil || uint64(size) != i.Size || fmt.Sprintf("%x", h.Sum(nil)) != owner.record.SHA256 {
		return false, fmt.Errorf("candidate file bytes changed")
	}
	if spotifyManaged.leases == nil {
		spotifyManaged.leases = make(map[string]time.Time)
	}
	spotifyManaged.leases[target] = now.Add(spotifyOwnedLease)
	return true, nil
}
func spotifyCacheRecordName(file string) string { return ".unmute-owned-" + file + ".json" }

func spotifyLoadCacheRecord(dir, id, file string) (spotifyCacheOwnerProof, error) {
	var p spotifyCacheOwnerProof
	if !validSpotifyManagedName(id, file) {
		return p, fmt.Errorf("unsafe ownership record name")
	}
	p.path = filepath.Join(dir, spotifyCacheRecordName(file))
	f, identity, err := spotifyOpenOwned(p.path, false)
	if err != nil {
		return p, err
	}
	defer f.Close()
	if identity.Size == 0 || identity.Size > 4096 {
		return p, fmt.Errorf("invalid ownership metadata length")
	}
	raw, err := io.ReadAll(io.LimitReader(f, 4097))
	if err != nil {
		return p, err
	}
	if uint64(len(raw)) != identity.Size {
		return p, fmt.Errorf("ownership metadata changed")
	}
	if err = json.Unmarshal(raw, &p.record); err != nil {
		return p, err
	}
	x := p.record
	if x.Version != 1 || x.ID != id || x.File != file || x.Identity.Index == 0 || !cacheHash.MatchString(x.SHA256) || x.Created.IsZero() {
		return p, fmt.Errorf("invalid ownership metadata")
	}
	p.identity = identity
	p.sha = sha256.Sum256(raw)
	return p, nil
}
func spotifyListCache(dir string) ([]os.DirEntry, error) {
	d, err := os.Open(dir)
	if err != nil {
		return nil, err
	}
	defer d.Close()
	rows, err := d.ReadDir(16385)
	if err != nil && err != io.EOF {
		return nil, err
	}
	if len(rows) > 16384 {
		return nil, fmt.Errorf("cache has too many entries")
	}
	return rows, nil
}
func spotifyCacheProtect(owner spotifyCacheOwnership, current *SpotifyNowPlayingView) bool {
	return current != nil && (owner.ID == current.CurrentCache || owner.ID == current.NextCache ||
		(strings.EqualFold(current.Title, owner.Title) && strings.EqualFold(current.Artist, owner.Artist)))
}

// Only used under spotifyManaged lock; an unrecognized file is counted, never evicted.
func spotifyCacheMakeRoom(dir, id string, incoming int64, now time.Time, current *SpotifyNowPlayingView, connected bool, maxFiles int, maxBytes int64) error {
	return spotifyPrune(dir, id, incoming, now, current, connected, maxFiles, maxBytes, false)
}
func spotifyPrune(dir, id string, incoming int64, now time.Time, current *SpotifyNowPlayingView, connected bool, maxFiles int, maxBytes int64, idle bool) error {
	if !idle && (incoming <= 0 || incoming > maxBytes) {
		return fmt.Errorf("invalid cache reservation")
	}
	rows, err := spotifyListCache(dir)
	if err != nil {
		return err
	}
	saved := spotifySavedNames(rows)
	var size int64
	var count int
	var eligible []spotifyCacheOwnerProof
	for key, until := range spotifyManaged.leases {
		if !until.Add(time.Minute - spotifyOwnedLease).After(now) {
			delete(spotifyManaged.leases, key)
		}
	}
	for _, entry := range rows {
		file := entry.Name()
		if saved[file] {
			continue
		}
		if !strings.HasSuffix(strings.ToLower(file), ".mp3") && !(strings.HasPrefix(file, ".unmute-partial-") && strings.HasSuffix(file, ".tmp")) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		count++
		if !info.Mode().IsRegular() || info.Size() < 0 || info.Size() > maxBytes {
			return fmt.Errorf("unsafe foreign cache entry; no files removed")
		}
		size += info.Size()
		if !connected {
			continue
		}
		ownedID := strings.TrimSuffix(strings.TrimPrefix(file, "Unmute "), ".mp3")
		if !cacheID.MatchString(ownedID) || file != "Unmute "+ownedID+".mp3" {
			start := strings.LastIndex(file, " (")
			if start < 0 || len(file) < start+8 || !strings.HasSuffix(file, ").mp3") {
				continue
			}
			ownedID = file[start+2 : len(file)-5]
		}
		if ownedID == id {
			continue
		}
		p, err := spotifyLoadCacheRecord(dir, ownedID, file)
		if err != nil || p.record.External || p.record.Identity.Size != uint64(info.Size()) {
			continue
		}
		path := filepath.Join(dir, file)
		if spotifyCacheProtect(p.record, current) {
			if spotifyManaged.leases == nil {
				spotifyManaged.leases = make(map[string]time.Time)
			}
			spotifyManaged.leases[path] = now.Add(spotifyOwnedLease)
			continue
		}
		if idle {
			if now.Sub(p.record.Created) < time.Minute || spotifyManaged.leases[path].Add(time.Minute-spotifyOwnedLease).After(now) {
				continue
			}
		} else if now.Sub(p.record.Created) < spotifyOwnedMinAge || spotifyManaged.leases[path].After(now) {
			continue
		}
		eligible = append(eligible, p)
	}
	if !idle && count < maxFiles && size <= maxBytes-incoming {
		return nil
	}
	sort.Slice(eligible, func(i, j int) bool { return eligible[i].record.Created.Before(eligible[j].record.Created) })
	for _, p := range eligible {
		sum, err := hex.DecodeString(p.record.SHA256)
		if err != nil || len(sum) != 32 {
			continue
		}
		var expected [32]byte
		copy(expected[:], sum)
		if !spotifyRemoveOwned(filepath.Join(dir, p.record.File), p.record.Identity, expected) {
			continue
		}
		// The sidecar is also removed by verified identity and bytes, never by wildcard.
		_ = spotifyRemoveOwned(p.path, p.identity, p.sha)
		count--
		size -= int64(p.record.Identity.Size)
		if !idle && count < maxFiles && size <= maxBytes-incoming {
			return nil
		}
	}
	if idle {
		return nil
	}
	return fmt.Errorf("Spotify cache full; protected or foreign files left unchanged")
}
func spotifyAtomicCreated(dir, name string, raw []byte) (spotifyFileIdentity, bool, error) {
	var d spotifyFileIdentity
	f, err := os.CreateTemp(dir, ".unmute-partial-*.tmp")
	if err != nil {
		return d, false, err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, err = f.Write(raw); err != nil {
		_ = f.Close()
		return d, false, err
	}
	if err = f.Sync(); err != nil {
		_ = f.Close()
		return d, false, err
	}
	if err = f.Close(); err != nil {
		return d, false, err
	}
	if src, identity, e := spotifyOpenOwned(tmp, false); e == nil {
		d = identity
		_ = src.Close()
	}
	target := filepath.Join(dir, name)
	if err = spotifyPublishFile(tmp, target); err != nil {
		if info, e := os.Lstat(target); e == nil && info.Mode().IsRegular() {
			return d, false, nil
		}
		return d, false, err
	}
	return d, true, nil
}
func spotifyStoreManaged(root, id string, asset spotifyAsset, tagged []byte, now time.Time, current *SpotifyNowPlayingView, connected bool) error {
	if !validSpotifyManagedName(id, asset.file) {
		return fmt.Errorf("unsafe replacement filename")
	}
	spotifyManaged.Lock()
	defer spotifyManaged.Unlock()
	dir, err := spotifyCacheDirectory(root, true)
	if err != nil {
		return err
	}
	exists, err := spotifyCacheFile(dir, asset.file)
	if err != nil {
		return err
	}
	var identity spotifyFileIdentity
	if !exists {
		if err = spotifyCacheMakeRoom(dir, id, int64(len(tagged)), now, current, connected, spotifyOwnedMaxFiles, spotifyOwnedMaxBytes); err != nil {
			return err
		}
		var created bool
		identity, created, err = spotifyAtomicCreated(dir, asset.file, tagged)
		if err != nil {
			return err
		}
		if !created {
			return fmt.Errorf("cache target changed")
		}
	}
	if spotifyManaged.leases == nil {
		spotifyManaged.leases = make(map[string]time.Time)
	}
	path := filepath.Join(dir, asset.file)
	spotifyManaged.leases[path] = now.Add(spotifyOwnedLease)
	f, actual, err := spotifyOpenOwned(path, false)
	if err != nil {
		return err
	}
	defer f.Close()
	if exists {
		// Recover missing metadata only for an exact match. Never evict a pre-existing file.
		h := sha256.New()
		sum := sha256.Sum256(tagged)
		if _, err = io.Copy(h, io.LimitReader(f, int64(len(tagged))+1)); err != nil || !bytes.Equal(h.Sum(nil), sum[:]) {
			return fmt.Errorf("unrecognized existing file")
		}
	} else {
		// NTFS can restore a previous creation timestamp when a filename is reused.
		identity.Created = actual.Created
		if identity.Index == 0 || actual != identity {
			return fmt.Errorf("published file identity changed")
		}
	}
	identity = actual
	record := spotifyCacheOwnership{External: exists, Version: 1, ID: id, File: asset.file, Title: asset.title, Artist: asset.artist,
		SHA256: fmt.Sprintf("%x", sha256.Sum256(tagged)), Identity: identity, Created: now.UTC()}
	payload, err := json.Marshal(record)
	if err != nil {
		return err
	}
	_, created, e := spotifyAtomicCreated(dir, spotifyCacheRecordName(asset.file), payload)
	if e != nil {
		return e
	}
	if !created {
		return fmt.Errorf("ownership record already exists")
	}
	return nil
}

// A persistent sidecar keeps the indexed URI and audio bytes unchanged.
const spotifySavedPrefix = ".unmute-saved-"

func spotifySavedNames(rows []os.DirEntry) map[string]bool {
	out := map[string]bool{}
	for _, r := range rows {
		if strings.HasPrefix(r.Name(), spotifySavedPrefix) && strings.HasSuffix(r.Name(), ".keep") && r.Type().IsRegular() {
			out[strings.TrimSuffix(strings.TrimPrefix(r.Name(), spotifySavedPrefix), ".keep")] = true
		}
	}
	return out
}
func spotifyIsSaved(root, file string) bool {
	d, e := spotifyCacheDirectory(root, false)
	if e != nil {
		return false
	}
	i, e := os.Lstat(filepath.Join(d, spotifySavedPrefix+file+".keep"))
	return e == nil && i.Mode().IsRegular()
}
func spotifySaveLocal(root, id string, asset spotifyAsset) error {
	spotifyManaged.Lock()
	defer spotifyManaged.Unlock()
	ok, e := spotifyVerifiedLocked(root, id, asset, time.Now())
	if e != nil {
		return e
	}
	if !ok {
		return fmt.Errorf("local track missing")
	}
	dir, e := spotifyCacheDirectory(root, false)
	if e != nil {
		return e
	}
	_, _, e = spotifyAtomicCreated(dir, spotifySavedPrefix+asset.file+".keep", []byte(id))
	return e
}
