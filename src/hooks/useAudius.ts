import { useCallback, useRef, useState } from 'react';
import type { AudiusTrack } from '../lib/audius';

const STORAGE_KEY = 'snow-player:audius:genres';

function readGenres(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}

export function useAudius() {
  const [genres, setGenres] = useState<string[]>(readGenres);
  const [tracks, setTracks] = useState<AudiusTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [searchResults, setSearchResults] = useState<AudiusTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchHasMore, setSearchHasMore] = useState(false);
  const searchTask = useRef(0);

  const saveGenres = useCallback((next: string[]) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setGenres(next);
  }, []);

  const loadWave = useCallback(async (selectedGenres: string[] = genres) => {
    if (!selectedGenres.length) return [];
    setLoading(true); setError('');
    try {
      const { fetchMyWave } = await import('../lib/audius');
      const next = await fetchMyWave(selectedGenres);
      setTracks(next);
      return next;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(message);
      throw cause;
    } finally { setLoading(false); }
  }, [genres]);

  const searchTracks = useCallback(async (query: string) => {
    const task = ++searchTask.current;
    if (query.trim().length < 2) { setSearchResults([]); setSearchError(''); setSearchHasMore(false); setSearching(false); return []; }
    setSearching(true); setSearchError('');
    try {
      const { searchAudiusTracks } = await import('../lib/audius');
      const results = await searchAudiusTracks(query, 0);
      if (task === searchTask.current) { setSearchResults(results); setSearchHasMore(results.length === 100); }
      return results;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (task === searchTask.current) { setSearchError(message); setSearchResults([]); }
      throw cause;
    } finally { if (task === searchTask.current) setSearching(false); }
  }, []);

  const loadMoreSearch = useCallback(async (query: string) => {
    const task = searchTask.current;
    if (!query.trim() || searching || !searchHasMore) return [];
    setSearching(true); setSearchError('');
    try {
      const { searchAudiusTracks } = await import('../lib/audius');
      const results = await searchAudiusTracks(query, searchResults.length);
      if (task === searchTask.current) {
        setSearchResults(current => [...current, ...results.filter(track => !current.some(item => item.id === track.id))]);
        setSearchHasMore(results.length === 100);
      }
      return results;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (task === searchTask.current) setSearchError(message);
      throw cause;
    } finally { if (task === searchTask.current) setSearching(false); }
  }, [searchHasMore, searchResults, searching]);

  const clearSearch = useCallback(() => { searchTask.current += 1; setSearchResults([]); setSearchError(''); setSearchHasMore(false); setSearching(false); }, []);

  return { genres, saveGenres, tracks, loading, error, loadWave, searchResults, searchHasMore, loadMoreSearch, searching, searchError, searchTracks, clearSearch };
}
