import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { ArrowDown, ArrowUp, AudioLines, Check, CircleAlert, Clock3, Disc3, Ellipsis, FileAudio2, FileUp, FolderPlus, Heart, Home, ListMusic, ListOrdered, LoaderCircle, Link2, Maximize2, Minus, Music2, Pause, Pencil, Play, Plus, Repeat, Repeat1, Search, Settings, Shuffle, SkipBack, SkipForward, Snowflake, Tags, Trash2, UserRound, Volume2, VolumeX, Waves, X } from 'lucide-react';
import SnowCanvas from './components/SnowCanvas';
import { MediaCard } from './components/MediaCard';
import { audiusGenres } from './lib/audiusGenres';
import type { AudiusTrack } from './lib/audius';
import { useAudius } from './hooks/useAudius';
import { matchTracks, parseTrackList, type ImportFormat, type MatchResult } from './lib/playlistImport';
import type { AppState, ImportRecord, Playlist, TrackMeta } from './types';

type Page = 'home' | 'music' | 'albums' | 'artists' | 'playlists' | 'playlist-detail' | 'favorites' | 'settings' | 'import';
type LibraryView = 'tracks' | 'albums' | 'artists' | 'genres';
type SortKey = 'title' | 'artist' | 'album' | 'durationSec';
type CatalogGroup = { name: string; items: { track: TrackMeta; index: number }[] };
const fmt = (n: number) => `${Math.floor((n || 0) / 60).toString().padStart(2, '0')}:${Math.floor((n || 0) % 60).toString().padStart(2, '0')}`;
const cleanTrackTitle = (value: string) => {
  const cleaned = value.replace(/\s*(?:\(|\[)?\s*zaycev\.net\s*(?:\)|\])?\s*$/i, '').replace(/[\s\-–—_]+$/, '').trim();
  return cleaned || value;
};
const hasMissingArtist = (value: string) => !value.trim() || ['неизвестный исполнитель', 'исполнитель не указан', 'unknown artist'].includes(value.trim().toLocaleLowerCase());
const isTauri = () => '__TAURI_INTERNALS__' in window;
const snowLabels = ['Выключено', 'Лёгкий снег', 'Тихий снег', 'Метель'];
const importExtensions = ['csv', 'json', 'm3u', 'm3u8', 'txt'];
const importFormat = (path: string): ImportFormat => path.toLowerCase().endsWith('.json') ? 'JSON' : path.toLowerCase().endsWith('.m3u') || path.toLowerCase().endsWith('.m3u8') ? 'M3U' : path.toLowerCase().endsWith('.csv') ? 'CSV' : 'TXT';
const fileLabel = (path: string) => path.split(/[\\/]/).pop() ?? path;
const RECENTS_KEY = 'snow-player:recent-tracks';
function readRecentTracks(): string[] { try { const value: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]'); return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []; } catch { return []; } }

function Cover({ track, className = '' }: { track?: TrackMeta | AudiusTrack; className?: string }) {
  const [imageSource, setImageSource] = useState(track?.coverDataUrl);
  const [mirrorIndex, setMirrorIndex] = useState(0);
  const mirrors = track && 'artworkMirrors' in track ? track.artworkMirrors : [];
  useEffect(() => { setImageSource(track?.coverDataUrl); setMirrorIndex(0); }, [track?.id, track?.coverDataUrl]);
  const retryArtwork = () => {
    if (!track?.coverDataUrl || mirrorIndex >= mirrors.length) return;
    try {
      const original = new URL(track.coverDataUrl); const mirror = new URL(mirrors[mirrorIndex]);
      setImageSource(`${mirror.origin}${original.pathname}${original.search}`); setMirrorIndex(index => index + 1);
    } catch { setImageSource(undefined); }
  };
  return <div className={`cover ${className}`}>
    {imageSource ? <img src={imageSource} onError={retryArtwork} alt={`Обложка альбома ${track?.album || track?.title || ''}`} /> : <div className="cover-placeholder"><Disc3 size={34} strokeWidth={1.1}/><Snowflake size={13}/></div>}
  </div>;
}

function ImportMetrics({ rows, duplicates }: { rows: MatchResult[]; duplicates: number }) {
  const metrics = [
    ['Всего', rows.length],
    ['Найдено', rows.filter(row => row.track).length],
    ['Не найдено', rows.filter(row => !row.track).length],
    ['Возможные дубли', duplicates],
    ['Проверить вручную', rows.filter(row => row.status === 'review' || !row.track).length],
  ];
  return <div className="match-stats">{metrics.map(([label, count]) => <div key={label}><span>{label}</span><b>{count}</b></div>)}</div>;
}

function ImportHistoryList({ records }: { records: ImportRecord[] }) {
  return <section className="import-history"><h2>История импорта</h2>{records.length ? records.slice(0, 5).map(item => <div className="history-row" key={item.id}><span><b>{item.name}</b><small>{item.format} · {new Date(item.importedAt).toLocaleString('ru-RU')}</small></span><span>{item.matched}/{item.total} найдено</span>{item.duplicates > 0 && <small>Дубли: {item.duplicates}</small>}{item.missing.length > 0 && <details className="missing-details"><summary>Не найдено: {item.missing.length}</summary><div>{item.missing.map((track, index) => <p key={`${track.sourceId ?? track.title}-${index}`}>{track.artist ? `${track.artist} — ` : ''}{track.title}</p>)}</div></details>}</div>) : <p>Импортов пока нет.</p>}</section>;
}

export default function App() {
  const [tracks, setTracks] = useState<TrackMeta[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [importHistory, setImportHistory] = useState<ImportRecord[]>([]);
  const [playlistQueue, setPlaylistQueue] = useState<string[] | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [current, setCurrent] = useState(0);
  const [waveCurrent, setWaveCurrent] = useState(0);
  const [audiusQueue, setAudiusQueue] = useState<AudiusTrack[]>([]);
  const [audiusStreamUrl, setAudiusStreamUrl] = useState('');
  const [sourceMode, setSourceMode] = useState<'local' | 'audius'>('local');
  const [librarySource, setLibrarySource] = useState<'local' | 'audius'>('local');
  const [genreDraft, setGenreDraft] = useState<string[]>([]);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [editingGenres, setEditingGenres] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [volume, setVolume] = useState(.7);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<'off' | 'all' | 'one'>('off');
  const [snow, setSnow] = useState(1);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState<Page>('music');
  const [libraryView, setLibraryView] = useState<LibraryView>('tracks');
  const [sortKey, setSortKey] = useState<SortKey>('title');
  const [sortAsc, setSortAsc] = useState(true);
  const [menuTrack, setMenuTrack] = useState<string | null>(null);
  const [playlistMenuTrack, setPlaylistMenuTrack] = useState<string | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [createPlaylistOpen, setCreatePlaylistOpen] = useState(false);
  const [renamePlaylistId, setRenamePlaylistId] = useState<string | null>(null);
  const [deletePlaylistId, setDeletePlaylistId] = useState<string | null>(null);
  const [playlistNameDraft, setPlaylistNameDraft] = useState('');
  const [pendingPlaylistTrackId, setPendingPlaylistTrackId] = useState<string | null>(null);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [recentTrackIds, setRecentTrackIds] = useState<string[]>(readRecentTracks);
  const [notice, setNotice] = useState('');
  const [ready, setReady] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importRows, setImportRows] = useState<MatchResult[]>([]);
  const [importName, setImportName] = useState('');
  const [importSource, setImportSource] = useState('');
  const [importProgress, setImportProgress] = useState(0);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const [importInfo, setImportInfo] = useState('');
  const [allowDuplicateTracks, setAllowDuplicateTracks] = useState(false);
  const importTask = useRef(0);
  const audius = useAudius();
  const audio = useRef<HTMLAudioElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const globalSearchInput = useRef<HTMLInputElement>(null);
  const restoredPosition = useRef(0);
  const localActive = tracks[current];
  const active: TrackMeta | AudiusTrack | undefined = sourceMode === 'audius' ? audiusQueue[waveCurrent] : localActive;
  const win = isTauri() ? getCurrentWindow() : null;
  const collectionDuration = tracks.reduce((sum, track) => sum + track.durationSec, 0);

  useEffect(() => {
    if (librarySource !== 'audius' || page !== 'music') { audius.clearSearch(); return; }
    if (filter.trim().length < 2) { audius.clearSearch(); return; }
    const timer = window.setTimeout(() => { void audius.searchTracks(filter).catch(() => {}); }, 350);
    return () => window.clearTimeout(timer);
  }, [filter, librarySource, page, audius.searchTracks, audius.clearSearch]);

  useEffect(() => { try { localStorage.setItem(RECENTS_KEY, JSON.stringify(recentTrackIds.slice(0, 40))); } catch { /* recent history is optional */ } }, [recentTrackIds]);
  useEffect(() => {
    if (page === 'music' && librarySource === 'audius' && !audius.genres.length) { setGenreDraft([]); setEditingGenres(false); setOnboardingOpen(true); }
  }, [page, librarySource, audius.genres.length]);

  const persist = useCallback(async (patch: Partial<AppState> = {}) => {
    if (!isTauri()) return;
    const state: AppState = { tracks, favorites, playlists, importHistory, volume, lastTrackId: sourceMode === 'local' ? localActive?.id ?? null : null, position: audio.current?.currentTime ?? 0, shuffle, repeat, snow, ...patch };
    try { await invoke('save_state', { state }); } catch (error) { console.error('Не удалось сохранить настройки', error); }
  }, [tracks, favorites, playlists, importHistory, volume, localActive, sourceMode, shuffle, repeat, snow]);

  useEffect(() => {
    if (!isTauri()) { setReady(true); return; }
    let mounted = true;
    void invoke<AppState>('load_state').then(state => {
      if (!mounted) return;
      const savedTracks = (state.tracks ?? []).map(track => ({ ...track, title: cleanTrackTitle(track.title), artist: hasMissingArtist(track.artist) ? '' : track.artist, genre: track.genre ?? '' }));
      setTracks(savedTracks);
      setFavorites(state.favorites ?? []);
      setPlaylists(state.playlists ?? []);
      setImportHistory(state.importHistory ?? []);
      setVolume(state.volume ?? .7);
      setShuffle(state.shuffle ?? false);
      setRepeat((state.repeat as 'off' | 'all' | 'one') || 'off');
      setSnow(Math.min(3, Math.max(0, state.snow ?? 1)));
      const index = savedTracks.findIndex(track => track.id === state.lastTrackId);
      if (index >= 0) { setCurrent(index); restoredPosition.current = state.position || 0; }
      setReady(true);
    }).catch(error => { console.error(error); if (mounted) setReady(true); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    if (!active || (sourceMode === 'audius' && !audiusStreamUrl)) { element.pause(); element.removeAttribute('src'); element.load(); setDuration(active?.durationSec ?? 0); setTime(0); return; }
    element.src = sourceMode === 'audius' ? audiusStreamUrl : convertFileSrc(active.path);
    element.load();
    const seek = restoredPosition.current;
    if (seek > 0) {
      const restore = () => { element.currentTime = Math.min(seek, Number.isFinite(element.duration) ? element.duration : seek); restoredPosition.current = 0; element.removeEventListener('loadedmetadata', restore); };
      element.addEventListener('loadedmetadata', restore);
    }
  }, [active?.id, sourceMode, audiusStreamUrl]);

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    element.volume = muted ? 0 : volume;
    if (playing && active) void element.play().catch(error => { console.error('Не удалось воспроизвести трек', error); setPlaying(false); });
    else element.pause();
  }, [playing, volume, muted, active?.id, sourceMode]);

  useEffect(() => {
    if (!ready) return;
    if (!playing) { const timer = window.setTimeout(() => { void persist(); }, 250); return () => window.clearTimeout(timer); }
    const timer = window.setInterval(() => { void persist(); }, 5000);
    return () => window.clearInterval(timer);
  }, [ready, playing, persist]);

  const go = useCallback((index: number, autoplay = true) => {
    if (!tracks.length) return;
    const nextIndex = (index + tracks.length) % tracks.length;
    setSourceMode('local');
    setCurrent(nextIndex);
    setTime(0);
    restoredPosition.current = 0;
    setPlaying(autoplay);
    setRecentTrackIds(items => [tracks[nextIndex].id, ...items.filter(id => id !== tracks[nextIndex].id)].slice(0, 40));
  }, [tracks]);
  const next = useCallback(() => {
    if (sourceMode === 'audius') {
      const count = audiusQueue.length;
      if (!count) { setPlaying(false); return; }
      if (repeat === 'one' && audio.current) { audio.current.currentTime = 0; setPlaying(true); return; }
      if (waveCurrent === count - 1 && repeat === 'off') { setPlaying(false); return; }
      const nextIndex = shuffle && count > 1 ? (waveCurrent + 1 + Math.floor(Math.random() * (count - 1))) % count : (waveCurrent + 1) % count;
      void startAudiusTrack(nextIndex); return;
    }
    if (!tracks.length) return;
    if (repeat === 'one' && audio.current) { audio.current.currentTime = 0; setPlaying(true); return; }
    if (playlistQueue?.length) {
      const queueIndex = playlistQueue.indexOf(localActive?.id ?? '');
      if (shuffle && playlistQueue.length > 1) {
        const nextId = playlistQueue[(Math.max(0, queueIndex) + 1 + Math.floor(Math.random() * (playlistQueue.length - 1))) % playlistQueue.length];
        const nextIndex = tracks.findIndex(track => track.id === nextId);
        if (nextIndex >= 0) go(nextIndex);
        return;
      }
      if (queueIndex === playlistQueue.length - 1 && repeat === 'off') { setPlaying(false); return; }
      const nextId = playlistQueue[(queueIndex + 1 + playlistQueue.length) % playlistQueue.length];
      const nextIndex = tracks.findIndex(track => track.id === nextId);
      if (nextIndex >= 0) go(nextIndex);
      return;
    }
    if (!shuffle && current === tracks.length - 1 && repeat === 'off') { setPlaying(false); return; }
    go(shuffle && tracks.length > 1 ? (current + 1 + Math.floor(Math.random() * (tracks.length - 1))) % tracks.length : current + 1);
  }, [tracks, repeat, shuffle, current, go, playlistQueue, localActive?.id, sourceMode, audiusQueue, waveCurrent]);
  const previous = useCallback(() => {
    if (audio.current && audio.current.currentTime > 3) { audio.current.currentTime = 0; return; }
    if (sourceMode === 'audius') {
      const count = audiusQueue.length;
      if (count) void startAudiusTrack((waveCurrent - 1 + count) % count);
      return;
    }
    if (playlistQueue?.length) {
      const queueIndex = playlistQueue.indexOf(localActive?.id ?? '');
      const previousId = playlistQueue[(queueIndex - 1 + playlistQueue.length) % playlistQueue.length];
      const previousIndex = tracks.findIndex(track => track.id === previousId);
      if (previousIndex >= 0) { go(previousIndex); return; }
    }
    go(current - 1);
  }, [current, go, playlistQueue, localActive?.id, tracks, sourceMode, audiusQueue, waveCurrent]);
  const playLibraryTrack = (index: number) => { setPlaylistQueue(null); go(index); };
  async function startAudiusTrack(index: number, list = audius.tracks) {
    const track = list[index];
    if (!track) return;
    try {
      const { getStreamUrl } = await import('./lib/audius');
      const url = await getStreamUrl(track.audiusId);
      setAudiusQueue(list); setAudiusStreamUrl(url); setSourceMode('audius'); setPlaylistQueue(null); setWaveCurrent(index); setTime(0); setPlaying(true);
    } catch (error) {
      console.error('Audius stream request failed', error);
      setPlaying(false); setNotice(`Audius: ${error instanceof Error ? error.message : String(error)}`); window.setTimeout(() => setNotice(''), 7000);
    }
  }
  const openWave = async (autoplay = true) => {
    setLibrarySource('audius'); setPage('music'); setFilter('');
    try {
      const list = audius.tracks.length && !autoplay ? audius.tracks : await audius.loadWave();
      if (!list.length) { setNotice('Для выбранных жанров пока нет доступных треков Audius.'); window.setTimeout(() => setNotice(''), 4000); return; }
      if (autoplay) await startAudiusTrack(0, list);
      else { setAudiusQueue(list); setAudiusStreamUrl(''); setSourceMode('audius'); setWaveCurrent(0); setPlaying(false); }
    } catch (error) { setNotice(`Не удалось загрузить «Мою волну»: ${error instanceof Error ? error.message : String(error)}`); window.setTimeout(() => setNotice(''), 7000); }
  };
  const playAudiusTrack = (index: number, list = audius.tracks) => { void startAudiusTrack(index, list); };
  const openWaveTab = () => {
    setLibrarySource('audius'); setPage('music'); setFilter('');
    if (!audius.genres.length) { setGenreDraft([]); setEditingGenres(false); setOnboardingOpen(true); return; }
    void openWave(true);
  };

  const playPlaylist = (playlist: Playlist) => {
    const ids = playlist.trackIds.filter(id => tracks.some(track => track.id === id));
    if (!ids.length) { setNotice('В этом плейлисте пока нет найденных локальных аудиофайлов.'); window.setTimeout(() => setNotice(''), 3500); return; }
    setPlaylistQueue(ids);
    const index = tracks.findIndex(track => track.id === ids[0]);
    go(index);
  };

  const openPlaylist = (playlist: Playlist) => { setSelectedPlaylistId(playlist.id); setPage('playlist-detail'); };
  const createPlaylist = () => {
    const name = playlistNameDraft.trim();
    if (!name) return;
    const playlist: Playlist = { id: crypto.randomUUID(), name, trackIds: pendingPlaylistTrackId ? [pendingPlaylistTrackId] : [], createdAt: Date.now() };
    setPlaylists(items => [playlist, ...items]); setSelectedPlaylistId(playlist.id); setPlaylistNameDraft(''); setPendingPlaylistTrackId(null); setCreatePlaylistOpen(false); setPage('playlist-detail');
  };
  const renamePlaylist = () => {
    const name = playlistNameDraft.trim();
    if (!name || !renamePlaylistId) return;
    setPlaylists(items => items.map(item => item.id === renamePlaylistId ? { ...item, name } : item));
    setRenamePlaylistId(null); setPlaylistNameDraft('');
  };
  const deletePlaylist = () => {
    if (!deletePlaylistId) return;
    setPlaylists(items => items.filter(item => item.id !== deletePlaylistId));
    if (selectedPlaylistId === deletePlaylistId) { setSelectedPlaylistId(null); setPage('playlists'); }
    setDeletePlaylistId(null);
  };
  const addTrackToPlaylist = (playlistId: string, trackId: string) => {
    setPlaylists(items => items.map(item => item.id === playlistId && !item.trackIds.includes(trackId) ? { ...item, trackIds: [...item.trackIds, trackId] } : item));
    setPlaylistMenuTrack(null); setMenuTrack(null); setNotice('Добавлено в плейлист'); window.setTimeout(() => setNotice(''), 2500);
  };
  const removeTrackFromPlaylist = (playlistId: string, trackId: string) => setPlaylists(items => items.map(item => item.id === playlistId ? { ...item, trackIds: item.trackIds.filter(id => id !== trackId) } : item));
  const movePlaylistTrack = (playlistId: string, trackId: string, direction: -1 | 1) => setPlaylists(items => items.map(item => {
    if (item.id !== playlistId) return item;
    const from = item.trackIds.indexOf(trackId); const to = from + direction;
    if (from < 0 || to < 0 || to >= item.trackIds.length) return item;
    const trackIds = [...item.trackIds]; [trackIds[from], trackIds[to]] = [trackIds[to], trackIds[from]];
    return { ...item, trackIds };
  }));

  const addTracks = useCallback(async (paths?: string[]) => {
    try {
      let selectedPaths = paths;
      if (!selectedPaths && isTauri()) {
        const result = await open({ multiple: true, directory: false, title: 'Добавить музыку', filters: [{ name: 'Аудиофайлы', extensions: ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus'] }] });
        if (!result) return;
        selectedPaths = (Array.isArray(result) ? result : [result]).filter((item): item is string => typeof item === 'string');
      }
      if (!selectedPaths) { setNotice('Добавление локальных файлов доступно в приложении Snow Player.'); return; }
      const added = await invoke<TrackMeta[]>('add_tracks_from_paths', { paths: selectedPaths });
      if (!added.length) return;
      const existingIds = new Set(tracks.map(track => track.id));
      const uniqueTracks = added.filter(track => { if (existingIds.has(track.id)) return false; existingIds.add(track.id); return true; });
      if (!uniqueTracks.length) { setNotice('Эти композиции уже есть в библиотеке.'); return; }
      if (!tracks.length) { setSourceMode('local'); setCurrent(0); setPlaying(true); }
      setTracks(existing => {
        const ids = new Set(existing.map(track => track.id));
        const unique = uniqueTracks.filter(track => !ids.has(track.id));
        return [...existing, ...unique];
      });
      setNotice(`Добавлено композиций: ${uniqueTracks.length}`);
    } catch (error) { console.error(error); setNotice(`Не удалось добавить файлы: ${String(error)}`); }
    window.setTimeout(() => setNotice(''), 4000);
  }, [tracks.length]);

  const runListImport = useCallback(async (text: string, format: ImportFormat, sourceName: string) => {
    const taskId = ++importTask.current;
    setAllowDuplicateTracks(false);
    setImportBusy(true); setImportProgress(0); setImportError(''); setImportInfo('Читаю список и сопоставляю композиции с библиотекой…'); setImportRows([]);
    try {
      const parsed = parseTrackList(text, format);
      setImportName(parsed.name || sourceName.replace(/\.[^.]+$/, '') || 'Импортированный плейлист');
      setImportSource(`${sourceName} · ${format}`);
      const rows = await matchTracks(parsed.tracks, tracks, (done, total) => { if (taskId === importTask.current) setImportProgress(Math.round(done / total * 100)); }, () => taskId !== importTask.current);
      if (taskId !== importTask.current) return;
      setImportRows(rows); setImportProgress(100); setImportInfo(`Список проверен: найдено ${rows.filter(row => row.track).length} совпадений из ${rows.length}.`);
    } catch (error) {
      if (taskId !== importTask.current) return;
      if (error instanceof DOMException && error.name === 'AbortError') setImportInfo('Импорт отменён.');
      else { setImportError(error instanceof Error ? error.message : String(error)); setImportInfo(''); }
    } finally { if (taskId === importTask.current) setImportBusy(false); }
  }, [tracks]);

  const chooseImportFile = useCallback(async () => {
    try {
      const selected = await open({ multiple: false, directory: false, title: 'Выбрать список композиций', filters: [{ name: 'Списки музыки', extensions: importExtensions }] });
      if (!selected || Array.isArray(selected) || typeof selected !== 'string') return;
      const text = await invoke<string>('read_import_file', { path: selected });
      await runListImport(text, importFormat(selected), fileLabel(selected));
    } catch (error) { setImportError(`Не удалось открыть список: ${String(error)}`); }
  }, [runListImport]);

  const checkVkLink = () => {
    setImportError(''); setImportInfo(''); setImportRows([]);
    try {
      const url = new URL(importUrl.trim());
      if (!['vk.com', 'www.vk.com', 'm.vk.com', 'vk.ru', 'www.vk.ru'].includes(url.hostname.toLowerCase())) throw new Error('Вставь ссылку на vk.com или vk.ru.');
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Ссылка должна начинаться с http:// или https://.');
      setImportInfo('VK не гарантирует сторонним приложениям доступ к составу музыкального плейлиста по обычной ссылке. Snow Player не запрашивает пароль, токен или cookies и не обходит ограничения. Экспортируй список в CSV, JSON, M3U или TXT и загрузи его ниже.');
    } catch (error) { setImportError(error instanceof Error ? error.message : 'Проверь ссылку на плейлист.'); }
  };

  const chooseManualMatch = async (rowIndex: number) => {
    try {
      const selected = await open({ multiple: false, directory: false, title: 'Найти локальный аудиофайл', filters: [{ name: 'Аудиофайлы', extensions: ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus'] }] });
      if (!selected || Array.isArray(selected) || typeof selected !== 'string') return;
      const track = await invoke<TrackMeta>('read_metadata', { path: selected });
      setImportRows(rows => rows.map((row, index) => index === rowIndex ? { ...row, track, score: 1, status: 'found' as const, manual: true, include: true } : row));
    } catch (error) { setImportError(`Не удалось прочитать файл: ${String(error)}`); }
  };

  const confirmImport = () => {
    const chosen = importRows.filter(row => row.include && row.track);
    if (!chosen.length) { setImportError('Выбери хотя бы один локальный файл для нового плейлиста.'); return; }
    const seen = new Set<string>();
    let duplicates = 0;
    for (const row of chosen) { const key = row.track!.id; if (seen.has(key)) duplicates += 1; else seen.add(key); }
    if (duplicates > 0 && !allowDuplicateTracks) { setImportError('В списке есть повторные локальные композиции. Подтверди их добавление отдельным флажком.'); return; }
    const uniqueTracks = new Map(tracks.map(track => [track.id, track]));
    for (const row of chosen) if (row.track) uniqueTracks.set(row.track.id, row.track);
    const created: Playlist = { id: crypto.randomUUID(), name: importName.trim() || 'Импортированный плейлист', trackIds: chosen.map(row => row.track!.id), createdAt: Date.now() };
    const record: ImportRecord = { id: crypto.randomUUID(), name: created.name, format: importSource, importedAt: Date.now(), total: importRows.length, matched: chosen.length, duplicates, missing: importRows.filter(row => !row.track).map(row => row.source) };
    setTracks([...uniqueTracks.values()]); setPlaylists(items => [created, ...items]); setImportHistory(items => [record, ...items].slice(0, 30));
    setNotice(`Плейлист «${created.name}» создан`); window.setTimeout(() => setNotice(''), 4000); setImportRows([]); setImportError(''); setAllowDuplicateTracks(false); setPage('playlists');
  };

  const cancelImport = () => { importTask.current += 1; setImportBusy(false); setImportInfo('Импорт отменён.'); };

  const removeTrack = (id: string) => {
    const index = tracks.findIndex(track => track.id === id);
    if (index < 0) return;
    setTracks(existing => existing.filter(track => track.id !== id));
    setFavorites(existing => existing.filter(favorite => favorite !== id));
    setPlaylists(existing => existing.map(playlist => ({ ...playlist, trackIds: playlist.trackIds.filter(trackId => trackId !== id) })));
    setRecentTrackIds(existing => existing.filter(trackId => trackId !== id));
    if (index < current) setCurrent(value => value - 1);
    else if (index === current) { setTime(0); setCurrent(Math.min(index, tracks.length - 2)); setPlaying(false); }
  };
  const toggleFavorite = (id: string) => setFavorites(items => items.includes(id) ? items.filter(item => item !== id) : [...items, id]);
  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    const dropped = Array.from(event.dataTransfer.files).map(file => (file as File & { path?: string }).path).filter((path): path is string => Boolean(path));
    if (dropped.length) void addTracks(dropped);
  };

  useEffect(() => {
    const element = audio.current;
    if (!element) return;
    const updateTime = () => setTime(element.currentTime);
    const updateMetadata = () => setDuration(Number.isFinite(element.duration) ? element.duration : active?.durationSec ?? 0);
    const fail = () => { if (element.error) { setNotice(sourceMode === 'audius' ? `Audius: audio element error ${element.error.code}. Check the stream URL or network.` : 'Не удалось открыть аудиофайл.'); window.setTimeout(() => setNotice(''), 7000); } };
    element.addEventListener('timeupdate', updateTime);
    element.addEventListener('loadedmetadata', updateMetadata);
    element.addEventListener('ended', next);
    element.addEventListener('error', fail);
    return () => { element.removeEventListener('timeupdate', updateTime); element.removeEventListener('loadedmetadata', updateMetadata); element.removeEventListener('ended', next); element.removeEventListener('error', fail); };
  }, [next, active?.durationSec, sourceMode]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow().onDragDropEvent(event => { if (event.payload.type === 'drop') void addTracks(event.payload.paths); }).then(cleanup => { unlisten = cleanup; });
    return () => unlisten?.();
  }, [addTracks]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setGlobalSearchOpen(true); return; }
      if (event.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;
      if (event.code === 'Space') { event.preventDefault(); setPlaying(value => !value); }
      else if (event.code === 'ArrowRight' && audio.current) audio.current.currentTime = Math.min(duration, audio.current.currentTime + 5);
      else if (event.code === 'ArrowLeft' && audio.current) audio.current.currentTime = Math.max(0, audio.current.currentTime - 5);
      else if (event.code === 'ArrowUp') setVolume(value => Math.min(1, value + .05));
      else if (event.code === 'ArrowDown') setVolume(value => Math.max(0, value - .05));
      else if (event.code === 'MediaPlayPause') setPlaying(value => !value);
      else if (event.code === 'MediaTrackNext') next();
      else if (event.code === 'MediaTrackPrevious') previous();
      else if (event.code === 'Escape') { setDetailOpen(false); setQueueOpen(false); setOnboardingOpen(false); setGlobalSearchOpen(false); setCreatePlaylistOpen(false); setRenamePlaylistId(null); setDeletePlaylistId(null); }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [duration, next, previous]);
  useEffect(() => { if (globalSearchOpen) requestAnimationFrame(() => globalSearchInput.current?.focus()); }, [globalSearchOpen]);
  useEffect(() => { if (page === 'music' && librarySource === 'audius' && !audius.genres.length) { setGenreDraft([]); setEditingGenres(false); setOnboardingOpen(true); } }, [page, librarySource, audius.genres.length]);

  const visibleTracks = useMemo(() => {
    let list = tracks.map((track, index) => ({ track, index }));
    if (page === 'favorites') list = list.filter(({ track }) => favorites.includes(track.id));
    if (filter.trim()) list = list.filter(({ track }) => `${track.title} ${track.artist} ${track.album} ${track.genre ?? ''}`.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
    list.sort((a, b) => String(a.track[sortKey]).localeCompare(String(b.track[sortKey]), 'ru', { numeric: true }) * (sortAsc ? 1 : -1));
    return list;
  }, [tracks, favorites, page, filter, sortKey, sortAsc]);
  const activeSearchResults = page === 'music' && librarySource === 'audius' && filter.trim().length >= 2;
  const waveResults = activeSearchResults ? audius.searchResults : audius.tracks;
  const visibleWaveTracks = useMemo(() => waveResults.map((track, index) => ({ track, index })), [waveResults]);
  const favoriteAudiusTracks = page === 'favorites' ? audius.tracks.map((track, index) => ({ track, index })).filter(({ track }) => favorites.includes(track.id)) : [];
  const displayTracks = page === 'music' && librarySource === 'audius' ? visibleWaveTracks : page === 'favorites' ? [...visibleTracks, ...favoriteAudiusTracks] : visibleTracks;
  const playVisibleTrack = (track: TrackMeta | AudiusTrack, index: number) => 'source' in track && track.source === 'audius' ? playAudiusTrack(audius.tracks.findIndex(item => item.id === track.id), audius.tracks) : playLibraryTrack(index);
  const isCurrentTrack = (track: TrackMeta | AudiusTrack, index: number) => track.id === active?.id || (!('source' in track) && index === current);
  const catalogView: LibraryView = page === 'albums' ? 'albums' : page === 'artists' ? 'artists' : libraryView;
  const catalogGroups = useMemo<CatalogGroup[]>(() => {
    const groups = new Map<string, { track: TrackMeta; index: number }[]>();
    for (const item of visibleTracks) {
      const rawValues = catalogView === 'albums'
        ? [item.track.album]
        : catalogView === 'artists'
          ? [item.track.artist]
          : (item.track.genre ?? '').split(/\s*[,;/]\s*/).filter(Boolean);
      for (const rawValue of rawValues) {
        const name = rawValue.trim();
        if (!name) continue;
        const entries = groups.get(name) ?? [];
        entries.push(item);
        groups.set(name, entries);
      }
    }
    return [...groups].map(([name, items]) => ({ name, items })).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  }, [visibleTracks, catalogView]);
  const albumGroups = useMemo(() => {
    const groups = new Map<string, { track: TrackMeta; index: number }[]>();
    tracks.forEach((track, index) => { const name = track.album.trim(); if (!name) return; const values = groups.get(name) ?? []; values.push({ track, index }); groups.set(name, values); });
    return [...groups].map(([name, items]) => ({ name, items })).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  }, [tracks]);
  const artistGroups = useMemo(() => {
    const groups = new Map<string, { track: TrackMeta; index: number }[]>();
    tracks.forEach((track, index) => { const name = track.artist.trim(); if (!name) return; const values = groups.get(name) ?? []; values.push({ track, index }); groups.set(name, values); });
    return [...groups].map(([name, items]) => ({ name, items })).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
  }, [tracks]);
  const recentTracks = useMemo(() => recentTrackIds.map(id => tracks.find(track => track.id === id)).filter((track): track is TrackMeta => Boolean(track)), [recentTrackIds, tracks]);
  const selectedPlaylist = playlists.find(item => item.id === selectedPlaylistId);
  const selectedPlaylistTracks = selectedPlaylist?.trackIds.map(id => tracks.find(track => track.id === id)).filter((track): track is TrackMeta => Boolean(track)) ?? [];
  const playlistDuration = selectedPlaylistTracks.reduce((sum, track) => sum + track.durationSec, 0);
  const globalQuery = globalSearch.trim().toLocaleLowerCase();
  const globalTrackResults = globalQuery ? tracks.filter(track => `${track.title} ${track.artist} ${track.album} ${track.genre ?? ''}`.toLocaleLowerCase().includes(globalQuery)).slice(0, 6) : [];
  const globalAlbumResults = globalQuery ? albumGroups.filter(group => group.name.toLocaleLowerCase().includes(globalQuery)).slice(0, 4) : [];
  const globalArtistResults = globalQuery ? artistGroups.filter(group => group.name.toLocaleLowerCase().includes(globalQuery)).slice(0, 4) : [];
  const globalPlaylistResults = globalQuery ? playlists.filter(item => item.name.toLocaleLowerCase().includes(globalQuery)).slice(0, 4) : [];
  const duplicateCount = useMemo(() => {
    const seen = new Set<string>();
    let duplicates = 0;
    for (const row of importRows) {
      if (!row.include) continue;
      const key = row.track?.id ?? `${row.source.title.trim().toLocaleLowerCase()}|${row.source.artist.trim().toLocaleLowerCase()}|${row.source.durationSec}`;
      if (seen.has(key)) duplicates += 1; else seen.add(key);
    }
    return duplicates;
  }, [importRows]);
  const pageTitle = page === 'home' ? 'Главная' : page === 'favorites' ? 'Избранное' : page === 'playlists' ? 'Плейлисты' : page === 'playlist-detail' ? selectedPlaylist?.name ?? 'Плейлист' : page === 'albums' ? 'Альбомы' : page === 'artists' ? 'Исполнители' : page === 'settings' ? 'Настройки' : page === 'import' ? 'Импорт музыки' : 'Моя музыка';
  const shownPageTitle = page === 'music' ? (librarySource === 'audius' ? '\u041c\u043e\u044f \u0432\u043e\u043b\u043d\u0430' : '\u041c\u043e\u0438 \u0444\u0430\u0439\u043b\u044b') : pageTitle;
  const toggleSort = (key: SortKey) => { if (sortKey === key) setSortAsc(value => !value); else { setSortKey(key); setSortAsc(true); } };
  const trackClick = (key: SortKey, title: string) => <button className="column-sort" onClick={() => toggleSort(key)}>{title}{sortKey === key && <span>{sortAsc ? '↑' : '↓'}</span>}</button>;

  const continueOnboarding = async () => {
    if (genreDraft.length < 1 || genreDraft.length > 5) return;
    const selection = [...genreDraft]; audius.saveGenres(selection); setOnboardingOpen(false); setEditingGenres(false); setLibrarySource('audius'); setPage('music'); setFilter('');
    try {
      const list = await audius.loadWave(selection);
      if (list.length) await startAudiusTrack(0, list);
      else setNotice('По выбранным жанрам пока нет доступных рекомендаций.');
    } catch (error) { setNotice(`Не удалось загрузить «Мою волну»: ${error instanceof Error ? error.message : String(error)}`); }
    window.setTimeout(() => setNotice(''), 4500);
  };

  return <div className="app-shell" onDrop={handleDrop} onDragOver={event => event.preventDefault()}>
    <SnowCanvas intensity={snow}/>
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar-brand" data-tauri-drag-region><Snowflake size={21}/><span>Snow Player</span></div>
      <div className="titlebar-controls"><button onClick={() => void win?.minimize()} aria-label="Свернуть"><Minus size={15}/></button><button onClick={() => void win?.toggleMaximize()} aria-label="Развернуть"><Maximize2 size={13}/></button><button onClick={() => void win?.close()} aria-label="Закрыть"><X size={16}/></button></div>
    </header>

    <div className={`workspace ${page === 'music' && librarySource === 'audius' ? 'workspace-wave' : ''} ${page === 'music' && librarySource === 'local' ? 'workspace-music' : ''}`}>
      <aside className="sidebar">
        <button className="sidebar-brand" onClick={() => setPage('home')}><Snowflake/><span>Snow Player</span></button>
        <button className="sidebar-search" onClick={() => setGlobalSearchOpen(true)}><Search size={16}/><span>Поиск</span><kbd>Ctrl K</kbd></button>
        <nav className="navigation" aria-label="Основная навигация">
          <button className={page === 'home' ? 'active' : ''} onClick={() => setPage('home')}><Home/><span>Главная</span></button>
          <button className={page === 'music' && librarySource === 'local' ? 'active' : ''} onClick={() => { setPage('music'); setLibrarySource('local'); setLibraryView('tracks'); setFilter(''); }}><Music2/><span>Моя музыка</span></button>
          <button className={page === 'music' && librarySource === 'audius' ? 'active' : ''} onClick={openWaveTab}><Waves/><span>Моя волна</span></button>
          <button className={page === 'playlists' || page === 'playlist-detail' ? 'active' : ''} onClick={() => setPage('playlists')}><ListMusic/><span>Плейлисты</span></button>
          <button className={page === 'albums' ? 'active' : ''} onClick={() => { setPage('albums'); setLibrarySource('local'); setLibraryView('albums'); }}><Disc3/><span>Альбомы</span></button>
          <button className={page === 'artists' ? 'active' : ''} onClick={() => { setPage('artists'); setLibrarySource('local'); setLibraryView('artists'); }}><UserRound/><span>Исполнители</span></button>
          <button className={page === 'favorites' ? 'active' : ''} onClick={() => { setPage('favorites'); setLibrarySource('local'); }}><Heart/><span>Избранное</span>{favorites.length > 0 && <small>{favorites.length}</small>}</button>
          <button className={page === 'settings' ? 'active' : ''} onClick={() => setPage('settings')}><Settings/><span>Настройки</span></button>
        </nav>
        <label className="snow-control"><Snowflake size={16}/><span>Снегопад</span><select value={snow} onChange={event => setSnow(Number(event.target.value))}>{snowLabels.map((label, index) => <option key={label} value={index}>{label}</option>)}</select></label>
      </aside>

      <main className="content" key={page}>
        {page === 'home' ? <section className="home-page">
          <header className="home-welcome"><div><span className="eyebrow">SNOW PLAYER · ТВОЯ КОЛЛЕКЦИЯ</span><h1>Что будем слушать?</h1><p>Музыка, которую ты добавил в Snow Player.</p></div><div className="home-actions"><button className="home-search-button" onClick={() => setGlobalSearchOpen(true)}><Search size={17}/><span>Найти музыку</span><kbd>Ctrl K</kbd></button><button className="add-button" onClick={() => void addTracks()}><Plus size={17}/> Добавить файлы</button></div></header>
          {!tracks.length ? <div className="home-empty"><div className="home-empty-art"><Disc3 size={36}/><Snowflake size={16}/></div><h2>Твоя библиотека начинается здесь</h2><p>Добавь локальные аудиофайлы — альбомы, исполнители и недавно прослушанное появятся здесь автоматически.</p><button className="add-button" onClick={() => void addTracks()}><Plus size={16}/> Добавить музыку</button></div> : <>
            <section className="home-section"><header><div><h2>Недавно прослушанное</h2><p>Треки, которые звучали в Snow Player</p></div><button onClick={() => setPage('music')}>Все треки <SkipForward size={14}/></button></header><div className="media-shelf">{recentTracks.length ? recentTracks.slice(0, 10).map(track => <MediaCard key={track.id} title={track.title} subtitle={track.artist || 'Исполнитель не указан'} artwork={<Cover track={track}/>} onClick={() => playLibraryTrack(tracks.findIndex(item => item.id === track.id))}/>) : <div className="shelf-empty"><Clock3 size={17}/><span>Начни слушать — здесь появится история</span></div>}</div></section>
            <section className="home-section"><header><div><h2>Мои плейлисты</h2><p>{playlists.length} сохранено</p></div><button onClick={() => setPage('playlists')}>Все плейлисты <SkipForward size={14}/></button></header><div className="media-shelf">{playlists.length ? playlists.slice(0, 8).map(playlist => { const first = tracks.find(track => playlist.trackIds.includes(track.id)); const total = playlist.trackIds.reduce((sum, id) => sum + (tracks.find(track => track.id === id)?.durationSec ?? 0), 0); return <MediaCard key={playlist.id} title={playlist.name} subtitle={`${playlist.trackIds.length} треков · ${fmt(total)}`} artwork={<Cover track={first}/>} onClick={() => openPlaylist(playlist)} action={<button className="card-play" onClick={event => { event.stopPropagation(); playPlaylist(playlist); }} aria-label={`Слушать ${playlist.name}`}><Play size={15} fill="currentColor"/></button>}/>; }) : <div className="shelf-empty"><ListMusic size={17}/><span>Плейлисты создаются при импорте списков или из библиотеки</span><button onClick={() => setPage('import')}>Импортировать</button></div>}</div></section>
            <section className="home-section"><header><div><h2>Мои альбомы</h2><p>{albumGroups.length} альбомов в коллекции</p></div><button onClick={() => { setPage('albums'); setLibraryView('albums'); }}>Все альбомы <SkipForward size={14}/></button></header><div className="media-shelf">{albumGroups.slice(0, 10).map(group => <MediaCard key={group.name} title={group.name} subtitle={group.items[0].track.artist || 'Исполнитель не указан'} artwork={<Cover track={group.items[0].track}/>} onClick={() => { setFilter(group.name); setPage('albums'); setLibraryView('albums'); }}/>)}</div></section>
            <section className="home-section"><header><div><h2>Исполнители</h2><p>{artistGroups.length} исполнителей в коллекции</p></div><button onClick={() => { setPage('artists'); setLibraryView('artists'); }}>Все исполнители <SkipForward size={14}/></button></header><div className="media-shelf">{artistGroups.slice(0, 10).map(group => <MediaCard key={group.name} shape="circle" title={group.name} subtitle={`${group.items.length} треков`} artwork={<Cover track={group.items[0].track}/>} onClick={() => { setFilter(group.name); setPage('artists'); setLibraryView('artists'); }}/>)}</div></section>
            {active && <section className="home-continue"><Cover track={active}/><div><span>ПРОДОЛЖИТЬ СЛУШАТЬ</span><b>{active.title}</b><small>{active.artist || 'Исполнитель не указан'}</small></div><button className="mini-play" onClick={() => setPlaying(value => !value)} aria-label={playing ? 'Пауза' : 'Воспроизвести'}>{playing ? <Pause size={17} fill="currentColor"/> : <Play size={17} fill="currentColor"/>}</button></section>}
          </>}
        </section> : page === 'settings' ? <section className="settings-view">
          <div className="page-heading"><div><h1>Настройки</h1><p>Управляй снегом и воспроизведением</p></div></div>
          <div className="settings-section"><div className="settings-title"><Snowflake/><div><h2>Снегопад</h2><p>Интенсивность анимации в окне</p></div></div><div className="settings-options">{snowLabels.map((label, index) => <button key={label} className={snow === index ? 'selected' : ''} onClick={() => setSnow(index)}>{label}</button>)}</div></div>
          <div className="settings-section"><div className="settings-title">{muted || volume === 0 ? <VolumeX/> : <Volume2/>}<div><h2>Громкость</h2><p>Текущий уровень: {Math.round(volume * 100)}%</p></div></div><input className="settings-volume" type="range" min="0" max="1" step=".01" value={volume} onChange={event => { setVolume(Number(event.target.value)); setMuted(false); }} style={{ '--progress': `${volume * 100}%` } as React.CSSProperties}/></div>
          <div className="settings-section"><div className="settings-title"><ListOrdered/><div><h2>Воспроизведение</h2><p>Режим повтора: {repeat === 'off' ? 'выключен' : repeat === 'all' ? 'весь плейлист' : 'один трек'}</p></div></div><div className="settings-options"><button className={shuffle ? 'selected' : ''} onClick={() => setShuffle(value => !value)}><Shuffle/> Перемешивание {shuffle ? 'включено' : 'выключено'}</button><button onClick={() => setRepeat(value => value === 'off' ? 'all' : value === 'all' ? 'one' : 'off')}><Repeat/> Изменить повтор</button></div></div>
        </section> : page === 'playlists' ? <section className="library-page">
          <div className="page-heading"><div><h1>Плейлисты</h1><p>{playlists.length} сохранённых · собери музыку по-своему</p></div><div className="library-toolbar"><button className="secondary-button" onClick={() => setPage('import')}><FileUp size={15}/> Импортировать список</button><button className="add-button" onClick={() => { setPlaylistNameDraft(''); setCreatePlaylistOpen(true); }}><Plus size={16}/> Создать плейлист</button></div></div>
          {playlists.length ? <div className="collection-grid playlist-collection-grid">{playlists.map(playlist => { const first = tracks.find(track => playlist.trackIds.includes(track.id)); const total = playlist.trackIds.reduce((sum, id) => sum + (tracks.find(track => track.id === id)?.durationSec ?? 0), 0); return <MediaCard key={playlist.id} title={playlist.name} subtitle={`${playlist.trackIds.length} треков · ${fmt(total)}`} artwork={<Cover track={first}/>} onClick={() => openPlaylist(playlist)} action={<div className="collection-card-actions"><button onClick={() => playPlaylist(playlist)} aria-label={`Слушать ${playlist.name}`}><Play size={15} fill="currentColor"/></button><button onClick={() => { setPlaylistNameDraft(playlist.name); setRenamePlaylistId(playlist.id); }} aria-label={`Переименовать ${playlist.name}`}><Pencil size={14}/></button><button onClick={() => setDeletePlaylistId(playlist.id)} aria-label={`Удалить ${playlist.name}`}><Trash2 size={14}/></button></div>}/>; })}</div> : <div className="empty-library"><ListMusic/><h2>Собери свой первый плейлист</h2><p>Создай пустой плейлист или импортируй список композиций из CSV, JSON, M3U или TXT.</p><div className="empty-actions"><button className="add-button" onClick={() => { setPlaylistNameDraft(''); setCreatePlaylistOpen(true); }}><Plus size={15}/> Создать</button><button className="secondary-button" onClick={() => setPage('import')}><FileUp size={15}/> Импортировать список</button></div></div>}
          <ImportHistoryList records={importHistory}/>
        </section> : page === 'playlist-detail' ? <section className="playlist-detail-page">
          {selectedPlaylist ? <><div className="playlist-detail-hero"><Cover track={tracks.find(track => selectedPlaylist.trackIds.includes(track.id))}/><div><span className="eyebrow">ПЛЕЙЛИСТ SNOW PLAYER</span><h1>{selectedPlaylist.name}</h1><p>{selectedPlaylistTracks.length} композиций · {fmt(playlistDuration)}</p><div className="playlist-detail-actions"><button className="add-button" disabled={!selectedPlaylistTracks.length} onClick={() => playPlaylist(selectedPlaylist)}><Play size={15} fill="currentColor"/> Воспроизвести</button><button className="secondary-button" onClick={() => { setPlaylistNameDraft(selectedPlaylist.name); setRenamePlaylistId(selectedPlaylist.id); }}><Pencil size={14}/> Переименовать</button><button className="secondary-button danger-action" onClick={() => setDeletePlaylistId(selectedPlaylist.id)}><Trash2 size={14}/> Удалить</button></div></div></div>
            <div className="playlist-detail-heading"><h2>Композиции</h2><button onClick={() => { setPage('music'); setLibrarySource('local'); setFilter(''); }}>Добавить треки из библиотеки <Plus size={14}/></button></div>
            {selectedPlaylistTracks.length ? <div className="playlist-track-list">{selectedPlaylist.trackIds.map((id, index) => { const track = tracks.find(item => item.id === id); if (!track) return null; return <div className="playlist-track-row" key={`${id}-${index}`}><button className="playlist-track-play" onClick={() => { setPlaylistQueue(selectedPlaylist.trackIds); const trackIndex = tracks.findIndex(item => item.id === id); go(trackIndex); }}><span>{index + 1}</span><Play size={14} fill="currentColor"/></button><Cover track={track}/><button className="playlist-track-title" onClick={() => { setPlaylistQueue(selectedPlaylist.trackIds); go(tracks.findIndex(item => item.id === id)); }}><b>{track.title}</b><small>{track.artist || 'Исполнитель не указан'}</small></button><span className="playlist-track-album">{track.album || '—'}</span><span className="playlist-track-duration">{fmt(track.durationSec)}</span><div className="playlist-track-actions"><button disabled={index === 0} onClick={() => movePlaylistTrack(selectedPlaylist.id, id, -1)} aria-label="Переместить вверх"><ArrowUp size={14}/></button><button disabled={index === selectedPlaylist.trackIds.length - 1} onClick={() => movePlaylistTrack(selectedPlaylist.id, id, 1)} aria-label="Переместить вниз"><ArrowDown size={14}/></button><button onClick={() => removeTrackFromPlaylist(selectedPlaylist.id, id)} aria-label="Убрать из плейлиста"><X size={14}/></button></div></div>; })}</div> : <div className="playlist-detail-empty"><ListMusic size={23}/><p>В этом плейлисте пока нет треков.</p><button className="secondary-button" onClick={() => { setPage('music'); setLibrarySource('local'); }}>Открыть библиотеку</button></div>}
          </> : <div className="empty-library"><ListMusic/><h2>Плейлист не найден</h2><button className="secondary-button" onClick={() => setPage('playlists')}>К плейлистам</button></div>}
        </section> : page === 'albums' || page === 'artists' ? <section className="library-page"><div className="page-heading"><div><h1>{page === 'albums' ? 'Альбомы' : 'Исполнители'}</h1><p>{page === 'albums' ? `${albumGroups.length} альбомов с заполненными метаданными` : `${artistGroups.length} исполнителей с заполненными метаданными`}</p></div><label className="search"><Search size={16}/><input value={filter} onChange={event => setFilter(event.target.value)} placeholder={`Поиск ${page === 'albums' ? 'альбомов' : 'исполнителей'}…`}/></label></div><div className={`collection-grid ${page === 'artists' ? 'artist-collection-grid' : ''}`}>{catalogGroups.length ? catalogGroups.map(group => <MediaCard key={group.name} title={group.name} subtitle={page === 'albums' ? `${group.items[0].track.artist || 'Исполнитель не указан'} · ${group.items.length} треков` : `${group.items.length} треков`} shape={page === 'artists' ? 'circle' : 'square'} artwork={<Cover track={group.items[0].track}/>} onClick={() => { setFilter(group.name); setPage('music'); setLibraryView('tracks'); }}/>) : <div className="catalog-empty"><Disc3/><h2>{page === 'albums' ? 'Альбомы не найдены' : 'Исполнители не найдены'}</h2><p>Проверь, что в тегах аудиофайлов заполнены соответствующие метаданные.</p></div>}</div></section> : page === 'import' ? <section className="import-page">
          <div className="page-heading"><div><h1>Импорт музыки</h1><p>Перенеси порядок композиций в локальный плейлист Snow Player</p></div><span className="vk-mark">VK</span></div>
          <section className="import-panel"><div className="import-panel-heading"><div className="import-icon"><Link2 size={18}/></div><div><h2>Проверить ссылку VK</h2><p>Проверим формат ссылки и подскажем доступный способ переноса.</p></div></div><div className="vk-form"><input value={importUrl} onChange={event => setImportUrl(event.target.value)} placeholder="https://vk.com/music/playlist/..." aria-label="Ссылка на плейлист VK"/><button className="secondary-button" onClick={checkVkLink}>Проверить плейлист</button></div></section>
          <section className="import-panel file-import-panel"><div className="import-panel-heading"><div className="import-icon"><FileAudio2 size={18}/></div><div><h2>Загрузить список композиций</h2><p>Импортируй CSV, JSON, M3U или TXT. Аудиофайлы не загружаются в VK и не скачиваются из него.</p></div></div><div className="format-chips">{['CSV', 'JSON', 'M3U', 'TXT'].map(format => <span key={format}>{format}</span>)}</div><button className="add-button import-file-button" onClick={() => void chooseImportFile()} disabled={importBusy}><FileUp size={16}/> Выбрать файл списка</button></section>
          {importError && <div className="import-message error"><CircleAlert size={17}/><span>{importError}</span></div>}
          {importInfo && <div className="import-message info"><Check size={16}/><span>{importInfo}</span></div>}
          {importBusy && <div className="import-progress"><div><LoaderCircle size={15}/><span>Сопоставление с локальной библиотекой…</span><button onClick={cancelImport}>Отменить</button></div><progress max="100" value={importProgress}/></div>}
          {importRows.length > 0 && <section className="match-panel"><div className="match-heading"><div><h2>Результаты сопоставления</h2><p>{importSource} · {importRows.filter(row => row.track).length} совпадений из {importRows.length}</p></div><label>Название плейлиста<input value={importName} onChange={event => setImportName(event.target.value)} maxLength={100}/></label></div><ImportMetrics rows={importRows} duplicates={duplicateCount}/><div className="match-table"><div className="match-table-head"><span>КОМПОЗИЦИЯ ИЗ СПИСКА</span><span>ЛОКАЛЬНЫЙ ФАЙЛ</span><span>СОВПАДЕНИЕ</span><span/></div>{importRows.map((row, index) => <div className="match-row" key={`${row.source.sourceId ?? row.source.title}-${index}`}><label className="match-include"><input type="checkbox" checked={row.include} disabled={!row.track} onChange={event => setImportRows(items => items.map((item, itemIndex) => itemIndex === index ? { ...item, include: event.target.checked } : item))}/><span><b>{row.source.title}</b><small>{row.source.artist || 'Исполнитель не указан'}{row.source.album ? ` · ${row.source.album}` : ''}</small></span></label><span className="local-match">{row.track ? <><b>{row.track.title}</b><small>{row.track.artist} · {fileLabel(row.track.path)}</small></> : <small>Локальный файл не найден</small>}</span><span className={`match-status ${row.status}`}>{row.status === 'found' ? 'Найдено' : row.status === 'possible' ? 'Возможно' : row.status === 'review' ? 'Проверить' : 'Не найдено'}{row.track && <small>{Math.round(row.score * 100)}%</small>}</span><button className="manual-match" onClick={() => void chooseManualMatch(index)}>{row.track ? 'Заменить файл' : 'Найти файл'}</button></div>)}</div><div className="duplicate-consent">{duplicateCount > 0 && <label><input type="checkbox" checked={allowDuplicateTracks} onChange={event => setAllowDuplicateTracks(event.target.checked)}/> Оставить повторы в плейлисте ({duplicateCount})</label>}</div><div className="match-actions"><span>В плейлист попадут только отмеченные найденные файлы.</span><button className="add-button" onClick={confirmImport}><Check size={15}/> Создать плейлист</button></div></section>}
          <section className="import-history import-format-note"><h2>О формате VK</h2><p>Обычная ссылка VK не гарантирует доступ стороннего приложения к трек-листу. Snow Player не запрашивает пароль или cookies и не обходит ограничения доступа. Используй файл со списком композиций — это перенесёт порядок и метаданные, а музыка останется локальной.</p></section>
        <ImportHistoryList records={importHistory}/></section> : <>
          <div className="page-heading"><div><h1>{shownPageTitle}</h1><p>{librarySource === 'audius' ? `${audius.tracks.length} Audius tracks · genres: ${audius.genres.join(', ')}` : `${tracks.length} ${tracks.length === 1 ? 'трек' : 'треков'} · ${Math.floor(collectionDuration / 3600)} ч ${Math.floor((collectionDuration % 3600) / 60)} мин`}</p></div><div className="library-toolbar"><label className="search"><Search size={16}/><input ref={searchInput} value={filter} onChange={event => setFilter(event.target.value)} placeholder={librarySource === 'audius' ? 'Найти песню по названию или исполнителю…' : 'Поиск по трекам, исполнителям…'}/><kbd>Ctrl + K</kbd></label>{librarySource === 'audius' && <button className="secondary-button genre-edit-button" onClick={() => { setGenreDraft(audius.genres); setEditingGenres(true); setOnboardingOpen(true); }}><Tags size={15}/> Жанры</button>}<button className="add-button" onClick={() => librarySource === 'audius' ? void openWave(true) : void addTracks()}>{librarySource === 'audius' ? <Waves size={17}/> : <Plus size={17}/>} {librarySource === 'audius' ? 'Обновить волну' : 'Добавить'}</button></div></div>
          {page === 'music' && librarySource === 'local' && <nav className="library-tabs" aria-label="Представление библиотеки">{([['tracks', 'Треки', Music2], ['albums', 'Альбомы', Disc3], ['artists', 'Исполнители', UserRound], ['genres', 'Жанры', Tags]] as const).map(([view, label, Icon]) => <button key={view} className={libraryView === view ? 'active' : ''} onClick={() => setLibraryView(view)}><Icon size={16}/>{label}</button>)}</nav>}
          {page === 'music' && librarySource === 'audius' && !filter.trim() ? <section className="wave-browse">
            <div className="wave-browse-column">
              <div className="wave-track-heading"><div><h3>В волне</h3><span>{audius.tracks.length} треков</span></div>{audius.loading && <LoaderCircle size={15}/>}</div>
              <div className="wave-track-list">{audius.tracks.slice(0, 12).map((track, index) => <button className={`wave-track ${sourceMode === 'audius' && track.id === active?.id ? 'active' : ''}`} key={track.id} onClick={() => playAudiusTrack(index, audius.tracks)}><span className="wave-track-number">{sourceMode === 'audius' && track.id === active?.id && playing ? <AudioLines size={14}/> : index + 1}</span><Cover track={track}/><span className="wave-track-copy"><b>{track.title}</b><small>{track.artist || 'Исполнитель не указан'}</small></span><small className="wave-track-duration">{fmt(track.durationSec)}</small></button>)}{!audius.loading && !audius.tracks.length && <p className="wave-list-empty">Нажми «Обновить волну», чтобы загрузить рекомендации.</p>}</div>
            </div>
            <section className="wave-stage" aria-label="Текущий трек">
              <div className="wave-stage-glow"/>
              {sourceMode === 'audius' && active ? <>
                <div className="wave-stage-kicker"><Snowflake size={17}/> SNOW PLAYER · МОЯ ВОЛНА</div>
                <button className="wave-stage-cover" onClick={() => setDetailOpen(true)} aria-label={`Подробности о композиции ${active.title}`}><Cover key={`wave-stage-${active.id}`} track={active} className="wave-stage-art"/></button>
                <div className="wave-stage-info"><div><span>СЕЙЧАС ЗВУЧИТ</span><h2 title={active.title}>{active.title}</h2><p>{active.artist || 'Исполнитель не указан'}</p></div><button className={`favorite-button ${favorites.includes(active.id) ? 'is-favorite' : ''}`} onClick={() => toggleFavorite(active.id)} aria-label="В избранное"><Heart size={22} fill={favorites.includes(active.id) ? 'currentColor' : 'none'}/></button></div>
                <div className="wave-stage-status"><span className={playing ? 'active' : ''}/>{playing ? 'Играет сейчас' : 'На паузе'}<time>{fmt(active.durationSec)}</time></div><div className="wave-full-controls"><input className="wave-progress" type="range" min="0" max={Math.max(duration || active.durationSec || 1,1)} step="0.1" value={Math.min(time,Math.max(duration || active.durationSec || 1,1))} onChange={event => { const value=Number(event.target.value); setTime(value); if(audio.current) audio.current.currentTime=value; }} aria-label="Перемотка"/><div className="wave-control-buttons"><button className={shuffle ? 'on' : ''} onClick={() => setShuffle(value => !value)} aria-label="Перемешать"><Shuffle size={17}/></button><button onClick={previous} aria-label="Предыдущий трек"><SkipBack size={18}/></button><button className="wave-play-button" onClick={() => setPlaying(value => !value)} aria-label={playing ? 'Пауза' : 'Воспроизвести'}>{playing ? <Pause size={21} fill="currentColor"/> : <Play size={21} fill="currentColor"/>}</button><button onClick={next} aria-label="Следующий трек"><SkipForward size={18}/></button><button className={repeat !== 'off' ? 'on' : ''} onClick={() => setRepeat(value => value === 'off' ? 'all' : value === 'all' ? 'one' : 'off')} aria-label="Повтор">{repeat === 'one' ? <Repeat1 size={17}/> : <Repeat size={17}/>}</button><span className="wave-volume"><Volume2 size={16}/><input type="range" min="0" max="1" step=".01" value={muted ? 0 : volume} onChange={event => {setVolume(Number(event.target.value));setMuted(false);}} aria-label="Громкость"/></span><button onClick={() => setQueueOpen(true)} aria-label="Очередь"><ListOrdered size={18}/></button></div></div>
              </> : <div className="wave-stage-empty"><div><Waves size={36}/><Snowflake size={18}/></div><h2>Твоя музыка — твой маршрут</h2><p>Выбери жанр слева или найди знакомую песню через поиск.</p></div>}
            </section>
          </section> : page === 'music' && librarySource === 'local' && libraryView !== 'tracks' ? <div className="catalog-grid">{catalogGroups.length ? catalogGroups.map(group => <button className="catalog-card" key={group.name} onClick={() => playLibraryTrack(group.items[0].index)}><Cover track={group.items[0].track}/><span><b>{group.name}</b><small>{group.items.length} {group.items.length === 1 ? 'трек' : group.items.length < 5 ? 'трека' : 'треков'}{libraryView === 'albums' && group.items[0].track.artist ? ` · ${group.items[0].track.artist}` : ''}</small></span><Play size={16} fill="currentColor"/></button>) : <div className="catalog-empty"><div><Tags size={21}/></div><h2>{libraryView === 'genres' ? 'Жанры не указаны в тегах' : 'Пока нет композиций'}</h2><p>{libraryView === 'genres' ? 'Добавь музыкальные файлы с заполненными жанрами — они появятся здесь.' : 'Добавь музыку в библиотеку, чтобы увидеть группы.'}</p></div>}</div> : <>
          {librarySource === 'audius' && (activeSearchResults ? audius.searching : audius.loading) && <div className="audius-state"><LoaderCircle size={17}/> {activeSearchResults ? 'Ищу по каталогу Audius…' : 'Загружаю рекомендации Audius…'}</div>}{librarySource === 'audius' && !activeSearchResults && !audius.loading && audius.tracks.length === 0 && <div className="audius-state"><Waves size={18}/> Волна пуста. Обнови рекомендации.</div>}{librarySource === 'audius' && (activeSearchResults ? audius.searchError : audius.error) && <div className="audius-error" role="alert">{activeSearchResults ? audius.searchError : audius.error}</div>}<div className="table-heading"><span>#</span>{trackClick('title', 'Название')}{trackClick('artist', 'Исполнитель')}{trackClick('album', 'Альбом')}<span/>{trackClick('durationSec', '◷')}</div>
          <div className="track-table">{displayTracks.length ? displayTracks.map(({ track, index }) => <div key={track.id} className={`track-row ${isCurrentTrack(track, index) ? 'current' : ''} ${isCurrentTrack(track, index) && playing && sourceMode === (page === 'music' ? librarySource : 'local') ? 'playing' : ''}`} onDoubleClick={() => playVisibleTrack(track, index)}>
            <button className="track-index" onClick={() => isCurrentTrack(track, index) && sourceMode === (page === 'music' ? librarySource : 'local') ? setPlaying(value => !value) : playVisibleTrack(track, index)}>{isCurrentTrack(track, index) && playing && sourceMode === (page === 'music' ? librarySource : 'local') ? <AudioLines size={15}/> : isCurrentTrack(track, index) ? <Play size={14}/> : index + 1}</button>
            <button className="track-title" onClick={() => isCurrentTrack(track, index) && sourceMode === (page === 'music' ? librarySource : 'local') ? setPlaying(value => !value) : playVisibleTrack(track, index)}><Cover track={track}/><span><b>{track.title}</b><small>{track.artist || 'Исполнитель не указан'}</small></span></button>
            <span className="track-artist">{track.artist || 'Исполнитель не указан'}</span><span className="track-album">{track.album || '—'}</span>
            <div className="track-actions"><button className={`favorite-button ${favorites.includes(track.id) ? 'is-favorite' : ''}`} aria-label="В избранное" onClick={() => toggleFavorite(track.id)}><Heart size={16} fill={favorites.includes(track.id) ? 'currentColor' : 'none'}/></button><button className="more-button" aria-label="Действия с треком" onClick={() => { setMenuTrack(value => value === track.id ? null : track.id); setPlaylistMenuTrack(null); }}><Ellipsis size={17}/></button>{menuTrack === track.id && <div className="track-menu"><button onClick={() => { toggleFavorite(track.id); setMenuTrack(null); }}><Heart size={14}/> {favorites.includes(track.id) ? 'Убрать из избранного' : 'В избранное'}</button><button onClick={() => setPlaylistMenuTrack(value => value === track.id ? null : track.id)}><FolderPlus size={14}/> Добавить в плейлист</button>{playlistMenuTrack === track.id && <div className="playlist-submenu">{playlists.map(playlist => <button key={playlist.id} onClick={() => addTrackToPlaylist(playlist.id, track.id)}>{playlist.name}</button>)}<button onClick={() => { setPendingPlaylistTrackId(track.id); setPlaylistNameDraft(''); setCreatePlaylistOpen(true); }}>+ Создать плейлист</button></div>}<button onClick={() => { removeTrack(track.id); setMenuTrack(null); }}><X size={14}/> Удалить из библиотеки</button></div>}</div>
            <span className="track-length">{fmt(track.durationSec)}</span>
          </div>) : <div className="empty-library"><Music2/><h2>{page === 'favorites' ? 'Пока нет избранных треков' : filter ? 'Ничего не найдено' : 'Музыка начинается здесь'}</h2><p>{page === 'favorites' ? 'Отмечай сердцем любимые композиции.' : filter ? 'Попробуй изменить поисковый запрос.' : 'Добавь аудиофайлы с компьютера, чтобы начать.'}</p>{page !== 'favorites' && librarySource === 'local' && !filter && <button className="add-button" onClick={() => void addTracks()}><Plus size={16}/> Добавить музыку</button>}</div>}</div>
          {activeSearchResults && audius.searchHasMore && <div className="audius-load-more"><button className="secondary-button" disabled={audius.searching} onClick={() => void audius.loadMoreSearch(filter)}>{audius.searching ? <LoaderCircle size={15}/> : <Plus size={15}/>} Загрузить ещё результатов</button><span>{audius.searchResults.length} треков найдено</span></div>}
          {page === 'music' && librarySource === 'local' && tracks.length > 0 && tracks.length <= 3 && !filter && <section className="library-sparse-state"><div className="sparse-icon"><Snowflake size={18}/><Music2 size={20}/></div><div><b>В библиотеке {tracks.length} {tracks.length === 1 ? 'трек' : tracks.length < 5 ? 'трека' : 'треков'}</b><p>Пополняй коллекцию или перенеси порядок из плейлиста.</p></div><button className="sparse-add" onClick={() => void addTracks()} aria-label="Добавить музыку"><Plus size={16}/></button><button className="sparse-import" onClick={() => setPage('import')}><FileUp size={14}/> Импортировать список</button></section>}
          </>}
        </>}
      </main>
      {page === 'music' && librarySource === 'local' && <aside className="player-panel">
        <div className="player-artwork" role="button" tabIndex={active ? 0 : -1} onClick={() => active && setDetailOpen(true)}><Cover track={active}/></div>
        <div className="player-track-copy"><div><h2>{active?.title ?? 'Выбери композицию'}</h2><p>{active ? active.artist || 'Исполнитель не указан' : 'Музыка появится здесь'}</p></div><button className={`favorite-button ${active && favorites.includes(active.id) ? 'is-favorite' : ''}`} disabled={!active} onClick={() => active && toggleFavorite(active.id)} aria-label="Избранное"><Heart size={19} fill={active && favorites.includes(active.id) ? 'currentColor' : 'none'}/></button></div>
        <div className="player-progress"><input type="range" min="0" max={Math.max(duration || active?.durationSec || 1,1)} value={Math.min(time,Math.max(duration || active?.durationSec || 1,1))} onChange={event => { const value=Number(event.target.value);setTime(value);if(audio.current)audio.current.currentTime=value; }}/><div><span>{fmt(time)}</span><span>{fmt(duration || active?.durationSec || 0)}</span></div></div>
        <div className="player-controls"><button onClick={() => setShuffle(value => !value)} aria-label="Перемешать"><Shuffle size={16}/></button><button onClick={previous} aria-label="Предыдущий"><SkipBack size={17}/></button><button className="player-play" onClick={() => active ? setPlaying(value => !value) : tracks.length && playLibraryTrack(0)} aria-label={playing ? 'Пауза' : 'Воспроизвести'}>{playing ? <Pause size={19} fill="currentColor"/> : <Play size={19} fill="currentColor"/>}</button><button onClick={next} aria-label="Следующий"><SkipForward size={17}/></button><button onClick={() => setRepeat(value => value === 'off' ? 'all' : value === 'all' ? 'one' : 'off')} aria-label="Повтор"><Repeat size={16}/></button></div>
      </aside>}
    </div>

    <footer className={`mini-player ${page === 'music' && librarySource === 'audius' ? 'wave-player-hidden' : ''}`}><input className="mini-seek" aria-label="Перемотка композиции" type="range" min="0" max={Math.max(duration || active?.durationSec || 1, 1)} step="0.1" value={Math.min(time, Math.max(duration || active?.durationSec || 1, 1))} disabled={!active || (duration || active.durationSec) <= 0} onChange={event => { const position = Number(event.target.value); setTime(position); if (audio.current) audio.current.currentTime = position; }} style={{ '--progress': `${(duration || active?.durationSec) ? time / (duration || active!.durationSec) * 100 : 0}%` } as React.CSSProperties}/><div className="mini-track"><button className="mini-cover-button" disabled={!active} onClick={() => active && setDetailOpen(true)} aria-label={active ? `Подробнее о композиции ${active.title}` : 'Текущая композиция'}><Cover key={`mini-cover-${active?.id ?? 'empty'}`} track={active}/></button><span key={`mini-title-${active?.id ?? 'empty'}`}><b>{active?.title ?? 'Snow Player'}</b><small>{active ? (active.artist || 'Исполнитель не указан') : ''}</small></span><button className={`favorite-button ${active && favorites.includes(active.id) ? 'is-favorite' : ''}`} disabled={!active} aria-label="В избранное" onClick={() => active && toggleFavorite(active.id)}><Heart size={16} fill={active && favorites.includes(active.id) ? 'currentColor' : 'none'}/></button></div><div className="mini-controls"><button className={`sub-control ${shuffle ? 'on' : ''}`} onClick={() => setShuffle(value => !value)} aria-label="Перемешать"><Shuffle size={16}/></button><button className="skip-control" onClick={previous} aria-label="Предыдущий"><SkipBack size={16} fill="currentColor"/></button><button className={`mini-play ${playing ? 'playing' : ''}`} onClick={() => { if (!active && tracks.length) go(0); else setPlaying(value => !value); }} aria-label={playing ? 'Пауза' : 'Воспроизвести'}>{playing ? <Pause key="pause" size={17} fill="currentColor"/> : <Play key="play" size={17} fill="currentColor"/>}</button><button className="skip-control" onClick={next} aria-label="Следующий"><SkipForward size={16} fill="currentColor"/></button><button className={`sub-control ${repeat !== 'off' ? 'on' : ''}`} onClick={() => setRepeat(value => value === 'off' ? 'all' : value === 'all' ? 'one' : 'off')} aria-label="Повтор">{repeat === 'one' ? <Repeat1 size={16}/> : <Repeat size={16}/>}</button></div><div className="mini-extra"><button aria-label="Отключить звук" onClick={() => setMuted(value => !value)}>{muted || volume === 0 ? <VolumeX size={16}/> : <Volume2 size={16}/>}</button><input type="range" min="0" max="1" step=".01" value={muted ? 0 : volume} onChange={event => { setVolume(Number(event.target.value)); setMuted(false); }} style={{ '--progress': `${muted ? 0 : volume * 100}%` } as React.CSSProperties}/><span>{Math.round(volume * 100)}%</span><button aria-label="Очередь" onClick={() => setQueueOpen(true)}><ListOrdered size={17}/></button></div></footer>

    {detailOpen && active && <div className="track-detail-backdrop" onClick={() => setDetailOpen(false)}><section className="track-detail" role="dialog" aria-modal="true" aria-label={`Композиция ${active.title}`} onClick={event => event.stopPropagation()}><button className="detail-close" onClick={() => setDetailOpen(false)} aria-label="Закрыть подробности"><X size={18}/></button><Cover key={`detail-cover-${active.id}`} track={active} className="detail-cover"/><div className="detail-copy"><span className="detail-eyebrow">ТЕКУЩАЯ КОМПОЗИЦИЯ</span><h2>{active.title}</h2><p>{active.artist || 'Исполнитель не указан'}</p></div><button className={`detail-favorite ${favorites.includes(active.id) ? 'is-favorite' : ''}`} onClick={() => toggleFavorite(active.id)} aria-label="В избранное"><Heart size={20} fill={favorites.includes(active.id) ? 'currentColor' : 'none'}/></button><dl className="detail-metadata">{active.album && <div><dt>Альбом</dt><dd>{active.album}</dd></div>}{active.genre && <div><dt>Жанр</dt><dd>{active.genre}</dd></div>}<div><dt>Длительность</dt><dd>{fmt(duration || active.durationSec)}</dd></div></dl><div className="detail-seek"><input type="range" min="0" max={duration || 1} value={Math.min(time, duration || 1)} onChange={event => { const position = Number(event.target.value); setTime(position); if (audio.current) audio.current.currentTime = position; }} style={{ '--progress': `${duration ? time / duration * 100 : 0}%` } as React.CSSProperties}/><div><span>{fmt(time)}</span><span>{fmt(duration || active.durationSec)}</span></div></div><button className="detail-play" onClick={() => setPlaying(value => !value)}>{playing ? <Pause size={16} fill="currentColor"/> : <Play size={16} fill="currentColor"/>}{playing ? 'Пауза' : 'Воспроизвести'}</button></section></div>}

    {queueOpen && <div className="queue-backdrop" onClick={() => setQueueOpen(false)}><section className="queue-drawer" role="dialog" aria-modal="true" aria-label="Очередь воспроизведения" onClick={event => event.stopPropagation()}><header><div><h2>Очередь воспроизведения</h2><p>{playlistQueue?.length ?? tracks.length} композиций</p></div><button onClick={() => setQueueOpen(false)} aria-label="Закрыть очередь"><X size={17}/></button></header>{sourceMode === 'audius' && <div className="queue-list">{audiusQueue.map((track, index) => <button className={`queue-item ${track.id === active?.id ? 'current' : ''}`} key={track.id} onClick={() => { playAudiusTrack(index, audiusQueue); setQueueOpen(false); }}><span>{track.id === active?.id && playing ? <AudioLines size={15}/> : index + 1}</span><Cover track={track}/><span className="queue-item-copy"><b>{track.title}</b><small>{track.artist || 'Unknown artist'}</small></span><small>{fmt(track.durationSec)}</small></button>)}</div>}<div className="queue-list" style={sourceMode === 'audius' ? { display: 'none' } : undefined}>{(playlistQueue ?? tracks.map(track => track.id)).map((id, index) => { const track = tracks.find(item => item.id === id); if (!track) return null; const trackIndex = tracks.findIndex(item => item.id === id); return <button className={`queue-item ${track.id === active?.id ? 'current' : ''}`} key={`${id}-${index}`} onClick={() => { if (playlistQueue) go(trackIndex); else playLibraryTrack(trackIndex); setQueueOpen(false); }}><span>{track.id === active?.id && playing ? <AudioLines size={15}/> : index + 1}</span><Cover track={track}/><span className="queue-item-copy"><b>{track.title}</b><small>{track.artist || 'Исполнитель не указан'}</small></span><small>{fmt(track.durationSec)}</small></button>; })}{!tracks.length && <p className="queue-empty">Очередь пока пуста. Добавь музыку в библиотеку.</p>}</div></section></div>}
    {globalSearchOpen && <div className="global-search-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setGlobalSearchOpen(false); }}><section className="global-search-dialog" role="dialog" aria-modal="true" aria-label="Поиск по библиотеке"><label className="global-search-input"><Search size={20}/><input ref={globalSearchInput} value={globalSearch} onChange={event => setGlobalSearch(event.target.value)} placeholder="Треки, альбомы, исполнители, плейлисты"/><kbd>ESC</kbd></label><div className="global-search-results">
      {!globalSearch.trim() ? <div className="global-search-empty"><Search size={21}/><span>Начни вводить название или исполнителя</span></div> : <>
        {globalTrackResults.length > 0 && <section><h3>Композиции</h3>{globalTrackResults.map(track => <button className="global-result" key={track.id} onClick={() => { playLibraryTrack(tracks.findIndex(item => item.id === track.id)); setGlobalSearchOpen(false); }}><Cover track={track}/><span><b>{track.title}</b><small>{track.artist || 'Исполнитель не указан'}{track.album ? ` · ${track.album}` : ''}</small></span><Play size={15}/></button>)}</section>}
        {globalAlbumResults.length > 0 && <section><h3>Альбомы</h3>{globalAlbumResults.map(group => <button className="global-result" key={group.name} onClick={() => { setFilter(group.name); setPage('albums'); setGlobalSearchOpen(false); }}><Cover track={group.items[0].track}/><span><b>{group.name}</b><small>{group.items[0].track.artist || 'Исполнитель не указан'}</small></span><Disc3 size={16}/></button>)}</section>}
        {globalArtistResults.length > 0 && <section><h3>Исполнители</h3>{globalArtistResults.map(group => <button className="global-result" key={group.name} onClick={() => { setFilter(group.name); setPage('artists'); setGlobalSearchOpen(false); }}><Cover track={group.items[0].track}/><span><b>{group.name}</b><small>{group.items.length} треков</small></span><UserRound size={16}/></button>)}</section>}
        {globalPlaylistResults.length > 0 && <section><h3>Плейлисты</h3>{globalPlaylistResults.map(playlist => <button className="global-result" key={playlist.id} onClick={() => { openPlaylist(playlist); setGlobalSearchOpen(false); }}><Cover track={tracks.find(track => playlist.trackIds.includes(track.id))}/><span><b>{playlist.name}</b><small>{playlist.trackIds.length} треков</small></span><ListMusic size={16}/></button>)}</section>}
        {!globalTrackResults.length && !globalAlbumResults.length && !globalArtistResults.length && !globalPlaylistResults.length && <div className="global-search-empty"><Search size={21}/><span>Совпадений в библиотеке нет</span></div>}
      </>}
    </div></section></div>}
    {(createPlaylistOpen || renamePlaylistId || deletePlaylistId) && <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) { setCreatePlaylistOpen(false); setRenamePlaylistId(null); setDeletePlaylistId(null); setPendingPlaylistTrackId(null); } }}><section className="simple-dialog" role="dialog" aria-modal="true"><button className="simple-dialog-close" onClick={() => { setCreatePlaylistOpen(false); setRenamePlaylistId(null); setDeletePlaylistId(null); setPendingPlaylistTrackId(null); }} aria-label="Закрыть"><X size={17}/></button>{deletePlaylistId ? <><div className="dialog-icon danger"><Trash2 size={19}/></div><h2>Удалить плейлист?</h2><p>«{playlists.find(item => item.id === deletePlaylistId)?.name}» будет удалён. Музыкальные файлы останутся в библиотеке.</p><div className="dialog-actions"><button className="secondary-button" onClick={() => setDeletePlaylistId(null)}>Отмена</button><button className="danger-button" onClick={deletePlaylist}>Удалить</button></div></> : <><div className="dialog-icon"><ListMusic size={20}/></div><h2>{renamePlaylistId ? 'Переименовать плейлист' : 'Новый плейлист'}</h2><p>{renamePlaylistId ? 'Измени название подборки.' : 'Дай подборке понятное название.'}</p><input className="dialog-text-input" autoFocus maxLength={80} value={playlistNameDraft} onChange={event => setPlaylistNameDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') renamePlaylistId ? renamePlaylist() : createPlaylist(); }} placeholder="Название плейлиста"/><div className="dialog-actions"><button className="secondary-button" onClick={() => { setCreatePlaylistOpen(false); setRenamePlaylistId(null); }}>Отмена</button><button className="add-button" disabled={!playlistNameDraft.trim()} onClick={() => renamePlaylistId ? renamePlaylist() : createPlaylist()}>{renamePlaylistId ? 'Сохранить' : 'Создать'}</button></div></>}</section></div>}
    {onboardingOpen && <div className="audius-onboarding-backdrop"><section className="audius-onboarding" role="dialog" aria-modal="true" aria-labelledby="audius-onboarding-title">{editingGenres && <button className="onboarding-close" onClick={() => { setOnboardingOpen(false); setEditingGenres(false); }} aria-label="Закрыть"><X size={16}/></button>}<div className="audius-onboarding-icon"><Waves size={22}/><Snowflake size={14}/></div><p className="audius-eyebrow">AUDIOUS · МОЯ ВОЛНА</p><h2 id="audius-onboarding-title">{editingGenres ? "Настрой музыкальные стили" : "Что ты любишь слушать?"}</h2><p className="audius-onboarding-copy">{editingGenres ? "Выбери от одного до пяти жанров. Волна обновится под твой выбор." : "Выбери от одного до пяти жанров. На их основе Snow Player соберёт твою волну."}</p><div className="genre-grid">{audiusGenres.map(genre => { const selected = genreDraft.includes(genre); return <button key={genre} className={selected ? 'selected' : ''} onClick={() => setGenreDraft(values => selected ? values.filter(value => value !== genre) : values.length < 5 ? [...values, genre] : values)}>{genre}{selected && <Check size={14}/>}</button>; })}</div><div className="onboarding-footer"><span>{genreDraft.length}/5 выбрано · минимум 1</span><button className="add-button" disabled={genreDraft.length < 1 || genreDraft.length > 5} onClick={() => void continueOnboarding()}>{editingGenres ? "Обновить волну" : "Продолжить"} <SkipForward size={15}/></button></div></section></div>}
    <audio ref={audio} preload="metadata"/><div className={`toast ${notice ? 'visible' : ''}`}>{notice}</div>
  </div>;
}
