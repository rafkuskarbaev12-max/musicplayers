export interface TrackMeta { id: string; path: string; title: string; artist: string; album: string; durationSec: number }
export interface AppState { tracks: TrackMeta[]; volume: number; lastTrackId: string | null; position: number; shuffle: boolean; repeat: string; snow: number }
