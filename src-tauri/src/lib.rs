use lofty::prelude::*;
use lofty::probe::Probe;
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};
use tauri_plugin_dialog::DialogExt;
use tauri::Manager;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackMeta { pub id: String, pub path: String, pub title: String, pub artist: String, pub album: String, pub duration_sec: u64 }
#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppState { pub tracks: Vec<TrackMeta>, pub volume: f64, pub last_track_id: Option<String>, pub position: f64, pub shuffle: bool, pub repeat: String, pub snow: u8 }
fn track(path: &str) -> Result<TrackMeta, String> {
    let p = Path::new(path);
    if !p.is_file() { return Err(format!("Файл не найден: {path}")); }
    let fallback = p.file_stem().and_then(|s| s.to_str()).unwrap_or("Без названия").to_owned();
    let tagged = Probe::open(p).map_err(|e| e.to_string())?.read().ok();
    let (title, artist, album, duration_sec) = if let Some(file) = tagged { let tag = file.primary_tag().or_else(|| file.first_tag()); (tag.and_then(|t| t.title().map(|v| v.to_string())).unwrap_or(fallback), tag.and_then(|t| t.artist().map(|v| v.to_string())).unwrap_or_else(|| "Неизвестный исполнитель".into()), tag.and_then(|t| t.album().map(|v| v.to_string())).unwrap_or_default(), file.properties().duration().as_secs()) } else { (fallback, "Неизвестный исполнитель".into(), String::new(), 0) };
    Ok(TrackMeta { id: path.to_owned(), path: path.to_owned(), title, artist, album, duration_sec })
}
#[tauri::command]
async fn add_tracks_via_dialog(app: tauri::AppHandle) -> Result<Vec<TrackMeta>, String> {
    let selected = app.dialog().file().add_filter("Аудиофайлы", &["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus"]).blocking_pick_files();
    let paths = selected.unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect(); add_tracks_from_paths(paths)
}
#[tauri::command]
fn add_tracks_from_paths(paths: Vec<String>) -> Result<Vec<TrackMeta>, String> { paths.iter().filter(|p| Path::new(p).is_file()).map(|p| track(p)).collect() }
#[tauri::command]
fn read_metadata(path: String) -> Result<TrackMeta, String> { track(&path) }
#[tauri::command]
fn load_state(app: tauri::AppHandle) -> Result<AppState, String> { let path = app.path().app_data_dir().map_err(|e| e.to_string())?.join("state.json"); if !path.exists() { return Ok(AppState { volume: 0.7, snow: 2, ..Default::default() }); } let raw = fs::read_to_string(path).map_err(|e| e.to_string())?; serde_json::from_str(&raw).map_err(|e| e.to_string()) }
#[tauri::command]
fn save_state(app: tauri::AppHandle, state: AppState) -> Result<(), String> { let dir = app.path().app_data_dir().map_err(|e| e.to_string())?; fs::create_dir_all(&dir).map_err(|e| e.to_string())?; fs::write(dir.join("state.json"), serde_json::to_vec_pretty(&state).map_err(|e| e.to_string())?).map_err(|e| e.to_string()) }
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() { tauri::Builder::default().plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_store::Builder::default().build()).plugin(tauri_plugin_fs::init()).plugin(tauri_plugin_global_shortcut::Builder::new().build()).invoke_handler(tauri::generate_handler![add_tracks_via_dialog, add_tracks_from_paths, read_metadata, load_state, save_state]).run(tauri::generate_context!()).expect("Ошибка запуска Snow Player"); }
