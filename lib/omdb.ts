import axios from 'axios';

const OMDB_BASE_URL = 'https://www.omdbapi.com/';

export interface OMDbMetadata {
  title: string | null;
  year: string | null;
  poster: string | null;
  overview: string | null;
  writer: string | null;
  director: string | null;
  leadActor: string | null;
  imdbId: string | null;
  imdbRating: number | null;
}

/**
 * Resolves the server-side OMDb API key, preferring OMDB_API_KEY over
 * NEXT_PUBLIC_OMDB_API_KEY, and extracting the apikey query parameter if
 * a full OMDb example URL was configured in the environment.
 */
export function resolveOMDbApiKey(): string | null {
  const raw = (process.env.OMDB_API_KEY || process.env.NEXT_PUBLIC_OMDB_API_KEY || '').trim();
  if (!raw) return null;
  const urlMatch = raw.match(/[?&]apikey=([^&\s]+)/i);
  return urlMatch ? urlMatch[1].trim() : raw;
}

function normalizeOMDbText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toUpperCase() === 'N/A') return null;
  return trimmed;
}

function parseOMDbRating(value: unknown): number | null {
  const text = normalizeOMDbText(value);
  if (!text) return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 10) return null;
  return Math.round(parsed * 10) / 10;
}

function extractFirstPerson(value: unknown): string | null {
  const text = normalizeOMDbText(value);
  if (!text) return null;
  const first = text.split(',')[0]?.replace(/\s*\([^)]*\)/g, '').trim();
  return first || null;
}

function extractOMDbStartYear(value: unknown): string | null {
  const text = normalizeOMDbText(value);
  if (!text) return null;
  const match = text.match(/^(\d{4})/);
  return match ? match[1] : null;
}

function normalizeTitleForComparison(title: string): string {
  return title
    .toLowerCase()
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Fetches metadata from OMDb server-side.
 * Prefers exact IMDb ID lookups; when falling back to title/year search,
 * validates the returned title, media type, and year to prevent false matches.
 */
export async function fetchOMDbMetadata(params: {
  imdbId?: string | null;
  title?: string | null;
  year?: string | null;
  type: 'movie' | 'series';
}): Promise<OMDbMetadata | null> {
  const apiKey = resolveOMDbApiKey();
  if (!apiKey) {
    throw new Error('OMDb API key is not configured.');
  }

  const imdbId = params.imdbId?.trim();
  const title = params.title?.trim();
  const year = params.year?.trim();

  if (!imdbId && !title) {
    return null;
  }

  const queryParams = new URLSearchParams({ apikey: apiKey });
  if (imdbId) {
    queryParams.set('i', imdbId);
  } else if (title) {
    queryParams.set('t', title);
    queryParams.set('type', params.type);
    if (year && /^\d{4}$/.test(year)) {
      queryParams.set('y', year);
    }
  }

  const response = await axios.get(`${OMDB_BASE_URL}?${queryParams.toString()}`, {
    timeout: 6000,
    validateStatus: (status) => status < 500,
  });

  if (response.status === 401 || response.status === 429) {
    throw new Error(`OMDb API rejected request with status ${response.status}`);
  }

  const data = response.data;
  if (!data || data.Response === 'False') {
    const errMsg = typeof data?.Error === 'string' ? data.Error : '';
    if (/invalid api key|limit reached/i.test(errMsg)) {
      throw new Error(`OMDb API error: ${errMsg}`);
    }
    return null;
  }

  // Validate title/year/type match when not matched by exact IMDb ID
  if (!imdbId && title) {
    const returnedType = String(data.Type || '').toLowerCase();
    if (returnedType && returnedType !== params.type) {
      return null;
    }

    const expectedNorm = normalizeTitleForComparison(title);
    const returnedNorm = normalizeTitleForComparison(String(data.Title || ''));
    if (expectedNorm && returnedNorm && expectedNorm !== returnedNorm) {
      return null;
    }

    const returnedYear = extractOMDbStartYear(data.Year);
    if (year && /^\d{4}$/.test(year) && returnedYear) {
      if (Math.abs(Number(year) - Number(returnedYear)) > 1) {
        return null;
      }
    }
  }

  return {
    title: normalizeOMDbText(data.Title),
    year: extractOMDbStartYear(data.Year),
    poster: normalizeOMDbText(data.Poster),
    overview: normalizeOMDbText(data.Plot),
    writer: extractFirstPerson(data.Writer),
    director: extractFirstPerson(data.Director),
    leadActor: extractFirstPerson(data.Actors),
    imdbId: normalizeOMDbText(data.imdbID),
    imdbRating: parseOMDbRating(data.imdbRating),
  };
}
