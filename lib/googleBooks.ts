import axios from 'axios';
import { SearchResult } from './types';

const GOOGLE_BOOKS_API_URL = 'https://www.googleapis.com/books/v1/volumes';

export interface GoogleBooksImageLinks {
  thumbnail?: string;
  smallThumbnail?: string;
}

export interface GoogleBooksVolumeInfo {
  title?: string;
  subtitle?: string;
  authors?: string[];
  publishedDate?: string;
  publisher?: string;
  description?: string;
  printType?: string;
  industryIdentifiers?: Array<{ type?: string; identifier?: string }>;
  imageLinks?: GoogleBooksImageLinks;
}

export interface GoogleBooksVolume {
  id?: string;
  volumeInfo?: GoogleBooksVolumeInfo;
}

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'by',
  'and',
  'in',
  'on',
  'for',
  'to',
  'e',
  'ka',
  'ke',
  'ki',
  'kay',
  'ul',
  'al',
]);

const EDITION_DESCRIPTOR_TOKENS = new Set([
  'urdu',
  'hindi',
  'marathi',
  'english',
  'tamil',
  'novel',
  'edition',
]);

const STUDY_GUIDE_TITLE_RE =
  /(?:^|\b)(?:summary of|complete summary|book analysis|study guide|conversation starters|supersummary|sparknotes|monarch notes|gradesaver|classicnotes|book kit|competitive examination guide)(?:\b|$)|^summary\s*:|^paperback\s*-|\ba critique\b|\bcollection set\b/i;

const SUMMARY_MILL_RE =
  /(?:bright\s*summaries|brightsummaries|speed\s*read|quick\s*read|booknation|quill\s*quill|wooden\s*publishers|supersummary)/i;

const AI_SLOP_SUBTITLE_RE =
  /\b(a journey from darkness to light|a spiritual awakening through|a tale of hidden truths|that transforms lives in the most)\b/i;

const CATALOG_ORG_AUTHOR_RE = /\b(corporation|learning corporation|mocktime publication)\b/i;
const PIRATE_CAPS_AUTHOR_RE = /\b[A-Z]{4,}\.\s+[A-Z]/;

/**
 * Resolves the server-side Google Books API key from the environment.
 * Supports both GOOGLE_BOOK_API (local config) and GOOGLE_BOOKS_API_KEY.
 */
export function resolveGoogleBooksApiKey(): string | null {
  const raw = (process.env.GOOGLE_BOOK_API || process.env.GOOGLE_BOOKS_API_KEY || '').trim();
  return raw || null;
}

function normalizeScriptText(input: string): string {
  return input
    .normalize('NFKD')
    // Strip Latin combining accents and Arabic/Urdu harakat, while preserving Indic vowel signs.
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]+/g, '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ىي]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ةهھ]/g, 'ہ');
}

const SCRIPT_CHAR_TO_LATIN: Record<string, string> = {
  // Arabic / Urdu script
  'ا': 'a', 'ب': 'b', 'پ': 'p', 'ت': 't', 'ٹ': 't', 'ث': 's', 'ج': 'j', 'چ': 'ch',
  'ح': 'h', 'خ': 'k', 'د': 'd', 'ڈ': 'd', 'ذ': 'z', 'ر': 'r', 'ڑ': 'r', 'ز': 'z',
  'ژ': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'z', 'ط': 't', 'ظ': 'z', 'ع': 'a',
  'غ': 'g', 'ف': 'f', 'ق': 'k', 'ک': 'k', 'گ': 'g', 'ل': 'l', 'م': 'm', 'ن': 'n',
  'ں': 'n', 'و': 'u', 'ہ': 'h', 'ی': 'i', 'ے': 'e',
  // Devanagari script (explicit vowels + consonants)
  'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ए': 'e', 'ऐ': 'e',
  'ओ': 'o', 'औ': 'o', 'क': 'k', 'ख': 'k', 'ग': 'g', 'घ': 'g', 'च': 'ch', 'छ': 'ch',
  'ज': 'j', 'झ': 'j', 'ट': 't', 'ठ': 't', 'ड': 'd', 'ढ': 'd', 'ण': 'n', 'त': 't',
  'थ': 't', 'द': 'd', 'ध': 'd', 'न': 'n', 'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'b',
  'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 's', 'ष': 's', 'स': 's',
  'ह': 'h', 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'e',
  'ो': 'o', 'ौ': 'o', 'ृ': 'ri', 'ं': 'n', 'ः': 'h', '्': '', 'ळ': 'l',
};

