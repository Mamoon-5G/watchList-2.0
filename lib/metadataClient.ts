import axios from 'axios';
import { Category, WatchlistItem } from './types';
import { getTMDBDetails } from './tmdb';

export type WatchlistMetadataPatch = Partial<
  Pick<
    WatchlistItem,
    'imageUrl' | 'releaseYear' | 'director' | 'writer' | 'leadActor' | 'imdb_id' | 'imdb_rating'
  >
>;

export interface EnrichedItemMetadata {
  imageUrl: string | null;
  director: string | null;
  writer: string | null;
  leadActor: string | null;
  releaseYear: string | null;
  tmdb_rating: number | null;
  imdb_rating: number | null;
  imdb_id: string | null;
  originCountries: string[];
}

interface OMDbApiResponse {
  metadata?: {
    title: string | null;
    year: string | null;
    poster: string | null;
    overview: string | null;
    writer: string | null;
    director: string | null;
    leadActor: string | null;
    imdbId: string | null;
    imdbRating: number | null;
  } | null;
}

async function fetchOMDbViaServerRoute(params: {
  imdbId?: string | null;
  title?: string | null;
  year?: string | null;
  type: 'movie' | 'series';
  signal?: AbortSignal;
}) {
  if (params.signal?.aborted) return null;
  try {
    const query = new URLSearchParams({ type: params.type });
    if (params.imdbId) query.set('imdbId', params.imdbId);
    if (params.title) query.set('title', params.title);
    if (params.year) query.set('year', params.year);

    const res = await axios.get<OMDbApiResponse>(`/api/omdb?${query.toString()}`, {
      timeout: 7000,
      signal: params.signal,
    });
    return res.data?.metadata ?? null;
  } catch {
    // OMDb fallback is non-blocking; return null if unavailable, timed out, or cancelled
    return null;
  }
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Fetches fast primary metadata from TMDB without waiting for OMDb.
 */
export async function fetchPrimaryTMDBMetadata(params: {
  tmdbId?: string | null;
  releaseYear?: string | null;
  type: Category;
  fallbackRating?: number | null;
  signal?: AbortSignal;
}): Promise<EnrichedItemMetadata> {
  const details = params.tmdbId
    ? await getTMDBDetails(params.tmdbId, params.type, { signal: params.signal })
    : { imageUrl: null };

  const originCountries = details.originCountries ?? [];
  const isPDrama = params.type === 'series' && originCountries.includes('PK');
  const tmdbRating = details.tmdbRating ?? params.fallbackRating ?? null;

  return {
    imageUrl: details.imageUrl ?? null,
    director: isPDrama && details.writer ? null : (details.director ?? null),
    writer: isPDrama ? (details.writer ?? null) : null,
    leadActor: details.leadActor ?? null,
    releaseYear: details.releaseYear || params.releaseYear || null,
    tmdb_rating: tmdbRating,
    imdb_rating: null,
    imdb_id: details.imdbId ?? null,
    originCountries,
  };
}

/**
 * Fetches supplementary OMDb metadata in the background and returns only fields
 * that fill missing values or add IMDb rating/ID without overwriting valid existing values.
 */
export async function fetchOMDbEnrichmentPatch(params: {
  title: string;
  type: 'movie' | 'series';
  imdbId?: string | null;
  releaseYear?: string | null;
  isPDrama?: boolean;
  existing?: {
    imageUrl?: string | null;
    releaseYear?: string | null;
    director?: string | null;
    writer?: string | null;
    leadActor?: string | null;
    imdb_id?: string | null;
    imdb_rating?: number | null;
  };
  signal?: AbortSignal;
}): Promise<WatchlistMetadataPatch | null> {
  const omdb = await fetchOMDbViaServerRoute({
    imdbId: params.imdbId,
    title: params.imdbId ? null : params.title,
    year: params.imdbId ? null : params.releaseYear,
    type: params.type,
    signal: params.signal,
  });

  if (!omdb || params.signal?.aborted) return null;

  const existing = params.existing ?? {};
  const patch: WatchlistMetadataPatch = {};

  if (!hasText(existing.imageUrl) && hasText(omdb.poster)) patch.imageUrl = omdb.poster;
  if (!hasText(existing.releaseYear) && hasText(omdb.year)) patch.releaseYear = omdb.year;
  if (!hasText(existing.imdb_id) && hasText(omdb.imdbId)) patch.imdb_id = omdb.imdbId;
  if (!hasText(existing.leadActor) && hasText(omdb.leadActor)) patch.leadActor = omdb.leadActor;

  if (params.isPDrama && !hasText(existing.writer) && hasText(omdb.writer)) {
    patch.writer = omdb.writer;
  }

  const hasWriterAfterPatch = hasText(existing.writer) || hasText(patch.writer);
  if ((!params.isPDrama || !hasWriterAfterPatch) && !hasText(existing.director) && hasText(omdb.director)) {
    patch.director = omdb.director;
  }

  if (omdb.imdbRating != null && existing.imdb_rating == null) {
    patch.imdb_rating = omdb.imdbRating;
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * Combined TMDB primary + OMDb fallback metadata fetch (used when full enrichment is awaited together).
 */
export async function fetchEnrichedMediaMetadata(params: {
  tmdbId?: string | null;
  title: string;
  releaseYear?: string | null;
  type: Category;
  fallbackRating?: number | null;
}): Promise<EnrichedItemMetadata> {
  const primary = await fetchPrimaryTMDBMetadata(params);
  if (params.type !== 'movie' && params.type !== 'series') {
    return primary;
  }

  const isPDrama = params.type === 'series' && primary.originCountries.includes('PK');
  const omdbPatch = await fetchOMDbEnrichmentPatch({
    title: params.title,
    type: params.type,
    imdbId: primary.imdb_id,
    releaseYear: primary.releaseYear,
    isPDrama,
    existing: primary,
  });

  if (!omdbPatch) return primary;

  return {
    ...primary,
    ...omdbPatch,
    director:
      isPDrama && (hasText(omdbPatch.writer) || hasText(primary.writer))
        ? null
        : (omdbPatch.director ?? primary.director),
  };
}
