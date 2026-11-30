use base64::{engine::general_purpose::STANDARD, Engine};
use lofty::prelude::*;
use lofty::probe::Probe;
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct TrackMeta {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: String,
    pub duration_sec: u64,
    pub cover_data_url: Option<String>,
}
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct PlaylistTrack {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_sec: u64,
    pub source_id: Option<String>,
}
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub track_ids: Vec<String>,
    pub created_at: u64,
}
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct ImportRecord {
    pub id: String,
    pub name: String,
    pub format: String,
    pub imported_at: u64,
    pub total: usize,
    pub matched: usize,
    pub duplicates: usize,
    pub missing: Vec<PlaylistTrack>,
}
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct AppState {
    pub tracks: Vec<TrackMeta>,
    pub favorites: Vec<String>,
    pub playlists: Vec<Playlist>,
    pub import_history: Vec<ImportRecord>,
    pub volume: f64,
    pub last_track_id: Option<String>,
    pub position: f64,
    pub shuffle: bool,
    pub repeat: String,
    pub snow: u8,
}
fn track(path: &str) -> Result<TrackMeta, String> {
    let p = Path::new(path);
    if !p.is_file() {
        return Err(format!("Файл не найден: {path}"));
    }
    let fallback = p
        .file_stem()
        .and_then(|s| s.to_str())
        .map(clean_provider_suffix)
        .unwrap_or_default();
    let tagged = Probe::open(p).ok().and_then(|probe| probe.read().ok());
    let (title, artist, album, genre, duration_sec, cover_data_url) = if let Some(file) = tagged {
        let tag = file.primary_tag().or_else(|| file.first_tag());
        let cover = tag.and_then(|t| t.pictures().first()).map(|picture| {
            let mime = picture
                .mime_type()
                .map(|value| value.as_str())
                .unwrap_or("image/jpeg");
            format!("data:{mime};base64,{}", STANDARD.encode(picture.data()))
        });
        (
            tag.and_then(|t| t.title().map(|v| clean_provider_suffix(v.as_ref())))
                .filter(|v| !v.is_empty())
                .unwrap_or(fallback),
            tag.and_then(|t| t.artist().map(|v| v.to_string()))
                .unwrap_or_default(),
            tag.and_then(|t| t.album().map(|v| v.to_string()))
                .unwrap_or_default(),
            tag.and_then(|t| t.genre().map(|v| v.to_string()))
                .unwrap_or_default(),
            file.properties().duration().as_secs(),
            cover,
        )
    } else {
        (
            fallback,
            String::new(),
            String::new(),
            String::new(),
            0,
            None,
        )
    };
    Ok(TrackMeta {
        id: path.to_owned(),
        path: path.to_owned(),
        title,
        artist,
        album,
        genre,
        duration_sec,
        cover_data_url,
    })
}
fn clean_provider_suffix(value: &str) -> String {
    let mut title = value.trim().to_owned();
    if let Some(index) = title.to_ascii_lowercase().rfind("zaycev.net") {
        let suffix_end = index + "zaycev.net".len();
        if title[suffix_end..].trim().is_empty() {
            title.truncate(index);
            title = title
                .trim_end_matches(|ch: char| {
                    ch.is_whitespace() || matches!(ch, '-' | '_' | '—' | '(' | '[')
                })
                .trim()
                .to_owned();
            title = title
                .trim_end_matches(|ch| matches!(ch, ')' | ']'))
                .trim_end()
                .to_owned();
        }
    }
    title
}
#[tauri::command]
async fn add_tracks_via_dialog(app: tauri::AppHandle) -> Result<Vec<TrackMeta>, String> {
    let selected = app
        .dialog()
        .file()
        .add_filter(
            "Аудиофайлы",
            &["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus"],
        )
        .blocking_pick_files();
    let paths = selected
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    add_tracks_from_paths(paths)
}
#[tauri::command]
fn add_tracks_from_paths(paths: Vec<String>) -> Result<Vec<TrackMeta>, String> {
    paths
        .iter()
        .filter(|p| Path::new(p).is_file())
        .map(|p| track(p))
        .collect()
}
#[tauri::command]
fn read_metadata(path: String) -> Result<TrackMeta, String> {
    track(&path)
}
#[tauri::command]
fn read_import_file(path: String) -> Result<String, String> {
    let file_path = Path::new(&path);
    let extension = file_path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !["csv", "json", "m3u", "m3u8", "txt"].contains(&extension.as_str()) {
        return Err("Поддерживаются CSV, JSON, M3U и TXT.".into());
    }
    let metadata =
        fs::metadata(file_path).map_err(|e| format!("Не удалось прочитать файл списка: {e}"))?;
    if metadata.len() > 5 * 1024 * 1024 {
        return Err("Файл списка слишком большой (максимум 5 МБ).".into());
    }
    fs::read_to_string(file_path).map_err(|e| format!("Не удалось прочитать текст списка: {e}"))
}
#[tauri::command]
fn load_state(app: tauri::AppHandle) -> Result<AppState, String> {
    let path = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("state.json");
    if !path.exists() {
        return Ok(AppState {
            volume: 0.7,
            snow: 1,
            ..Default::default()
        });
    }
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}
#[tauri::command]
fn save_state(app: tauri::AppHandle, state: AppState) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(
        dir.join("state.json"),
        serde_json::to_vec_pretty(&state).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            add_tracks_via_dialog,
            add_tracks_from_paths,
            read_metadata,
            read_import_file,
            load_state,
            save_state
        ])
        .run(tauri::generate_context!())
        .expect("Ошибка запуска Snow Player");
}
