import { Category } from './types';

export type MovieRegionFilter = 'all' | 'international' | 'indian' | 'korean';
export type SeriesRegionFilter = 'all' | 'international' | 'indian' | 'k-drama' | 'p-drama';
export type BooksFilter = 'all' | 'novels' | 'comics';
export type SecondaryFilter = MovieRegionFilter | SeriesRegionFilter | BooksFilter;

export interface SecondaryFilterOption {
  id: SecondaryFilter;
  label: string;
}

export const SECONDARY_FILTER_OPTIONS: Partial<Record<Category, ReadonlyArray<SecondaryFilterOption>>> = {
  movie: [
    { id: 'all', label: 'All' },
    { id: 'international', label: 'International' },
    { id: 'indian', label: 'Indian' },
    { id: 'korean', label: 'Korean' },
  ],
  series: [
    { id: 'all', label: 'All' },
    { id: 'international', label: 'International' },
    { id: 'indian', label: 'Indian' },
    { id: 'k-drama', label: 'K-Drama' },
    { id: 'p-drama', label: 'P-Drama' },
  ],
  books: [
    { id: 'all', label: 'All' },
    { id: 'novels', label: 'Novels' },
    { id: 'comics', label: 'Comics' },
  ],
};

const EXCLUDED_FROM_INTERNATIONAL: Record<'movie' | 'series', ReadonlySet<string>> = {
  movie: new Set(['IN', 'KR']),
  series: new Set(['IN', 'KR', 'PK']),
};

/**
 * Returns true when the given primary tab supports secondary filtering.
 */
export function hasSecondaryFilters(tab: Category | 'all'): tab is 'movie' | 'series' | 'books' {
  return tab === 'movie' || tab === 'series' || tab === 'books';
}

/**
 * Checks whether an item matches the active secondary filter using resolved
 * ISO country codes (movies/series) or format tags ('NOVEL' | 'COMIC' for books).
 */
export function matchesSecondaryFilter(
  itemType: Category,
  classificationTags: string[] | null | undefined,
  filter: SecondaryFilter
): boolean {
  if (filter === 'all') return true;
  const typeStr = itemType as string;
  if (typeStr !== 'movie' && typeStr !== 'series' && typeStr !== 'books' && typeStr !== 'comics') {
    return true;
  }
  if (!classificationTags || classificationTags.length === 0) return false;

  const codes = classificationTags
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);

  if (codes.length === 0) return false;

  switch (filter) {
    case 'indian':
      return codes.includes('IN');
    case 'korean':
    case 'k-drama':
      return codes.includes('KR');
    case 'p-drama':
      return codes.includes('PK');
    case 'international': {
      if (itemType !== 'movie' && itemType !== 'series') return false;
      const excluded = EXCLUDED_FROM_INTERNATIONAL[itemType];
      return codes.some((code) => !excluded.has(code));
    }
    case 'novels':
      return codes.includes('NOVEL');
    case 'comics':
      return codes.includes('COMIC');
    default:
      return true;
  }
}

/**
 * Returns the display label for a given secondary filter under a primary tab.
 */
export function getSecondaryFilterLabel(tab: Category | 'all', filter: SecondaryFilter): string {
  if (!hasSecondaryFilters(tab)) return 'All';
  const options = SECONDARY_FILTER_OPTIONS[tab];
  return options?.find((opt) => opt.id === filter)?.label ?? 'All';
}

