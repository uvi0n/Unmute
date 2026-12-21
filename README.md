<h1 align="center">Unmute</h1>
<p align="center">Слушайте полные версии песен из каталога Unmute.<br>На Windows подключите Яндекс Музыку или Spotify Desktop. Для сайта Яндекс Музыки достаточно расширения Unmute Web.</p>

<p align="center">
  <a href="https://github.com/uvi0n/Unmute/releases/download/v2.6.4/Unmute-Setup.exe"><img src="images/download.svg" width="550" alt="Скачать Unmute 2.6.4 для Windows x64"></a><br>
  <a href="https://github.com/uvi0n/Unmute/releases/download/v2.6.4/Unmute-Web-Yandex-0.1.2.zip"><img src="images/web-download.svg" width="550" alt="Скачать расширение Unmute Web 0.1.2 для Яндекс Музыки (ZIP)"></a><br>
  <a href="INSTALL.md"><img src="images/guide.svg" width="270" alt="Как установить"></a>
  <a href="https://github.com/uvi0n/Unmute/releases/tag/v2.6.4"><img src="images/release.svg" width="270" alt="Все файлы релиза"></a>
</p>

## С чего начать

| Задача | Куда перейти |
| --- | --- |
| Подключить плеер | [Windows 10 и 11 x64](#первый-запуск-на-windows) · [Brave, Chrome и Edge](#unmute-web-для-яндекс-музыки) |
| Проверить замену, сравнить версии или сохранить трек | [Отметка в Unmute и кнопки в Spotify](#как-понять-что-подмена-сработала) |
| Разобраться с перемешиванием | [Очередь Spotify](#как-работает-очередь-spotify) |
| Обновить каталог или изменить автозапуск | [Настройки](#настройка-на-каждый-день) |
| Восстановить подключение или удалить программу | [Вопросы и ответы](FAQ.md) |
| Найти исходники | [Структура проекта](#структура-проекта) · [Сборка](#сборка-для-windows-x64) |

**Уже пользуетесь Spotify?** После обновления Unmute нажмите «Обновить» в строке Spotify. Плеер перезапустится. Если кнопки нет, откройте настройки и нажмите «Исправить подключение».

<p align="center"><a href="https://uvi0n.github.io/Unmute/"><img src="images/video.jpg" width="840" alt="Как настроить Unmute — открыть видеоплеер"><br><img src="images/watch.svg" width="840" alt="Смотреть видео со звуком и русскими субтитрами · 1 мин 34 с"></a></p>

<p align="center"><a href="https://uvi0n.github.io/Unmute/">Смотреть в браузере</a> · <a href="https://github.com/uvi0n/Unmute/releases/download/v2.6.3/Unmute-Horizontal-RU.mp4">Скачать видео в 1080p</a> · <a href="https://github.com/uvi0n/Unmute/releases/download/v2.6.3/Unmute-Horizontal-RU.srt">Субтитры</a></p>

## Первый запуск на Windows

1. Скачайте **[Unmute-Setup.exe](https://github.com/uvi0n/Unmute/releases/download/v2.6.4/Unmute-Setup.exe)** и нажмите **Установить**. Для начала достаточно одного файла.
2. Откройте Unmute и выберите плеер. Можно подключить оба. Сохраните очередь, поскольку плеер может перезапуститься.
3. Войдите в плеер, включите подмену и запустите трек. Оставьте Unmute в трее.

| Плеер | Что сделать при подключении |
| --- | --- |
| **Яндекс Музыка** | Нажмите **Установить** или **Подключить**. Unmute применит патч к клиенту. Если приложение установлено в другой папке, укажите её в настройках. |
| **Spotify Desktop · бета** | Нажмите **Подключить**. Unmute настроит Spicetify. В Spotify включите **Локальные файлы**. Если папка не появилась после первой замены, добавьте **Музыка → Unmute**. |

![Демонстрация первого запуска](images/start.png)

> Windows 10 или 11 x64. Нужны интернет и WebView2. Если плеера нет на ПК, Unmute попробует установить его через WinGet. Установщик без цифровой подписи. [Контрольные суммы](https://github.com/uvi0n/Unmute/releases/download/v2.6.4/SHA256SUMS.txt) · [Подробная установка](INSTALL.md) · [Помощь и удаление](FAQ.md)

## Как понять, что подмена сработала

В Spotify **✱** у названия показывает совпадение с каталогом. Когда играет замена, в Unmute появляется отметка **«заменён Unmute»**. Если запись не найдена или загрузка не удалась, останется версия плеера. При задержке Unmute может переключиться с текущей позиции. Кнопка **Заменить** позволяет повторить попытку.

![Демонстрация состояния двух плееров и отметки замены](images/players.png)

| В нижней панели Spotify | Действие |
| --- | --- |
| Волны | Сравнить версии с текущей позиции |
| Стрелка вниз | Оставить файл в «Музыка → Unmute → AutoCache». Зелёная галочка подтверждает сохранение. Закреплённые файлы не удаляются при очистке кэша |
| Флажок | Открыть черновик сообщения о неверной замене. Перед отправкой проверьте текст, опубликованные сообщения видны всем |

### Как работает очередь Spotify

Unmute сохраняет порядок доступных следующих треков, включая рекомендации умного перемешивания. Spotify воспроизводит замену как локальный файл. В этот момент название источника и значок перемешивания могут измениться. Список ограничен той частью очереди, которую Spotify уже передал. Непрерывное пополнение рекомендациями после её окончания не гарантируется.

Если остались лишние песни от старой версии, удалите только их через меню очереди и запустите плейлист заново. Для воспроизведения строго по списку отключите оба режима перемешивания.

## Настройка на каждый день

- **Запуск вместе с Windows.** В настройках выберите «Подмена при входе в Windows» → Spotify, Яндекс Музыка, оба плеера, «Выкл.» или «Как было». При новой установке автозапуск включён. Если подключение требует восстановления, откроется окно Unmute.
- **Обновление.** Включите автообновление в настройках или откройте «Инфо → Проверить обновления». Программа проверяет источник, хеш и версию файла. Для обновления расширения Spotify нажмите «Исправить подключение».
- **Каталог.** Дополнения можно [обновлять отдельно](catalog/README.md) в разделе «Spotify · каталог и кэш».

<details><summary>Посмотреть настройки и сведения о программе</summary>

| Настройки | О программе |
| --- | --- |
| [![Настройки подключения](images/settings.png)](images/settings.png) | [![Версия и компоненты](images/about.png)](images/about.png) |

Снимки сделаны с демонстрационными данными. Вид отдельных элементов зависит от версии приложения.
</details>

## В браузере

### Unmute Web для Яндекс Музыки

**[Скачать Unmute Web 0.1.2 для Brave, Chrome и Edge](https://github.com/uvi0n/Unmute/releases/download/v2.6.4/Unmute-Web-Yandex-0.1.2.zip)**

1. Распакуйте ZIP в постоянную папку.
2. Откройте `brave://extensions`, `chrome://extensions` или `edge://extensions`. Включите режим разработчика.
3. Нажмите «Загрузить распакованное расширение» и выберите папку с `manifest.json`. Для обновления замените файлы в прежней папке и нажмите ↻ на карточке Unmute Web.
4. Обновите вкладку [Яндекс Музыки](https://music.yandex.ru/). Войдите в аккаунт и дождитесь количества записей в меню расширения. Если каталог недоступен, нажмите ↻ рядом с ним.

Расширение работает без настольного Unmute. Для загрузки каталога и записей нужен доступ к GitHub. Гостевые, защищённые и ознакомительные потоки остаются без изменений. Spotify поддерживается только в настольном приложении.

Основано на [F_ckCensor](https://github.com/S4YN3X/F_ckCensor) от S4YN3X и Zomka. [Лицензия MIT](web/LICENSE).

Музыка в установщик не входит. Используйте записи, на которые у вас есть права. Unmute не заменяет подписку и не связан с Яндексом или Spotify.

## Структура проекта

| Компонент | Где смотреть |
| --- | --- |
| Настольное приложение | [Точка входа на Go](cmd/F_ckCensor/main.go) → [логика приложения](internal/app/app.go) → [интерфейс](assets/ui/index.html) |
| Окно и значок в трее | [Окно приложения](internal/ui/) · [меню в трее](internal/tray/) |
| Каталог Spotify | [Дополнения и формат записей](catalog/README.md) · [код каталога](internal/app/catalog.go) |
| Расширение Unmute Web | [Манифест](web/manifest.json) · [фоновый модуль](web/background.mjs) · [всплывающее окно](web/ui/popup.html) |
| Проверки и выпуск | [Тесты и снимки интерфейса](scripts/) · [установщик NSIS](installer/Unmute.nsi) · [история релизов](https://github.com/uvi0n/Unmute/releases) |

## Сборка для Windows x64

Go 1.25.14 и NSIS 3.13. Ресурс значка уже включён в исходники.

```powershell
$env:CGO_ENABLED = "0"
go mod verify
go test -tags spotify_catalog_pilot ./... -count=1
go build -tags spotify_catalog_pilot -trimpath -buildvcs=false -ldflags "-H=windowsgui -s -w" -o dist/Unmute.exe ./cmd/F_ckCensor
makensis installer/Unmute.nsi
```

Тесты расширения запускаются из корня проекта командой PowerShell `Get-ChildItem scripts/spotify-*.cjs | ForEach-Object { node $_.FullName; if ($LASTEXITCODE) { throw $_.Name } }`. Для браузерных тестов нужны Playwright и Edge.

Снимки можно повторить через `node scripts/screenshots.cjs` с установленными Playwright и Edge.

## Авторы и лицензии

Unmute основан на [F_ckCensor от S4YN3X](https://github.com/S4YN3X/F_ckCensor). Благодарим Hazzz895 за [FckCensor](https://github.com/Hazzz895/FckCensor) и [FckCensorData](https://github.com/Hazzz895/FckCensorData).

[Лицензия MIT](LICENSE) · [Лицензии зависимостей, WebView2 и IBM Plex Mono](cmd/F_ckCensor/NOTICES.txt)

Другие проекты [uvi0n](https://github.com/uvi0n) · [One](https://github.com/uvi0n/One) · [Slot](https://github.com/uvi0n/Slot) · [Hub](https://github.com/uvi0n/Hub)
