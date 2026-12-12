import { Category, CustomCountryFilter, CustomFiltersMap } from './types';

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
    const code = typeof (entry as any).countryCode === 'string'
      ? (entry as any).countryCode.trim().toUpperCase()
      : '';
    const label = typeof (entry as any).label === 'string' ? (entry as any).label.trim() : '';
    if (!/^[A-Z]{2}$/.test(code) || !label || seenCodes.has(code)) continue;
    seenCodes.add(code);
    out.push({
      id: typeof (entry as any).id === 'string' && (entry as any).id.trim()
        ? (entry as any).id.trim()
        : `custom_${code.toLowerCase()}`,
      label,
      countryCode: code,
    });
  }

  return out;
}

export function sanitizeCustomFilters(raw: unknown): CustomFiltersMap {
  if (!raw || typeof raw !== 'object') return {};
  return {
    movie: sanitizeCustomList((raw as any).movie),
    series: sanitizeCustomList((raw as any).series),
  };
}

