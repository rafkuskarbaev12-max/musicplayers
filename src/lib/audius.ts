import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
export { audiusGenres } from './audiusGenres';

const API_ROOT = 'https://api.audius.co/';
const FALLBACK_NODE = 'https://discoveryprovider.audius.co';
const APP_NAME = 'SNOWPLAYER';
const CONNECT_TIMEOUT_MS = 12_000;

export interface AudiusTrack {
  id: string;
  source: 'audius';
  audiusId: string;
  path: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  durationSec: number;
  createdAt?: string;
  coverDataUrl?: string;
  artworkMirrors: string[];
}

interface AudiusArtwork { mirrors?: string[]; [size: string]: string | string[] | undefined }
interface AudiusApiTrack {
  id?: string | number;
  track_id?: string | number;
  title?: string;
  duration?: number;
  created_at?: string;
  release_date?: string;
  genre?: string;
  artwork?: AudiusArtwork | null;
  user?: { name?: string; handle?: string };
  album?: { title?: string } | null;
  album_title?: string;
  stream?: { url?: string; mirrors?: string[] } | null;
}
interface AudiusResponse<T> { data?: T; error?: string; message?: string }

function normalizeTrack(track: AudiusApiTrack): AudiusTrack | null {
  const id = track.id ?? track.track_id;
  if (id === undefined || id === null) return null;
  const artwork = track.artwork;
  const cover = artwork?.['480x480'] ?? artwork?.['_480x480'] ?? artwork?.['1000x1000'] ?? artwork?.['_1000x1000'] ?? artwork?.['150x150'] ?? artwork?.['_150x150'];
  return {
    id: `audius:${id}`, source: 'audius', audiusId: String(id), path: '',
    title: track.title?.trim() || 'Untitled', artist: track.user?.name || track.user?.handle || '',
    album: track.album?.title || track.album_title || '', genre: track.genre || '',
    durationSec: Math.max(0, Number(track.duration) || 0),
    ...(track.created_at ? { createdAt: track.created_at } : track.release_date ? { createdAt: track.release_date } : {}),
    artworkMirrors: artwork?.mirrors ?? [],
    ...(typeof cover === 'string' ? { coverDataUrl: cover } : {}),
  };
}

