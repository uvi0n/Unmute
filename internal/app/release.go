package app

import (
	"bytes"
	"debug/buildinfo"
	"debug/pe"
	"errors"
	"net/http"
	"os"
	"regexp"
	"runtime"
	"time"
)

const releaseURL = "https://api.github.com/repos/uvi0n/Unmute/releases?per_page=30"
const maxSize = 128 << 20

var stableTag = regexp.MustCompile(`^v(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})$`)
var previewName = regexp.MustCompile(`(?i)preview|offline|alpha|beta|nightly|pre-release|предпросмотр|превью|\brc[0-9]*\b`)
var digestPattern = regexp.MustCompile(`^sha256:[0-9a-fA-F]{64}$`)

var releaseClient = &http.Client{Timeout: 2 * time.Minute, CheckRedirect: func(req *http.Request, via []*http.Request) error {
	if len(via) != 1 || via[0].URL.Host != "github.com" || req.URL.Scheme != "https" || req.URL.Host != "release-assets.githubusercontent.com" || req.URL.User != nil {
		return errors.New("недопустимое перенаправление")
	}
	return nil
}}

func validateRelease(r release) error {
	if runtime.GOOS != "windows" || runtime.GOARCH != "amd64" {
		return errors.New("доступно только для Windows x64")
	}
	if r.Draft || r.Prerelease || !stableTag.MatchString(r.TagName) || previewName.MatchString(r.Name) || r.HTMLURL != RepoURL+"/releases/tag/"+r.TagName {
		return errors.New("нужен стабильный релиз Unmute из uvi0n/Unmute")
	}
	count := 0
	for _, asset := range r.Assets {
		if asset.Name != "Unmute.exe" {
			continue
		}
		count++
		if asset.URL != RepoURL+"/releases/download/"+r.TagName+"/Unmute.exe" || asset.Size <= 0 || asset.Size > maxSize || !digestPattern.MatchString(asset.Digest) {
			return errors.New("неверный адрес, размер или SHA-256 Unmute.exe")
		}
	}
	if count != 1 {
		return errors.New("ожидается один Unmute.exe для Windows")
	}
	return nil
}

// Ограничение происхождения и SHA-256 проверяются до проверки формата.
// Маркер связывает версию в приложении с тегом, не заменяя проверку хеша.
var verifyArtifact = verifyWindowsArtifact

func verifyWindowsArtifact(path, tag string) error {
	invalid := errors.New("файл не соответствует Unmute для Windows x64 " + tag)
	f, err := pe.Open(path)
	if err != nil {
		return invalid
	}
	defer f.Close()
	if f.Machine != pe.IMAGE_FILE_MACHINE_AMD64 || f.Characteristics&pe.IMAGE_FILE_DLL != 0 {
		return invalid
	}
	info, err := buildinfo.ReadFile(path)
	if err != nil || info.Path != "github.com/uvi0n/Unmute/cmd/F_ckCensor" {
		return invalid
	}
	raw, err := os.ReadFile(path)
	if err != nil || !bytes.Contains(raw, []byte("Unmute/Windows-x64/"+tag+";stable")) {
		return invalid
	}
	return nil
}
