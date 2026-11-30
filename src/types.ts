export interface TrackMeta { id: string; path: string; title: string; artist: string; album: string; genre?: string; durationSec: number; coverDataUrl?: string }
export interface ImportTrack { title: string; artist: string; album: string; durationSec: number; sourceId?: string }
export interface Playlist { id: string; name: string; trackIds: string[]; createdAt: number }
export interface ImportRecord { id: string; name: string; format: string; importedAt: number; total: number; matched: number; duplicates: number; missing: ImportTrack[] }
export interface AppState { tracks: TrackMeta[]; favorites: string[]; playlists: Playlist[]; importHistory: ImportRecord[]; volume: number; lastTrackId: string | null; position: number; shuffle: boolean; repeat: string; snow: number }
