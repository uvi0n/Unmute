<h1 align="center">Unmute</h1>
<p align="center">Оригинальные версии треков в Яндекс Музыке и Spotify для Windows</p>

<p align="center">
  <a href="https://github.com/uvi0n/Unmute/releases/download/v2.5.0/Unmute-Setup.exe"><img src="images/download.svg" width="550" alt="Скачать установщик Unmute 2.5.0 для Windows x64"></a><br>
  <a href="INSTALL.md"><img src="images/guide.svg" width="270" alt="Как установить"></a>
  <a href="https://github.com/uvi0n/Unmute/releases/tag/v2.5.0"><img src="images/release.svg" width="270" alt="Все файлы релиза"></a>
</p>

**Скачайте только [Unmute-Setup.exe](https://github.com/uvi0n/Unmute/releases/download/v2.5.0/Unmute-Setup.exe).** Откройте файл и нажмите **Установить**. В Unmute выберите нужный плеер. Можно подключить оба.

![Первый запуск с двумя кнопками установки](images/start.png)

| Плеер | Что произойдёт при нажатии |
| --- | --- |
| **Яндекс Музыка** | Unmute установит отсутствующий клиент через WinGet и применит патч. Если клиент уже есть, достаточно подключить его. |
| **Spotify Desktop · бета** | Unmute установит отсутствующий клиент через WinGet, загрузит Spicetify и подключит расширение. Войдите в Spotify и включите **Локальные файлы**. |

При подключении плеер может перезапуститься. Нужны интернет и WebView2. Установщик без цифровой подписи. [Проверить SHA-256](https://github.com/uvi0n/Unmute/releases/download/v2.5.0/SHA256SUMS.txt) · [Помощь и удаление](FAQ.md)

## Как выглядит замена

Запустите музыку как обычно. В Spotify звёздочка в списке показывает совпадение с каталогом. В Unmute отметка **«заменён Unmute»** показывает, что запустилась замена. Если файл ещё не готов, может заиграть версия Spotify. Поддержка зависит от версии клиента и способа запуска трека.

![Состояние двух плееров и отметка замены](images/players.png)

| Настройки | О программе |
| --- | --- |
| [![Настройки подключения](images/settings.png)](images/settings.png) | [![Версия и компоненты](images/about.png)](images/about.png) |

Снимки интерфейса сделаны с демонстрационными данными. Музыка в установщик не входит. Используйте только записи, на которые у вас есть права. Unmute не заменяет подписку и не связан с Яндексом или Spotify.

## Сборка для Windows x64

Go 1.25.14 и NSIS 3.13. Ресурс значка уже включён в исходники.

```powershell
$env:CGO_ENABLED = "0"
go mod verify
go test -tags spotify_catalog_pilot ./... -count=1
go build -tags spotify_catalog_pilot -trimpath -buildvcs=false -ldflags "-H=windowsgui -s -w" -o dist/Unmute.exe ./cmd/F_ckCensor
makensis installer/Unmute.nsi
```

Снимки можно повторить через `node scripts/screenshots.cjs` с установленными Playwright и Edge.

## Авторы и лицензии

Unmute основан на [F_ckCensor от S4YN3X](https://github.com/S4YN3X/F_ckCensor). Благодарим Hazzz895 за [FckCensor](https://github.com/Hazzz895/FckCensor) и [FckCensorData](https://github.com/Hazzz895/FckCensorData).

[Лицензия MIT](LICENSE) · [Лицензии зависимостей, WebView2 и IBM Plex Mono](cmd/F_ckCensor/NOTICES.txt)
