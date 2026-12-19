import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';

process.env.NEXT_PUBLIC_TMDB_API_KEY ??= 'test-tmdb-key';

describe('Metadata enrichment and overwrite protection', () => {
  const originalGet = axios.get;

  afterEach(() => {
    axios.get = originalGet;
  });

  it('aborts OMDb enrichment cleanly and returns null when signaled', async () => {
    const { fetchOMDbEnrichmentPatch } = await import('../lib/metadataClient');
    let called = false;
    axios.get = (async () => {
      called = true;
      return { data: { metadata: null } };
    }) as unknown as typeof axios.get;

    const controller = new AbortController();
    controller.abort();

    const patch = await fetchOMDbEnrichmentPatch({
      title: 'Inception',
      type: 'movie',
      imdbId: 'tt1375666',
      signal: controller.signal,
    });

    assert.equal(patch, null);
    assert.equal(called, false);
  });

  it('builds OMDb patch without overwriting existing valid fields', async () => {
    const { fetchOMDbEnrichmentPatch } = await import('../lib/metadataClient');
    axios.get = (async () => ({
      data: {
        metadata: {
          title: 'Inception',
          year: '2010',
          poster: 'https://omdb.poster/new.jpg',
          overview: 'Dream heist',
          writer: 'Christopher Nolan',
          director: 'OMDb Director',
          leadActor: 'OMDb Actor',
          imdbId: 'tt1375666',
          imdbRating: 8.8,
        },
      },
    })) as unknown as typeof axios.get;

    const patch = await fetchOMDbEnrichmentPatch({
      title: 'Inception',
      type: 'movie',
      imdbId: 'tt1375666',
      existing: {
        imageUrl: 'https://tmdb.poster/existing.jpg',
        releaseYear: '2010',
        director: 'Christopher Nolan',
        leadActor: '',
        imdb_id: 'tt1375666',
        imdb_rating: null,
      },
    });

    assert.deepEqual(patch, {
      leadActor: 'OMDb Actor',
      imdb_rating: 8.8,
    });
  });

  it('handles P-Drama writer preference and OMDb failure safely in combined fetch', async () => {
    const { fetchEnrichedMediaMetadata, fetchPrimaryTMDBMetadata } = await import(
      '../lib/metadataClient'
    );
    axios.get = (async (url: string) => {
      if (url.includes('/api/omdb')) {
        throw new Error('OMDb unavailable');
      }
      return {
        data: {
          poster_path: '/humsafar.jpg',
          first_air_date: '2011-09-24',
          vote_average: 8.5,
          origin_country: ['PK'],
          external_ids: { imdb_id: 'tt2121011' },
          credits: {
            crew: [
              { job: 'Director', name: 'Sarmad Sultan Khoosat' },
              { job: 'Writer', name: 'Farhat Ishtiaq' },
            ],
            cast: [{ name: 'Fawad Khan' }],
          },
        },
      };
    }) as unknown as typeof axios.get;

    const primary = await fetchPrimaryTMDBMetadata({
      tmdbId: '42109',
      type: 'series',
    });

    assert.equal(primary.writer, 'Farhat Ishtiaq');
    assert.equal(primary.director, null);
    assert.equal(primary.imdb_rating, null);

    const enriched = await fetchEnrichedMediaMetadata({
      tmdbId: '42109',
      title: 'Humsafar',
      type: 'series',
    });
    // Combined fetch stays resilient when OMDb fails
    assert.equal(enriched.writer, 'Farhat Ishtiaq');
    assert.equal(enriched.leadActor, 'Fawad Khan');
    assert.equal(enriched.imdb_rating, null);
  });
});
