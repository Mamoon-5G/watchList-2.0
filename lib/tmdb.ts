import { SearchResult, Category, Season } from './types';
import { createSeasonId } from './seasonUtils';
import axios from 'axios';

const TMDB_API_KEY = process.env.NEXT_PUBLIC_TMDB_API_KEY;
const BASE_URL = 'https://api.themoviedb.org/3';

export function cleanQuery(query: string) {
  return query
    .replace(/(?:till |until )?season\s*\d+/gi, '')
    .replace(/part\s*\d+/gi, '')
    .trim() || query; // fallback to original if completely empty after replace
}

function extractOriginCountries(data: any): string[] {
  const raw: string[] =
    Array.isArray(data?.origin_country) && data.origin_country.length > 0
      ? data.origin_country
      : Array.isArray(data?.production_countries)
        ? data.production_countries.map((c: any) => c?.iso_3166_1).filter(Boolean)
        : [];

  return Array.from(new Set(raw.map((code) => String(code).trim().toUpperCase()).filter(Boolean)));
}

export async function searchTMDBOptions(query: string, type: Category): Promise<SearchResult[]> {
  if (!TMDB_API_KEY || !query) return [];

  try {
    const searchType = type === 'movie' ? 'movie' : 'tv';
    const cleanedQuery = cleanQuery(query);
    
    const response = await axios.get(
      `${BASE_URL}/search/${searchType}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(cleanedQuery)}&include_adult=false&language=en-US&page=1`,
      {
        headers: {
          accept: 'application/json',
          Authorization: `Bearer ${TMDB_API_KEY}`
        }
      }
    );
    
    const data = response.data;
    if (data.results && data.results.length > 0) {
      return data.results.slice(0, 5).map((item: any) => ({
        id: item.id.toString(),
        title: item.title || item.name,
        releaseYear: (item.release_date || item.first_air_date || '').split('-')[0],
        imageUrl: item.poster_path ? `https://image.tmdb.org/t/p/w200${item.poster_path}` : null,
        source: 'TMDB',
        type: type,
        rating: item.vote_average ? Math.round(item.vote_average * 10) / 10 : null,
      }));
    }
    return [];
  } catch (error) {
    console.error('TMDB search error:', error);
    return [];
  }
}

export async function getTMDBDetails(id: string, type: Category): Promise<{ imageUrl: string | null; director?: string; leadActor?: string; releaseYear?: string; rating?: number | null }> {
  if (!TMDB_API_KEY || !id || type === 'books') return { imageUrl: null };

  try {
    const searchType = type === 'movie' ? 'movie' : 'tv';
    
    const response = await axios.get(
      `${BASE_URL}/${searchType}/${id}?api_key=${TMDB_API_KEY}&append_to_response=credits`,
      {
        headers: {
          accept: 'application/json',
          Authorization: `Bearer ${TMDB_API_KEY}`
        }
      }
    );
    
    const data = response.data;
    
    const imageUrl = data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : null;
    const releaseYear = (data.release_date || data.first_air_date || '').split('-')[0];
    const rating = data.vote_average ? Math.round(data.vote_average * 10) / 10 : null;
    
    let director = undefined;
    let leadActor = undefined;
    
    if (data.credits) {
      if (data.credits.crew) {
        const dir = data.credits.crew.find((c: any) => c.job === 'Director' || (searchType === 'tv' && c.job === 'Executive Producer'));
        if (dir) director = dir.name;
        // For TV shows, sometimes creator is preferred, but let's just grab the first director or exec producer.
        if (!director && data.created_by && data.created_by.length > 0) {
          director = data.created_by[0].name;
        }
      }
      if (data.credits.cast && data.credits.cast.length > 0) {
        leadActor = data.credits.cast[0].name;
      }
    }
    
    return { imageUrl, director, leadActor, releaseYear, rating };
  } catch (error) {
    console.error('TMDB details error:', error);
    return { imageUrl: null };
  }
}

/**
 * Resolves origin country ISO codes for a movie or series using TMDB,
 * matching by poster path, release year, and title.
 */
