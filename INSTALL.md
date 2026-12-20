# Установка Unmute 2.6.4

[▶ Смотреть инструкцию с русской озвучкой и субтитрами · 1 мин 34 с](https://uvi0n.github.io/Unmute/)

[![Скачать Unmute](images/download.svg)](https://github.com/uvi0n/Unmute/releases/download/v2.6.4/Unmute-Setup.exe)

Для сайта Яндекс Музыки скачайте [Unmute Web](https://github.com/uvi0n/Unmute/releases/download/v2.6.4/Unmute-Web-Yandex-0.1.2.zip) и следуйте [инструкции для браузера](README.md#unmute-web-для-яндекс-музыки).

1. На Windows 10 или 11 x64 откройте **Unmute-Setup.exe**. Если Unmute уже работает, выйдите из него через трей.
2. Нажмите **Установить**. По умолчанию появится ярлык на рабочем столе и откроется приложение.
3. Нажмите **Установить** или **Подключить** напротив выбранного плеера. Сохраните очередь перед подключением, плеер может перезапуститься.

![Выбор плеера](images/start.png)

### Яндекс Музыка

Unmute ищет настольный клиент и применяет патч к его файлам. При нестандартном пути укажите папку через **Настройки → Яндекс Музыка → Обзор**. Войдите в свой аккаунт и запустите трек.

### Spotify Desktop

Поддерживается настольная версия в `%APPDATA%\Spotify`. Unmute сам скачивает [Spicetify 2.46.7](https://github.com/spicetify/cli/releases/tag/v2.46.7), сверяет SHA-256 и применяет расширение. На новых версиях Spotify совместимость может измениться.

Войдите в Spotify. Если первый вход занял больше 45 секунд и Unmute попросил повторить подключение, нажмите кнопку ещё раз. В настройках Spotify разрешите [локальные файлы](https://support.spotify.com/us/article/local-files/). Если папка не видна, добавьте **Музыка → Unmute** после первой загрузки. Оставьте Unmute в трее.

### Компоненты Windows

Для автоматической установки отсутствующих плееров нужен [WinGet](https://learn.microsoft.com/windows/package-manager/winget/). Для интерфейса нужен [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). При отсутствии этих компонентов потребуется установить их отдельно. Установщик Unmute не подписан. Сравнить хеш файла с [контрольными суммами релиза](https://github.com/uvi0n/Unmute/releases/download/v2.6.4/SHA256SUMS.txt) можно в PowerShell в папке загрузки.

```powershell
Get-FileHash .\Unmute-Setup.exe -Algorithm SHA256
```

[Решение проблем](FAQ.md) · [На главную](README.md)
