import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextSeasonNumber,
  getSeasonProgress,
  isSeasonTrackingActive,
  mergeRefreshedSeasons,
  normalizeSeasons,
  serializeSeasonsForFirestore,
  supportsSeasonTracking,
  validateSeasonEntry,
} from '../lib/seasonUtils';
import { Season } from '../lib/types';

describe('Season tracking utilities', () => {
  it('limits season tracking to series and anime and respects legacy records', () => {
    assert.equal(supportsSeasonTracking('series'), true);
    assert.equal(supportsSeasonTracking('anime'), true);
    assert.equal(supportsSeasonTracking('movie'), false);
    assert.equal(supportsSeasonTracking('books'), false);

    assert.equal(isSeasonTrackingActive({ type: 'movie', seasonTrackingEnabled: true }), false);
    assert.equal(isSeasonTrackingActive({ type: 'series', seasonTrackingEnabled: false, seasons: [] }), false);
    assert.equal(
      isSeasonTrackingActive({
        type: 'series',
        seasons: [{ id: 's1', seasonNumber: 1, name: 'Season 1', status: 'watched' }],
      }),
      true
    );
  });

  it('migrates legacy boolean-only season records and computes independent progress', () => {
    const normalized = normalizeSeasons([
      { id: 'b', seasonNumber: 2, watched: false },
      { id: 'a', seasonNumber: 1, watched: true },
      { id: 'c', seasonNumber: 3, name: 'Specials', status: 'skipped' },
      { id: 'd', seasonNumber: 4, status: 'watching' },
    ]);

    assert.equal(normalized[0].status, 'watched');
    assert.equal(normalized[0].name, 'Season 1');
    assert.equal(normalized[1].status, 'not_started');

    const progress = getSeasonProgress({
      type: 'series',
      seasonTrackingEnabled: true,
      seasons: normalized,
    });

    assert.deepEqual(progress, {
      watchedCount: 1,
      watchingCount: 1,
      skippedCount: 1,
      notStartedCount: 1,
      totalCount: 4,
      watchedPercentage: 25,
      watchingPercentage: 25,
    });
  });

  it('validates duplicate season numbers unless distinguished by custom names', () => {
    const existing: Season[] = [
      { id: 's1', seasonNumber: 1, name: 'Season 1', status: 'watched' },
    ];

    assert.ok(validateSeasonEntry(existing, { seasonNumber: -1 }) !== null);
    assert.ok(validateSeasonEntry(existing, { seasonNumber: 1, name: '' }) !== null);
    assert.ok(validateSeasonEntry(existing, { seasonNumber: 1, name: 'Season 1' }) !== null);
    assert.equal(validateSeasonEntry(existing, { seasonNumber: 1, name: 'Part 2' }), null);
    assert.equal(validateSeasonEntry(existing, { seasonNumber: 1, name: 'Season 1' }, 's1'), null);
    assert.equal(getNextSeasonNumber(existing), 2);
  });

  it('merges refreshed seasons while preserving statuses, manual entries, and dropped provider records', () => {
    const existing: Season[] = [
      {
        id: 'ex-1',
        seasonNumber: 1,
        name: 'Season 1',
        status: 'watched',
        providerId: 10,
        provider: 'tmdb',
      },
      {
        id: 'ex-manual',
        seasonNumber: 2,
        name: 'OVA',
        status: 'skipped',
        provider: 'manual',
      },
      {
        id: 'ex-dropped',
        seasonNumber: 3,
        name: 'Removed By Provider',
        status: 'watching',
        providerId: 99,
        provider: 'tmdb',
      },
    ];

    const fetched: Season[] = [
      {
        id: 'f-1',
        seasonNumber: 1,
        name: 'Season 1: Updated Title',
        status: 'not_started',
        episodeCount: 8,
        providerId: 10,
        provider: 'tmdb',
      },
      {
        id: 'f-2',
        seasonNumber: 4,
        name: 'Season 4',
        status: 'not_started',
        providerId: 20,
        provider: 'tmdb',
      },
      // Duplicate fetched entry with same providerId should be deduplicated
      {
        id: 'f-2-dup',
        seasonNumber: 4,
        name: 'Season 4 Duplicate',
        status: 'not_started',
        providerId: 20,
        provider: 'tmdb',
      },
    ];

    const result = mergeRefreshedSeasons(existing, fetched);
    assert.equal(result.addedCount, 1);
    assert.equal(result.updatedCount, 1);
    assert.equal(result.missingFromProviderCount, 1);
    assert.equal(result.merged.length, 4);

    const s1 = result.merged.find((s) => s.id === 'ex-1');
    assert.equal(s1?.status, 'watched');
    assert.equal(s1?.name, 'Season 1: Updated Title');
    assert.equal(s1?.episodeCount, 8);

    const manual = result.merged.find((s) => s.id === 'ex-manual');
    assert.equal(manual?.status, 'skipped');

    const added = result.merged.find((s) => s.providerId === 20);
    assert.equal(added?.status, 'not_started');

    const serialized = serializeSeasonsForFirestore(result.merged);
    assert.equal(serialized.every((s) => !Object.values(s).includes(undefined)), true);
  });
});
