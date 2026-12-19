import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NEGATIVE_CLASSIFICATION_TTL_MS,
  RESOLVED_CLASSIFICATION_TTL_MS,
  createClassificationCacheEntry,
  getAvailableCountryChoices,
  getSecondaryFilterLabel,
  getWatchlistItemDedupeKey,
  hasSecondaryFilters,
  matchesSecondaryFilter,
  parseClassificationCacheEntry,
  sanitizeCustomFilters,
} from '../lib/filters';

describe('Watchlist filtering and category classification', () => {
  it('identifies categories that support secondary filters', () => {
    assert.equal(hasSecondaryFilters('movie'), true);
    assert.equal(hasSecondaryFilters('series'), true);
    assert.equal(hasSecondaryFilters('books'), true);
    assert.equal(hasSecondaryFilters('anime'), false);
    assert.equal(hasSecondaryFilters('all'), false);
  });

  it('classifies fixed movie and series regions without overlapping International', () => {
    const customSeries = [{ id: 'custom_tr', label: 'Turkish', countryCode: 'TR' }];

    assert.equal(matchesSecondaryFilter('movie', ['US'], 'international'), true);
    assert.equal(matchesSecondaryFilter('movie', ['JP'], 'international'), true);
    assert.equal(matchesSecondaryFilter('movie', ['IN'], 'international'), false);
    assert.equal(matchesSecondaryFilter('movie', ['IN'], 'indian'), true);
    assert.equal(matchesSecondaryFilter('movie', ['KR'], 'korean'), true);

    assert.equal(matchesSecondaryFilter('series', ['PK'], 'p-drama'), true);
    assert.equal(matchesSecondaryFilter('series', ['PK'], 'international'), false);
    assert.equal(matchesSecondaryFilter('series', ['KR'], 'k-drama'), true);

    // Custom country filter removes that country from International automatically
    assert.equal(matchesSecondaryFilter('series', ['TR'], 'international', customSeries), false);
    assert.equal(matchesSecondaryFilter('series', ['TR'], 'custom_tr', customSeries), true);
    assert.equal(matchesSecondaryFilter('series', ['GB'], 'international', customSeries), true);
  });

  it('handles multi-country co-productions and book format filters accurately', () => {
    assert.equal(matchesSecondaryFilter('movie', ['IN', 'US'], 'indian'), true);
    assert.equal(matchesSecondaryFilter('movie', ['IN', 'US'], 'international'), true);

    assert.equal(matchesSecondaryFilter('books', ['NOVEL'], 'novels'), true);
    assert.equal(matchesSecondaryFilter('books', ['NOVEL'], 'comics'), false);
    assert.equal(matchesSecondaryFilter('books', ['COMIC'], 'comics'), true);
    assert.equal(matchesSecondaryFilter('books', [], 'comics'), false);
    assert.equal(matchesSecondaryFilter('books', undefined, 'all'), true);
  });

  it('resolves labels, available choices, and sanitizes custom filter configs', () => {
    const custom = sanitizeCustomFilters({
      movie: [
        { id: 'custom_tr', label: ' Turkish ', countryCode: 'tr' },
        { id: 'dup', label: 'Duplicate TR', countryCode: 'TR' },
        { id: 'bad', label: '', countryCode: 'GB' },
        { id: 'badcode', label: 'Invalid', countryCode: 'TUR' },
      ],
      series: 'invalid',
    });

    assert.deepEqual(custom.movie, [{ id: 'custom_tr', label: 'Turkish', countryCode: 'TR' }]);
    assert.deepEqual(custom.series, []);

    assert.equal(getSecondaryFilterLabel('movie', 'custom_tr', custom.movie), 'Turkish');
    assert.equal(getSecondaryFilterLabel('series', 'p-drama'), 'P-Drama');
    assert.equal(getSecondaryFilterLabel('anime', 'all'), 'All');

    const remainingChoices = getAvailableCountryChoices('movie', custom.movie);
    assert.equal(remainingChoices.some((c) => c.code === 'IN' || c.code === 'KR' || c.code === 'TR'), false);
    assert.equal(remainingChoices.some((c) => c.code === 'JP'), true);
  });
});

describe('Provider-aware deduplication', () => {
  it('prioritizes provider IDs + category over title matching', () => {
    assert.equal(
      getWatchlistItemDedupeKey({ name: 'Dune', type: 'movie', releaseYear: '2021', tmdbId: 438631 }),
      'tmdb:movie:438631'
    );
    assert.notEqual(
      getWatchlistItemDedupeKey({ name: 'Attack on Titan', type: 'anime', anilistId: '16498' }),
      getWatchlistItemDedupeKey({ name: 'Attack on Titan', type: 'anime', anilistId: '20958' })
    );
    assert.equal(
      getWatchlistItemDedupeKey({ name: 'Sherlock', type: 'series', imdb_id: ' TT1475582 ' }),
      'imdb:series:tt1475582'
    );
  });

  it('keeps distinct remakes visible when provider IDs are missing', () => {
    const dune1984 = getWatchlistItemDedupeKey({ name: 'Dune', type: 'movie', releaseYear: '1984' });
    const dune2021 = getWatchlistItemDedupeKey({ name: 'Dune', type: 'movie', releaseYear: '2021' });
    const duneNoYear = getWatchlistItemDedupeKey({ name: 'Dune', type: 'movie' });

    assert.notEqual(dune1984, dune2021);
    assert.notEqual(dune2021, duneNoYear);
    assert.equal(
      getWatchlistItemDedupeKey({ name: '  The   Matrix ', type: 'movie', releaseYear: '1999' }),
      getWatchlistItemDedupeKey({ name: 'the matrix', type: 'movie', releaseYear: '1999' })
    );
  });
});

describe('Classification cache TTLs and states', () => {
  const now = 1_750_000_000_000;

  it('stores and validates resolved and empty negative entries separately', () => {
    const resolved = createClassificationCacheEntry(['PK'], now);
    assert.deepEqual(resolved, { status: 'resolved', tags: ['PK'], checkedAt: now });
    assert.deepEqual(parseClassificationCacheEntry(resolved, now + RESOLVED_CLASSIFICATION_TTL_MS - 1), resolved);
    assert.equal(parseClassificationCacheEntry(resolved, now + RESOLVED_CLASSIFICATION_TTL_MS), null);

    const negative = createClassificationCacheEntry([], now);
    assert.deepEqual(negative, { status: 'empty', tags: [], checkedAt: now });
    assert.deepEqual(parseClassificationCacheEntry(negative, now + NEGATIVE_CLASSIFICATION_TTL_MS - 1), negative);
    assert.equal(parseClassificationCacheEntry(negative, now + NEGATIVE_CLASSIFICATION_TTL_MS), null);
  });

  it('handles legacy array cache and rejects malformed records safely', () => {
    assert.deepEqual(parseClassificationCacheEntry(['IN', ' '], now), {
      status: 'resolved',
      tags: ['IN'],
      checkedAt: now,
    });
    assert.equal(parseClassificationCacheEntry([], now), null);
    assert.equal(parseClassificationCacheEntry(null, now), null);
    assert.equal(parseClassificationCacheEntry({ status: 'resolved', tags: [], checkedAt: now }, now), null);
    assert.equal(parseClassificationCacheEntry({ status: 'unknown', tags: ['US'], checkedAt: now }, now), null);
    assert.equal(parseClassificationCacheEntry({ status: 'resolved', tags: ['US'], checkedAt: NaN }, now), null);
    assert.equal(parseClassificationCacheEntry({ status: 'resolved', tags: ['US'], checkedAt: now + 120_000 }, now), null);
  });
});
