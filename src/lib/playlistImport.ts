import type { ImportTrack, TrackMeta } from '../types';

export type ImportFormat = 'CSV' | 'JSON' | 'M3U' | 'TXT';
export type MatchStatus = 'found' | 'possible' | 'review' | 'missing';
export interface MatchResult { source: ImportTrack; track?: TrackMeta; score: number; status: MatchStatus; manual: boolean; include: boolean }

const clean = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const firstField = (record: Record<string, unknown>, names: string[]): unknown => {
  const keyMap = new Map(Object.keys(record).map(key => [key.toLowerCase().replace(/[^a-zа-яё]/gi, ''), key]));
  for (const name of names) { const key = keyMap.get(name.toLowerCase().replace(/[^a-zа-яё]/gi, '')); if (key && record[key] !== undefined) return record[key]; }
  return undefined;
};
const seconds = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
  const text = clean(value);
  if (!text) return 0;
  if (/^\d+(\.\d+)?$/.test(text)) return Math.max(0, Math.round(Number(text)));
  const parts = text.split(':').map(Number);
  return parts.every(Number.isFinite) ? parts.reduce((total, part) => total * 60 + part, 0) : 0;
};
const recordToTrack = (value: unknown): ImportTrack | undefined => {
  if (typeof value === 'string') return fromLooseLine(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const item = value as Record<string, unknown>;
  const title = clean(firstField(item, ['title', 'trackName', 'name', 'track', 'song', 'название', 'трек', 'композиция']));
  if (!title) return undefined;
  return {
    title,
    artist: clean(firstField(item, ['artist', 'artistName', 'performer', 'author', 'artists', 'singer', 'исполнитель', 'артист'])),
    album: clean(firstField(item, ['album', 'albumTitle', 'albumName', 'release', 'альбом'])),
    durationSec: seconds(firstField(item, ['durationSec', 'durationSeconds', 'duration', 'length', 'time', 'длительность'])),
    sourceId: clean(firstField(item, ['id', 'audioId', 'trackId', 'audio_id'])) || undefined,
  };
};
const fromLooseLine = (line: string): ImportTrack | undefined => {
  const value = line.trim().replace(/^\uFEFF/, '');
  if (!value || value.startsWith('#')) return undefined;
  const split = value.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return split ? { title: split[2].trim(), artist: split[1].trim(), album: '', durationSec: 0 } : { title: value, artist: '', album: '', durationSec: 0 };
};

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i += 1; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) { row.push(cell.trim()); cell = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell.trim()); cell = '';
      if (row.some(part => part.length)) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell.trim());
  if (row.some(part => part.length)) rows.push(row);
  if (quoted) throw new Error('В CSV-файле не закрыта кавычка.');
  return rows;
}

function parseCsv(text: string): ImportTrack[] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = [';', ',', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ''), delimiter);
  if (!rows.length) return [];
  const headers = rows[0].map(value => value.toLowerCase().replace(/[^a-zа-яё]/gi, ''));
  const hasHeader = headers.some(value => ['title', 'track', 'song', 'name', 'artist', 'performer', 'исполнитель', 'название', 'трек'].includes(value));
  const keys = hasHeader ? headers : [];
  return rows.slice(hasHeader ? 1 : 0).map(row => {
    if (!hasHeader) return { title: row.length === 1 ? row[0]?.trim() || '' : row[1]?.trim() || row[0]?.trim() || '', artist: row.length === 1 ? '' : row[0]?.trim() || '', album: row[2]?.trim() || '', durationSec: seconds(row[3]) };
    const object = Object.fromEntries(keys.map((key, index) => [key, row[index] ?? '']));
    return recordToTrack(object);
  }).filter((track): track is ImportTrack => Boolean(track?.title));
}

function parseJson(text: string): { name?: string; tracks: ImportTrack[] } {
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (error) { throw new Error(`Некорректный JSON: ${error instanceof Error ? error.message : String(error)}`); }
  const root = (value && typeof value === 'object' && !Array.isArray(value)) ? value as Record<string, unknown> : undefined;
  const nested = root && firstField(root, ['playlist', 'data']);
  const playlist = nested && typeof nested === 'object' && !Array.isArray(nested) ? nested as Record<string, unknown> : root;
  const listValue = Array.isArray(value) ? value : playlist && firstField(playlist, ['tracks', 'items', 'songs', 'audios', 'entries']);
  if (!Array.isArray(listValue)) throw new Error('В JSON ожидался массив треков или объект с полем tracks/items/songs.');
  return {
    name: playlist ? clean(firstField(playlist, ['title', 'name', 'playlistTitle'])) || undefined : undefined,
    tracks: listValue.map(recordToTrack).filter((track): track is ImportTrack => Boolean(track?.title)),
  };
}

