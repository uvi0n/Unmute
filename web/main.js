(() => {
    'use strict';
    if (location.origin !== 'https://music.yandex.ru') return;

    const apiOrigins = new Set(['https://api.music.yandex.ru', 'https://api.music.yandex.net']);
    const source = 'unmute-extension';
    const nativeFetch = window.fetch;
    const nativeJson = Response.prototype.json;
    let enabled = false;
    let followEnabled = false;
    let downloadTimeout = 30000;
    let revision;
    let database;
    let initialReady;
    const ready = new Promise((resolve) => { initialReady = resolve; });
    const recent = new Map();
    const authenticatedFileResponses = new WeakSet();
    const protectedTracks = new Set();
    const failed = new Set();
    const bridge = new Map();
    const pendingAudio = new Map();
    const objectUrls = new Map();
    let stream = 0;
    let audioBytes = 0;

    function requestAsset(kind, id, timeout, signal) {
        if (signal?.aborted) return Promise.resolve(null);
        const key = ++stream;
        return new Promise((resolve) => {
            const cancel = () => {
                if (!bridge.has(key)) return;
                bridge.delete(key);
                window.postMessage({ source: 'unmute-page', type: 'cancel', stream: key }, location.origin);
                finish(null);
            };
            const timer = setTimeout(cancel, timeout);
            function finish(bytes) {
                clearTimeout(timer);
                signal?.removeEventListener('abort', cancel);
                resolve(bytes);
            }
            signal?.addEventListener('abort', cancel, { once: true });
            bridge.set(key, finish);
            window.postMessage({ source: 'unmute-page', type: 'asset', kind, id, stream: key, timeout }, location.origin);
        });
    }

    function evictAudio() {
        const [key, entry] = objectUrls.entries().next().value;
        URL.revokeObjectURL(entry.url);
        audioBytes -= entry.size;
        objectUrls.delete(key);
        recent.delete(entry.url);
    }

    function audioType(view) {
        const ascii = (at, text) => [...text].every((c, i) => view[at + i] === c.charCodeAt(0));
        if (ascii(0, 'ID3') || (view[0] === 0xff && (view[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
        if (ascii(0, 'fLaC')) return 'audio/flac';
        if (ascii(0, 'OggS')) return 'audio/ogg';
        if (ascii(4, 'ftyp')) return 'audio/mp4';
        if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return 'audio/wav';
        return null;
    }

    function playbackUrl(id, original, currentRevision, signal) {
        if (signal?.aborted) return null;
        if (signal) {
            // Отменяем фоновые загрузки другого трека при явном выборе песни.
            for (const [key, request] of pendingAudio) {
                if (key === original || request.users.size) continue;
                pendingAudio.delete(key);
                request.controller.abort();
            }
        }
        if (objectUrls.has(original)) {
            const entry = objectUrls.get(original);
            objectUrls.delete(original);
            objectUrls.set(original, entry);
            return entry.url;
        }
        if (!pendingAudio.has(original)) {
            if (pendingAudio.size >= 3) return null;
            const entry = { original, controller: new AbortController(), users: new Set() };
            entry.promise = requestAsset('audio', id, downloadTimeout, entry.controller.signal).then((bytes) => {
                if (entry.controller.signal.aborted || !readyToPatch() || currentRevision !== revision || !bytes?.byteLength) return null;
                // Формат — по сигнатуре: в базе не только MP3, но и FLAC, OGG и AAC в MP4.
                // Текст и страницы ошибок, пришедшие со статусом 200, отбрасываются.
                const type = audioType(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12)));
                if (!type) return null;
                const url = URL.createObjectURL(new Blob([bytes], { type }));
                while (objectUrls.size && (audioBytes + bytes.byteLength > 96 * 1024 * 1024 || objectUrls.size >= 6)) evictAudio();
                objectUrls.set(original, { url, size: bytes.byteLength });
                audioBytes += bytes.byteLength;
                return url;
            }).finally(() => {
                if (pendingAudio.get(original) === entry) pendingAudio.delete(original);
            });
            pendingAudio.set(original, entry);
        }
        const entry = pendingAudio.get(original);
        if (signal) {
            const release = () => {
                entry.users.delete(signal);
                if (!entry.users.size && pendingAudio.get(original) === entry) {
                    pendingAudio.delete(original);
                    entry.controller.abort();
                }
            };
            entry.users.add(signal);
            signal.addEventListener('abort', release, { once: true });
            return entry.promise.finally(() => signal.removeEventListener('abort', release));
        }
        return entry.promise;
    }

    // Окружение для фрагментов оригинального renderer: вместо глобальных переменных главного окна.
    const fkc = {
        __fkcGhost: new Set(),
        __fkcCovers: {},
        __fkcApiHeaders: null,
        __fkCensorEnabled: true,
        get __fkCensorMeta() { return database?.meta; },
        get __fkCensorReplacements() { return database?.replacements; },
    };
    const API_PREFIX = 'https://api.music.yandex.ru/';
    const localTracks = {};
    const getMeta = () => database?.meta ?? EMPTY_META;
    const albumMeta = (id) => getMeta().albums[id];
    const getReplacementUrl = (id) => asset(database?.replacements[id]?.url, 'audio');
    const codecFor = () => 'mp3';
    // Свои запросы идут той же cookie-сессией и с теми же служебными заголовками, что у клиента.
    // Ответ разбирается через перехваченный Response.json, поэтому проходит ту же подмену.
    function apiFetch(path, init) {
        const headers = { 'x-yandex-music-client': 'YandexMusicWebNext/1.0.0', ...fkc.__fkcApiHeaders, ...init?.headers };
        return nativeFetch.call(window, API_PREFIX + path, { ...init, headers, credentials: 'include' });
    }

    // Extracted from S4YN3X/F_ckCensor assets/inject.js (MIT, see LICENSE).
// Concatenated inside the browser adapter closure by the build.
    const resultOf = (data) => (data && typeof data === 'object' && !Array.isArray(data) && data.result !== undefined ? data.result : data);
    const RKN_DISCLAIMER = '65256e7f0ec8594f3459e3fa';
    const EMPTY_META = { tracks: {}, albums: {}, artists: {}, insertions: {}, trackAlbums: {} };
    const isEmpty = (o) => !o || Object.keys(o).length === 0;
    const idOf = (x) => String(x && typeof x === 'object' ? x.id : x).split(':')[0];
    const isNum = (x) => typeof x === 'string' && /^[0-9]+$/.test(x);
    const withoutMeta = (o) => { const r = Object.assign({}, o); delete r.__fckCensor; return r; };

    function insertAt(list, item, index) {
        let i = typeof index === 'number' ? index : -1;
        i = i < 0 ? list.length + i + 1 : i;
        list.splice(Math.max(0, Math.min(list.length, i)), 0, item);
    }

    const isTrackDto = (o) => 'title' in o && (Array.isArray(o.albums) || 'durationMs' in o || 'trackSource' in o || 'storageDir' in o);
    const isAlbumDto = (o) => 'title' in o && ('trackCount' in o || 'volumes' in o || 'albumType' in o || 'metaType' in o);
    const isArtistDto = (o) => 'name' in o && !('title' in o) && ('various' in o || 'composer' in o || 'cover' in o || 'genres' in o || 'counts' in o);

    function albumSpoof(id) {
        const raw = albumMeta(id);
        if (!raw) return null;
        const a = withoutMeta(raw);
        // трек-лист меняем только в ответе альбома (applyAlbumVolumes), здесь — счётчики
        if (Array.isArray(a.volumes)) {
            a.trackCount = a.volumes.reduce((n, v) => n + v.length, 0);
            a.type = a.trackCount > 1 ? 'album' : 'single';
        }
        delete a.volumes;
        if (a.coverUri) {
            if (!a.ogImage) a.ogImage = a.coverUri;
            if (!a.cover) a.cover = { uri: a.coverUri };
        }
        if (a.year === undefined && a.releaseDate) a.year = new Date(a.releaseDate).getFullYear();
        else if (a.releaseDate === undefined && a.year) a.releaseDate = new Date(a.year, 0, 1, 11).toJSON();
        return isEmpty(a) ? null : a;
    }

    function applyArtist(a) {
        const s = getMeta().artists[idOf(a)];
        if (s) Object.assign(a, withoutMeta(s));
    }

    // Удалённого альбома (или альбома с таким id нет вовсе) API отдаёт заглушку { id, error: 'not-found' }.
    // Если альбом есть в списке замен, собираем его из записи: клиент покажет его как обычный
    // альбомы, которых нет в Яндекс Музыке (удалены или созданы в базе): их ищет поиск
    const goneAlbums = new Set();
    const ALBUM_DEFAULTS = {
        title: 'Без названия', type: 'album', metaType: 'music', availableForPremiumUsers: true, availableForMobile: true,
        availablePartially: false, labels: [], genre: '', artists: [], trackCount: 0, likesCount: 0, recent: false,
        veryImportant: false, bests: [], disclaimers: [], sortOrder: 'asc',
    };
    // Чего нет в записи, берём по порядку: название волны альбома (Яндекс отдаёт его и у удалённого),
    // запомненный вид альбома, пока он был доступен, исполнителей по трекам альбома
    function reviveAlbum(a) {
        const id = String(idOf(a));
        goneAlbums.add(id);
        delete a.error;
        if (a.title === undefined && a.customWave && a.customWave.title) {
            a.title = a.customWave.title;
            rememberSeenAlbum(id, Object.assign({}, seenAlbums[id], { title: a.title }));
        }
        const seen = seenAlbums[id] || {};
        // названия нет нигде: оно есть в волне ответа with-tracks — запрашиваем его один раз
        if (a.title === undefined && !seen.title && !albumAsked.has(id + '/wave') && fkc.__fkcApiHeaders) {
            albumAsked.add(id + '/wave');
            apiFetch('albums/' + id + '/with-tracks').then((r) => r.json()).catch(() => {});
        }
        for (const [k, v] of Object.entries(seen)) if (a[k] === undefined) a[k] = v;
        const fc = (albumMeta(id) || {}).__fckCensor || {};
        if ((!Array.isArray(a.artists) || !a.artists.length) && Array.isArray(fc.trackArtists)) a.artists = fc.trackArtists;
        for (const [k, v] of Object.entries(ALBUM_DEFAULTS)) if (a[k] === undefined) a[k] = Array.isArray(v) ? [] : v;
        a.available = true;
    }

    // Альбомы из ответов API (уже с подменой): по ним строим альбом трека, перенесённого
    // в другой альбом. Названия нет — запрашиваем альбом один раз, ответ попадёт сюда же.
    // Альбомы из базы ещё и запоминаем: если Яндекс удалит альбом, его название, год
    // и исполнители останутся (в записи базы их может не быть)
    const SEEN_ALBUMS = 'fkc-seen-albums';
    const seenAlbums = (() => {
        try { return JSON.parse(localStorage.getItem(SEEN_ALBUMS) || '{}') || {}; } catch (_) { return {}; }
    })();
    let seenSaveTimer = 0;
    function rememberSeenAlbum(id, keep) {
        seenAlbums[id] = keep;
        if (!albumMeta(id)) return;
        clearTimeout(seenSaveTimer);
        seenSaveTimer = setTimeout(() => {
            const out = {};
            for (const [k, v] of Object.entries(seenAlbums)) if (albumMeta(k)) out[k] = v;
            try { localStorage.setItem(SEEN_ALBUMS, JSON.stringify(out)); } catch (_) {}
        }, 1000);
    }
    const albumAsked = new Set();
    function seenAlbum(id) {
        if (!seenAlbums[id] && !albumAsked.has(id) && fkc.__fkcApiHeaders) {
            albumAsked.add(id);
            apiFetch('albums/' + id).then((r) => r.json()).catch(() => {});
        }
        return seenAlbums[id];
    }

    function applyAlbum(a) {
        const s = albumSpoof(idOf(a));
        const revived = !!(s && a.error);
        if (revived) reviveAlbum(a);
        if (s) Object.assign(a, s);
        if (!revived && a.title && !a.error && 'trackCount' in a) {
            const keep = {};
            for (const k of ['title', 'year', 'releaseDate', 'genre', 'artists', 'labels'])
                if (a[k] !== undefined) keep[k] = a[k];
            rememberSeenAlbum(String(idOf(a)), keep);
        }
        // сингл: название, обложка и исполнители берутся из подмены его единственного трека
        if (Array.isArray(a.volumes) && a.volumes.length === 1 && a.volumes[0].length === 1) {
            const ts = getMeta().tracks[idOf(a.volumes[0][0])];
            if (ts) for (const k of ['coverUri', 'title', 'artists']) if (k in ts) a[k] = ts[k];
        }
        return !!s;
    }

    // треки, прошедшие через подмену: id → { durationMs, albumId, artistId } (последние ~2000).
    // Нужны для «сейчас играет», когда плеер сам их не сообщил
    const knownTracks = new Map();
    function rememberTrack(t) {
        const id = String(idOf(t));
        const info = {
            durationMs: t.durationMs > 0 ? t.durationMs : 0,
            albumId: t.albums && t.albums[0] && t.albums[0].id != null ? String(t.albums[0].id) : '',
            artistId: t.artists && t.artists[0] && t.artists[0].id != null ? String(t.artists[0].id) : '',
        };
        if (knownTracks.has(id)) knownTracks.delete(id);
        knownTracks.set(id, info);
        if (knownTracks.size > 2000) knownTracks.delete(knownTracks.keys().next().value);
    }
    fkc.__fkcTrackInfo = (id) => knownTracks.get(String(id)) || null;
    const askedTracks = new Set();
    fkc.__fkcAskTrack = (id) => {
        id = String(id);
        if (askedTracks.has(id)) return; // данные трека отдаются и без входа
        askedTracks.add(id);
        apiFetch('tracks?track-ids=' + encodeURIComponent(id)).then((r) => r.json()).catch(() => {});
    };

    function applyTrack(t) {
        const id = idOf(t);
        // загруженный трек (свой, UGC): у него есть только coverUri, а экран «Моей волны» берёт
        // обложку из ogImage и без неё показывает заглушку
        if (t.trackSource === 'UGC' && t.coverUri && !t.ogImage) t.ogImage = t.coverUri;
        const m = getMeta();
        const raw = m.tracks[id];
        const s = raw ? withoutMeta(raw) : {};
        // Своя подмена пользователя поверх подмены из базы
        const local = fkc.__fkCensorEnabled === true ? localTracks[id] : null;
        if (local && local.title) s.title = local.title;
        if (local && local.durationMs) s.durationMs = local.durationMs;
        const unblock = !!getReplacementUrl(id);
        // У трека может не быть своей подмены, но его альбом подменён: тогда трек всё равно
        // получает обложку альбома и, если включено, исполнителей альбома
        if (!isEmpty(s) || unblock) {
            if (s.coverUri && !s.ogImage) s.ogImage = s.coverUri;
            Object.assign(t, s);
        }
        if (unblock) {
            if (t.available === false || t.error) fkc.__fkcGhost.add(String(id));
            // недоступный трек с заменой — делаем доступным, звук подставит хук file-info
            t.available = true;
            delete t.error;
        }
        (t.artists || []).forEach(applyArtist);
        // текст песни из базы: кнопка текста и синхронный текст в плеере
        const lyr = lyricsOf(id);
        if (lyr) {
            t.lyricsInfo = { hasAvailableTextLyrics: true, hasAvailableSyncLyrics: lyr.sync };
            t.lyricsAvailable = true;
        }

        // Трек из чужого альбома, вставленный базой в трек-лист другого альбома: в карточке
        // трека остаётся его настоящий альбом, и ссылка «альбом трека» ведёт туда. Ведём в тот,
        // куда его поставили
        const movedTo = m.trackAlbums[id];
        if (movedTo && Array.isArray(t.albums) && t.albums.length && !(Array.isArray(s.albums) && s.albums.length) &&
            !t.albums.some((a) => String(idOf(a)) === String(movedTo))) {
            const as = albumSpoof(movedTo) || {};
            const pos = trackPositionIn(movedTo, id);
            t.albums = [Object.assign({ title: '', available: true }, seenAlbum(String(movedTo)), as,
                { id: Number(movedTo) }, pos ? { trackPosition: pos } : {})];
        }

        if (Array.isArray(t.albums) && t.albums.length) {
            let spoofedAlbum = Array.isArray(s.albums) && s.albums.length > 0;
            for (const a of t.albums) if (applyAlbum(a)) spoofedAlbum = true;
            if (spoofedAlbum) {
                for (const a of t.albums) {
                    const uri = (a.cover && a.cover.uri) || a.coverUri || a.ogImage;
                    if (!('coverUri' in s) && !('ogImage' in s) && uri) t.coverUri = t.ogImage = uri;
                    const fc = (albumMeta(idOf(a)) || {}).__fckCensor || {};
                    if (!('artists' in s) && a.artists && fc.replaceArtistsInAlbumVolumes) t.artists = a.artists;
                }
            }
        } else {
            // у удалённых треков альбомов нет — подставляем альбом из списка, если трек в нём есть
            const albumId = m.trackAlbums[id];
            if (albumId) {
                const as = albumSpoof(albumId) || {};
                t.albums = [Object.assign({ id: Number(albumId), title: as.title || '', available: true }, as)];
                if (!t.coverUri && as.coverUri) t.coverUri = t.ogImage = as.coverUri;
            }
        }
        if ((!isEmpty(s) || unblock) && t.available && Array.isArray(t.disclaimers)) {
            t.disclaimers = t.disclaimers.filter((d) => !String(d).includes(RKN_DISCLAIMER));
        }
        // обложку, которую увидит клиент, запоминаем для истории F_ckCensor:
        // у удалённых треков публичный API обложки не отдаёт
        if (unblock && t.coverUri) fkc.__fkcCovers[id] = t.coverUri;
    }

    // Место трека в трек-листе альбома из базы: { volume, index }, с единицы, как у API
    function trackPositionIn(albumId, trackId) {
        const vols = (albumMeta(albumId) || {}).volumes;
        if (!Array.isArray(vols)) return null;
        for (let v = 0; v < vols.length; v++) {
            const i = vols[v].findIndex((x) => String(x && typeof x === 'object' ? x.id : x) === String(trackId));
            if (i >= 0) return { volume: v + 1, index: i + 1 };
        }
        return null;
    }

    function walk(v, depth) {
        if (!v || typeof v !== 'object' || depth > 14) return;
        if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
        if (v.id != null) {
            // запоминаем уже после подмены: у удалённых треков длительность и альбом — из неё
            if (isTrackDto(v)) { applyTrack(v); rememberTrack(v); }
            else if (isAlbumDto(v)) applyAlbum(v);
            else if (isArtistDto(v)) applyArtist(v);
        }
        for (const k in v) {
            const x = v[k];
            if (x && typeof x === 'object') walk(x, depth + 1);
        }
    }

    function insertionsFor(artistId, type) {
        const seen = new Set();
        return ((getMeta().insertions[artistId] || {})[type] || []).filter((x) => {
            const id = String(x.releaseId);
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }
    const CUSTOM_BASE = 600000000000000;
    const CUSTOM_LIMIT = 1000000;
    const BASE_CUSTOM_BASE = CUSTOM_BASE + CUSTOM_LIMIT;
    function isCustomId(id) {
        const n = Number(String(id).split(':')[0]);
        return n >= CUSTOM_BASE && n < BASE_CUSTOM_BASE + CUSTOM_LIMIT;
    }

    // Свой трек из базы в том же виде, что и свой трек пользователя: название, исполнители
    // и длительность — из записи трека, альбом — тот, в трек-лист которого он вставлен
    function baseCustomTrack(id) {
        if (Number(id) < BASE_CUSTOM_BASE || !getReplacementUrl(id)) return null;
        const m = getMeta();
        const t = m.tracks[id] || {};
        const albumId = m.trackAlbums[id];
        const al = (albumId && albumMeta(albumId)) || {};
        const fc = al.__fckCensor || {};
        // у удалённого альбома в записи может не быть названия — берём запомненное
        const seen = (albumId && seenAlbums[albumId]) || {};
        return {
            custom: true, title: t.title, durationMs: t.durationMs, albumId,
            albumTitle: seen.title, albumArtists: seen.artists || fc.trackArtists,
            artists: t.artists || al.artists || seen.artists || fc.trackArtists || [],
        };
    }
    function lyricsOf(id) {
        const raw = getMeta().tracks[String(id)];
        const url = raw && raw.__fckCensor && raw.__fckCensor.lyrics;
        if (typeof url !== 'string' || !url) return null;
        const full = url.includes('://') ? url : 'https://' + url;
        return { url: full, sync: full.split('?')[0].toLowerCase().endsWith('.lrc') };
    }
    function lrcToText(lrc) {
        const out = [];
        for (const raw of String(lrc).split(String.fromCharCode(10))) {
            let line = raw.trim();
            let tagged = false;
            while (line.startsWith('[') && line.includes(']')) { line = line.slice(line.indexOf(']') + 1).trim(); tagged = true; }
            if (tagged && !line && raw.includes(':') && !/[0-9]:[0-9]/.test(raw)) continue; // служебная строка
            out.push(line);
        }
        return out.join(String.fromCharCode(10)).trim();
    }
    // Объект трека в том виде, в каком его отдаёт API
    function customTrackDto(id) {
        const local = (fkc.__fkcLocalTracks || {})[String(id)];
        const rec = local && local.custom ? local : baseCustomTrack(String(id));
        if (!rec) return null;
        const al = (rec.albumId && albumMeta(rec.albumId)) || {};
        const cover = al.coverUri || rec.albumCover || '';
        const album = {
            id: Number(rec.albumId) || 0,
            title: al.title || rec.albumTitle || '',
            type: 'album',
            metaType: 'music',
            coverUri: cover,
            ogImage: cover,
            artists: al.artists || rec.albumArtists || [],
            labels: [],
            available: true,
            availableForPremiumUsers: true,
            trackPosition: { volume: 1, index: 1 },
        };
        return {
            id: Number(id),
            realId: String(id),
            title: rec.title || 'Без названия',
            available: true,
            availableForPremiumUsers: true,
            availableFullWithoutPermission: true,
            availableForOptions: [],
            disclaimers: [],
            storageDir: '',
            durationMs: rec.durationMs || 0,
            fileSize: 0,
            artists: rec.artists || [],
            albums: [album],
            coverUri: cover,
            ogImage: cover,
            lyricsAvailable: !!lyricsOf(id),
            lyricsInfo: { hasAvailableTextLyrics: !!lyricsOf(id), hasAvailableSyncLyrics: !!(lyricsOf(id) || {}).sync },
            type: 'music',
            rememberPosition: false,
            trackSharingFlag: 'COVER_ONLY',
            trackSource: 'OWN',
        };
    }
    // API Яндекс Музыки отдаёт и удалённые треки; ответ тоже пройдёт через подмену
    async function fetchTracks(ids) {
        if (!ids.length) return [];
        const r = await apiFetch('tracks?track-ids=' + ids.join(','));
        return ((await r.json()).result) || [];
    }

    async function fetchAlbums(ids) {
        if (!ids.length) return [];
        // альбомы из базы без названия ни в записи, ни в запомненном: если Яндекс их удалил,
        // название есть только в волне ответа with-tracks — берём его до запроса списка
        // один раз на альбом: если волны с названием нет, повторный запрос ничего не даст
        const untitled = ids.filter((id) => { const r = albumMeta(id); return r && !r.title && !(seenAlbums[id] && seenAlbums[id].title) && !albumAsked.has(id + '/wave'); });
        untitled.forEach((id) => albumAsked.add(id + '/wave'));
        await Promise.all(untitled.map((id) => apiFetch('albums/' + id + '/with-tracks').then((r) => r.json()).catch(() => {})));
        const r = await apiFetch('albums?album-ids=' + ids.join(','), { method: 'POST' });
        return ((await r.json()).result) || [];
    }

    // Трек-лист альбома из списка (возвращает удалённые треки в альбом)
    // richHint: что просил клиент (?richTracks=true/false); без подсказки — по содержимому ответа
    async function applyAlbumVolumes(albumId, data, richHint) {
        const raw = albumMeta(albumId);
        if (!raw || !Array.isArray(raw.volumes) || !data || typeof data !== 'object') return;
        const ids = raw.volumes.map((v) => v.map(idOf));
        const all = ids.flat();
        const rich = typeof richHint === 'boolean' ? richHint
            : (data.volumes || []).some((v) => v.some((x) => x && typeof x === 'object' && 'title' in x));
        if (rich) {
            const have = new Map();
            (data.volumes || []).flat().forEach((t) => have.set(idOf(t), t));
            const missing = all.filter((i) => !have.has(i));
            for (const t of await fetchTracks(missing)) have.set(idOf(t), t);
            if (all.some((i) => !have.has(i))) return;
            data.volumes = ids.map((v) => v.map((i) => have.get(i)));
        } else {
            data.volumes = ids.map((v) => v.map((i) => ({ id: isNum(i) ? Number(i) : i })));
        }
        data.trackCount = all.length;
        if (data.pager) data.pager = Object.assign({}, data.pager, { page: 0, perPage: Math.max(data.pager.perPage || 0, all.length), total: all.length });
    }

    // Порядок популярности треков исполнителя из базы (админка берёт его с Deezer):
    // artists[id].__fckCensor.popular — id треков, самые популярные первыми
    function popularOrder(artistId) {
        const a = getMeta().artists[artistId];
        const list = a && a.__fckCensor && a.__fckCensor.popular;
        return Array.isArray(list) ? list.map(String) : [];
    }
    // вставки треков исполнителя: сначала по популярности, остальные — как в базе
    function artistTrackInsertions(artistId) {
        const ins = insertionsFor(artistId, 'tracks');
        const order = popularOrder(artistId);
        if (!order.length) return ins;
        const rank = (x) => { const i = order.indexOf(String(x.releaseId)); return i < 0 ? order.length : i; };
        return ins.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map((e) => e.x);
    }

    async function insertArtistTracks(artistId, data) {
        const body = Array.isArray(data) ? data : resultOf(data);
        if (!body || typeof body !== 'object' || (body.pager && body.pager.page > 0)) return;
        // у исполнителя, чьи треки удалили, Яндекс отдаёт только pager — без списка tracks
        if (!Array.isArray(body) && !Array.isArray(body.tracks)) {
            if (!body.pager) return;
            body.tracks = [];
        }
        const list = Array.isArray(body) ? body : body.tracks;
        const ins = artistTrackInsertions(artistId).filter((x) => !list.some((t) => idOf(t) === String(x.releaseId)));
        if (!ins.length) return;
        // свои треки (созданные в базе) Яндекс не знает — берём из записи
        const real = ins.map((x) => String(x.releaseId)).filter((id) => !isCustomId(id));
        const fetched = real.length ? await fetchTracks(real) : [];
        let added = 0;
        for (const x of ins) {
            const id = String(x.releaseId);
            const t = isCustomId(id) ? customTrackDto(id) : fetched.find((f) => idOf(f) === id);
            if (t) { insertAt(list, t, x.index); added++; }
        }
        const pager = !Array.isArray(body) && body.pager;
        if (pager && typeof pager.total === 'number') {
            pager.total += added;
            // perPage 0 — клиент решит, что на странице нет ни одного трека
            if (typeof pager.perPage === 'number' && pager.perPage < list.length) pager.perPage = list.length;
        }
    }

    function insertArtistTrackIds(artistId, data) {
        const list = Array.isArray(data) ? data : data && (data.trackIds || data.ids);
        if (!Array.isArray(list)) return;
        const asNumber = typeof list[0] === 'number';
        for (const x of artistTrackInsertions(artistId)) {
            const id = String(x.releaseId);
            if (list.some((y) => String(y) === id)) continue;
            insertAt(list, asNumber && isNum(id) ? Number(id) : id, x.index);
        }
    }

    // Место альбома в профиле исполнителя: число — позиция (как в FckCensor), без числа — по дате
    // выхода, среди остальных релизов; null — не добавлять (такие в список вставок не попадают)
    const albumDate = (a) => {
        const d = a && (a.releaseDate || (a.year ? String(a.year) + '-01-01' : ''));
        const t = d ? Date.parse(d) : NaN;
        return isNaN(t) ? null : t;
    };
    // список отсортирован от новых к старым: ставим перед первым, который старше
    function insertByDate(list, item, d, dateOf) {
        let i = d == null ? -1 : list.findIndex((x) => { const xd = dateOf(x); return xd != null && xd < d; });
        if (i < 0) i = list.length;
        list.splice(i, 0, item);
    }

    // Все альбомы исполнителя приходят страницами по дате (?page=N&sort-by=year). Альбом «по дате»
    // попадает на страницу, в чей промежуток дат он входит: от конца прошлой страницы до конца этой
    const albumPages = {}; // artistId → { page, last } — дата последнего альбома прошлой страницы
    async function insertArtistAlbums(artistId, data, url) {
        const list = Array.isArray(data) ? data : data && data.albums;
        if (!Array.isArray(list)) return;
        const pager = data && !Array.isArray(data) ? data.pager : null;
        const page = pager ? pager.page || 0 : 0;
        const size = pager ? pager.perPage || list.length : list.length;
        const isLast = !pager || list.length < size || (page + 1) * size >= (pager.total || 0);
        const byYear = !url || url.includes('sort-by=year');
        const seen = albumPages[artistId];
        const prev = page === 0 ? Infinity : seen && seen.page === page - 1 ? seen.last : null;
        const dates = list.map(albumDate).filter((x) => x != null);
        const last = dates.length ? dates[dates.length - 1] : null;
        albumPages[artistId] = { page, last };

        const all = insertionsFor(artistId, 'albums').filter((x) => !list.some((a) => idOf(a) === String(x.releaseId)));
        if (!all.length) return;
        const fixed = page === 0 ? all.filter((x) => typeof x.index === 'number') : [];
        const byDate = all.filter((x) => typeof x.index !== 'number');
        const fetched = await fetchAlbums(fixed.concat(byDate).map((x) => String(x.releaseId)));
        const get = (x) => fetched.find((f) => idOf(f) === String(x.releaseId) && !f.error);
        for (const x of fixed) { const a = get(x); if (a) insertAt(list, a, x.index); }
        for (const x of byDate) {
            const a = get(x);
            if (!a) continue;
            const d = albumDate(a);
            if (!byYear) { if (page === 0) list.push(a); continue; }
            const fits = prev != null && (d == null ? isLast : d < prev && (last == null || d >= last || isLast));
            if (fits) insertByDate(list, a, d, albumDate);
        }
        // в общем числе — все вставки, чтобы клиент правильно считал страницы
        if (pager && typeof pager.total === 'number') pager.total += all.length;
    }

    // Блок «Популярные альбомы» в профиле исполнителя (/artists/{id}/blocks/artist-albums):
    // { items: [{ type: 'album_item', data: { album: { id, title, cover: { uri } }, artists, releaseDate } }] }.
    // Здесь альбомы урезанные, общий обход их не узнаёт — подменяем отдельно и добавляем свои
    function albumItemSpoof(it) {
        const al = it && it.data && it.data.album;
        if (!al || al.id == null) return;
        const sp = albumSpoof(idOf(al));
        if (!sp) return;
        if (sp.title) al.title = sp.title;
        if (sp.coverUri) al.cover = Object.assign({}, al.cover, { uri: sp.coverUri });
        if (Array.isArray(sp.artists) && sp.artists.length) it.data.artists = sp.artists;
        if (sp.releaseDate) it.data.releaseDate = sp.releaseDate;
    }

    function albumItemFrom(a) {
        const date = a.releaseDate || (a.year ? new Date(a.year, 0, 1, 12).toJSON() : undefined);
        return {
            type: 'album_item',
            data: {
                album: {
                    id: a.id,
                    title: a.title || '',
                    cover: { uri: a.coverUri || (a.cover && a.cover.uri) || '' },
                    contentRestrictions: { available: true, disclaimers: [] },
                },
                artists: (a.artists || []).map((ar) => ({ id: ar.id, name: ar.name, cover: ar.cover, various: !!ar.various })),
                releaseDate: date,
            },
        };
    }

    async function artistAlbumBlock(artistId, data) {
        const body = resultOf(data);
        const items = body && Array.isArray(body.items) ? body.items : null;
        if (!items) return;
        items.forEach(albumItemSpoof);
        const has = (rid) => items.some((it) => it && it.data && it.data.album && idOf(it.data.album) === String(rid));
        const ins = insertionsFor(artistId, 'albums').filter((x) => !has(x.releaseId));
        if (!ins.length) return;
        // альбомы целиком — через тот же API: удалённые оживут из записи
        const fetched = await fetchAlbums(ins.map((x) => String(x.releaseId)));
        const itemDate = (it) => albumDate(it && it.data);
        for (const x of ins) {
            const a = fetched.find((f) => idOf(f) === String(x.releaseId));
            if (!a || a.error) continue;
            if (typeof x.index === 'number') insertAt(items, albumItemFrom(a), x.index);
            else insertByDate(items, albumItemFrom(a), albumDate(a), itemDate);
        }
    }

    // Страница исполнителя собирается по скелету (/artists/{id}/skeletons/...): список блоков,
    // которые клиент потом загружает. У исполнителя без своих альбомов блока альбомов в нём нет —
    // и альбомам из базы негде показаться. Ставим блок туда же, где он у остальных исполнителей
    // То же для «Популярных треков»: у исполнителя, чьи треки в Яндексе удалили, этого блока нет.
    // Блок берёт треки из /artists/{id}/tracks — туда треки из базы уже вставляются
    function ensureTracksBlock(artistId, data) {
        if (!insertionsFor(artistId, 'tracks').length) return;
        const body = resultOf(data);
        if (!body || !Array.isArray(body.blocks)) return;
        let found = false, wrapper = null;
        const lists = [];
        const scan = (blocks) => {
            if (!Array.isArray(blocks)) return;
            lists.push(blocks);
            for (const b of blocks) {
                if (!b || typeof b !== 'object') continue;
                if (b.type === 'ARTIST_POPULAR_TRACKS') found = true;
                if (b.type === 'ARTIST_POPULAR_TRACKS_AND_RELEASES' && !wrapper) wrapper = b;
                const d = b.data || {};
                if (Array.isArray(d.tabs)) d.tabs.forEach((t) => scan(t && t.blocks));
                scan(d.blocks);
            }
        };
        scan(body.blocks);
        if (found) return;
        const block = {
            id: 'artist_popular_tracks',
            type: 'ARTIST_POPULAR_TRACKS',
            data: {
                title: 'Популярные треки',
                showPolicy: 'SHOW_AND_LOAD',
                viewAllAction: { deeplink: 'yandexmusic://artist/' + artistId + '/all/tracks', weblink: '/artist/' + artistId + '/tracks' },
                source: { uri: '/artists/' + artistId + '/tracks', countWeb: 0, count: 0 },
            },
        };
        if (wrapper) {
            wrapper.data = wrapper.data || {};
            wrapper.data.blocks = Array.isArray(wrapper.data.blocks) ? wrapper.data.blocks : [];
            wrapper.data.blocks.unshift(block);
            return;
        }
        // вкладка «Артист» — список, где лежат «Знакомое вам» или альбомы; блок — первым
        const list = lists.find((l) => l.some((b) => b && (b.type === 'FAMILIAR_YOU_AND_ARTIST_PICK' || b.type === 'ARTIST_ALBUMS'))) || lists[0];
        list.unshift({ id: 'artist_popular_tracks_and_releases', type: 'ARTIST_POPULAR_TRACKS_AND_RELEASES', data: { blocks: [block] } });
    }

    function ensureAlbumsBlock(artistId, data) {
        if (!insertionsFor(artistId, 'albums').length) return;
        const body = resultOf(data);
        if (!body || !Array.isArray(body.blocks)) return;
        let found = false;
        const lists = [];
        const scan = (blocks) => {
            if (!Array.isArray(blocks)) return;
            lists.push(blocks);
            for (const b of blocks) {
                if (!b || typeof b !== 'object') continue;
                if (b.type === 'ARTIST_ALBUMS') found = true;
                const d = b.data || {};
                if (Array.isArray(d.tabs)) d.tabs.forEach((t) => scan(t && t.blocks));
                scan(d.blocks);
            }
        };
        scan(body.blocks);
        if (found) return;
        // список вкладки «Артист»: в нём лежат популярные треки и «Знакомое вам»
        const list = lists.find((l) => l.some((b) => b && (b.type === 'ARTIST_POPULAR_TRACKS_AND_RELEASES' || b.type === 'FAMILIAR_YOU_AND_ARTIST_PICK'))) || lists[0];
        const after = ['FAMILIAR_YOU_AND_ARTIST_PICK', 'ARTIST_POPULAR_TRACKS_AND_RELEASES']
            .map((t) => list.findIndex((b) => b && b.type === t)).find((i) => i >= 0);
        list.splice(after === undefined ? Math.min(1, list.length) : after + 1, 0, {
            id: 'artist_albums',
            type: 'ARTIST_ALBUMS',
            data: {
                title: 'Популярные альбомы',
                showPolicy: 'SHOW_AND_LOAD',
                viewAllAction: { deeplink: 'yandexmusic://artist/' + artistId + '/all/albums', weblink: '/artist/' + artistId + '/albums' },
                source: { uri: '/artists/' + artistId + '/blocks/artist-albums', countWeb: 0, count: 0 },
            },
        });
    }
    function makeDownloadInfo(base, trackId, url, quality) {
        const di = Object.assign({}, base && !('error' in base) ? base : {});
        delete di.key;
        return Object.assign(di, {
            trackId: String(trackId),
            realId: String(trackId),
            quality: di.quality || quality || 'nq',
            codec: codecFor(trackId, url),
            bitrate: 320,
            transport: 'raw',
            gain: false,
            urls: [url],
            url,
        });
    }
    function sameAudio(src, url) {
        return src === url || (src.startsWith(url) && '?&#'.includes(src.charAt(url.length)));
    }
    const normText = (x) => String(x || '').toLowerCase().replace(/ё/g, 'е').replace(/[^0-9a-zа-я]+/g, ' ').trim();
    let searchIndex = null, searchIndexFor = null, searchIndexBuilding = null;

    async function buildSearchIndex() {
        const m = getMeta();
        const tracks = [], albums = [];
        const ids = new Set();
        for (const [albumId, al] of Object.entries(m.albums)) {
            for (const vol of al.volumes || []) for (const x of vol) ids.add(String(idOf(x)));
            ids.add('album:' + albumId);
        }
        const trackIds = [...ids].filter((x) => !x.startsWith('album:'));
        // свои треки — сразу, удалённые — после ответа API (подмена отметит их как недоступные)
        const real = trackIds.filter((id) => !isCustomId(id));
        // пачки по 100 — параллельно, не больше четырёх разом
        const chunks = [];
        for (let i = 0; i < real.length; i += 100) chunks.push(real.slice(i, i + 100));
        const dtoById = new Map();
        for (let i = 0; i < chunks.length; i += 4) {
            const got = await Promise.all(chunks.slice(i, i + 4).map((c) => fetchTracks(c).catch(() => [])));
            for (const list of got) for (const d of list) if (d) dtoById.set(String(idOf(d)), d);
        }
        const artistsOf = (list) => (list || []).map((a) => a && a.name).filter(Boolean).join(', ');
        for (const id of trackIds) {
            const dto = isCustomId(id) ? customTrackDto(id) : dtoById.get(id);
            // живой трек Яндекс найдёт сам — кроме переименованного базой: по новому названию не найдёт
            const renamed = !!(m.tracks[id] && m.tracks[id].title);
            if (!dto || (!isCustomId(id) && !fkc.__fkcGhost.has(id) && !renamed)) continue;
            const title = dto.title || '';
            tracks.push({ id, dto, key: normText(title + ' ' + artistsOf(dto.artists)), title: normText(title) });
        }
        const albumIds = Object.keys(m.albums);
        let fetched = [];
        try { fetched = await fetchAlbums(albumIds); } catch (_) {}
        for (const a of fetched) {
            const id = String(idOf(a));
            if (!a || a.error || !goneAlbums.has(id)) continue;
            albums.push({ id, dto: a, key: normText((a.title || '') + ' ' + artistsOf(a.artists)), title: normText(a.title) });
        }
        return { tracks, albums, artists: await searchableArtists(m) };
    }

    // Исполнители, которым база вставляет релизы, но в Яндексе у них не осталось ни одного трека
    // (всё удалили): страница есть, а поиск Яндекса таких не показывает
    async function searchableArtists(m) {
        const ids = Object.keys(m.insertions).filter(isNum);
        const out = [];
        const chunks = [];
        for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
        for (let i = 0; i < chunks.length; i += 4) {
            const got = await Promise.all(chunks.slice(i, i + 4).map(async (c) => {
                try {
                    const r = await apiFetch('artists', { method: 'POST', body: new URLSearchParams({ 'artist-ids': c.join(',') }) });
                    return ((await r.json()) || {}).result || [];
                } catch (_) { return []; }
            }));
            for (const a of got.flat()) {
                if (!a || a.id == null || !a.name) continue;
                const c = a.counts || {};
                if (c.tracks || c.directAlbums || c.alsoTracks) continue;
                const id = String(a.id);
                if (a.cover && a.cover.uri) artistCovers[id] = a.cover;
                applyArtist(a);
                // счётчики — по тому, что вставит база, а не нули Яндекса
                const ins = m.insertions[id] || {};
                a.counts = Object.assign({}, c, { tracks: (ins.tracks || []).length, directAlbums: (ins.albums || []).length });
                out.push({ id, dto: a, key: normText(a.name), title: normText(a.name) });
            }
        }
        return out;
    }

    async function getSearchIndex() {
        const m = getMeta();
        if (searchIndex && searchIndexFor === m) return searchIndex;
        if (!searchIndexBuilding) {
            searchIndexBuilding = buildSearchIndex().then((ix) => { searchIndex = ix; searchIndexFor = m; return ix; })
                .finally(() => { searchIndexBuilding = null; });
        }
        return searchIndexBuilding;
    }

    async function mergeSearch(url, data) {
        const body = resultOf(data);
        if (!body || !Array.isArray(body.results)) return;
        let text = body.text || '', types = [];
        try { const u = new URL(url); text = u.searchParams.get('text') || text; types = (u.searchParams.get('type') || '').split(','); } catch (_) {}
        const words = normText(text).split(' ').filter(Boolean);
        if (!words.length) return;
        // первая страница; вкладка «Треки» или «Альбомы» — только свой тип
        try { if (Number(new URL(url).searchParams.get('page') || 0) > 0) return; } catch (_) {}
        const want = (t) => !types.length || !types[0] || types.includes(t);
        const ix = await getSearchIndex();
        const match = (e) => words.every((w) => e.key.includes(w));
        // сначала точное совпадение названия, потом — начало названия
        const score = (e) => (e.title === words.join(' ') ? 0 : e.title.startsWith(words.join(' ')) ? 1 : 2);
        const have = (type, id) => body.results.some((r) => r && r.type === type && r[type] && String(idOf(r[type])) === id);
        const add = [];
        if (want('artist')) for (const e of (ix.artists || []).filter(match).sort((a, b) => score(a) - score(b)).slice(0, 3)) {
            if (!have('artist', e.id)) add.push({ type: 'artist', artist: Object.assign({}, e.dto) });
        }
        if (want('track')) for (const e of ix.tracks.filter(match).sort((a, b) => score(a) - score(b)).slice(0, 10)) {
            if (have('track', e.id)) continue;
            const t = Object.assign({}, e.dto);
            if (body.results.some((r) => r && r.track && typeof r.track.id === 'string')) t.id = String(t.id);
            add.push({ type: 'track', track: t });
        }
        if (want('album')) for (const e of ix.albums.filter(match).sort((a, b) => score(a) - score(b)).slice(0, 5)) {
            if (!have('album', e.id)) add.push({ type: 'album', album: Object.assign({}, e.dto) });
        }
        if (!add.length) return;
        // после лучшего результата Яндекса (на вкладке «Топ» он первый), иначе — в начало
        const at = body.results.length && types.length > 1 ? 1 : 0;
        body.results.splice(at, 0, ...add);
    }

    // плейлист «Мне нравится» (kind 3): трек-лист, счётчик и длительность
    const artistCovers = {};
    const coverAsked = new Set();
    async function fillArtistCovers(data) {
        const need = [];
        const lists = [];
        const body = data && typeof data === 'object' ? data : null;
        if (!body) return;
        // сам альбом и его треки с исполнителями из базы (свои треки, подменённые исполнители)
        const m = getMeta();
        const owners = [body];
        for (const t of (Array.isArray(body.volumes) ? body.volumes : []).flat()) {
            const spoof = t && typeof t === 'object' ? m.tracks[idOf(t)] : null;
            if (spoof && spoof.artists) owners.push(t);
        }
        for (const o of owners) {
            if (!Array.isArray(o.artists) || !o.artists.length) continue;
            lists.push(o.artists);
            for (const a of o.artists) {
                const id = a && a.id != null ? String(a.id) : '';
                if (!id || (a.cover && a.cover.uri)) continue;
                if (!artistCovers[id] && !coverAsked.has(id) && !need.includes(id)) need.push(id);
            }
        }
        if (need.length) {
            need.forEach((id) => coverAsked.add(id));
            try {
                const form = new URLSearchParams({ 'artist-ids': need.slice(0, 50).join(',') });
                const r = await apiFetch('artists', { method: 'POST', body: form });
                const list = ((await r.json()) || {}).result || [];
                for (const a of list) if (a && a.cover && a.cover.uri) artistCovers[String(a.id)] = a.cover;
            } catch (_) {}
        }
        for (const l of lists) {
            for (const a of l) {
                const c = a && artistCovers[String(a.id)];
                if (c && !(a.cover && a.cover.uri)) a.cover = Object.assign({}, c);
            }
        }
    }
    const SVG_NS = 'http://www.w3.org/2000/svg';


    function createPlaybackFollower({ track, barTrack = () => undefined, load, nativePlay, onPlaying, onMismatch }) {
    const nativeMuted = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
    let active;
    // Неудачная попытка для того же источника и трека не повторяется на каждом timeupdate.
    let attempted;
    let retryAt = 0;
    let retryKey;
    let retryAfter = 0;

    function stop() {
        if (!active) return;
        const { media, audio, restore, deadline } = active;
        active.controller.abort();
        active = undefined;
        clearTimeout(deadline);
        restore?.();
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        audio.remove();
    }

    function sameTrack(current) {
        return current.media.currentSrc === current.source && (barTrack() || current.id) === current.id;
    }

    function sync(current, seek = false) {
        const { audio, media } = current;
        audio.volume = media.volume;
        audio.playbackRate = media.playbackRate;
        if (seek || Math.abs(audio.currentTime - media.currentTime) > 0.3) {
            audio.currentTime = Math.min(media.currentTime, audio.duration);
        }
    }

    // Состояние кнопки mute остаётся пользовательским, заглушается только выход элемента.
    function silence(current) {
        const { media, audio } = current;
        if (!nativeMuted?.get || !nativeMuted?.set || Object.hasOwn(media, 'muted')) return false;
        let muted = nativeMuted.get.call(media);
        Object.defineProperty(media, 'muted', {
            configurable: true,
            get: () => muted,
            set: (value) => {
                const next = Boolean(value);
                if (next === muted) return;
                audio.muted = muted = next;
                media.dispatchEvent(new Event('volumechange'));
            },
        });
        current.restore = () => {
            delete media.muted;
            nativeMuted.set.call(media, muted);
        };
        nativeMuted.set.call(media, true);
        audio.muted = muted;
        return true;
    }

    async function activate(current) {
        const { audio, media } = current;
        if (active !== current) return;
        if (!sameTrack(current) || media.paused || media.ended || !Number.isFinite(audio.duration)) {
            if (media.paused) attempted = undefined;
            stop();
            return;
        }
        // Версия из базы другой длины: синхронно её не сыграть, трек целиком забирает плеер расширения.
        if (Math.abs(audio.duration - media.duration) > 1.5) {
            stop();
            onMismatch?.(current.id, media);
            return;
        }
        try {
            sync(current, true);
            await nativePlay.call(audio);
            if (active !== current) return;
            if (!sameTrack(current) || media.paused || !silence(current)) {
                if (media.paused) attempted = undefined;
                stop();
                return;
            }
            clearTimeout(current.deadline);
            onPlaying(current.id);
        } catch {
            if (active === current) {
                if (media.paused) attempted = undefined;
                stop();
            }
        }
    }

    async function follow(media) {
        if (active && active.media === media && sameTrack(active)) {
            if (active.restore && active.audio.paused) {
                const current = active;
                try {
                    sync(current);
                    await nativePlay.call(current.audio);
                } catch { if (active === current) stop(); }
            }
            return;
        }
        if (active?.media === media && !sameTrack(active)) {
            attempted = undefined;
            stop();
        }
        const candidate = track(media);
        if (!candidate || !media.currentSrc || media.paused || !Number.isFinite(media.duration) || media.duration <= 0) return;
        const key = media.currentSrc + '|' + candidate.id;
        if (attempted === key || (retryKey === key && performance.now() < retryAfter)) return;
        stop();
        attempted = key;
        const audio = document.createElement('audio');
        audio.setAttribute('data-fkc-follow-audio', '');
        audio.hidden = true;
        audio.muted = true;
        const current = { ...candidate, controller: new AbortController(), media, audio, source: media.currentSrc, lastSync: 0 };
        active = current;
        let url;
        try { url = await load(current); } catch {}
        if (active !== current) return;
        if (!sameTrack(current) || media.paused) { attempted = undefined; stop(); return; }
        if (!url) {
            if (retryKey !== key) {
                retryKey = key;
                retryAfter = performance.now() + 3000;
                attempted = undefined;
            }
            stop();
            return;
        }
        retryKey = undefined;
        audio.addEventListener('loadedmetadata', () => void activate(current), { once: true });
        for (const event of ['error', 'ended']) {
            audio.addEventListener(event, () => {
                if (active === current) stop();
            });
        }
        current.deadline = setTimeout(() => { if (active === current) stop(); }, 3000);
        document.body.append(audio);
        audio.src = url;
    }

    function refresh() {
        if (active && !sameTrack(active)) { attempted = undefined; stop(); }
    }

    function observe(media) {
        const matches = () => active?.media === media;
        for (const event of ['loadstart', 'emptied', 'ended', 'error']) {
            media.addEventListener(event, () => { if (matches()) { attempted = undefined; stop(); } });
        }
        for (const event of ['pause', 'waiting', 'seeking']) {
            media.addEventListener(event, () => {
                if (!matches()) return;
                if (event === 'pause' && media.paused && !active.restore) {
                    attempted = undefined;
                    stop();
                } else active.audio.pause();
            });
        }
        // Панель плеера и Media Session обновляются позже события playing, поэтому трек сверяется повторно.
        media.addEventListener('timeupdate', () => {
            if (active || media.paused) return;
            const now = performance.now();
            if (now - retryAt < 1000) return;
            retryAt = now;
            void follow(media);
        });
        for (const event of ['seeked', 'ratechange', 'volumechange', 'timeupdate']) {
            media.addEventListener(event, () => {
                if (!matches() || !active.restore) return;
                const now = performance.now();
                if (event === 'timeupdate' && now - active.lastSync < 1000) return;
                refresh();
                if (!matches()) return;
                active.lastSync = now;
                if (event === 'volumechange' && !nativeMuted.get.call(media)) nativeMuted.set.call(media, true);
                sync(active, event === 'seeked');
                if (event === 'seeked' && !media.paused && media.readyState >= 3) void follow(media);
            });
        }
    }

    return {
        follow, observe, refresh, following: (media) => Boolean(active && active.media === media && sameTrack(active)), owns: (media) => active?.audio === media,
        stop: () => { retryKey = attempted = undefined; stop(); },
        // Остановка без сброса: этот же запуск трека не будет перехвачен повторно.
        halt: stop,
    };
}


    const notify = (type) => window.postMessage({ source: 'unmute-page', type }, location.origin);

    async function processApi(url, data) {
        const [root, id, sub, tail] = url.pathname.split('/').filter(Boolean);
        if (root === 'albums') {
            const body = resultOf(data);
            // альбомы-заглушки «not-found» оживляем до остального: у них нет даже названия
            if (isNum(id) && body && typeof body === 'object' && !Array.isArray(body) && body.error && body.id == null) body.id = Number(id);
            for (const a of Array.isArray(body) ? body : [body]) {
                if (a && typeof a === 'object' && a.id != null && a.error && albumMeta(idOf(a))) applyAlbum(a);
            }
            if (isNum(id) && sub === 'with-tracks') {
                const hint = url.searchParams.get('richTracks');
                await applyAlbumVolumes(id, body, hint === 'true' ? true : hint === 'false' ? false : null);
            }
            if (isNum(id)) {
                walk(data, 0);
                await fillArtistCovers(body);
                return;
            }
        } else if (root === 'search') {
            await mergeSearch(url.href, data);
        } else if (root === 'artists' && isNum(id)) {
            if (sub === 'tracks') await insertArtistTracks(id, data);
            else if (sub === 'track-ids') insertArtistTrackIds(id, data);
            else if (sub === 'direct-albums' || sub === 'safe-direct-albums') await insertArtistAlbums(id, data, url.href);
            else if (sub === 'blocks' && tail === 'artist-albums') await artistAlbumBlock(id, data);
            else if (sub === 'skeletons') { ensureTracksBlock(id, data); ensureAlbumsBlock(id, data); }
        }
        walk(data, 0);
    }

    const isGhost = (id) => isNum(id) && Boolean(getReplacementUrl(id)) && (isCustomId(id) || fkc.__fkcGhost.has(id));

    function apiUrl(value) {
        try {
            const url = new URL(value, location.href);
            if (apiOrigins.has(url.origin)) return url;
        } catch {}
        return null;
    }

    function asset(value, type) {
        try {
            const url = new URL(value.includes('://') ? value : 'https://' + value);
            const path = type === 'lyrics'
                ? /^\/fcensor-data\/FkCensorData\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/lyrics\/[^/]+$/
                : /^\/fcensor-data\/FkCensorData(?:_\d+)?\/(?:refs\/heads\/main|main|[0-9a-f]{40})\/tracks\/[^/]+$/;
            if (url.origin === 'https://raw.githubusercontent.com' && !url.username && !url.password && path.test(url.pathname)) {
                return url.href;
            }
        } catch {}
        return null;
    }

    function readyToPatch() {
        return enabled && database;
    }

    window.addEventListener('message', (event) => {
        if (event.source !== window || event.origin !== location.origin || event.data?.source !== source) return;
        const state = event.data;
        if (state.type === 'asset' && bridge.has(state.stream)) {
            const accept = bridge.get(state.stream);
            bridge.delete(state.stream);
            accept(state.bytes instanceof ArrayBuffer ? state.bytes : null);
            return;
        }
        if (state.type !== 'state' || typeof state.enabled !== 'boolean') return;
        if (state.revision !== null && !/^[a-f0-9]{64}$/.test(state.revision)) return;
        if (state.data && (!state.data.replacements || !state.data.meta?.tracks)) return;
        enabled = state.enabled;
        followEnabled = state.followAudio === true;
        if (Number.isFinite(state.downloadTimeout)) downloadTimeout = state.downloadTimeout * 1000;
        if (!enabled || !followEnabled || state.revision !== revision) follower.stop();
        if (!enabled || state.revision !== revision) {
            closeSeparatePlayer();
            clearAlbumPage();
            clearCovers();
            for (const entry of pendingAudio.values()) entry.controller.abort();
            pendingAudio.clear();
        }
        if (state.revision !== revision) {
            revision = state.revision;
            database = state.data ?? null;
            while (objectUrls.size) evictAudio();
            recent.clear();
            failed.clear();
            lyrics.clear();
            for (const url of lyricUrls.values()) URL.revokeObjectURL(url);
            lyricUrls.clear();
            lastReplacement = undefined;
            protectedTracks.clear();
            fkc.__fkcGhost.clear();
            searchIndex = searchIndexFor = null;
        }
        if (!enabled || database) initialReady();
        schedulePresentation();
    });
    notify('ready');

    const filePath = /^\/(?:get-file-info|resources\/v2\/file-info)(\/batch)?$/;
    async function replaceFileInfo(info, requestedIds, authenticated) {
        const id = String(info?.trackId);
        if (!isNum(id) || !requestedIds.has(id)) return info;
        if (info.error || info.preview || info.isPreview || info.quality === 'preview'
            || !Array.isArray(info.urls) || !info.urls.some((url) => typeof url === 'string' && url.startsWith('https://'))) return info;
        const original = asset(database.replacements[id]?.url, 'audio');
        if (original && (info.key || info.transport === 'encraw')) {
            if (protectedTracks.size >= 100) protectedTracks.delete(protectedTracks.values().next().value);
            protectedTracks.add(id);
            schedulePresentation();
            return info;
        }
        // Гостевой ответ только отмечается, подмена потока требует штатного авторизованного запроса.
        if (!authenticated || info.transport !== 'raw') return info;
        if (!original || failed.has(original)) return info;
        if (protectedTracks.delete(id)) schedulePresentation();
        const currentRevision = revision;
        const url = await playbackUrl(id, original, currentRevision);
        if (!url || !readyToPatch() || currentRevision !== revision) return info;
        const record = recent.get(url);
        recent.delete(url);
        recent.set(url, { id: record && record.id !== id ? null : id, original });
        if (recent.size > 100) recent.delete(recent.keys().next().value);
        return makeDownloadInfo(info, id, url);
    }

    async function audioResult(data, url, batch, authenticated) {
        const ids = new Set(url.searchParams.get(batch ? 'trackIds' : 'trackId')?.split(',') ?? []);
        if (!ids.size || !data || data.error || url.searchParams.get('fromPromoLanding') === 'true' || url.searchParams.get('quality') === 'preview') return data;
        // get-file-info использует downloadInfo(s), resources/v2/file-info возвращает DTO напрямую.
        const body = resultOf(data);
        for (const key of batch ? ['downloadInfos', 'fileInfos'] : ['downloadInfo', 'fileInfo']) {
            if (body && Object.hasOwn(body, key)) {
                const current = body[key];
                body[key] = batch && Array.isArray(current) ? await Promise.all(current.map((info) => replaceFileInfo(info, ids, authenticated)))
                    : await replaceFileInfo(current, ids, authenticated);
                return data;
            }
        }
        const updated = batch && Array.isArray(body) ? await Promise.all(body.map((info) => replaceFileInfo(info, ids, authenticated)))
            : await replaceFileInfo(body, ids, authenticated);
        if (body === data) return updated;
        data.result = updated;
        return data;
    }

    const catalogRoots = new Set(['albums', 'tracks', 'artists', 'search', 'playlist', 'users', 'landing-blocks', 'collection', 'rotor', 'wheel', 'queues']);
    Response.prototype.json = async function (...args) {
        const data = await nativeJson.apply(this, args);
        const url = this.ok && apiUrl(this.url);
        if (!url) return data;
        const file = filePath.exec(url.pathname);
        const [, root, id, sub] = url.pathname.split('/');
        // Служебные и пользовательские данные вне каталога проходят штатно.
        const catalog = catalogRoots.has(root) && !['lyrics', 'download-info'].includes(sub)
            && (root !== 'users' || sub === 'playlists');
        if (!file && !catalog) return data;
        if (!database && (revision === undefined || enabled)) await Promise.race([ready, new Promise((resolve) => setTimeout(resolve, file ? 3500 : 200))]);
        if (!readyToPatch() || data?.error) return data;
        if (file) {
            try {
                return await audioResult(data, url, Boolean(file[1]), authenticatedFileResponses.has(this));
            } catch { return data; }
        }
        const updated = structuredClone(data);
        try {
            // Медленное восстановление не задерживает страницу: через 8 с возвращается ответ сайта.
            const done = await Promise.race([processApi(url, updated).then(() => true),
                new Promise((resolve) => setTimeout(resolve, 8000, false))]);
            if (done) { schedulePresentation(); return updated; }
        } catch {
            // Схема ответа сайта может измениться.
        }
        return data;
    };

    const nativeClone = Response.prototype.clone;
    Response.prototype.clone = function (...args) {
        const response = nativeClone.apply(this, args);
        if (authenticatedFileResponses.has(this)) authenticatedFileResponses.add(response);
        return response;
    };

    const lyrics = new Map();
    const lyricUrls = new Map();
    const clientHeaders = ['x-yandex-music-client', 'x-yandex-music-multi-auth-user-id', 'accept-language'];
    window.fetch = async function (input, init) {
        // Запоминаем только служебные заголовки клиента: они нужны для запроса удалённых объектов.
        try {
            if (apiUrl(input instanceof Request ? input.url : input)) {
                const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
                const kept = clientHeaders.filter((name) => sent.has(name)).map((name) => [name, sent.get(name)]);
                if (kept.length) fkc.__fkcApiHeaders = { ...fkc.__fkcApiHeaders, ...Object.fromEntries(kept) };
            }
        } catch {}
        const response = await nativeFetch.call(this, input, init);
        const url = apiUrl(response.url || (input instanceof Request ? input.url : input));
        const lyricsRoute = url && /^\/tracks\/(\d+)\/lyrics$/.exec(url.pathname);
        // У артиста, всё удалившего, Яндекс отвечает на блок альбомов 404: отдаём пустой список, его дополнит база.
        const albumsRoute = response.status === 404 && url && /^\/artists\/(\d+)\/(blocks\/artist-albums|direct-albums|safe-direct-albums)$/.exec(url.pathname);
        if (albumsRoute && readyToPatch() && insertionsFor(albumsRoute[1], 'albums').length) {
            const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
            const empty = albumsRoute[2].startsWith('blocks') ? { items: [] } : { albums: [], pager: { page: 0, perPage: 100, total: 0 } };
            const body = sent.has('x-yandex-music-without-invocation-info') ? empty : { invocationInfo: {}, result: empty };
            const substitute = new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
            Object.defineProperty(substitute, 'url', { value: url.href });
            const nativeCopy = substitute.clone.bind(substitute);
            substitute.clone = () => Object.defineProperty(nativeCopy(), 'url', { value: url.href });
            return substitute;
        }
        if (!response.ok && !(lyricsRoute && readyToPatch() && lyricsOf(lyricsRoute[1]))) return response;
        if (url && filePath.test(url.pathname)) {
            // Проверяем только наличие заголовка в штатном запросе. Значение токена не читается.
            try {
                const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
                // Веб-клиент авторизуется cookie и передаёт номер пользователя мультиавторизации, а не Authorization.
                if (headers.has('authorization') || headers.has('x-yandex-music-multi-auth-user-id')) authenticatedFileResponses.add(response);
            } catch {}
            return response;
        }
        if (!readyToPatch()) return response;
        const match = lyricsRoute;
        if (!match) return response;
        const contextRevision = revision;
        const entry = lyricsOf(match[1]);
        const originalUrl = entry && asset(entry.url, 'lyrics');
        if (!originalUrl) return response;
        try {
            let original = response.ok ? await nativeJson.call(response.clone()) : null;
            if (!original || original.error || !resultOf(original)?.downloadUrl) {
                const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
                const empty = { externalLyricId: '', writers: [], major: { id: 0, name: 'F_ckCensor', prettyName: 'F_ckCensor' } };
                original = sent.has('x-yandex-music-without-invocation-info') ? empty : { invocationInfo: {}, result: empty };
            }
            if (!lyrics.has(originalUrl)) {
                const pending = requestAsset('lyrics', match[1], 2300).then((bytes) => {
                    if (!bytes || bytes.byteLength > 131072) throw new Error('Lyrics unavailable');
                    return new TextDecoder().decode(bytes);
                });
                pending.catch(() => lyrics.delete(originalUrl));
                if (lyrics.size >= 32) lyrics.delete(lyrics.keys().next().value);
                lyrics.set(originalUrl, pending);
            }
            const text = await lyrics.get(originalUrl);
            if (!enabled || revision !== contextRevision || text.length > 131072) return response;
            const synchronized = url.searchParams.get('format') === 'LRC';
            const key = originalUrl + '|' + synchronized;
            if (!lyricUrls.has(key)) {
                if (lyricUrls.size >= 32) {
                    const oldest = lyricUrls.keys().next().value;
                    URL.revokeObjectURL(lyricUrls.get(oldest));
                    lyricUrls.delete(oldest);
                }
                const body = synchronized || !entry.sync ? text : lrcToText(text);
                lyricUrls.set(key, URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' })));
            }
            const dto = resultOf(original);
            dto.downloadUrl = lyricUrls.get(key);
            dto.lyricId = 0;
            const headers = new Headers(response.headers);
            headers.delete('content-length');
            headers.delete('content-encoding');
            headers.set('content-type', 'application/json');
            return new Response(JSON.stringify(original), { status: 200, headers });
        } catch {
            return response;
        }
    };

    const lastSources = new WeakMap();
    const observed = new WeakSet();
    let lastReplacement;

    function findMedia(sourceUrl) {
        for (const [url, record] of recent) if (sameAudio(sourceUrl, url)) return { url, record };
        return null;
    }

    const nativePlay = HTMLMediaElement.prototype.play;
    const mutedProperty = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
    const nativeMuted = (media) => mutedProperty.get.call(media);
    // В v4.1787 ссылка панели плеера не имеет data-test-id: берём первую ссылку на трек внутри панели.
    const barLink = () => document.querySelector(['[data-test-id="VIBE_PLAYERBAR"]', '[class*="CommonLayout_playerBar__"]',
        '[class*="PlayerBarDesktop"]', '[class*="PlayerBarMobile"]'].map((bar) => bar + ':not([data-fkc-bar]) a[href*="/track/"]').join(', '));
    const follower = createPlaybackFollower({
        nativePlay,
        // Во время перехода между страницами панель может ненадолго пропасть: это не смена трека.
        barTrack: () => { const link = barLink(); return link && routeIds(link.href).track; },
        track: (media) => {
            if (siteMedia?.deref() !== media || /^data:/.test(media.currentSrc) || media.duration <= 1 || !followEnabled || !readyToPatch() || findMedia(media.currentSrc)) return null;
            const link = barLink();
            const id = link && routeIds(link.href).track;
            const url = isNum(id) && asset(database.replacements[id]?.url, 'audio');
            if (!url || failed.has(url)) return null;
            // Доступ проверяет сам сайт: штатный элемент уже играет полный поток. Превью отсекается сверкой длительности.
            const title = normText(navigator.mediaSession?.metadata?.title);
            const linkText = normText(Array.from(link.childNodes).filter((node) => !node.matches?.('[data-um-web-badge]'))
                .map((node) => node.textContent).join(' '));
            const names = [linkText, normText(getMeta().tracks[id]?.title)].filter(Boolean);
            if (title && !names.some((name) => name === title || name.includes(title) || title.includes(name))) return null;
            return { id, url };
        },
        load: ({ id, url, controller }) => playbackUrl(id, url, revision, controller.signal),
        onPlaying: () => notify('replacement'),
        // Превью для гостей и без подписки длится 30 с: его плеер расширения не подменяет.
        onMismatch: (id, media) => {
            if (media.duration < 45 || media.paused) return;
            // Название, исполнители и обложка трека Яндекса: в базе для таких треков хранится только звук.
            const bar = document.querySelector('[class*="CommonLayout_playerBar"]:not([data-fkc-bar])');
            const text = (selector) => bar?.querySelector(selector)?.textContent.trim() || '';
            const image = bar?.querySelector('img[class*="_cover"]');
            const info = {
                title: text('[class*="Meta_title__"]') || getMeta().tracks[id]?.title || '',
                artists: text('[class*="Meta_artists"]'),
                artistLinks: Array.from(bar?.querySelectorAll('[class*="Meta_artists"] a[href]') ?? [],
                    (anchor) => ({ name: anchor.textContent.trim(), href: anchor.getAttribute('href') })),
                cover: image?.currentSrc || image?.getAttribute('src') || '',
                href: barLink()?.getAttribute('href') ?? undefined,
            };
            void playSeparate(id, info.title || trackName(id), [id], { handBack: true, info });
        },
    });
    let siteMedia;
    HTMLMediaElement.prototype.play = function (...args) {
        if (this === separatePlayer?.audio || follower.owns(this)) return nativePlay.apply(this, args);
        if (!observed.has(this) && this instanceof HTMLAudioElement) {
            if (this.controls && !this.closest('[class*="CommonLayout_playerBar"], [data-test-id="VIBE_PLAYERBAR"]')) {
                return nativePlay.apply(this, args);
            }
            observed.add(this);
            follower.observe(this);
            this.addEventListener('ended', () => lastSources.delete(this));
            this.addEventListener('playing', () => {
                // Служебные щелчки (data:), реклама без звука и видеоролики треком не считаются.
                if (this.tagName === 'AUDIO' && !this.muted && !/^data:/.test(this.currentSrc || this.src)
                    && !(this.duration <= 1)) {
                    const previous = siteMedia?.deref();
                    if (previous && previous !== this && !previous.ended
                        && (!previous.paused || follower.following(previous))) return;
                    siteMedia = new WeakRef(this);
                    // Пользователь запустил трек Яндекса: возвращаем штатную панель.
                    closeSeparatePlayer();
                }
                if (followEnabled && siteMedia?.deref() === this) void follower.follow(this);
                if (!readyToPatch()) return;
                const src = this.currentSrc || this.src;
                if (!src || lastSources.get(this) === src) return;
                lastSources.set(this, src);
                const hit = findMedia(src);
                lastReplacement = hit?.record.id;
                if (lastReplacement) notify('replacement');
            });
            this.addEventListener('error', () => {
                const hit = findMedia(this.currentSrc || this.src || '');
                if (hit) {
                    if (failed.size >= 100) failed.delete(failed.values().next().value);
                    failed.add(hit.record.original);
                }
            });
        }
        return nativePlay.apply(this, args);
    };

    // Плеер для треков из базы: копия штатной нижней панели, подключённая к своему <audio>.
// Если штатной панели нет, используется небольшое всплывающее окно.
const LYRICS_LINE = /^\[(\d+):(\d+(?:\.\d+)?)\]/;

function icon(button, name) {
    const use = button?.querySelector('use');
    if (!use) return;
    for (const attribute of ['href', 'xlink:href']) {
        const value = use.getAttribute(attribute);
        if (!value) continue;
        const next = value.replace(/#.*$/, '#' + name);
        if (value === next) continue;
        if (attribute === 'xlink:href') use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', next);
        else use.setAttribute(attribute, next);
    }
}

function clock(seconds) {
    if (!Number.isFinite(seconds)) return '';
    const whole = Math.max(0, Math.floor(seconds));
    return String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
}

let separatePlayer;
let lyricsPanel;

function closeLyrics() {
    lyricsPanel?.controller.abort();
    lyricsPanel?.root.remove();
    lyricsPanel = undefined;
}

function closeSeparatePlayer() {
    closeLyrics();
    if (!separatePlayer) return;
    const { root, audio, cleanup } = separatePlayer;
    separatePlayer.controller?.abort();
    separatePlayer = undefined;
    cleanup?.();
    markPlaying();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    root.remove();
}

function pauseSite() {
    siteMedia?.deref()?.pause();
    document.querySelector('[class*="CommonLayout_playerBar"]:not([data-fkc-bar]) button[aria-label="Пауза"]')?.click();
}

function defaultQueue(id) {
    const tracks = albumTracks(getMeta().trackAlbums[id]);
    return tracks.includes(id) ? tracks : [id];
}

// Трек из очереди Яндекса: после него управление возвращается штатному плееру.
function handBack(offset) {
    const site = siteMedia?.deref();
    closeSeparatePlayer();
    const bar = document.querySelector('[class*="CommonLayout_playerBar"]:not([data-fkc-bar])');
    const label = offset < 0 ? 'Предыдущая' : 'Следующая';
    const button = bar && Array.from(bar.querySelectorAll('button')).find((item) => item.getAttribute('aria-label')?.startsWith(label));
    if (offset < 0 && site) site.currentTime = 0;
    button?.click();
}

function step(offset) {
    const player = separatePlayer;
    if (!player) return;
    if (offset < 0 && player.audio.currentTime > 3) { player.audio.currentTime = 0; return; }
    if (player.handBack) { handBack(offset); return; }
    const next = player.queue[player.queue.indexOf(player.id) + offset];
    if (next) void playSeparate(next, trackName(next), player.queue);
}

function floatingPlayer(audio) {
    const root = document.createElement('aside');
    root.setAttribute('aria-label', 'Плеер Unmute');
    const header = document.createElement('div');
    const title = document.createElement('strong');
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Закрыть плеер Unmute');
    close.addEventListener('click', closeSeparatePlayer);
    header.append(title, close);
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    audio.controls = true;
    audio.setAttribute('aria-label', 'Версия трека из базы F_ckCensor');
    root.append(header, status, audio);
    document.body.append(root);
    return {
        root,
        loading: (busy) => { audio.controls = !busy; },
        show: (id, label) => { title.textContent = label; },
        status: (text) => { status.textContent = text; },
    };
}

function barPlayer(native, audio) {
    const root = native.cloneNode(true);
    root.setAttribute('data-fkc-bar', '');
    root.setAttribute('aria-label', 'Плеер Unmute');
    for (const element of root.querySelectorAll('[id]')) element.removeAttribute('id');
    for (const element of root.querySelectorAll('[data-um-web-badge], [class*="Meta_explicitMarkContainer"], img[data-fkc-cover]')) element.remove();
    const find = (selector) => root.querySelector(selector);
    const labelled = (...labels) => Array.from(root.querySelectorAll('button'))
        .find((button) => labels.some((label) => button.getAttribute('aria-label')?.startsWith(label)));
    const play = labelled('Воспроизведение', 'Пауза');
    const previous = labelled('Предыдущая');
    const next = labelled('Следующая');
    const mute = labelled('Выключить звук', 'Включить звук');
    const text = labelled('Включить текст', 'Выключить текст', 'Текст');
    const back = labelled('Контекстное меню');
    const wired = [play, previous, next, mute, text, back];
    for (const button of root.querySelectorAll('button')) {
        const active = wired.includes(button);
        button.disabled = !active;
        if (active) {
            button.removeAttribute('data-disabled');
            button.removeAttribute('aria-disabled');
        }
    }
    back?.setAttribute('aria-label', 'Вернуть плеер Яндекса');
    back?.setAttribute('title', 'Вернуть плеер Яндекса');
    play?.addEventListener('click', () => {
        if (audio.paused) { pauseSite(); void nativePlay.call(audio).catch(() => {}); } else audio.pause();
    });
    previous?.addEventListener('click', () => step(-1));
    next?.addEventListener('click', () => step(1));
    text?.addEventListener('click', () => { if (lyricsPanel) closeLyrics(); else void openLyrics(); });
    back?.addEventListener('click', closeSeparatePlayer);

    const timecode = find('[class*="ChangeTimecodeBackground_root"]');
    const seek = timecode?.querySelector('input[type="range"]');
    const tooltip = timecode?.querySelector('[class*="timecodeTooltip"]');
    const volume = find('[class*="ChangeVolume"] input[type="range"], input[type="range"][class*="ChangeVolume"]');
    for (const input of [seek, volume]) if (input) input.disabled = false;
    const volumeMax = Number(volume?.max) || 1;
    seek?.addEventListener('input', () => { audio.currentTime = Number(seek.value); });

    // Громкость общая со штатным плеером. У Яндекса шкала ползунка нелинейная, поэтому ползунок и кнопка
    // звука передаются родным элементам, а громкость своего <audio> копируется со штатного элемента.
    const nativeVolume = native.querySelector('[class*="ChangeVolume"] input[type="range"], input[type="range"][class*="ChangeVolume"]');
    const nativeMute = Array.from(native.querySelectorAll('button')).find((button) => /^(Выключить|Включить) звук/.test(button.getAttribute('aria-label') ?? ''));
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const site = siteMedia?.deref();
    const linked = () => site && nativeVolume?.isConnected;
    function copyVolume() {
        if (!site) return;
        audio.volume = Math.min(1, Math.max(0, site.volume));
        audio.muted = nativeMuted(site);
        // React обновляет штатный ползунок после события громкости: положение копии читаем следующим кадром.
        requestAnimationFrame(() => requestAnimationFrame(volumes));
    }
    volume?.addEventListener('input', () => {
        if (!linked()) { audio.volume = Number(volume.value) / volumeMax; audio.muted = false; return; }
        setValue.call(nativeVolume, volume.value);
        nativeVolume.dispatchEvent(new Event('input', { bubbles: true }));
        nativeVolume.dispatchEvent(new Event('change', { bubbles: true }));
    });
    mute?.addEventListener('click', () => {
        if (linked() && nativeMute?.isConnected) nativeMute.click();
        else audio.muted = !audio.muted;
    });
    site?.addEventListener('volumechange', copyVolume);
    copyVolume();

    function progress() {
        const length = audio.duration || 0;
        const percent = length ? (audio.currentTime / length) * 100 : 0;
        if (seek) {
            seek.max = String(length);
            seek.value = String(audio.currentTime);
            seek.style.setProperty('--seek-before-width', percent + '%');
            seek.style.setProperty('--buffered-width', '100%');
            seek.style.backgroundSize = percent + '% 100%';
        }
        timecode?.style.setProperty('--track-progress', percent + '%');
        timecode?.style.setProperty('--thumb-position', (timecode.clientWidth * percent) / 100 + 'px');
        if (tooltip) tooltip.textContent = (clock(audio.currentTime) || '00:00') + ' / ' + (clock(length) || '00:00');
    }
    function volumes() {
        const level = audio.muted ? 0 : audio.volume;
        // Положение ползунка — как у штатного, громкость — как у штатного элемента.
        const position = audio.muted ? 0 : linked() ? Number(nativeVolume.value) / volumeMax : level;
        if (volume) {
            volume.value = String(position * volumeMax);
            volume.style.setProperty('--seek-before-width', position * 100 + '%');
            volume.style.backgroundSize = position * 100 + '% 100%';
        }
        icon(mute, level ? 'volume_xs' : 'volumeOff_xs');
    }
    function state() {
        icon(play, audio.paused ? 'play_filled_l' : 'pause_filled_l');
        play?.setAttribute('aria-label', audio.paused ? 'Воспроизведение' : 'Пауза');
    }
    audio.addEventListener('timeupdate', progress);
    audio.addEventListener('durationchange', progress);
    audio.addEventListener('volumechange', volumes);
    audio.addEventListener('play', state);
    audio.addEventListener('pause', state);

    root.append(audio);
    native.after(root);
    volumes();
    state();

    return {
        root,
        loading: (busy) => { if (play) play.disabled = busy; },
        cleanup: () => site?.removeEventListener('volumechange', copyVolume),
        show(id, label, info = {}) {
            const meta = getMeta().tracks[id] ?? {};
            const albumId = getMeta().trackAlbums[id];
            const album = albumMeta(albumId) ?? {};
            // У пустой штатной панели (трек ещё не выбран) блока с названием и обложкой нет.
            const card = find('[class*="_infoCard"]') ?? find('[class*="_info"]') ?? root;
            let title = find('[class*="Meta_titleContainer"], [data-fkc-meta] strong');
            if (!title) {
                const block = document.createElement('div');
                block.setAttribute('data-fkc-meta', '');
                const text = document.createElement('div');
                title = document.createElement('strong');
                const by = document.createElement('span');
                by.className = 'Meta_artists';
                text.append(title, by);
                block.append(document.createElement('img'), text);
                block.firstChild.className = 'fkc_cover';
                card.append(block);
            }
            const link = title.querySelector('a');
            const name = title.querySelector('[class*="Meta_title__"]') ?? link ?? title;
            // Трек есть у Яндекса: название, исполнители и обложка берутся из штатной панели.
            name.textContent = info.title || label;
            // Приписка версии и метка 18+ относились к треку, с которого скопирована панель.
            if (link && name !== link) link.replaceChildren(name);
            if (link && link.parentElement !== title) link.parentElement.replaceChildren(link);
            for (const extra of title.querySelectorAll('[class*="Meta_version"], [class*="Meta_explicitMarkContainer"]')) extra.remove();
            const href = info.href ?? (albumId ? '/album/' + albumId : null);
            if (href) link?.setAttribute('href', href); else link?.removeAttribute('href');
            link?.setAttribute('aria-label', 'Трек ' + (info.title || label));
            const artists = find('[class*="Meta_artists"]');
            if (artists) {
                // Исполнители — ссылками, как в штатной панели: из неё же или из записи базы.
                const list = info.artistLinks?.length ? info.artistLinks
                    : (meta.artists ?? album.artists ?? []).filter((artist) => artist?.name)
                        .map((artist) => ({ name: artist.name, href: isNum(String(artist.id)) ? '/artist/' + artist.id : null }));
                const sample = artists.querySelector('a');
                const parts = [];
                list.forEach((artist, index) => {
                    if (index) parts.push(', ');
                    if (!/^\/artist\/\d+\/?$/.test(artist.href ?? '')) { parts.push(artist.name); return; }
                    const anchor = sample ? sample.cloneNode(false) : document.createElement('a');
                    anchor.setAttribute('href', artist.href);
                    anchor.setAttribute('aria-label', 'Артист ' + artist.name);
                    const label = sample?.firstElementChild?.cloneNode(false);
                    if (label) { label.textContent = artist.name; anchor.append(label); } else anchor.textContent = artist.name;
                    parts.push(anchor);
                });
                if (!list.length && info.artists) parts.push(info.artists);
                artists.replaceChildren(...parts);
            }
            const image = find('img[class*="_cover"]');
            if (image) {
                image.removeAttribute('srcset');
                image.removeAttribute('src');
                image.style.visibility = 'hidden';
                image.onload = () => { image.style.visibility = ''; };
                if (info.cover) image.src = info.cover;
                else void blobCover(meta.coverUri ?? album.coverUri)?.then((url) => { if (url && separatePlayer?.id === id) image.src = url; });
            }
            for (const button of [previous, next]) if (button) button.disabled = false;
            if (text) text.disabled = !lyricsOf(id);
            progress();
        },
        status: (message) => { root.title = message; },
    };
}

async function openLyrics(siteId, siteAudio) {
    const player = siteId ? { id: siteId, audio: siteAudio } : separatePlayer;
    if (!player || !lyricsOf(player.id)) return;
    closeLyrics();
    const root = document.createElement('aside');
    root.setAttribute('data-fkc-lyrics', '');
    root.setAttribute('aria-label', 'Текст песни');
    const header = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = trackName(player.id);
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Закрыть текст');
    close.addEventListener('click', closeLyrics);
    header.append(title, close);
    const list = document.createElement('div');
    list.textContent = 'Загружаем текст';
    root.append(header, list);
    document.body.append(root);
    const panel = { root, controller: new AbortController() };
    lyricsPanel = panel;
    const bytes = await requestAsset('lyrics', player.id, 4000, panel.controller.signal);
    if (lyricsPanel !== panel) return;
    if (!bytes) { list.textContent = 'Текст не загрузился'; return; }
    list.textContent = '';
    const lines = [];
    for (const raw of new TextDecoder().decode(bytes).split('\n')) {
        const time = LYRICS_LINE.exec(raw.trim());
        const text = lrcToText(raw);
        if (!text && !time) continue;
        const line = document.createElement('p');
        line.textContent = text || '♪';
        if (time) {
            const at = Number(time[1]) * 60 + Number(time[2]);
            lines.push({ at, line });
            line.addEventListener('click', () => { if (player.audio) player.audio.currentTime = at; });
        }
        list.append(line);
    }
    let current;
    const follow = () => {
        if (lyricsPanel !== panel) { player.audio?.removeEventListener('timeupdate', follow); return; }
        if (!player.audio) return;
        let active;
        for (const { at, line } of lines) if (at <= player.audio.currentTime + 0.2) active = line;
        if (active === current) return;
        current?.removeAttribute('data-active');
        current = active;
        active?.setAttribute('data-active', '');
        active?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    player.audio?.addEventListener('timeupdate', follow);
    follow();
}

function createSeparatePlayer() {
    const audio = document.createElement('audio');
    const native = Array.from(document.querySelectorAll('[class*="CommonLayout_playerBar"]'))
        .find((bar) => bar.querySelector('[class*="ChangeTimecodeBackground_root"] input[type="range"]'));
    const site = siteMedia?.deref();
    if (site?.volume > 0) audio.volume = site.volume;
    const view = native ? barPlayer(native, audio) : floatingPlayer(audio);
    view.root.setAttribute('data-fkc-player', '');
    const player = { ...view, audio, queue: [], id: undefined };
    audio.addEventListener('playing', () => {
        if (separatePlayer !== player) return;
        pauseSite();
        player.status('Версия из базы F_ckCensor');
    });
    audio.addEventListener('error', () => {
        if (separatePlayer === player && audio.getAttribute('src')) player.status('Не удалось воспроизвести файл из базы');
    });
    audio.addEventListener('ended', () => { if (separatePlayer === player && audio.ended) step(1); });
    for (const type of ['play', 'pause', 'emptied']) audio.addEventListener(type, () => markPlaying());
    return player;
}

async function playSeparate(id, label, queue, options = {}) {
    const original = readyToPatch() && asset(database.replacements[id]?.url, 'audio');
    if (!original) return;
    if (options.handBack) follower.halt(); else follower.stop();
    pauseSite();
    if (separatePlayer && !separatePlayer.root.isConnected) closeSeparatePlayer();
    const player = separatePlayer ??= createSeparatePlayer();
    player.controller?.abort();
    const controller = player.controller = new AbortController();
    player.retry?.remove();
    player.loading(true);
    player.id = id;
    player.handBack = options.handBack === true;
    player.queue = player.handBack ? [id] : queue?.includes(id) && queue.length > 1 ? queue : defaultQueue(id);
    player.audio.pause();
    player.audio.removeAttribute('src');
    player.audio.load();
    player.show(id, label, options.info);
    player.status('Загружаем файл из базы F_ckCensor');
    if (lyricsPanel) { closeLyrics(); void openLyrics(); }
    const url = await playbackUrl(id, original, revision, controller.signal);
    if (controller.signal.aborted || separatePlayer !== player) return;
    if (!url) {
        player.status('Файл из базы недоступен');
        const retry = player.retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Повторить загрузку';
        retry.addEventListener('click', () => void playSeparate(id, label, queue, options), { once: true, signal: controller.signal });
        player.root.append(retry);
        return;
    }
    player.loading(false);
    player.audio.src = url;
    if (player.handBack) notify('replacement');
    try { await nativePlay.call(player.audio); }
    catch {
        if (!controller.signal.aborted && !player.audio.error && separatePlayer === player) player.status('Нажмите воспроизведение');
    }
}


    // Страница удалённого альбома: та же разметка, что у настоящих страниц альбомов сайта.
// Шаблон запоминается при посещении любого обычного альбома.
const TEMPLATE_KEY = 'fkc-album-template';
let rememberedPage;

function rememberTemplate() {
    const page = document.querySelector('[class*="CommonAlbumPage_root"]');
    if (!page || page === rememberedPage || page.closest('[data-fkc-album-page]') || !page.querySelector('h1')
        || !page.querySelector('[class*="CommonTrack_root"]')) return;
    rememberedPage = page;
    const copy = page.cloneNode(true);
    for (const element of copy.querySelectorAll('[data-um-web-badge], [data-fkc-report], [data-fkc-play], [data-fkc-cover]')) element.remove();
    Array.from(copy.querySelectorAll('[class*="CommonTrack_root"]')).slice(1)
        .forEach((row) => (row.closest('[class*="virtualItem"]') ?? row).remove());
    const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"]'), (link) => link.getAttribute('href')).filter(Boolean);
    try { localStorage.setItem(TEMPLATE_KEY, JSON.stringify({ html: copy.outerHTML, styles })); } catch {}
}

function nativeAlbumPage(album, queue, details, play) {
    let stored;
    try { stored = JSON.parse(localStorage.getItem(TEMPLATE_KEY)); } catch {}
    if (!stored?.html) return null;
    const page = new DOMParser().parseFromString(stored.html, 'text/html').body.firstElementChild;
    const header = page?.querySelector('[class*="CommonAlbumPage_header"]');
    const row = page?.querySelector('[class*="CommonTrack_root"]');
    if (!header || !row) return null;
    // Шаблон лежит в localStorage сайта: из него убираются активное содержимое и обработчики.
    for (const element of page.querySelectorAll('script, iframe, object, embed')) element.remove();
    for (const element of page.querySelectorAll('*')) {
        for (const { name, value } of Array.from(element.attributes)) {
            if (name.startsWith('on') || name === 'id' || /^\s*javascript:/i.test(value)) element.removeAttribute(name);
        }
    }
    for (const href of stored.styles ?? []) {
        const url = new URL(href, location.href);
        if (!/(^|\.)(yandex\.(ru|net)|yastatic\.net)$/.test(url.hostname)
            || document.querySelector('link[rel="stylesheet"][href="' + CSS.escape(href) + '"]')) continue;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        document.head.append(link);
    }
    const set = (root, selector, value) => {
        const target = root.querySelector(selector);
        if (target) target.textContent = value;
    };
    // Приписки версии, значки и кнопки расширения принадлежат альбому из шаблона.
    const heading = header.querySelector('h1');
    const title = heading?.querySelector('[class*="PageHeaderTitle_title"]');
    if (title) { title.textContent = album.title; heading.replaceChildren(title); }
    for (const element of page.querySelectorAll('.fkc-report, [data-fkc-report], [data-um-web-badge]')) element.remove();
    set(header, '[class*="PageHeaderAlbumMeta_artistLabel"]', details.artists);
    header.querySelector('[class*="PageHeaderAlbumMeta_artistLink"]')?.setAttribute('href', '/artist/' + (album.artists?.[0]?.id ?? ''));
    set(header, '[class*="PageHeaderAlbumMeta_year"]', details.year);
    header.querySelector('[class*="PageHeaderAlbumMeta_artistCover"]')?.remove();
    const image = header.querySelector('img[class*="PageHeaderCover"]');
    if (image) {
        image.removeAttribute('srcset');
        image.removeAttribute('src');
        void details.cover?.then((url) => { if (url) image.src = url; });
    }
    for (const button of header.querySelectorAll('button')) {
        const main = button.textContent.trim() === 'Слушать';
        button.disabled = !main;
        if (!main) {
            if (/^[\d\s]+$/.test(button.textContent)) for (const node of button.querySelectorAll('span')) if (!node.querySelector('svg')) node.textContent = '';
            continue;
        }
        button.setAttribute('data-fkc-play', queue[0]);
        button.addEventListener('click', (event) => { if (event.isTrusted) play(queue[0]); });
    }

    const item = row.closest('[class*="virtualItem"]') ?? row;
    const list = item.parentElement;
    list.removeAttribute('style');
    const template = item.cloneNode(true);
    list.replaceChildren(...queue.map((id, index) => {
        const entry = template.cloneNode(true);
        entry.removeAttribute('style');
        entry.removeAttribute('data-index');
        entry.style.position = 'static';
        const target = entry.matches('[class*="CommonTrack_root"]') ? entry : entry.querySelector('[class*="CommonTrack_root"]');
        set(entry, '[class*="PlayButtonWithPosition_position"]', String(index + 1));
        set(entry, '[class*="Meta_title__"]', trackName(id));
        entry.querySelector('[class*="Meta_albumLink"]')?.removeAttribute('href');
        for (const extra of entry.querySelectorAll('[class*="Meta_explicitMarkContainer"], [class*="Meta_artists"], [class*="Meta_version"]')) extra.remove();
        set(entry, '[class*="CommonControlsBar_duration"]', clock((getMeta().tracks[id]?.durationMs ?? NaN) / 1000));
        for (const button of entry.querySelectorAll('button')) button.disabled = !String(button.className).includes('playButton');
        target.setAttribute('aria-label', trackName(id));
        target.setAttribute('data-fkc-play', id);
        target.style.cursor = 'pointer';
        target.addEventListener('click', (event) => {
            if (!event.isTrusted) return;
            event.preventDefault();
            play(id);
        });
        return entry;
    }));
    // Остальные блоки настоящего альбома к этому альбому не относятся.
    for (const child of Array.from(list.parentElement.children)) if (child !== header && child !== list) child.remove();
    return page;
}


    function playAction(id, name, compact = false) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('data-fkc-play', id);
        button.textContent = compact ? name : 'Слушать версию из базы';
        button.addEventListener('click', (event) => {
            if (event.isTrusted) void playSeparate(id, name);
        });
        return button;
    }

    let trackAction;
    function presentTrackAction(id, anchor, name) {
        const available = anchor && readyToPatch() && asset(database.replacements[id]?.url, 'audio');
        const floating = anchor?.tagName !== 'H1';
        const mounted = floating ? trackAction?.parentElement === document.body : trackAction?.isConnected && trackAction.parentElement === anchor?.parentElement;
        if (available && mounted && trackAction.dataset.fkcPlay === id) return;
        trackAction?.remove();
        trackAction = undefined;
        if (!available) return;
        trackAction = playAction(id, name);
        if (floating) {
            trackAction.setAttribute('data-fkc-floating', '');
            document.body.append(trackAction);
        } else {
            anchor.after(trackAction);
        }
    }

    // SSR / React Server Components не используют Response.json в браузере.
    // Обновляем только существующий текст, привязанный к штатной ссылке или открытому маршруту.
    const originals = new WeakMap();
    let presentationTimer;
    let observer;
    function title(node, name) {
        if (!node || node.nodeType !== Node.TEXT_NODE) return;
        const keep = originals.get(node);
        const before = keep && keep.after === node.data ? keep.before : node.data;
        const after = name || before;
        if (name) originals.set(node, { before, after });
        else originals.delete(node);
        if (after !== node.data) node.data = after;
    }

    function routeIds(href) {
        const url = new URL(href, location.href);
        if (url.origin !== location.origin) return {};
        const [, root, id] = url.pathname.split('/');
        return {
            track: url.searchParams.get('trackId') ?? /\/track\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1],
            album: url.searchParams.get('albumId') ?? (root === 'album' && isNum(id) ? id : undefined),
            artist: url.searchParams.get('artistId') ?? (root === 'artist' && isNum(id) ? id : undefined),
        };
    }

    function badge(parent, show, trackId) {
        if (!parent) return;
        const current = parent.querySelector(':scope > [data-um-web-badge]');
        if (!show) { current?.remove(); return; }
        const label = 'Есть запись в базе Unmute';
        const icon = current ?? document.createElementNS(SVG_NS, 'svg');
        if (!current) {
            icon.setAttribute('data-um-web-badge', '');
            icon.setAttribute('role', 'img');
            icon.append(document.createElementNS(SVG_NS, 'title'));
            icon.setAttribute('width', '14');
            icon.setAttribute('height', '14');
            icon.setAttribute('viewBox', '0 0 16 16');
            icon.style.cssText = 'margin-inline-start:5px;flex:none;vertical-align:middle';
            const path = document.createElementNS(SVG_NS, 'path');
            path.setAttribute('d', 'M8 1v14M2 4.5l12 7M14 4.5l-12 7');
            path.setAttribute('stroke', 'currentColor');
            path.setAttribute('stroke-width', '1.6');
            icon.append(path);
            parent.append(icon);
        }
        if (icon.getAttribute('aria-label') !== label) {
            icon.setAttribute('aria-label', label);
            icon.firstElementChild.textContent = label;
        }
    }

    // CSP сайта не пропускает картинки GitHub: обложки из базы загружаются тем же мостом и подставляются как blob.
    const coverBlobs = new Map();
    function coverKey(url) {
        const match = /raw\.githubusercontent\.com\/fcensor-data\/FkCensorData\/[^\s"')]*\/covers\/(\d+)\.(?:png|jpe?g)/i.exec(url);
        return match?.[1];
    }
    let coverBytes = 0;
    let coverCount = 0;
    let coverController = new AbortController();
    function clearCovers() {
        coverController.abort();
        coverController = new AbortController();
        for (const entry of coverBlobs.values()) if (entry.url) URL.revokeObjectURL(entry.url);
        coverBlobs.clear();
        coverBytes = coverCount = 0;
        for (const img of document.querySelectorAll('img[data-fkc-original-cover]')) {
            if (img.src === img.dataset.fkcBlob) {
                img.src = img.dataset.fkcOriginalCover;
                if (img.dataset.fkcSrcset) img.srcset = img.dataset.fkcSrcset;
            }
            delete img.dataset.fkcOriginalCover;
            delete img.dataset.fkcBlob;
            delete img.dataset.fkcSrcset;
        }
        for (const box of document.querySelectorAll('[data-fkc-cover-box]')) {
            box.querySelector(':scope > [data-fkc-cover]')?.remove();
            box.removeAttribute('data-fkc-cover-box');
        }
    }

    function cachedCover(id) {
        const cached = coverBlobs.get(id);
        if (cached) {
            coverBlobs.delete(id);
            coverBlobs.set(id, cached);
            return cached.promise;
        }
        const entry = {};
        entry.promise = loadCover(id, entry).then((url) => {
            if (!url && coverBlobs.get(id) === entry) coverBlobs.delete(id);
            return url;
        });
        coverBlobs.set(id, entry);
        return entry.promise;
    }
    async function loadCover(id, entry) {
        const owner = Object.entries(getMeta().albums).find(([, album]) => coverKey(album.coverUri ?? '') === id)?.[0];
        const bytes = owner && await requestAsset('cover', owner, 4000, coverController.signal);
        if (!bytes || bytes.byteLength > 2 * 1024 * 1024 || coverBlobs.get(id) !== entry) return null;
        const view = new Uint8Array(bytes);
        const mime = view[0] === 255 && view[1] === 216 ? 'image/jpeg' : view[0] === 137 && view[1] === 80 ? 'image/png' : null;
        if (!mime) return null;
        for (const [key, old] of coverBlobs) {
            if (coverBytes + bytes.byteLength <= 32 * 1024 * 1024 && coverCount < 100) break;
            if (!old.url) continue;
            URL.revokeObjectURL(old.url);
            coverCount--;
            coverBytes -= old.size;
            coverBlobs.delete(key);
        }
        entry.size = bytes.byteLength;
        coverCount++;
        coverBytes += entry.size;
        entry.url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        return entry.url;
    }
    function presentCovers(scope) {
        for (const image of scope.querySelectorAll('img[src*="raw.githubusercontent.com/fcensor-data/"]')) {
            const id = coverKey(image.getAttribute('src'));
            if (!id) continue;
            void cachedCover(id).then((url) => {
                if (!url || !image.isConnected || coverBlobs.get(id)?.url !== url
                    || coverKey(image.getAttribute('src') ?? '') !== id) return;
                image.dataset.fkcOriginalCover = image.src;
                image.dataset.fkcBlob = url;
                image.dataset.fkcSrcset = image.srcset;
                image.removeAttribute('srcset');
                image.src = url;
            });
        }
    }

    const githubCover = (uri) => coverKey(uri ?? '');
    function blobCover(uri) {
        const id = githubCover(uri);
        if (!id) return null;
        return cachedCover(id);
    }
    // Клиент не может загрузить обложку из базы и рисует заглушку с нотой: кладём картинку поверх неё.
    function coverFor(container) {
        for (const link of container.querySelectorAll('a[href*="/album/"], a[href*="/track/"]')) {
            const { track, album } = routeIds(link.href);
            const uri = getMeta().tracks[track]?.coverUri ?? albumMeta(track && getMeta().trackAlbums[track])?.coverUri ?? albumMeta(album)?.coverUri;
            if (githubCover(uri)) return uri;
        }
        return null;
    }
    function presentCardCovers(scope) {
        for (const use of scope.querySelectorAll('use')) {
            if (!/#note/.test(use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '')) continue;
            const box = use.closest('svg')?.parentElement;
            if (!box || box.querySelector(':scope > [data-fkc-cover]') || box.closest('[data-fkc-bar]')) continue;
            let uri = null;
            let card;
            for (let node = box.parentElement, depth = 0; node && depth < 7 && !uri; node = node.parentElement, depth++) {
                // Общий контейнер списка содержит много треков: дальше строки или карточки не поднимаемся.
                if (node.querySelectorAll('a[href*="/track/"]').length > 1) break;
                uri = coverFor(node);
                if (uri) card = node;
            }
            const url = uri && blobCover(uri);
            if (!url) continue;
            const image = document.createElement('img');
            image.alt = '';
            image.setAttribute('data-fkc-cover', '');
            box.setAttribute('data-fkc-cover-box', '');
            box.append(image);
            void url.then((value) => {
                if (!image.isConnected) return;
                if (value && coverBlobs.get(githubCover(uri))?.url === value
                    && card.contains(image) && coverFor(card) === uri) {
                    image.src = value;
                } else {
                    image.remove();
                    box.removeAttribute('data-fkc-cover-box');
                }
            });
        }
    }

    // Отмечаем строку трека, который играет в плеере расширения.
    function markPlaying() {
        const id = separatePlayer?.id;
        const rows = new Set(document.querySelectorAll('[data-fkc-album-page] [class*="CommonTrack_root"][data-fkc-play]'));
        for (const link of document.querySelectorAll('[class*="CommonTrack_root"] a[href*="/track/"]')) {
            rows.add(link.closest('[class*="CommonTrack_root"]'));
        }
        for (const row of document.querySelectorAll('[data-fkc-current]')) rows.add(row);
        for (const row of rows) {
            const track = row.getAttribute('data-fkc-play') ?? routeIds(row.querySelector('a[href*="/track/"]')?.href ?? location.origin).track;
            const state = id && track === id ? (separatePlayer.audio.paused ? 'paused' : 'playing') : null;
            if (!state) row.removeAttribute('data-fkc-current');
            else if (row.getAttribute('data-fkc-current') !== state) row.setAttribute('data-fkc-current', state);
        }
    }

    // У Яндекса текста нет и кнопка выключена, а в базе он есть. Штатной кнопкой управляет React, поэтому
    // она только скрывается, а на её месте стоит активная копия, открывающая текст из базы.
    let lyricsProxy;
    function presentSiteLyrics() {
        const bar = document.querySelector('[class*="CommonLayout_playerBar"]:not([data-fkc-bar])');
        const native = bar && Array.from(bar.querySelectorAll('button:not([data-fkc-lyrics-for])'))
            .find((item) => item.querySelector('use[*|href*="syncLyrics"], use[*|href*="textLyrics"]') || /текст/i.test(item.getAttribute('aria-label') ?? ''));
        const link = barLink();
        const id = link && routeIds(link.href).track;
        const own = native && readyToPatch() && isNum(id) && lyricsOf(id) && native.disabled;
        if (!own) {
            lyricsProxy?.remove();
            lyricsProxy = undefined;
            for (const hidden of document.querySelectorAll('[data-fkc-hidden]')) hidden.removeAttribute('data-fkc-hidden');
            return;
        }
        if (lyricsProxy?.isConnected && lyricsProxy.previousElementSibling === native && lyricsProxy.dataset.fkcLyricsFor === id) return;
        lyricsProxy?.remove();
        lyricsProxy = native.cloneNode(true);
        lyricsProxy.removeAttribute('id');
        lyricsProxy.removeAttribute('data-fkc-hidden');
        lyricsProxy.removeAttribute('data-disabled');
        lyricsProxy.removeAttribute('aria-disabled');
        lyricsProxy.disabled = false;
        lyricsProxy.dataset.fkcLyricsFor = id;
        native.setAttribute('data-fkc-hidden', '');
        native.after(lyricsProxy);
    }
    window.addEventListener('click', (event) => {
        const button = event.isTrusted && event.target instanceof Element && event.target.closest('button[data-fkc-lyrics-for]');
        const media = siteMedia?.deref();
        if (!button) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (lyricsPanel) closeLyrics();
        else void openLyrics(button.dataset.fkcLyricsFor, media);
    }, true);

    // Страницу удалённого альбома сервер Яндекса отдаёт как «Ничего не нашлось»: рисуем её из базы.
    const albumTracks = (id) => (albumMeta(id)?.volumes ?? []).flat().map(idOf).filter((track) => getReplacementUrl(track));
    const trackName = (id) => getMeta().tracks[id]?.title || 'Трек №' + id;
    function duration(ms) {
        if (!(ms > 0)) return '';
        const seconds = Math.round(ms / 1000);
        return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }
    const node = (tag, className, text) => {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text) element.textContent = text;
        return element;
    };
    let albumPage;
    function clearAlbumPage() {
        if (!albumPage) return;
        for (const hidden of albumPage.hidden) hidden.style.removeProperty('display');
        albumPage.root.remove();
        albumPage = undefined;
    }
    function presentAlbumPage() {
        const id = /^\/album\/(\d+)\/?$/.exec(location.pathname)?.[1];
        const album = readyToPatch() && id && albumMeta(id);
        const queue = album ? albumTracks(id) : [];
        if (albumPage && (albumPage.id !== id || !albumPage.root.isConnected)) clearAlbumPage();
        if (albumPage || !queue.length || !album.title) return;
        const stub = Array.from(document.querySelectorAll('h1, h2, h3, div, p, span'))
            .find((element) => !element.children.length && element.textContent.trim() === 'Ничего не нашлось');
        if (!stub) return;
        let host = stub;
        while (host.parentElement && host.parentElement !== document.body && !host.querySelector('button, a[href="/"]')) host = host.parentElement;
        // Настоящая страница альбома занимает весь main, а не центрирующий блок заглушки.
        host = stub.closest('main') ?? host;

        const artists = (album.artists ?? []).map((artist) => artist.name).filter(Boolean).join(', ');
        const year = albumDate(album) !== null ? String(new Date(albumDate(album)).getUTCFullYear()) : '';
        let root = nativeAlbumPage(album, queue, { artists, year, cover: blobCover(album.coverUri) },
            (track) => void playSeparate(track, trackName(track), queue));
        if (root) {
            root.setAttribute('data-fkc-album-page', id);
            const hidden = Array.from(host.children);
            for (const child of hidden) child.style.display = 'none';
            host.append(root);
            albumPage = { id, root, hidden };
            return;
        }
        root = node('section', 'fkc-album-page');
        root.setAttribute('data-fkc-album-page', id);
        const top = node('header');
        const cover = node('div', 'fkc-album-art');
        const image = node('img');
        image.alt = '';
        cover.append(image);
        void blobCover(album.coverUri)?.then((url) => { if (url) image.src = url; });
        const info = node('div');
        const play = node('button', '', 'Слушать');
        play.type = 'button';
        play.setAttribute('data-fkc-play', queue[0]);
        play.addEventListener('click', (event) => { if (event.isTrusted) void playSeparate(queue[0], trackName(queue[0]), queue); });
        info.append(node('span', '', 'Альбом из базы F_ckCensor'), node('h1', '', album.title),
            node('p', '', [artists, year].filter(Boolean).join(' • ')), play);
        top.append(cover, info);
        const list = node('ol');
        queue.forEach((track, index) => {
            const row = node('li');
            const button = node('button');
            button.type = 'button';
            button.setAttribute('data-fkc-play', track);
            button.append(node('span', '', String(index + 1)), node('strong', '', trackName(track)),
                node('time', '', duration(getMeta().tracks[track]?.durationMs)));
            button.addEventListener('click', (event) => { if (event.isTrusted) void playSeparate(track, trackName(track), queue); });
            row.append(button);
            list.append(row);
        });
        root.append(top, list);
        const hidden = Array.from(host.children);
        for (const child of hidden) child.style.display = 'none';
        host.append(root);
        albumPage = { id, root, hidden };
    }

    // Ссылки в копии панели и на странице удалённого альбома ведут через роутер сайта:
    // обычный переход перезагрузил бы вкладку и остановил плеер расширения.
    document.addEventListener('click', (event) => {
        if (!event.isTrusted || event.defaultPrevented || event.button !== 0
            || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
        const anchor = event.target.closest('[data-fkc-bar] a[href], [data-fkc-album-page] a[href]');
        const router = window.next?.router;
        if (!anchor || typeof router?.push !== 'function') return;
        const url = new URL(anchor.href, location.href);
        if (url.origin !== location.origin) return;
        event.preventDefault();
        event.stopPropagation();
        router.push(url.pathname + url.search);
    }, true);

    // Удалённый трек Яндекс не отдаёт: штатная кнопка в его строке открывает плеер расширения.
    const rowTrack = (target) => {
        for (let node = target; node && node !== document.body; node = node.parentElement) {
            const ids = new Set(Array.from(node.querySelectorAll?.('a[href*="/track/"]') ?? [], (a) => routeIds(a.href).track));
            if (ids.size === 1) return { id: [...ids][0], row: node };
            if (ids.size > 1) break;
        }
        return null;
    };
    const ghostIds = () => [...new Set(Array.from(document.querySelectorAll('a[href*="/track/"]'), (a) => routeIds(a.href).track))].filter(isGhost);
    document.addEventListener('click', (event) => {
        if (!event.isTrusted || !readyToPatch() || !(event.target instanceof Element)) return;
        const button = event.target.closest('button');
        if (!button || button.closest('[data-fkc-player], [data-fkc-album-page]') || button.hasAttribute('data-fkc-play')
            || !/воспроизв|слушать|пауза/i.test(button.getAttribute('aria-label') || button.textContent)) return;
        if (button.closest('[class*="PlayerBar"]')) return;
        const hit = rowTrack(button);
        let id = hit?.id;
        let queue = ghostIds();
        // Кнопка на карточке или в шапке целиком удалённого альбома: играем его по порядку.
        if (!hit) {
            const link = button.closest('[class*="AlbumCard_root"]')?.querySelector('a[href*="/album/"]');
            const album = link ? routeIds(link.href).album : /^\/album\/(\d+)\/?$/.exec(location.pathname)?.[1];
            const all = album && albumMeta(album) ? albumTracks(album) : [];
            if (all.length && all.every(isGhost)) { id = all[0]; queue = all; }
        }
        if (!isGhost(id)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        void playSeparate(id, trackName(id), queue);
    }, true);

    const dirty = new Set();
    let fullScan = true;
    const titleSelector = 'a[data-test-id="TRACK_TITLE"], a[class*="Meta_title__"], a[class*="Meta_albumLink__"]';
    const relevant = titleSelector + ', h1, a[href*="/track/"], img[src*="raw.githubusercontent.com"], use, [class*="CommonLayout_playerBar"], [class*="CommonTrack_root"]';
    function changed(records) {
        for (const record of records) {
            const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
            if (!target?.isConnected || target.closest('[data-fkc-lyrics], [data-fkc-player], [data-um-web-badge]')) continue;
            const label = target.closest(titleSelector + ', h1');
            if (label) dirty.add(label.matches(titleSelector) ? label : label.parentElement);
            else if (record.type === 'attributes') {
                if (target.matches('a, use, button, img[src*="raw.githubusercontent.com"]')) dirty.add(target.parentElement);
            } else if (record.type === 'childList') {
                for (const child of record.addedNodes) {
                    if (child.nodeType === 1 && (child.matches(relevant) || child.querySelector(relevant)
                        || (!albumPage && location.pathname.startsWith('/album/') && child.textContent.includes('Ничего не нашлось')))) dirty.add(child);
                    if (child.nodeType === Node.TEXT_NODE && child.data.trim() === 'Ничего не нашлось') dirty.add(target);
                }
            }
        }
        if (dirty.size) schedulePresentation(false);
    }
    function present() {
        if (!document.body || (!database && !observer)) return;
        observer ??= new MutationObserver(changed);
        observer.disconnect();
        try {
            const roots = fullScan || dirty.size > 80 ? [document] : [...dirty].filter((node) => node?.isConnected);
            dirty.clear();
            fullScan = false;
            const active = readyToPatch();
            const meta = getMeta();
            const { track: trackId, album: albumId, artist: artistId } = routeIds(location.href);
            let currentLink;
            let currentName;
            for (const root of roots) for (const link of root.matches?.(titleSelector)
                ? [root] : root.querySelectorAll(titleSelector)) {
                const { track: id } = routeIds(link.href);
                const change = active && isNum(id) && meta.tracks[id];
                const label = link.firstElementChild?.matches('span') ? link.firstElementChild : link;
                const node = Array.from(label.childNodes).find((child) => child.nodeType === Node.TEXT_NODE && child.data.trim());
                title(node, change?.title);
                badge(link, Boolean(node && (change || (active && isNum(id) && database.replacements[id]))), id);
                if (!currentLink && node && id && id === trackId) {
                    currentLink = link;
                    currentName = node.data;
                }
            }
            const header = document.querySelector('h1 [class*="PageHeaderTitle_title__"]');
            if (header) {
                const change = active && (trackId ? meta.tracks[trackId] : albumId ? meta.albums[albumId] : meta.artists[artistId]);
                title(header.firstChild, change?.title || change?.name);
                badge(header, Boolean(change || (active && isNum(trackId) && database.replacements[trackId])), trackId);
            }
            const name = meta.tracks[trackId]?.title || header?.firstChild?.textContent || currentName || 'Трек №' + trackId;
            if (header || currentLink || roots.includes(document)) presentTrackAction(trackId, header?.closest('h1') || currentLink, name);
            if (active) for (const root of roots) {
                const scope = root.matches?.('img, use') ? root.parentElement : root;
                presentCovers(scope);
                presentCardCovers(scope);
            }
            presentAlbumPage();
            rememberTemplate();
            if (separatePlayer) markPlaying();
            presentSiteLyrics();
            follower.refresh();
        } finally {
            if (readyToPatch()) observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'disabled', 'src'] });
        }
    }

    function schedulePresentation(full = true) {
        if (full !== false) fullScan = true;
        if (presentationTimer) return;
        presentationTimer = setTimeout(() => {
            presentationTimer = undefined;
            try { present(); } catch {}
        }, 300);
    }

    document.addEventListener('DOMContentLoaded', schedulePresentation, { once: true });
    window.addEventListener('popstate', schedulePresentation);
    for (const method of ['pushState', 'replaceState']) {
        const original = history[method];
        history[method] = function (...args) {
            const result = original.apply(this, args);
            if (readyToPatch()) schedulePresentation();
            return result;
        };
    }
})();
