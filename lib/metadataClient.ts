import axios from 'axios';
import { Category } from './types';
import { getTMDBDetails } from './tmdb';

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
}) {
  try {
    const query = new URLSearchParams({ type: params.type });
    if (params.imdbId) query.set('imdbId', params.imdbId);
    if (params.title) query.set('title', params.title);
    if (params.year) query.set('year', params.year);

    const res = await axios.get<OMDbApiResponse>(`/api/omdb?${query.toString()}`, {
      timeout: 7000,
    });
    return res.data?.metadata ?? null;
  } catch {
    // OMDb fallback is non-blocking; return null if unavailable or unconfigured
    return null;
  }
}

/**
 * Fetches metadata with TMDB as primary and server-side OMDb as fallback for
 * missing fields and IMDb ratings. Never overwrites TMDB fields or mixes ratings.
 */
export async function fetchEnrichedMediaMetadata(params: {
  tmdbId?: string | null;
  title: string;
  releaseYear?: string | null;
  type: Category;
  fallbackRating?: number | null;
}): Promise<EnrichedItemMetadata> {
  const isMovieOrSeries = params.type === 'movie' || params.type === 'series';
  const details = params.tmdbId
    ? await getTMDBDetails(params.tmdbId, params.type)
    : { imageUrl: null };

  const originCountries = details.originCountries ?? [];
  const isPDrama = params.type === 'series' && originCountries.includes('PK');

  let imageUrl = details.imageUrl ?? null;
  let releaseYear = details.releaseYear || params.releaseYear || null;
  let director = details.director ?? null;
  let writer = details.writer ?? null;
  let leadActor = details.leadActor ?? null;
  let imdbId = details.imdbId ?? null;
  const tmdbRating = details.tmdbRating ?? params.fallbackRating ?? null;
  let imdbRating: number | null = null;

  if (isMovieOrSeries) {
    const omdb = await fetchOMDbViaServerRoute({
      imdbId,
      title: imdbId ? null : params.title,
      year: imdbId ? null : releaseYear,
      type: params.type === 'series' ? 'series' : 'movie',
    });

    if (omdb) {
      if (!imageUrl && omdb.poster) imageUrl = omdb.poster;
      if (!releaseYear && omdb.year) releaseYear = omdb.year;
      if (!imdbId && omdb.imdbId) imdbId = omdb.imdbId;
      if (!leadActor && omdb.leadActor) leadActor = omdb.leadActor;
      if (isPDrama && !writer && omdb.writer) writer = omdb.writer;
      if (!isPDrama && !director && omdb.director) director = omdb.director;
      imdbRating = omdb.imdbRating ?? null;
    }
  }

  return {
    imageUrl,
    director: isPDrama ? null : director,
    writer: isPDrama ? writer : null,
    leadActor,
    releaseYear,
    tmdb_rating: tmdbRating,
    imdb_rating: imdbRating,
    imdb_id: imdbId,
    originCountries,
  };
}
