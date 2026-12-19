import { SearchResult, Category, Season } from './types';
import { createSeasonId } from './seasonUtils';
import axios from 'axios';

const TMDB_API_KEY = process.env.NEXT_PUBLIC_TMDB_API_KEY;
const BASE_URL = 'https://api.themoviedb.org/3';

export interface TMDBEntry {
  id?: number | string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  poster_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  origin_country?: string[];
  production_countries?: Array<{ iso_3166_1?: string }>;
  imdb_id?: string | null;
  external_ids?: { imdb_id?: string | null };
  credits?: {
    crew?: Array<{ job?: string; department?: string; name?: string }>;
    cast?: Array<{ name?: string }>;
  };
  created_by?: Array<{ name?: string }>;
  seasons?: Array<{
    id?: number | string;
    season_number?: number;
    name?: string;
    air_date?: string | null;
    episode_count?: number;
    poster_path?: string | null;
  }>;
}

function getTMDBHeaders() {
  return {
    accept: 'application/json',
    Authorization: `Bearer ${TMDB_API_KEY}`,
  };
}

export function isRequestCanceled(error: unknown): boolean {
  const errObj =
    typeof error === 'object' && error !== null
      ? (error as { name?: unknown; code?: unknown })
      : null;
  return (
    axios.isCancel(error) ||
    errObj?.name === 'AbortError' ||
    errObj?.code === 'ERR_CANCELED'
  );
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

function normalizeTitleForMatch(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingArticle(normalizedTitle: string): string {
  return normalizedTitle.replace(/^(?:the|a|an)\s+/, '').trim();
}

function getCandidateNormalizedTitles(entry: TMDBEntry): string[] {
  const raw = [entry?.title, entry?.name, entry?.original_title, entry?.original_name]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map(normalizeTitleForMatch)
    .filter(Boolean);
  return Array.from(new Set(raw));
}

function extractPosterPath(imageUrl?: string | null): string | null {
  return imageUrl?.match(/image\.tmdb\.org\/t\/p\/[^/]+(\/[^?#]+)/i)?.[1] ?? null;
}

function extractEntryYear(entry: TMDBEntry): string {
  return String(entry?.release_date || entry?.first_air_date || '').split('-')[0];
}

function mapToSearchResult(entry: TMDBEntry, type: Category): SearchResult {
  return {
    id: String(entry.id),
    title: entry.title || entry.name || 'Untitled',
    releaseYear: extractEntryYear(entry),
    imageUrl: entry.poster_path ? `https://image.tmdb.org/t/p/w200${entry.poster_path}` : null,
    source: 'TMDB',
    type,
    rating: entry.vote_average ? Math.round(entry.vote_average * 10) / 10 : null,
  };
}

function extractOriginCountries(data: TMDBEntry | null | undefined): string[] {
  const raw: string[] =
    Array.isArray(data?.origin_country) && data.origin_country.length > 0
      ? data.origin_country
      : Array.isArray(data?.production_countries)
        ? data.production_countries.map((country) => country?.iso_3166_1).filter((c): c is string => Boolean(c))
        : [];

  return Array.from(new Set(raw.map((code) => String(code).trim().toUpperCase()).filter(Boolean)));
}

export async function searchTMDBOptions(
  query: string,
  type: Category,
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<SearchResult[]> {
  if (!TMDB_API_KEY || !query || options?.signal?.aborted) return [];

  try {
    const searchType = type === 'movie' ? 'movie' : 'tv';
    const cleanedQuery = cleanQuery(query);
    const response = await axios.get<{ results?: TMDBEntry[] }>(
      `${BASE_URL}/search/${searchType}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(cleanedQuery)}&include_adult=false&language=en-US&page=1`,
      {
        headers: getTMDBHeaders(),
        timeout: options?.timeoutMs ?? 6000,
        signal: options?.signal,
      }
    );

    const results = response.data?.results || [];
    return results.slice(0, 5).map((entry) => mapToSearchResult(entry, type));
  } catch (error) {
    if (!isRequestCanceled(error)) {
      console.error('TMDB search error:', error);
    }
    return [];
  }
}

/** Extracts primary writer credit from TMDB crew (prioritizing specific screenplay/story roles over generic Writing roles). */
export function extractWriterFromTMDBData(data: TMDBEntry | null | undefined): string | undefined {
  const crew = Array.isArray(data?.credits?.crew) ? data.credits.crew : [];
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
  type: Category,
  options?: { signal?: AbortSignal }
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
  if (!TMDB_API_KEY || !id || type === 'books' || options?.signal?.aborted) return { imageUrl: null };

  try {
    const searchType = type === 'movie' ? 'movie' : 'tv';
    const response = await axios.get<TMDBEntry>(
      `${BASE_URL}/${searchType}/${id}?api_key=${TMDB_API_KEY}&append_to_response=credits,external_ids`,
      { headers: getTMDBHeaders(), timeout: 8000, signal: options?.signal }
    );

    const data = response.data;
    const tmdbRating = data.vote_average ? Math.round(data.vote_average * 10) / 10 : null;
    const imdbId =
      (typeof data.external_ids?.imdb_id === 'string' && data.external_ids.imdb_id.trim()) ||
      (typeof data.imdb_id === 'string' && data.imdb_id.trim()) ||
      null;

    const crew = data.credits?.crew || [];
    const cast = data.credits?.cast || [];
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
    if (!isRequestCanceled(error)) {
      console.error('TMDB details error:', error);
    }
    return { imageUrl: null };
  }
}

/**
 * Conservatively picks a matching TMDB entry from search results without blindly
 * falling back to results[0]. Returns null if the match is ambiguous or year-mismatched.
 */
export function selectConservativeTMDBMatch(
  rawResults: TMDBEntry[],
  item: { name: string; releaseYear?: string | null; imageUrl?: string | null }
): TMDBEntry | null {
  if (!Array.isArray(rawResults) || rawResults.length === 0) return null;

  // 1. Highest confidence: exact stored TMDB poster path match
  const posterPath = extractPosterPath(item.imageUrl);
  if (posterPath) {
    const posterMatch = rawResults.find((entry) => entry?.poster_path === posterPath);
    if (posterMatch) return posterMatch;
  }

  const normalizedTargets = Array.from(
    new Set(
      [item.name, cleanQuery(item.name)]
        .map(normalizeTitleForMatch)
        .filter(Boolean)
    )
  );
  if (normalizedTargets.length === 0) return null;

  const targetArticles = normalizedTargets.map(stripLeadingArticle).filter(Boolean);
  const targetYear = item.releaseYear?.trim().match(/^\d{4}$/)?.[0] ?? null;

  const matchesExactTitle = (entry: TMDBEntry) => {
    const titles = getCandidateNormalizedTitles(entry);
    return titles.some((t) => normalizedTargets.includes(t));
  };

  const matchesArticleLenientTitle = (entry: TMDBEntry) => {
    const titles = getCandidateNormalizedTitles(entry).map(stripLeadingArticle);
    return titles.some((t) => targetArticles.includes(t));
  };

  if (targetYear) {
    const targetYearNum = Number(targetYear);
    const exactTitleExactYear = rawResults.filter(
      (entry) => matchesExactTitle(entry) && extractEntryYear(entry) === targetYear
    );
    if (exactTitleExactYear.length === 1) return exactTitleExactYear[0];
    if (exactTitleExactYear.length > 1) return null;

    // Allow ±1 year tolerance (e.g. regional release offset) only for unique exact-title matches
    const exactTitleNearYear = rawResults.filter((entry) => {
      if (!matchesExactTitle(entry)) return false;
      const entryYear = extractEntryYear(entry);
      return /^\d{4}$/.test(entryYear) && Math.abs(Number(entryYear) - targetYearNum) <= 1;
    });
    if (exactTitleNearYear.length === 1) return exactTitleNearYear[0];

    const lenientTitleExactYear = rawResults.filter(
      (entry) => matchesArticleLenientTitle(entry) && extractEntryYear(entry) === targetYear
    );
    if (lenientTitleExactYear.length === 1) return lenientTitleExactYear[0];

    return null;
  }

  // Without a release year, accept only an unambiguous single exact-title match
  const exactTitleMatches = rawResults.filter(matchesExactTitle);
  if (exactTitleMatches.length === 1) {
    return exactTitleMatches[0];
  }
  if (exactTitleMatches.length > 1) {
    return null;
  }

  const lenientTitleMatches = rawResults.filter(matchesArticleLenientTitle);
  if (lenientTitleMatches.length === 1) {
    return lenientTitleMatches[0];
  }

  return null;
}

async function searchTMDBMatchCandidates(
  item: {
    name: string;
    type: Category;
    releaseYear?: string | null;
    imageUrl?: string | null;
  },
  searchType: 'movie' | 'tv',
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<{ bestMatch: TMDBEntry | null; rawResults: TMDBEntry[] }> {
  if (!TMDB_API_KEY || !item.name.trim() || options?.signal?.aborted) {
    return { bestMatch: null, rawResults: [] };
  }

  const primaryQuery = cleanQuery(item.name);
  const fallbackQuery = primaryQuery
    .replace(/\b(?:rest|all|remaining|full)\s+seasons?\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const queries = fallbackQuery && fallbackQuery !== primaryQuery ? [primaryQuery, fallbackQuery] : [primaryQuery];

  let rawResults: TMDBEntry[] = [];

  for (const query of queries) {
    const response = await axios.get<{ results?: TMDBEntry[] }>(
      `${BASE_URL}/search/${searchType}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(query)}&include_adult=false&language=en-US&page=1`,
      { headers: getTMDBHeaders(), timeout: options?.timeoutMs ?? 6000, signal: options?.signal }
    );
    if (Array.isArray(response.data?.results) && response.data.results.length > 0) {
      rawResults = response.data.results;
      break;
    }
  }

  if (rawResults.length === 0) {
    return { bestMatch: null, rawResults: [] };
  }

  const bestMatch = selectConservativeTMDBMatch(rawResults, item);
  return { bestMatch, rawResults };
}

/** Matches an existing movie or series on TMDB conservatively without guessing uncertain hits. */
export async function findTMDBMatchId(
  item: {
    name: string;
    type: Category;
    releaseYear?: string | null;
    imageUrl?: string | null;
  },
  options?: { signal?: AbortSignal }
): Promise<number | null> {
  if (item.type !== 'movie' && item.type !== 'series') return null;
  try {
    const { bestMatch } = await searchTMDBMatchCandidates(
      item,
      item.type === 'movie' ? 'movie' : 'tv',
      { signal: options?.signal }
    );
    return bestMatch?.id ? Number(bestMatch.id) : null;
  } catch (error) {
    if (!isRequestCanceled(error)) {
      console.error('TMDB match lookup error:', error);
    }
    return null;
  }
}

/** Resolves origin country ISO codes for a movie or series using TMDB. */
export async function resolveTMDBOriginCountries(
  item: {
    name: string;
    type: Category;
    releaseYear?: string | null;
    imageUrl?: string | null;
    tmdbId?: number | null;
  },
  options?: { signal?: AbortSignal }
): Promise<string[] | null> {
  if (
    !TMDB_API_KEY ||
    (item.type !== 'movie' && item.type !== 'series') ||
    !item.name.trim() ||
    options?.signal?.aborted
  ) {
    return null;
  }

  const searchType = item.type === 'movie' ? 'movie' : 'tv';

  try {
    let targetId: number | null =
      typeof item.tmdbId === 'number' && Number.isFinite(item.tmdbId) && item.tmdbId > 0
        ? item.tmdbId
        : null;

    if (!targetId) {
      const { bestMatch } = await searchTMDBMatchCandidates(item, searchType, {
        timeoutMs: 5000,
        signal: options?.signal,
      });
      if (options?.signal?.aborted) return null;
      if (!bestMatch) return [];

      if (searchType === 'tv' && Array.isArray(bestMatch.origin_country) && bestMatch.origin_country.length > 0) {
        return extractOriginCountries(bestMatch);
      }

      targetId = Number(bestMatch.id);
      if (!Number.isFinite(targetId) || targetId <= 0) return [];
    }

    const detailsRes = await axios.get(`${BASE_URL}/${searchType}/${targetId}?api_key=${TMDB_API_KEY}`, {
      headers: getTMDBHeaders(),
      timeout: 5000,
      signal: options?.signal,
    });
    return extractOriginCountries(detailsRes.data);
  } catch (error) {
    if (!isRequestCanceled(error)) {
      console.error('TMDB origin country resolution error:', error);
    }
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

  const response = await axios.get<TMDBEntry>(`${BASE_URL}/tv/${tmdbId}?api_key=${TMDB_API_KEY}`, {
    headers: getTMDBHeaders(),
    timeout: 8000,
  });

  const rawSeasons = Array.isArray(response.data?.seasons) ? response.data.seasons : [];
  return rawSeasons
    .filter((season): season is NonNullable<TMDBEntry['seasons']>[number] & { season_number: number } =>
      Boolean(season && typeof season.season_number === 'number' && season.season_number > 0)
    )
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
  const { bestMatch, rawResults } = await searchTMDBMatchCandidates(item, 'tv', { timeoutMs: 8000 });
  const candidates = rawResults.slice(0, 5).map((entry) => mapToSearchResult(entry, item.type));
  return { matchedId: bestMatch?.id ? Number(bestMatch.id) : null, candidates };
}