function parseM3u(text: string): ImportTrack[] {
  const tracks: ImportTrack[] = [];
  let pending: ImportTrack | undefined;
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.toUpperCase().startsWith('#EXTINF:')) {
      const match = line.match(/^#EXTINF:([+-]?\d+),(.*)$/i);
      if (!match) { pending = undefined; continue; }
      const label = match[2].trim();
      const parsed = fromLooseLine(label) ?? { title: label, artist: '', album: '', durationSec: 0 };
      pending = { ...parsed, durationSec: seconds(match[1]) };
    } else if (!line.startsWith('#')) {
      if (pending) tracks.push(pending);
      else {
        const fileName = line.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? line;
        const parsed = fromLooseLine(fileName);
        if (parsed) tracks.push(parsed);
      }
      pending = undefined;
    }
  }
  if (pending) tracks.push(pending);
  return tracks;
}

export function parseTrackList(text: string, format: ImportFormat): { name?: string; tracks: ImportTrack[] } {
  const parsed = format === 'CSV' ? { tracks: parseCsv(text) } : format === 'JSON' ? parseJson(text) : format === 'M3U' ? { tracks: parseM3u(text) } : { tracks: text.split(/\r?\n/).map(fromLooseLine).filter((track): track is ImportTrack => Boolean(track)) };
  if (!parsed.tracks.length) throw new Error('В файле не найдено ни одной композиции с названием.');
  return parsed;
}

const cyrillicToLatin: Record<string, string> = { а:'a', б:'b', в:'v', г:'g', д:'d', е:'e', ё:'e', ж:'zh', з:'z', и:'i', й:'i', к:'k', л:'l', м:'m', н:'n', о:'o', п:'p', р:'r', с:'s', т:'t', у:'u', ф:'f', х:'h', ц:'ts', ч:'ch', ш:'sh', щ:'shch', ъ:'', ы:'y', ь:'', э:'e', ю:'yu', я:'ya' };
const normalize = (text: string) => text.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[а-яё]/g, char => cyrillicToLatin[char] ?? char).replace(/\b(feat|ft|featuring)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
function similarity(left: string, right: string): number {
  const a = normalize(left); const b = normalize(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return Math.min(a.length, b.length) / Math.max(a.length, b.length) * .92;
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0]; previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const old = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = old;
    }
  }
  const edit = 1 - previous[b.length] / Math.max(a.length, b.length);
  const tokensA = new Set(a.split(' ')); const tokensB = new Set(b.split(' '));
  const tokenScore = [...tokensA].filter(token => tokensB.has(token)).length / Math.max(tokensA.size, tokensB.size);
  return Math.max(edit, tokenScore * .94);
}
const versionMarkers = /\b(remix|mix|live|acoustic|edit|remaster|cover|версия|ремикс|лайв|акустик|кавер)\b/i;

function bestMatch(source: ImportTrack, library: TrackMeta[]): MatchResult {
    let best: TrackMeta | undefined; let bestScore = 0;
    for (const track of library) {
      const title = similarity(source.title, track.title);
      const artist = source.artist && track.artist ? similarity(source.artist, track.artist) : .5;
      const album = source.album && track.album ? similarity(source.album, track.album) : .5;
      const duration = source.durationSec > 0 && track.durationSec > 0 ? Math.max(0, 1 - Math.abs(source.durationSec - track.durationSec) / Math.max(source.durationSec, track.durationSec, 1)) : .5;
      let score = title * .62 + artist * .27 + album * .04 + duration * .07;
      const sourceVersion = versionMarkers.test(source.title);
      const libraryVersion = versionMarkers.test(track.title);
      if (sourceVersion !== libraryVersion) score *= .72;
      if (score > bestScore) { bestScore = score; best = track; }
    }
    const status: MatchStatus = bestScore >= .88 ? 'found' : bestScore >= .7 ? 'possible' : bestScore >= .5 ? 'review' : 'missing';
    return { source, track: bestScore >= .5 ? best : undefined, score: bestScore, status, manual: false, include: bestScore >= .7 };
}

export async function matchTracks(entries: ImportTrack[], library: TrackMeta[], onProgress: (completed: number, total: number) => void, cancelled: () => boolean): Promise<MatchResult[]> {
  const results: MatchResult[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    if (cancelled()) throw new DOMException('Import cancelled', 'AbortError');
    results.push(bestMatch(entries[index], library));
    if (index % 4 === 3 || index === entries.length - 1) {
      onProgress(index + 1, entries.length);
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  }
  return results;
}