function toPhoneticLatin(input: string): string {
  const norm = normalizeScriptText(input);
  let out = '';
  for (const ch of norm) {
    out += SCRIPT_CHAR_TO_LATIN[ch] ?? ch;
  }
  return out
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\baa+/g, 'a')
    .replace(/ee+/g, 'i')
    .replace(/oo+/g, 'u')
    .replace(/ai/g, 'e')
    .replace(/ay/g, 'e')
    .replace(/ey/g, 'e')
    .replace(/au/g, 'o')
    .replace(/ou/g, 'o')
    .replace(/ph/g, 'f')
    .replace(/kh/g, 'k')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/th/g, 't')
    .replace(/gh/g, 'g')
    .replace(/sh/g, 's')
    .replace(/(.)\1+/g, '$1')
    .trim();
}

function foldToken(token: string): string {
  return toPhoneticLatin(token)
    .replace(/\s+/g, '')
    .replace(/[ah]+$/, '');
}

function extractTokens(input: string): string[] {
  const matches = normalizeScriptText(input).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  return matches.filter(Boolean);
}

function getQueryMeaningfulTokens(query: string): string[] {
  const raw = extractTokens(query);
  const filtered = raw.filter((tok) => !STOPWORDS.has(tok) && tok.length > 0);
  return filtered.length > 0 ? filtered : raw;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[b.length];
}

function tokensMatch(qTok: string, cTok: string): boolean {
  if (qTok === cTok) return true;
  if (qTok === '1984' && cTok === 'nineteen') return true;

  const qFold = foldToken(qTok);
  const cFold = foldToken(cTok);
  if (!qFold || !cFold) return false;
  if (qFold === cFold) return true;

  // Cross-script skeleton match or minor Latin transliteration drift (e.g. nimra vs nemra)
  if (qFold.length >= 4 && cFold.length >= 4 && levenshtein(qFold, cFold) <= 1) {
    return true;
  }
  return false;
}

function countMatchedTokens(queryTokens: string[], candidateTokens: string[]): number {
  let matched = 0;
  for (const qTok of queryTokens) {
    if (candidateTokens.some((cTok) => tokensMatch(qTok, cTok))) {
      matched++;
    }
  }
  return matched;
}

