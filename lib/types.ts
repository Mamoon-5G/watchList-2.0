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
  leadActor?: string | null;
  releaseYear?: string | null;
  author?: string | null;
  rating?: number | null;
  seasonTrackingEnabled?: boolean;
  seasons?: Season[];
  tmdbId?: number | null;
  anilistId?: string | null;
}

export interface UserDoc {
  username: string;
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