const withAppName = (base: string, path = '') => {
  const url = new URL(path.replace(/^\//, ''), `${base.replace(/\/$/, '')}/`);
  url.searchParams.set('app_name', APP_NAME);
  return url.toString();
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorForResponse(response: Response, url: string, body = '') {
  const details = body.trim().slice(0, 240);
  return new Error(`Audius HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''} at ${url}${details ? `: ${details}` : ''}`);
}

function nodeUrls(data: unknown): string[] {
  if (!Array.isArray(data)) return [];
  return [...new Set(data.flatMap(item => {
    const value = typeof item === 'string' ? item : item && typeof item === 'object'
      ? ((item as { api?: unknown; url?: unknown; endpoint?: unknown }).api ?? (item as { url?: unknown }).url ?? (item as { endpoint?: unknown }).endpoint)
      : undefined;
    if (typeof value !== 'string') return [];
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' || !(parsed.hostname === 'audius.co' || parsed.hostname.endsWith('.audius.co'))) return [];
      return [parsed.origin];
    } catch { return []; }
  }))];
}

/** Audius' root endpoint reports registered API nodes. Use its live list when available. */
export async function getAudiusNode(): Promise<string> {
  const url = withAppName(API_ROOT);
  try {
    const response = await tauriFetch(url, { method: 'GET', connectTimeout: CONNECT_TIMEOUT_MS, maxRedirections: 1 });
    if (!response.ok) throw errorForResponse(response, url, await response.text());
    const payload = await response.json() as AudiusResponse<unknown>;
    const nodes = nodeUrls(payload.data);
    if (!nodes.length) throw new Error(`Audius discovery returned no HTTPS nodes at ${url}`);
    return nodes[Math.floor(Math.random() * nodes.length)];
  } catch (error) {
    console.warn(`Audius discovery failed; using ${FALLBACK_NODE}: ${errorText(error)}`);
    return FALLBACK_NODE;
  }
}

async function requestJson<T>(path: string): Promise<T> {
  const primary = await getAudiusNode();
  const candidates = [...new Set([primary, FALLBACK_NODE, new URL(API_ROOT).origin])];
  let lastError: unknown;
  for (const node of candidates) {
    const url = withAppName(node, path);
    try {
      const response = await tauriFetch(url, { method: 'GET', connectTimeout: CONNECT_TIMEOUT_MS, maxRedirections: 2 });
      if (!response.ok) throw errorForResponse(response, url, await response.text());
      const payload = await response.json() as AudiusResponse<T>;
      if (payload.error || payload.message) throw new Error(`Audius error at ${url}: ${payload.error ?? payload.message}`);
      if (payload.data === undefined) throw new Error(`Audius returned no data at ${url}`);
      return payload.data;
    } catch (error) {
      lastError = error;
      console.warn(`Audius request failed on ${node}: ${errorText(error)}`);
    }
  }
  throw new Error(`Audius request failed on all discovery nodes. Last error: ${errorText(lastError)}`);
}

/** Fetch weekly trending tracks for each selected genre and merge duplicate tracks. */
export async function fetchMyWave(genres: string[]): Promise<AudiusTrack[]> {
  const selected = [...new Set(genres.map(genre => genre.trim()).filter(Boolean))];
  const fetchPages = (path: string, params: URLSearchParams, pages: number) => Promise.all(
    Array.from({ length: pages }, (_, page) => {
      const query = new URLSearchParams(params);
      query.set('limit', '100');
      query.set('offset', String(page * 100));
      return requestJson<AudiusApiTrack[]>(`${path}?${query.toString()}`);
    }),
  ).then(results => results.flat());
  const groups = await Promise.allSettled([
    // Latest uploads go first so the Wave favors new releases over evergreen charts.
    fetchPages('/v1/tracks/latest', new URLSearchParams(), 3),
    ...selected.map(genre => fetchPages('/v1/tracks/latest', new URLSearchParams({ genre }), 2)),
    // Keep recent weekly discovery as a fallback and a source of popular new tracks.
    requestJson<AudiusApiTrack[]>(`/v1/tracks/trending?${new URLSearchParams({ time: 'week', limit: '100' })}`),
    ...selected.map(genre => requestJson<AudiusApiTrack[]>(`/v1/tracks/trending?${new URLSearchParams({ genre, time: 'week', limit: '100' })}`)),
  ]);
  const fulfilled = groups.filter((result): result is PromiseFulfilledResult<AudiusApiTrack[]> => result.status === 'fulfilled');
  if (!fulfilled.length) throw new Error('Audius не вернул актуальные популярные треки. Проверь подключение и попробуй обновить волну.');
  const unique = new Map<string, AudiusTrack>();
  // Preserve endpoint priority (latest first), then fill gaps with trending.
  for (const result of fulfilled) for (const raw of result.value) {
    const track = normalizeTrack(raw);
    if (track) unique.set(track.audiusId, track);
  }
  const items = [...unique.values()];
  const dated = items.filter(track => track.createdAt && Number.isFinite(Date.parse(track.createdAt)));
  const recentCutoff = Date.parse('2025-01-01T00:00:00Z');
  const recent = dated.filter(track => Date.parse(track.createdAt!) >= recentCutoff);
  // Prefer 2025–26 uploads whenever Audius has enough current material;
  // otherwise retain undated/newest catalog content instead of returning an empty Wave.
  if (recent.length >= 12) {
    const recentIds = new Set(recent.map(track => track.audiusId));
    return [...recent, ...items.filter(track => !recentIds.has(track.audiusId) && !track.createdAt)];
  }
  return items;
}

/** Search Audius' full public catalog (not only the current genre recommendations). */
export async function searchAudiusTracks(query: string, offset = 0): Promise<AudiusTrack[]> {
  const term = query.trim();
  if (term.length < 2) return [];
  const params = new URLSearchParams({ query: term, limit: '100', offset: String(offset) });
  const tracks = await requestJson<AudiusApiTrack[]>(`/v1/tracks/search?${params.toString()}`);
  return tracks.map(normalizeTrack).filter((track): track is AudiusTrack => track !== null);
}

/** Resolve Audius' 302 to a signed media URL without downloading the audio body. */
export async function getStreamUrl(trackId: string): Promise<string> {
  const primary = await getAudiusNode();
  const candidates = [...new Set([primary, FALLBACK_NODE, new URL(API_ROOT).origin])];
  let lastError: unknown;
  for (const node of candidates) {
    const url = withAppName(node, `/v1/tracks/${encodeURIComponent(trackId)}/stream`);
    try {
      const response = await tauriFetch(url, { method: 'GET', connectTimeout: CONNECT_TIMEOUT_MS, maxRedirections: 0 });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (location) return new URL(location, url).toString();
      }
      if (!response.ok) throw errorForResponse(response, url, await response.text());
      if (response.headers.get('content-type')?.includes('application/json')) {
        const payload = await response.json() as AudiusResponse<string | { url?: string }>;
        const value = typeof payload.data === 'string' ? payload.data : payload.data?.url;
        if (value) return value;
      }
      // Some Audius nodes stream directly instead of redirecting; the audio element can load this endpoint.
      if (response.url) return response.url;
      throw new Error(`Audius stream response had no redirect URL at ${url}`);
    } catch (error) {
      lastError = error;
      console.warn(`Audius stream resolution failed on ${node}: ${errorText(error)}`);
    }
  }

  // Track metadata also carries the signed stream URL on current Audius nodes.
  try {
    const track = await requestJson<AudiusApiTrack>(`/v1/tracks/${encodeURIComponent(trackId)}`);
    if (track.stream?.url) return track.stream.url;
  } catch (error) { lastError = error; }
  throw new Error(`Could not resolve Audius stream for ${trackId}. Last error: ${errorText(lastError)}`);
}