function stripTitleEditions(title: string): string {
  return title
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isMisleadingGoogleBook(info: GoogleBooksVolumeInfo): boolean {
  if (!info.title?.trim() || info.printType === 'MAGAZINE') return true;

  const title = info.title.trim();
  const subtitle = (info.subtitle || '').trim();
  const fullTitle = `${title} ${subtitle}`.trim();
  const authors = Array.isArray(info.authors) ? info.authors : [];
  const publisher = (info.publisher || '').trim();
  const combinedText = `${fullTitle} ${authors.join(' ')} ${publisher}`;

  if (STUDY_GUIDE_TITLE_RE.test(fullTitle) || SUMMARY_MILL_RE.test(combinedText)) {
    return true;
  }

  // Catalog glitch where a publisher/company is recorded as the author, or doubled author word
  if (authors.some((a) => CATALOG_ORG_AUTHOR_RE.test(a) || /\b([a-z]{4,})\s+\1\b/i.test(a))) {
    return true;
  }

  // Specific pirate/SEO spam signals without rejecting genuine self-published books
  const isUnverifiedOrIndiePub = !publisher || /independently published/i.test(publisher);
  if (authors.some((a) => PIRATE_CAPS_AUTHOR_RE.test(a)) && (isUnverifiedOrIndiePub || !info.description)) {
    return true;
  }

  if (isUnverifiedOrIndiePub && subtitle) {
    const commaCount = subtitle.split(',').length - 1;
    if (commaCount >= 4 || AI_SLOP_SUBTITLE_RE.test(subtitle)) {
      return true;
    }
  }

  return false;
}

function extractReleaseYear(publishedDate?: string): string | undefined {
  if (!publishedDate) return undefined;
  const match = publishedDate.match(/\b(\d{4})\b/);
  return match ? match[1] : undefined;
}

function extractValidIsbns(
  identifiers?: Array<{ type?: string; identifier?: string }>
): string[] {
  if (!Array.isArray(identifiers)) return [];
  return identifiers
    .map((entry) => (entry.identifier || '').replace(/[-\s]/g, '').trim())
    .filter((id) => /^(?:\d{9}[\dXx]|\d{13})$/.test(id))
    .map((id) => id.toUpperCase());
}

function normalizeImageUrl(imageLinks?: GoogleBooksImageLinks): string | null {
  const rawUrl = imageLinks?.thumbnail || imageLinks?.smallThumbnail;
  if (!rawUrl) return null;
  return rawUrl.replace(/^http:\/\//i, 'https://');
}

function buildDedupeKey(title: string, author?: string | null): string {
  const coreTitle = foldToken(stripTitleEditions(title).replace(/\s+/g, '')) || normalizeScriptText(title);
  const authorParts = extractTokens(author || '');
  const lastAuthor = authorParts.length > 0 ? foldToken(authorParts[authorParts.length - 1]) : '';
  return `${coreTitle}::${lastAuthor}`;
}

interface ScoredCandidate {
  result: SearchResult;
  score: number;
  dedupeKey: string;
}

/**
 * Filters, conservatively matches, ranks, deduplicates, and normalizes Google Books volumes.
 */
export function filterAndNormalizeGoogleBooksResults(
  rawItems: GoogleBooksVolume[],
  query: string,
  maxResults = 5
): SearchResult[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || !query.trim()) {
    return [];
  }

  const queryTokens = getQueryMeaningfulTokens(query);
  if (queryTokens.length === 0) return [];

  const candidates: ScoredCandidate[] = [];

  for (const item of rawItems) {
    const volumeId = item?.id?.trim();
    const info = item?.volumeInfo;
    if (!volumeId || !info || isMisleadingGoogleBook(info)) continue;

    const rawTitle = info.title!.trim();
    const authors = Array.isArray(info.authors) ? info.authors.filter(Boolean) : [];
    const primaryAuthor = authors[0]?.trim() || null;

    const cleanedTitleTokens = extractTokens(stripTitleEditions(rawTitle)).filter(
      (t) => !STOPWORDS.has(t)
    );
    const fullTitleTokens = extractTokens(rawTitle).filter((t) => !STOPWORDS.has(t));
    const authorTokens = extractTokens(authors.join(' ')).filter((t) => !STOPWORDS.has(t));

    const titleMatches = countMatchedTokens(queryTokens, fullTitleTokens);
    if (titleMatches === 0) continue;

    // Special case: "1984" matches "Nineteen Eighty-Four" cleanly across numeric boundary
    const is1984Classic =
      queryTokens.includes('1984') &&
      fullTitleTokens.includes('nineteen') &&
      fullTitleTokens.includes('eighty');

    const unionTokens = [...fullTitleTokens, ...authorTokens];
    const totalMatched = countMatchedTokens(queryTokens, unionTokens);

    // Conservative query coverage gates:
    // - Short (1-2 token) queries: every meaningful token must match (rejects partial noise like "Salat in Secret").
    // - Multi-word (3+ token) queries: require majority coverage so author+title queries reject wrong books
    //   that happen to match one common surname or stray word.
    const requiredMatches =
      queryTokens.length <= 2 ? queryTokens.length : Math.ceil(queryTokens.length * 0.6);
    if (totalMatched < requiredMatches && !is1984Classic) continue;

    // Reject single-word query collisions buried inside much longer unrelated book titles
    // (e.g., "Godaan Setan Dalam Ibadah" on query "Godaan").
    const meaningfulTitleLen = Math.max(cleanedTitleTokens.length, 1);
    const isMultiScriptTitle =
      rawTitle.includes('/') && titleMatches >= Math.min(queryTokens.length, meaningfulTitleLen);
    if (
      queryTokens.length === 1 &&
      meaningfulTitleLen >= 3 &&
      !is1984Classic &&
      !isMultiScriptTitle
    ) {
      continue;
    }

    const imageUrl = normalizeImageUrl(info.imageLinks);
    const releaseYear = extractReleaseYear(info.publishedDate);
    const hasIsbn = extractValidIsbns(info.industryIdentifiers).length > 0;
    const exactTitleScore =
      cleanedTitleTokens.length > 0 &&
      cleanedTitleTokens.every((t) => queryTokens.some((q) => tokensMatch(q, t)))
        ? 40
        : 0;
    const authorMatchCount = countMatchedTokens(queryTokens, authorTokens);
    const hasParenLangTag = /\((?:tamil|hindi|urdu|marathi|spanish|french|german)\)/i.test(rawTitle);

    const score =
      totalMatched * 30 +
      titleMatches * 20 +
      authorMatchCount * 15 +
      exactTitleScore +
      (imageUrl ? 12 : 0) +
      (primaryAuthor ? 8 : 0) +
      (info.publisher ? 5 : 0) +
      (hasIsbn ? 8 : 0) +
      (info.description ? 3 : 0) -
      (hasParenLangTag ? 8 : 0) -
      meaningfulTitleLen;

    candidates.push({
      result: {
        id: volumeId,
        title: rawTitle,
        releaseYear,
        imageUrl,
        source: 'Google Books',
        type: 'books',
        author: primaryAuthor,
        rating: null,
      },
      score,
      dedupeKey: buildDedupeKey(rawTitle, primaryAuthor),
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  const deduped: SearchResult[] = [];
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();

  for (const candidate of candidates) {
    if (seenIds.has(candidate.result.id) || seenKeys.has(candidate.dedupeKey)) {
      continue;
    }
    seenIds.add(candidate.result.id);
    seenKeys.add(candidate.dedupeKey);
    deduped.push(candidate.result);
    if (deduped.length >= maxResults) break;
  }

  return deduped;
}

export interface GoogleBooksSearchResponse {
  results: SearchResult[];
  isbnsById: Record<string, string[]>;
}

/**
 * Queries Google Books server-side with printType=books and returns cleaned SearchResults
 * paired with valid normalized ISBNs indexed by volume ID for conservative cross-provider merging.
 */
export async function searchGoogleBooksDetailed(
  query: string,
  options?: { signal?: AbortSignal; maxResults?: number }
): Promise<GoogleBooksSearchResponse> {
  const apiKey = resolveGoogleBooksApiKey();
  if (!apiKey) {
    throw new Error('Google Books API key is not configured.');
  }

  const trimmed = query.trim();
  if (!trimmed || options?.signal?.aborted) return { results: [], isbnsById: {} };

  const response = await axios.get<{ items?: GoogleBooksVolume[] }>(GOOGLE_BOOKS_API_URL, {
    params: {
      q: trimmed,
      printType: 'books',
      maxResults: 10,
      key: apiKey,
    },
    timeout: 6000,
    signal: options?.signal,
  });

  const items = Array.isArray(response.data?.items) ? response.data.items : [];
  const results = filterAndNormalizeGoogleBooksResults(items, trimmed, options?.maxResults ?? 5);
  const isbnsById: Record<string, string[]> = {};
  const keptIds = new Set(results.map((r) => r.id));

  for (const item of items) {
    const volumeId = item?.id?.trim();
    if (!volumeId || !keptIds.has(volumeId)) continue;
    const isbns = extractValidIsbns(item.volumeInfo?.industryIdentifiers);
    if (isbns.length > 0) {
      isbnsById[volumeId] = isbns;
    }
  }

  return { results, isbnsById };
}

function titlesConservativelyMatch(olTitle: string, gbTitle: string): boolean {
  const olTokens = extractTokens(stripTitleEditions(olTitle)).filter((t) => !STOPWORDS.has(t));
  if (olTokens.length === 0) return false;

  // Compare against full title as well as slash-separated bilingual segments (e.g. "Godaan / गोदान").
  const gbVariants = gbTitle.includes('/')
    ? [gbTitle, ...gbTitle.split('/').map((part) => part.trim()).filter(Boolean)]
    : [gbTitle];

  for (const variant of gbVariants) {
    const gbTokens = extractTokens(stripTitleEditions(variant)).filter((t) => !STOPWORDS.has(t));
    if (gbTokens.length === 0) continue;

    const is1984Pair =
      (olTokens.length === 1 &&
        olTokens[0] === '1984' &&
        gbTokens.includes('nineteen') &&
        gbTokens.includes('eighty')) ||
      (gbTokens.length === 1 &&
        gbTokens[0] === '1984' &&
        olTokens.includes('nineteen') &&
        olTokens.includes('eighty'));
    if (is1984Pair) return true;

    const olCovered = countMatchedTokens(olTokens, gbTokens);
    if (olCovered !== olTokens.length) continue;

    // Every Google Books title token must either match the Open Library title or be a benign language/format label.
    const unmatchedGb = gbTokens.filter(
      (gTok) => !olTokens.some((oTok) => tokensMatch(oTok, gTok)) && !EDITION_DESCRIPTOR_TOKENS.has(gTok)
    );
    if (unmatchedGb.length === 0) {
      return true;
    }
  }

  return false;
}

function consonantSkeleton(token: string): string {
  return toPhoneticLatin(token).replace(/[aeiouyh\s]/g, '');
}

function givenTokensMatchAcrossScripts(aTok: string, bTok: string): boolean {
  if (tokensMatch(aTok, bTok)) return true;
  const bothAscii = /^[a-z]+$/.test(aTok) && /^[a-z]+$/.test(bTok);
  if (bothAscii) return false;

  const skelA = consonantSkeleton(aTok);
  const skelB = consonantSkeleton(bTok);
  return skelA.length >= 2 && skelB.length >= 2 && skelA === skelB;
}

function authorsConservativelyMatch(olAuthor?: string | null, gbAuthor?: string | null): boolean {
  if (!olAuthor?.trim() || !gbAuthor?.trim()) return false;
  const olTokens = extractTokens(olAuthor).filter((t) => !STOPWORDS.has(t));
  const gbTokens = extractTokens(gbAuthor).filter((t) => !STOPWORDS.has(t));
  if (olTokens.length === 0 || gbTokens.length === 0) return false;

  const olLast = olTokens[olTokens.length - 1];
  const gbLast = gbTokens[gbTokens.length - 1];
  const surnameMatches =
    gbTokens.some((tok) => tokensMatch(olLast, tok)) ||
    olTokens.some((tok) => tokensMatch(gbLast, tok));
  if (!surnameMatches) return false;

  // Verify leading author tokens when both sides include full given names (supports cross-script
  // transliterations like "Umera Ahmed" <-> "عمیرہ احمد" while separating "Umera Ahmed" vs "نمرہ احمد").
  const olFirstFull = olTokens.slice(0, -1).filter((t) => toPhoneticLatin(t).length >= 3);
  const gbFirstFull = gbTokens.slice(0, -1).filter((t) => toPhoneticLatin(t).length >= 3);
  if (olFirstFull.length > 0 && gbFirstFull.length > 0) {
    return olFirstFull.some((o) => gbTokens.some((g) => givenTokensMatchAcrossScripts(o, g)));
  }

  return true;
}

function shareValidIsbn(olIsbns?: string[], gbIsbns?: string[]): boolean {
  if (!olIsbns?.length || !gbIsbns?.length) return false;
  const gbSet = new Set(
    gbIsbns.map((s) => s.replace(/[-\s]/g, '').trim().toUpperCase()).filter(Boolean)
  );
  return olIsbns.some((raw) => {
    const clean = raw.replace(/[-\s]/g, '').trim().toUpperCase();
    return Boolean(clean && gbSet.has(clean));
  });
}

function titlesShareAnyCoreToken(aTitle: string, bTitle: string): boolean {
  const aTokens = extractTokens(stripTitleEditions(aTitle)).filter((t) => !STOPWORDS.has(t));
  const bTokens = extractTokens(stripTitleEditions(bTitle)).filter((t) => !STOPWORDS.has(t));
  return aTokens.length > 0 && bTokens.length > 0 && countMatchedTokens(aTokens, bTokens) > 0;
}

function isConfidentBookMatch(
  olItem: SearchResult,
  gbItem: SearchResult,
  olIsbns?: string[],
  gbIsbns?: string[]
): boolean {
  if (!olItem.title?.trim() || !gbItem.title?.trim()) return false;

  // Tight title + author match across Unicode scripts and transliterations
  if (
    titlesConservativelyMatch(olItem.title, gbItem.title) &&
    authorsConservativelyMatch(olItem.author, gbItem.author)
  ) {
    return true;
  }

  // Exact ISBN intersection when available, guarded by non-conflicting title/author evidence
  // so corrupt catalog ISBNs never merge unrelated books.
  if (shareValidIsbn(olIsbns, gbIsbns)) {
    const titleCompatible =
      titlesConservativelyMatch(olItem.title, gbItem.title) ||
      titlesShareAnyCoreToken(olItem.title, gbItem.title);
    const authorCompatible =
      !olItem.author?.trim() ||
      !gbItem.author?.trim() ||
      authorsConservativelyMatch(olItem.author, gbItem.author);
    return titleCompatible && authorCompatible;
  }

  return false;
}

function enrichCanonicalResult(canonical: SearchResult, match: SearchResult): SearchResult {
  return {
    ...canonical,
    imageUrl: canonical.imageUrl?.trim() ? canonical.imageUrl : match.imageUrl ?? null,
    author: canonical.author?.trim() ? canonical.author : match.author ?? canonical.author,
    releaseYear: canonical.releaseYear?.trim()
      ? canonical.releaseYear
      : match.releaseYear ?? canonical.releaseYear,
    rating: canonical.rating ?? match.rating ?? null,
  };
}

/**
 * Deduplicates Open Library Works returned for the same search query when two entries
 * confidently represent the same book (e.g. Romanized vs Urdu-script author/casing split).
 * Preserves the earlier Open Library result's ID/source/order and fills missing cover/metadata.
 */
export function deduplicateOpenLibraryResults(
  olResults: SearchResult[],
  olIsbnsById: Record<string, string[]> = {}
): { results: SearchResult[]; isbnsById: Record<string, string[]> } {
  const deduped: SearchResult[] = [];
  const mergedIsbns: Record<string, string[]> = {};

  for (const candidate of olResults) {
    const candIsbns = olIsbnsById[candidate.id] || [];
    const matchIdx = deduped.findIndex((canonical) =>
      isConfidentBookMatch(canonical, candidate, mergedIsbns[canonical.id], candIsbns)
    );

    if (matchIdx === -1) {
      deduped.push({ ...candidate });
      if (candIsbns.length > 0) {
        mergedIsbns[candidate.id] = [...candIsbns];
      }
    } else {
      const canonical = deduped[matchIdx];
      deduped[matchIdx] = enrichCanonicalResult(canonical, candidate);
      if (candIsbns.length > 0) {
        mergedIsbns[canonical.id] = Array.from(
          new Set([...(mergedIsbns[canonical.id] || []), ...candIsbns])
        );
      }
    }
  }

  return { results: deduped, isbnsById: mergedIsbns };
}

/**
 * Combines Open Library (canonical) and Google Books results:
 * 1. Keeps Open Library results first in their original order, filling only missing fields
 *    (imageUrl, author, releaseYear) from confident Google Books matches without overwriting
 *    Open Library IDs, source attribution, or valid existing metadata.
 * 2. Appends remaining non-duplicate Google Books results afterward with their own source/ID.
 */
export function mergeBookSearchResults(
  olResults: SearchResult[],
  gbResults: SearchResult[],
  isbnContext?: {
    olIsbnsById?: Record<string, string[]>;
    gbIsbnsById?: Record<string, string[]>;
  }
): SearchResult[] {
  const consumedGbIds = new Set<string>();
  const mergedOl: SearchResult[] = olResults.map((olItem) => {
    let enriched: SearchResult = { ...olItem };
    const olIsbns = isbnContext?.olIsbnsById?.[olItem.id];

    for (const gbItem of gbResults) {
      const gbIsbns = isbnContext?.gbIsbnsById?.[gbItem.id];
      if (!isConfidentBookMatch(enriched, gbItem, olIsbns, gbIsbns)) {
        continue;
      }

      consumedGbIds.add(gbItem.id);
      enriched = enrichCanonicalResult(enriched, gbItem);
    }

    return enriched;
  });

  const additionalGb = gbResults.filter((gbItem) => !consumedGbIds.has(gbItem.id));
  return [...mergedOl, ...additionalGb];
}
