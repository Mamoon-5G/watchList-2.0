export type Category = 'movie' | 'series' | 'anime' | 'books';

export type SeasonStatus =
  | 'not_started'
  | 'watching'
  | 'watched'
  | 'skipped';

export interface Season {
  id: string;
  seasonNumber: number;
  name: string;
  status: SeasonStatus;
  airDate?: string | null;
  episodeCount?: number | null;
  posterPath?: string | null;
  providerId?: string | number | null;
  provider?: 'tmdb' | 'anilist' | 'manual';
}

export interface WatchlistItem {
  id: string;
  name: string;
  type: Category;
  watched: boolean;
  createdAt: number;
  imageUrl?: string | null;
  director?: string | null;
  writer?: string | null;
  leadActor?: string | null;
  releaseYear?: string | null;
  author?: string | null;
  rating?: number | null;
  tmdb_rating?: number | null;
  imdb_rating?: number | null;
  imdb_id?: string | null;
  rating_source?: 'tmdb' | 'imdb' | 'anilist' | null;
  last_rating_sync_at?: number | null;
  seasonTrackingEnabled?: boolean;
  seasons?: Season[];
  tmdbId?: number | null;
  anilistId?: string | null;
}

export interface CustomCountryFilter {
  id: string;
  label: string;
  countryCode: string;
}

export interface CustomFiltersMap {
  movie?: CustomCountryFilter[];
  series?: CustomCountryFilter[];
}

export interface UserDoc {
  username: string;
  customFilters?: CustomFiltersMap;
}

export interface SearchResult {
  id: string; // API ID
  title: string;
  releaseYear?: string;
  imageUrl?: string | null;
  source: string;
  type: Category;
  author?: string | null;
  rating?: number | null;
}