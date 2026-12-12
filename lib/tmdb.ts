import { SearchResult, Category, Season } from './types';
import { createSeasonId } from './seasonUtils';
import axios from 'axios';

const TMDB_API_KEY = process.env.NEXT_PUBLIC_TMDB_API_KEY;
const BASE_URL = 'https://api.themoviedb.org/3';

function getTMDBHeaders() {
  return {
    accept: 'application/json',
    Authorization: `Bearer ${TMDB_API_KEY}`,
  };
}

/** Strips season/part qualifiers (e.g. "Season 2", "Part 1") to improve provider search matching. */
export function cleanQuery(query: string): string {
  return (
    query
      .replace(/(?:till |until )?season\s*\d+/gi, '')
      .replace(/part\s*\d+/gi, '')
      .trim() || query
  );
}

function extractPosterPath(imageUrl?: string | null): string | null {
  return imageUrl?.match(/image\.tmdb\.org\/t\/p\/[^/]+(\/[^?#]+)/i)?.[1] ?? null;
}

function extractEntryYear(entry: any): string {
  return String(entry?.release_date || entry?.first_air_date || '').split('-')[0];
}

function mapToSearchResult(entry: any, type: Category): SearchResult {
  return {
    id: String(entry.id),
    title: entry.title || entry.name,
    releaseYear: extractEntryYear(entry),
    imageUrl: entry.poster_path ? `https://image.tmdb.org/t/p/w200${entry.poster_path}` : null,
    source: 'TMDB',
    type,
    rating: entry.vote_average ? Math.round(entry.vote_average * 10) / 10 : null,
  };
}

function extractOriginCountries(data: any): string[] {
  const raw: string[] =
    Array.isArray(data?.origin_country) && data.origin_country.length > 0
      ? data.origin_country
      : Array.isArray(data?.production_countries)
        ? data.production_countries.map((country: any) => country?.iso_3166_1).filter(Boolean)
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
      { headers: getTMDBHeaders() }
    );

    const results: any[] = response.data?.results || [];
    return results.slice(0, 5).map((entry) => mapToSearchResult(entry, type));
  } catch (error) {
    console.error('TMDB search error:', error);
    return [];
  }
}

/** Extracts primary writer credit from TMDB crew (prioritizing specific screenplay/story roles over generic Writing roles). */
export function extractWriterFromTMDBData(data: any): string | undefined {
  const crew: any[] = Array.isArray(data?.credits?.crew) ? data.credits.crew : [];
  const preferredJobs = ['Writer', 'Screenplay', 'Teleplay', 'Story', 'Novel', 'Series Composition'];

  for (const job of preferredJobs) {
    const match = crew.find((member) => member?.job === job && member?.name);
    if (match) return match.name;
  }

  const writingMember = crew.find(
    (member) => member?.department === 'Writing' && member?.job !== 'Lyricist' && member?.name
  );
  return writingMember?.name;
}

export async function getTMDBDetails(
  id: string,
  type: Category
): Promise<{
  imageUrl: string | null;
  director?: string;
  writer?: string;
  leadActor?: string;
  releaseYear?: string;
  rating?: number | null;
  tmdbRating?: number | null;
  imdbId?: string | null;
  originCountries?: string[];
}> {
  if (!TMDB_API_KEY || !id || type === 'books') return { imageUrl: null };

  try {
    const searchType = type === 'movie' ? 'movie' : 'tv';
    const response = await axios.get(
      `${BASE_URL}/${searchType}/${id}?api_key=${TMDB_API_KEY}&append_to_response=credits,external_ids`,
      { headers: getTMDBHeaders(), timeout: 8000 }
    );

    const data = response.data;
    const tmdbRating = data.vote_average ? Math.round(data.vote_average * 10) / 10 : null;
    const imdbId =
      (typeof data.external_ids?.imdb_id === 'string' && data.external_ids.imdb_id.trim()) ||
      (typeof data.imdb_id === 'string' && data.imdb_id.trim()) ||
      null;

    const crew: any[] = data.credits?.crew || [];
    const cast: any[] = data.credits?.cast || [];
    const directorCredit = crew.find(
      (member) => member.job === 'Director' || (searchType === 'tv' && member.job === 'Executive Producer')
    );

    return {
      imageUrl: data.poster_path ? `https://image.tmdb.org/t/p/w500${data.poster_path}` : null,
      director: directorCredit?.name || data.created_by?.[0]?.name || undefined,
      writer: extractWriterFromTMDBData(data),
      leadActor: cast[0]?.name || undefined,
      releaseYear: (data.release_date || data.first_air_date || '').split('-')[0],
      rating: tmdbRating,
      tmdbRating,
      imdbId,
      originCountries: extractOriginCountries(data),
    };
  } catch (error) {
    console.error('TMDB details error:', error);
    return { imageUrl: null };
  }
}

async function searchTMDBMatchCandidates(
  item: {
    name: string;
    type: Category;
    releaseYear?: string | null;
    imageUrl?: string | null;
  },
  searchType: 'movie' | 'tv',
  timeoutMs = 6000
): Promise<{ bestMatch: any | null; rawResults: any[] }> {
  if (!TMDB_API_KEY || !item.name.trim()) {
    return { bestMatch: null, rawResults: [] };
  }

  const primaryQuery = cleanQuery(item.name);
  const fallbackQuery = primaryQuery
    .replace(/\b(?:rest|all|remaining|full)\s+seasons?\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const queries = fallbackQuery && fallbackQuery !== primaryQuery ? [primaryQuery, fallbackQuery] : [primaryQuery];

  let rawResults: any[] = [];
  let activeQuery = primaryQuery;

  for (const query of queries) {
    const response = await axios.get(
      `${BASE_URL}/search/${searchType}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(query)}&include_adult=false&language=en-US&page=1`,
      { headers: getTMDBHeaders(), timeout: timeoutMs }
    );
    if (Array.isArray(response.data?.results) && response.data.results.length > 0) {
      rawResults = response.data.results;
      activeQuery = query;
      break;
    }
  }

  if (rawResults.length === 0) {
    return { bestMatch: null, rawResults: [] };
  }

  const posterPath = extractPosterPath(item.imageUrl);
  const targetYear = item.releaseYear?.trim();
  const normalizedQuery = activeQuery.toLowerCase();
  const getTitle = (entry: any) => String(entry?.title || entry?.name || '').trim().toLowerCase();

  const bestMatch =
    (posterPath ? rawResults.find((entry) => entry.poster_path === posterPath) : undefined) ||
    (targetYear
      ? rawResults.find((entry) => extractEntryYear(entry) === targetYear && getTitle(entry) === normalizedQuery) ||
        rawResults.find((entry) => extractEntryYear(entry) === targetYear)
      : undefined) ||
    rawResults.find((entry) => getTitle(entry) === normalizedQuery) ||
    rawResults[0];

  return { bestMatch: bestMatch ?? null, rawResults };
}

/** Matches an existing movie or series on TMDB by poster path, release year, and title. */
export async function findTMDBMatchId(item: {
  name: string;
  type: Category;
  releaseYear?: string | null;
  imageUrl?: string | null;
}): Promise<number | null> {
  if (item.type !== 'movie' && item.type !== 'series') return null;
  const { bestMatch } = await searchTMDBMatchCandidates(item, item.type === 'movie' ? 'movie' : 'tv');
  return bestMatch?.id ? Number(bestMatch.id) : null;
}

/** Resolves origin country ISO codes for a movie or series using TMDB. */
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

  try {
    const { bestMatch } = await searchTMDBMatchCandidates(item, searchType, 5000);
    if (!bestMatch) return [];

    if (searchType === 'tv' && Array.isArray(bestMatch.origin_country) && bestMatch.origin_country.length > 0) {
      return extractOriginCountries(bestMatch);
    }

    const detailsRes = await axios.get(`${BASE_URL}/${searchType}/${bestMatch.id}?api_key=${TMDB_API_KEY}`, {
      headers: getTMDBHeaders(),
      timeout: 5000,
    });
    return extractOriginCountries(detailsRes.data);
  } catch (error) {
    console.error('TMDB origin country resolution error:', error);
    return null;
  }
}

/** Fetches numbered TV season metadata from TMDB for a series ID (excluding specials). */
export async function fetchTMDBSeasons(tmdbId: number): Promise<Season[]> {
  if (!TMDB_API_KEY) {
    throw new Error('TMDB API key is not configured.');
  }
  if (!Number.isFinite(tmdbId)) {
    throw new Error('Invalid TMDB series ID.');
  }

  const response = await axios.get(`${BASE_URL}/tv/${tmdbId}?api_key=${TMDB_API_KEY}`, {
    headers: getTMDBHeaders(),
    timeout: 8000,
  });

  const rawSeasons: any[] = Array.isArray(response.data?.seasons) ? response.data.seasons : [];
  return rawSeasons
    .filter((season) => season && typeof season.season_number === 'number' && season.season_number > 0)
    .filter((season) => (season.episode_count ?? 0) > 0 || Boolean(season.air_date))
    .map((season) => ({
      id: createSeasonId(),
      seasonNumber: season.season_number,
      name: (typeof season.name === 'string' && season.name.trim()) || `Season ${season.season_number}`,
      status: 'not_started' as const,
      airDate: season.air_date || null,
      episodeCount: typeof season.episode_count === 'number' ? season.episode_count : null,
      posterPath: season.poster_path ? `https://image.tmdb.org/t/p/w200${season.poster_path}` : null,
      providerId: season.id ?? season.season_number,
      provider: 'tmdb' as const,
    }));
}

/**
 * Searches TMDB TV shows to associate a missing provider ID.
 * Auto-resolves only on exact poster match or unique title+year match; otherwise returns candidates.
 */
export async function findTMDBSeriesMatch(item: {
  name: string;
  type: Category;
  releaseYear?: string | null;
  imageUrl?: string | null;
}): Promise<{ matchedId: number | null; candidates: SearchResult[] }> {
  const { rawResults } = await searchTMDBMatchCandidates(item, 'tv', 8000);
  const candidates = rawResults.slice(0, 5).map((entry) => mapToSearchResult(entry, item.type));

  if (rawResults.length === 0) {
    return { matchedId: null, candidates: [] };
  }

  const posterPath = extractPosterPath(item.imageUrl);
  if (posterPath) {
    const posterMatch = rawResults.find((entry) => entry.poster_path === posterPath);
    if (posterMatch) {
      return { matchedId: Number(posterMatch.id), candidates };
    }
  }

  const targetYear = item.releaseYear?.trim();
  const normalizedQuery = cleanQuery(item.name).toLowerCase();
  if (targetYear) {
    const exactMatches = rawResults.filter((entry) => {
      const title = String(entry.name || entry.title || '').trim().toLowerCase();
      return extractEntryYear(entry) === targetYear && title === normalizedQuery;
    });
    if (exactMatches.length === 1) {
      return { matchedId: Number(exactMatches[0].id), candidates };
    }
  }

  return { matchedId: null, candidates };
}

