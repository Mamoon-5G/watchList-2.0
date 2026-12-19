import { Category, CustomCountryFilter, CustomFiltersMap, WatchlistItem } from './types';

export const RESOLVED_CLASSIFICATION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const NEGATIVE_CLASSIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export interface ClassificationCacheEntry {
  status: 'resolved' | 'empty';
  tags: string[];
  checkedAt: number;
}

function normalizeTagList(raw: unknown[]): string[] {
  return raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

/**
 * Parses a classification cache record (supporting both structured TTL entries and legacy arrays),
 * returning null for malformed or expired entries so stale/invalid entries are refreshed safely.
 */
export function parseClassificationCacheEntry(
  raw: unknown,
  now = Date.now()
): ClassificationCacheEntry | null {
  if (Array.isArray(raw)) {
    const tags = normalizeTagList(raw);
    return tags.length > 0 ? { status: 'resolved', tags, checkedAt: now } : null;
  }

  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<ClassificationCacheEntry>;
  if (candidate.status !== 'resolved' && candidate.status !== 'empty') return null;
  if (!Array.isArray(candidate.tags)) return null;
  if (typeof candidate.checkedAt !== 'number' || !Number.isFinite(candidate.checkedAt)) return null;

  const tags = normalizeTagList(candidate.tags);
  if (candidate.status === 'resolved' && tags.length === 0) return null;

  const ttl =
    candidate.status === 'resolved' ? RESOLVED_CLASSIFICATION_TTL_MS : NEGATIVE_CLASSIFICATION_TTL_MS;
  if (now - candidate.checkedAt >= ttl || now < candidate.checkedAt - 60_000) {
    return null;
  }

  return {
    status: candidate.status,
    tags: candidate.status === 'empty' ? [] : tags,
    checkedAt: candidate.checkedAt,
  };
}

export function createClassificationCacheEntry(
  tags: string[],
  now = Date.now()
): ClassificationCacheEntry {
  const cleanTags = normalizeTagList(tags);
  return cleanTags.length > 0
    ? { status: 'resolved', tags: cleanTags, checkedAt: now }
    : { status: 'empty', tags: [], checkedAt: now };
}

/**
 * Builds a deduplication key prioritizing provider ID + content type, then normalized
 * title + content type + release year so distinct remakes/adaptations stay visible.
 */
export function getWatchlistItemDedupeKey(
  item: Pick<WatchlistItem, 'name' | 'type' | 'releaseYear' | 'tmdbId' | 'anilistId' | 'imdb_id'>
): string {
  const category = (item.type as string) === 'comics' ? 'books' : item.type;

  if (typeof item.tmdbId === 'number' && Number.isFinite(item.tmdbId) && item.tmdbId > 0) {
    return `tmdb:${category}:${item.tmdbId}`;
  }
  if (typeof item.anilistId === 'string' && item.anilistId.trim()) {
    return `anilist:${category}:${item.anilistId.trim()}`;
  }
  if (typeof item.imdb_id === 'string' && item.imdb_id.trim()) {
    return `imdb:${category}:${item.imdb_id.trim().toLowerCase()}`;
  }

  const normalizedName = item.name.toLowerCase().trim().replace(/\s+/g, ' ');
  const year = typeof item.releaseYear === 'string' && item.releaseYear.trim()
    ? item.releaseYear.trim()
    : 'noyear';
  return `title:${category}:${normalizedName}:${year}`;
}

export type MovieRegionFilter = 'all' | 'international' | 'indian' | 'korean';
export type SeriesRegionFilter = 'all' | 'international' | 'indian' | 'k-drama' | 'p-drama';
export type BooksFilter = 'all' | 'novels' | 'comics';
export type SecondaryFilter = MovieRegionFilter | SeriesRegionFilter | BooksFilter | `custom_${string}`;

export interface SecondaryFilterOption {
  id: SecondaryFilter;
  label: string;
}

export interface CountryFilterChoice {
  code: string;
  countryName: string;
  suggestedLabel: string;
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

export const EXCLUDED_FROM_INTERNATIONAL: Record<'movie' | 'series', ReadonlySet<string>> = {
  movie: new Set(['IN', 'KR']),
  series: new Set(['IN', 'KR', 'PK']),
};

const SUGGESTED_COUNTRY_LABELS: Record<string, string> = {
  TR: 'Turkish',
  CN: 'Chinese',
  TW: 'Taiwanese',
  HK: 'Hong Kong',
  JP: 'Japanese',
  GB: 'British',
  US: 'American',
  ES: 'Spanish',
  FR: 'French',
  DE: 'German',
  IT: 'Italian',
  PT: 'Portuguese',
  RU: 'Russian',
  TH: 'Thai',
  PH: 'Filipino',
  ID: 'Indonesian',
  MY: 'Malaysian',
  VN: 'Vietnamese',
  IR: 'Iranian',
  EG: 'Egyptian',
  SA: 'Saudi',
  AE: 'Emirati',
  LB: 'Lebanese',
  SY: 'Syrian',
  BR: 'Brazilian',
  MX: 'Mexican',
  AR: 'Argentinian',
  CO: 'Colombian',
  CA: 'Canadian',
  AU: 'Australian',
  NZ: 'New Zealand',
  IE: 'Irish',
  NL: 'Dutch',
  BE: 'Belgian',
  SE: 'Swedish',
  NO: 'Norwegian',
  DK: 'Danish',
  FI: 'Finnish',
  PL: 'Polish',
  GR: 'Greek',
  IL: 'Israeli',
  ZA: 'South African',
  NG: 'Nigerian',
  BD: 'Bangladeshi',
  NP: 'Nepali',
  LK: 'Sri Lankan',
  IN: 'Indian',
  KR: 'Korean',
  PK: 'Pakistani',
};

const POPULAR_REGION_CODES = [
  'TR', 'CN', 'JP', 'GB', 'ES', 'FR', 'DE', 'IT', 'TH', 'TW', 'HK', 'US',
  'CA', 'AU', 'RU', 'BR', 'MX', 'IR', 'EG', 'PH', 'ID', 'SE', 'DK', 'NO',
  'NL', 'PL', 'SA', 'AE', 'AR', 'CO', 'BD', 'IE', 'NZ', 'PT', 'BE', 'GR',
  'FI', 'NG', 'ZA', 'VN', 'MY', 'SY', 'LB', 'IL', 'LK', 'NP',
];

const ISO_ALPHA2_CODES: string[] = [
  'AD','AE','AF','AG','AI','AL','AM','AO','AQ','AR','AS','AT','AU','AW','AX','AZ',
  'BA','BB','BD','BE','BF','BG','BH','BI','BJ','BL','BM','BN','BO','BQ','BR','BS','BT','BV','BW','BY','BZ',
  'CA','CC','CD','CF','CG','CH','CI','CK','CL','CM','CN','CO','CR','CU','CV','CW','CX','CY','CZ',
  'DE','DJ','DK','DM','DO','DZ','EC','EE','EG','EH','ER','ES','ET','FI','FJ','FK','FM','FO','FR',
  'GA','GB','GD','GE','GF','GG','GH','GI','GL','GM','GN','GP','GQ','GR','GS','GT','GU','GW','GY',
  'HK','HM','HN','HR','HT','HU','ID','IE','IL','IM','IN','IO','IQ','IR','IS','IT','JE','JM','JO','JP',
  'KE','KG','KH','KI','KM','KN','KP','KR','KW','KY','KZ','LA','LB','LC','LI','LK','LR','LS','LT','LU','LV','LY',
  'MA','MC','MD','ME','MF','MG','MH','MK','ML','MM','MN','MO','MP','MQ','MR','MS','MT','MU','MV','MW','MX','MY','MZ',
  'NA','NC','NE','NF','NG','NI','NL','NO','NP','NR','NU','NZ','OM',
  'PA','PE','PF','PG','PH','PK','PL','PM','PN','PR','PS','PT','PW','PY','QA','RE','RO','RS','RU','RW',
  'SA','SB','SC','SD','SE','SG','SH','SI','SJ','SK','SL','SM','SN','SO','SR','SS','ST','SV','SX','SY','SZ',
  'TC','TD','TF','TG','TH','TJ','TK','TL','TM','TN','TO','TR','TT','TV','TW','TZ',
  'UA','UG','UM','US','UY','UZ','VA','VC','VE','VG','VI','VN','VU','WF','WS','YE','YT','ZA','ZM','ZW',
];

let cachedCountryChoices: CountryFilterChoice[] | null = null;

/**
 * Returns country filter options with friendly names and demonyms (Turkish, Chinese, etc.),
 * prioritizing common cinema/drama regions first while supporting all ISO 3166-1 countries.
 */
export function getAvailableCountryChoices(
  category: 'movie' | 'series',
  existingCustom: ReadonlyArray<CustomCountryFilter> = []
): CountryFilterChoice[] {
  if (!cachedCountryChoices) {
    const regionDisplay =
      typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
        ? new Intl.DisplayNames(['en'], { type: 'region' })
        : null;

    const popularRank = new Map<string, number>();
    POPULAR_REGION_CODES.forEach((code, idx) => popularRank.set(code, idx));

    cachedCountryChoices = ISO_ALPHA2_CODES.map((code) => {
      const countryName = regionDisplay?.of(code) || SUGGESTED_COUNTRY_LABELS[code] || code;
      const suggestedLabel = SUGGESTED_COUNTRY_LABELS[code] || countryName;
      return { code, countryName, suggestedLabel };
    }).sort((a, b) => {
      const rankA = popularRank.get(a.code) ?? Number.MAX_SAFE_INTEGER;
      const rankB = popularRank.get(b.code) ?? Number.MAX_SAFE_INTEGER;
      if (rankA !== rankB) return rankA - rankB;
      return a.countryName.localeCompare(b.countryName);
    });
  }

  const fixedExcluded = EXCLUDED_FROM_INTERNATIONAL[category];
  const addedCodes = new Set(existingCustom.map((c) => c.countryCode.toUpperCase()));
  return cachedCountryChoices.filter(
    (choice) => !fixedExcluded.has(choice.code) && !addedCodes.has(choice.code)
  );
}

/**
 * Returns true when the given primary tab supports secondary filtering.
 */
export function hasSecondaryFilters(tab: Category | 'all'): tab is 'movie' | 'series' | 'books' {
  return tab === 'movie' || tab === 'series' || tab === 'books';
}

/**
 * Checks whether an item matches the active secondary filter using resolved
 * ISO country codes (movies/series), user-added country filters, or book format tags.
 * Any custom country added by the user is automatically promoted out of "International".
 */
export function matchesSecondaryFilter(
  itemType: Category,
  classificationTags: string[] | null | undefined,
  filter: SecondaryFilter,
  customFilters: ReadonlyArray<CustomCountryFilter> = []
): boolean {
  if (filter === 'all') return true;
  const typeStr = itemType as string;
  if (typeStr !== 'movie' && typeStr !== 'series' && typeStr !== 'books' && typeStr !== 'comics') {
    return true;
  }
  if (!classificationTags || classificationTags.length === 0) return false;

  const codes = classificationTags.map((code) => code.trim().toUpperCase()).filter(Boolean);
  if (codes.length === 0) return false;

  if (filter.startsWith('custom_')) {
    const target = customFilters.find((c) => c.id === filter);
    return target ? codes.includes(target.countryCode.toUpperCase()) : false;
  }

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
      const excluded = new Set(EXCLUDED_FROM_INTERNATIONAL[itemType]);
      for (const custom of customFilters) {
        excluded.add(custom.countryCode.toUpperCase());
      }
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
 * Returns the display label for a fixed or custom secondary filter under a primary tab.
 */
export function getSecondaryFilterLabel(
  tab: Category | 'all',
  filter: SecondaryFilter,
  customFilters: ReadonlyArray<CustomCountryFilter> = []
): string {
  if (!hasSecondaryFilters(tab)) return 'All';
  const fixedMatch = SECONDARY_FILTER_OPTIONS[tab]?.find((opt) => opt.id === filter);
  if (fixedMatch) return fixedMatch.label;
  return customFilters.find((c) => c.id === filter)?.label ?? 'All';
}

function sanitizeCustomList(raw: unknown): CustomCountryFilter[] {
  if (!Array.isArray(raw)) return [];
  const seenCodes = new Set<string>();
  const out: CustomCountryFilter[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const code = typeof record.countryCode === 'string'
      ? record.countryCode.trim().toUpperCase()
      : '';
    const label = typeof record.label === 'string' ? record.label.trim() : '';
    if (!/^[A-Z]{2}$/.test(code) || !label || seenCodes.has(code)) continue;
    seenCodes.add(code);
    out.push({
      id: typeof record.id === 'string' && record.id.trim()
        ? record.id.trim()
        : `custom_${code.toLowerCase()}`,
      label,
      countryCode: code,
    });
  }

  return out;
}

export function sanitizeCustomFilters(raw: unknown): CustomFiltersMap {
  if (!raw || typeof raw !== 'object') return {};
  const record = raw as Record<string, unknown>;
  return {
    movie: sanitizeCustomList(record.movie),
    series: sanitizeCustomList(record.series),
  };
}

