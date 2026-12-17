package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/uvi0n/Unmute/internal/winutil"
)

var httpClient = &http.Client{Timeout: 20 * time.Second}

func getJSON(url string, v any) (int, error) {
	req, _ := http.NewRequest("GET", url, nil)
	req.Header.Set("User-Agent", "F_ckCensor")
	resp, err := httpClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return resp.StatusCode, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return resp.StatusCode, json.NewDecoder(resp.Body).Decode(v)
}

type trackMeta struct {
	Title, Artist, Cover string
	AlbumID              string
}

// fetchTrack берёт название, исполнителей и обложку из публичного API Яндекс Музыки.
func fetchTrack(id string) (trackMeta, error) {
	var resp struct {
		Result []struct {
			Title    string  `json:"title"`
			Version  *string `json:"version"`
			CoverURI string  `json:"coverUri"`
			Artists  []struct {
				Name string `json:"name"`
			} `json:"artists"`
			Albums []struct {
				ID json.Number `json:"id"`
			} `json:"albums"`
		} `json:"result"`
	}
	if _, err := getJSON("https://api.music.yandex.net/tracks/"+id, &resp); err != nil {
		return trackMeta{}, err
	}
	if len(resp.Result) == 0 {
		return trackMeta{}, fmt.Errorf("трек %s не найден", id)
	}
	t := resp.Result[0]
	m := trackMeta{Title: t.Title}
	if t.Version != nil && *t.Version != "" {
		m.Title += " (" + *t.Version + ")"
	}
	names := make([]string, len(t.Artists))
	for i, a := range t.Artists {
		names[i] = a.Name
	}
	m.Artist = strings.Join(names, ", ")
	m.Cover = coverURL(t.CoverURI)
	if len(t.Albums) > 0 {
		m.AlbumID = t.Albums[0].ID.String()
	}
	return m, nil
}

// fetchAlbum — название, исполнители и обложка альбома из публичного API Яндекс Музыки.
func fetchAlbum(id string) (trackMeta, error) {
	var resp struct {
		Result struct {
			Title    string `json:"title"`
			CoverURI string `json:"coverUri"`
			Artists  []struct {
				Name string `json:"name"`
			} `json:"artists"`
		} `json:"result"`
	}
	if _, err := getJSON("https://api.music.yandex.net/albums/"+id, &resp); err != nil {
		return trackMeta{}, err
	}
	names := make([]string, len(resp.Result.Artists))
	for i, a := range resp.Result.Artists {
		names[i] = a.Name
	}
	return trackMeta{Title: resp.Result.Title, Artist: strings.Join(names, ", "), Cover: coverURL(resp.Result.CoverURI)}, nil
}

// coverURL превращает coverUri Яндекс Музыки («host/path/%%») в ссылку на картинку 200×200.
func coverURL(uri string) string {
	if uri == "" {
		return ""
	}
	if !strings.Contains(uri, "://") {
		uri = "https://" + uri
	}
	return strings.Replace(uri, "%%", "200x200", 1)
}

// UpdateInfo — результат проверки новой версии программы.
type UpdateInfo struct {
	Checking bool   `json:"checking"`
	Checked  int64  `json:"checked"` // unix ms последней проверки
	Latest   string `json:"latest"`
	Newer    bool   `json:"newer"`
	URL      string `json:"url"`
	Message  string `json:"message"`
}

func (a *App) CheckUpdate() { go a.checkUpdate(false) }

func (a *App) checkUpdate(silent bool) {
	a.mu.Lock()
	if a.update.Checking {
		a.mu.Unlock()
		return
	}
	a.update.Checking = true
	a.mu.Unlock()
	a.changed()

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	rel, code, err := fetchRelease(ctx)
	u := a.recordRelease(rel, code, err)
	if silent && u.Newer {
		winutil.Notify("доступна новая версия Unmute", rel.TagName+" — откройте окно программы, вкладка «инфо»")
	}
}

// recordRelease запоминает результат проверки релиза для вкладки «инфо».
func (a *App) recordRelease(rel release, code int, err error) UpdateInfo {
	u := UpdateInfo{Checked: time.Now().UnixMilli()}
	switch {
	case code == 401 || code == 403 || code == 404:
		u.Message = "релиз недоступен · репозиторий закрыт, доступ ограничен или релиз отсутствует"
	case err != nil && code == 200:
		u.Message = "обновление отклонено · " + err.Error()
	case err != nil:
		fmt.Fprintln(os.Stderr, "[F_ckCensor] проверка обновлений:", err)
		if code != 0 {
			u.Message = fmt.Sprintf("github ответил ошибкой %d — попробуйте позже", code)
		} else {
			u.Message = "github не отвечает — попробуйте позже или включите vpn"
		}
	case newerVersion(a.Version, rel.TagName):
		u.Message = "версия в репозитории старее · откат отключён"
	case newerVersion(rel.TagName, a.Version):
		u.Latest, u.Newer, u.URL = rel.TagName, true, rel.HTMLURL
		u.Message = "доступна " + rel.TagName
	default:
		u.Latest = rel.TagName
		u.Message = "установлена последняя версия"
	}
	a.store.SetLastUpdateCheck(time.Now())

	a.mu.Lock()
	a.update = u
	a.mu.Unlock()
	a.changed()
	return u
}

// newerVersion сравнивает версии вида v1.2.3.
func newerVersion(latest, current string) bool {
	pa := strings.Split(strings.TrimPrefix(latest, "v"), ".")
	pb := strings.Split(strings.TrimPrefix(current, "v"), ".")
	for i := 0; i < max(len(pa), len(pb)); i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x > y
		}
	}
	return false
}