export async function resolveTMDBOriginCountries(item: {
  name: string;
  type: Category;
  releaseYear?: string | null;
  imageUrl?: string | null;
}): Promise<string[] | null> {
  if (!TMDB_API_KEY || (item.type !== 'movie' && item.type !== 'series') || !item.name.trim()) {
    return null;
  }

  const searchType = item.type === 'movie' ? 'movie' : 'tv';
  const primaryQuery = cleanQuery(item.name);
  const fallbackQuery = primaryQuery.replace(/\b(?:rest|all|remaining|full)\s+seasons?\b/gi, '').replace(/\s{2,}/g, ' ').trim();
  const queries = fallbackQuery && fallbackQuery !== primaryQuery ? [primaryQuery, fallbackQuery] : [primaryQuery];
  const headers = { accept: 'application/json', Authorization: `Bearer ${TMDB_API_KEY}` };

  try {
    let results: any[] = [];
    let activeQuery = primaryQuery;

    for (const q of queries) {
      const response = await axios.get(
        `${BASE_URL}/search/${searchType}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(q)}&include_adult=false&language=en-US&page=1`,
        { headers, timeout: 5000 }
      );
      if (Array.isArray(response.data?.results) && response.data.results.length > 0) {
        results = response.data.results;
        activeQuery = q;
        break;
      }
    }

    if (results.length === 0) return [];

    const posterPath = item.imageUrl?.match(/image\.tmdb\.org\/t\/p\/[^/]+(\/[^?#]+)/i)?.[1] ?? null;
    const targetYear = item.releaseYear?.trim();
    const normalizedQuery = activeQuery.toLowerCase();

    const getYear = (entry: any) => String(entry?.release_date || entry?.first_air_date || '').split('-')[0];
    const getTitle = (entry: any) => String(entry?.title || entry?.name || '').trim().toLowerCase();

    const bestMatch =
      (posterPath ? results.find((r) => r.poster_path === posterPath) : undefined) ||
      (targetYear
        ? results.find((r) => getYear(r) === targetYear && getTitle(r) === normalizedQuery) ||
          results.find((r) => getYear(r) === targetYear)
        : undefined) ||
      results.find((r) => getTitle(r) === normalizedQuery) ||
      results[0];

    if (!bestMatch) return [];

    if (searchType === 'tv' && Array.isArray(bestMatch.origin_country) && bestMatch.origin_country.length > 0) {
      return extractOriginCountries(bestMatch);
    }

    const detailsRes = await axios.get(
      `${BASE_URL}/${searchType}/${bestMatch.id}?api_key=${TMDB_API_KEY}`,
      { headers, timeout: 5000 }
    );
    return extractOriginCountries(detailsRes.data);
  } catch (error) {
    console.error('TMDB origin country resolution error:', error);
    return null;
  }
}

export async function searchTMDBImage(query: string, type: 'movie' | 'series' | 'anime' | 'books'): Promise<string | null> {
  const options = await searchTMDBOptions(query, type);
  if (options.length > 0 && options[0].id) {
    const details = await getTMDBDetails(options[0].id, type);
    return details.imageUrl;
  }
  return null;
}

/**
 * Fetches TV season metadata from TMDB for a known series ID.
 * Excludes specials (season 0) and unannounced empty placeholders.
 */
export async function fetchTMDBSeasons(tmdbId: number): Promise<Season[]> {
  if (!TMDB_API_KEY) {
    throw new Error('TMDB API key is not configured.');
  }
  if (!Number.isFinite(tmdbId)) {
    throw new Error('Invalid TMDB series ID.');
  }

  const response = await axios.get(`${BASE_URL}/tv/${tmdbId}?api_key=${TMDB_API_KEY}`, {
    headers: {
      accept: 'application/json',
      Authorization: `Bearer ${TMDB_API_KEY}`,
    },
    timeout: 8000,
  });

  const rawSeasons: any[] = Array.isArray(response.data?.seasons) ? response.data.seasons : [];
  return rawSeasons
    .filter((s) => s && typeof s.season_number === 'number' && s.season_number > 0)
    .filter((s) => (s.episode_count ?? 0) > 0 || Boolean(s.air_date))
    .map((s) => ({
      id: createSeasonId(),
      seasonNumber: s.season_number,
      name: (typeof s.name === 'string' && s.name.trim()) || `Season ${s.season_number}`,
      status: 'not_started' as const,
      airDate: s.air_date || null,
      episodeCount: typeof s.episode_count === 'number' ? s.episode_count : null,
      posterPath: s.poster_path ? `https://image.tmdb.org/t/p/w200${s.poster_path}` : null,
      providerId: s.id ?? s.season_number,
      provider: 'tmdb' as const,
    }));
}

/**
 * Searches TMDB TV shows to associate a missing provider ID.
 * Returns an automatic matchedId only on high-confidence poster or unique title+year match;
 * otherwise returns candidate options for user confirmation.
 */
export async function findTMDBSeriesMatch(item: {
  name: string;
  type: Category;
  releaseYear?: string | null;
  imageUrl?: string | null;
}): Promise<{ matchedId: number | null; candidates: SearchResult[] }> {
  if (!TMDB_API_KEY || !item.name.trim()) {
    return { matchedId: null, candidates: [] };
  }

  const primaryQuery = cleanQuery(item.name);
  const fallbackQuery = primaryQuery
    .replace(/\b(?:rest|all|remaining|full)\s+seasons?\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const queries = fallbackQuery && fallbackQuery !== primaryQuery ? [primaryQuery, fallbackQuery] : [primaryQuery];
  const headers = { accept: 'application/json', Authorization: `Bearer ${TMDB_API_KEY}` };

  let rawResults: any[] = [];
  let activeQuery = primaryQuery;

  for (const q of queries) {
    const response = await axios.get(
      `${BASE_URL}/search/tv?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(q)}&include_adult=false&language=en-US&page=1`,
      { headers, timeout: 8000 }
    );
    if (Array.isArray(response.data?.results) && response.data.results.length > 0) {
      rawResults = response.data.results;
      activeQuery = q;
      break;
    }
  }

  const candidates: SearchResult[] = rawResults.slice(0, 5).map((r: any) => ({
    id: String(r.id),
    title: r.name || r.title,
    releaseYear: (r.first_air_date || '').split('-')[0],
    imageUrl: r.poster_path ? `https://image.tmdb.org/t/p/w200${r.poster_path}` : null,
    source: 'TMDB',
    type: item.type,
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
  }));

  if (rawResults.length === 0) {
    return { matchedId: null, candidates: [] };
  }

  const posterPath = item.imageUrl?.match(/image\.tmdb\.org\/t\/p\/[^/]+(\/[^?#]+)/i)?.[1] ?? null;
  if (posterPath) {
    const posterMatch = rawResults.find((r) => r.poster_path === posterPath);
    if (posterMatch) {
      return { matchedId: Number(posterMatch.id), candidates };
    }
  }

  const targetYear = item.releaseYear?.trim();
  const normalizedQuery = activeQuery.toLowerCase();
  if (targetYear) {
    const exactMatches = rawResults.filter((r) => {
      const yr = String(r.first_air_date || '').split('-')[0];
      const title = String(r.name || r.title || '').trim().toLowerCase();
      return yr === targetYear && title === normalizedQuery;
    });
    if (exactMatches.length === 1) {
      return { matchedId: Number(exactMatches[0].id), candidates };
    }
  }

  return { matchedId: null, candidates };
}

