# Snow Player

Локальный музыкальный плеер для Windows с зимним оформлением и анимированным снегом. Музыка воспроизводится прямо с диска; коллекция и настройки хранятся локально.

## Требования

- Windows 10/11
- Node.js LTS и npm
- Rust через rustup
- Microsoft C++ Build Tools (MSVC) и Windows SDK
- WebView2 Runtime (обычно уже установлен в Windows 10/11)

После установки Rust добавьте MSVC target, если он не выбран автоматически:

```powershell
rustup default stable-msvc
```

## Запуск из VS Code

В терминале из папки проекта:

```powershell
npm install
npm run tauri dev
```

Обычный `npm run dev` запускает только веб-предпросмотр интерфейса. Для выбора и воспроизведения локальных файлов используйте Tauri.

## Сборка установщика

```powershell
npm run tauri build
```

Установщики появятся в `src-tauri/target/release/bundle/`, обычно в подпапках `msi` и `nsis`.

## Форматы и управление

Поддерживаются MP3, FLAC, WAV, OGG, M4A, AAC и OPUS (в зависимости от поддержки формата Windows WebView2). Добавьте файлы кнопкой или перетащите их в окно.

- `Space` — воспроизведение/пауза
- `←` / `→` — перемотка на 5 секунд
- `↑` / `↓` — громкость

Плейлист, громкость, позиция, режимы повтора и перемешивания и интенсивность снегопада сохраняются в папке данных приложения.

## Импорт плейлистов

В разделе «Импорт музыки» можно загрузить списки в CSV, JSON, M3U/M3U8 или TXT. Snow Player сопоставляет композиции с локальной библиотекой по названию, исполнителю, альбому и длительности; несовпадения можно выбрать вручную через системный диалог. После подтверждения приложение сохраняет порядок треков, новый плейлист и отчёт о ненайденных композициях.

Обычная ссылка VK не считается доступом к музыкальному списку: приложение не запрашивает пароль, токен или cookies и не обходит ограничения. Используйте экспортированный файл со списком. Аудиофайлы остаются локальными и не загружаются и не скачиваются из VK.

## Audius streaming

Audius requests go through Tauri's Rust-backed HTTP plugin, so they are not subject to WebView CORS. The HTTP permission is scoped to `api.audius.co` and its Audius subdomains. Read-only endpoints are called with `app_name=SNOWPLAYER`; no API secret or frontend API key is embedded in the app.

On first launch, Snow Player asks for 3 to 5 genres and saves them in `localStorage`. `useAudius` loads weekly trending tracks for the selection. The player resolves a signed stream URL when a track is selected, then sets it on the same `<audio>` element used for local files. Audius artwork retries the mirror hosts returned by the API.
