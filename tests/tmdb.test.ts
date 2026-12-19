import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {
  cleanQuery,
  extractWriterFromTMDBData,
  resolveTMDBOriginCountries,
  selectConservativeTMDBMatch,
} from '../lib/tmdb';
import { resolveBookFormatTags } from '../lib/books';

describe('Conservative TMDB matching', () => {
  it('distinguishes same-title remakes using releaseYear and poster path', () => {
    const candidates = [
      { id: 841, title: 'Dune', release_date: '1984-12-14', poster_path: '/dune1984.jpg' },
      { id: 438631, title: 'Dune', release_date: '2021-09-15', poster_path: '/dune2021.jpg' },
    ];

    assert.equal(selectConservativeTMDBMatch(candidates, { name: 'Dune', releaseYear: '1984' })?.id, 841);
    assert.equal(selectConservativeTMDBMatch(candidates, { name: 'Dune', releaseYear: '2021' })?.id, 438631);
    // Ambiguous when release year is absent and multiple exact matches exist
    assert.equal(selectConservativeTMDBMatch(candidates, { name: 'Dune' }), null);
    // Exact poster path resolves ambiguity even without releaseYear
    assert.equal(
      selectConservativeTMDBMatch(candidates, {
        name: 'Dune',
        imageUrl: 'https://image.tmdb.org/t/p/w500/dune2021.jpg',
      })?.id,
      438631
    );
  });

  it('supports ±1 year tolerance and leading article tolerance only when unique', () => {
    const hits = [
      { id: 101, name: 'The Humsafar', first_air_date: '2011-09-24' },
      { id: 102, name: 'Other Show', first_air_date: '2011-01-01' },
    ];
    assert.equal(
      selectConservativeTMDBMatch(hits, { name: 'Humsafar', releaseYear: '2011' })?.id,
      101
    );

    const exactNearYear = [{ id: 202, title: 'Parasite', release_date: '2019-05-30' }];
    assert.equal(
      selectConservativeTMDBMatch(exactNearYear, { name: 'Parasite', releaseYear: '2020' })?.id,
      202
    );

    // Never falls back blindly to results[0] on non-matching titles
    assert.equal(
      selectConservativeTMDBMatch(
        [{ id: 999, title: 'Completely Different Movie', release_date: '2021-01-01' }],
        { name: 'Dune', releaseYear: '2021' }
      ),
      null
    );
  });

  it('cleans season/part qualifiers and extracts primary writer roles', () => {
    assert.equal(cleanQuery('Dark Season 2 Part 1'), 'Dark');
    assert.equal(
      extractWriterFromTMDBData({
        credits: {
          crew: [
            { department: 'Writing', job: 'Lyricist', name: 'Ignored Lyricist' },
            { department: 'Writing', job: 'Story', name: 'Story Writer' },
            { department: 'Writing', job: 'Writer', name: 'Primary Writer' },
          ],
        },
      }),
      'Primary Writer'
    );
  });
});

describe('Classification abort and error resilience', () => {
  const originalGet = axios.get;
  const originalPost = axios.post;

  afterEach(() => {
    axios.get = originalGet;
    axios.post = originalPost;
  });

  it('returns null rather than [] when classification requests are aborted or unsupported', async () => {
    const controller = new AbortController();
    controller.abort();

    assert.equal(
      await resolveTMDBOriginCountries(
        { name: 'Dark', type: 'series', releaseYear: '2017' },
        { signal: controller.signal }
      ),
      null
    );
    assert.equal(
      await resolveBookFormatTags({ name: 'Dune' }, { signal: controller.signal }),
      null
    );
    assert.equal(
      await resolveTMDBOriginCountries({ name: 'Dune', type: 'books' }),
      null
    );
  });

  it('returns null on provider network errors so failed book lookups stay retryable', async () => {
    axios.post = (async () => {
      throw new Error('Network error');
    }) as typeof axios.post;
    axios.get = (async () => {
      throw new Error('Network error');
    }) as typeof axios.get;

    const tags = await resolveBookFormatTags({ name: 'Dune' });
    assert.equal(tags, null);
  });
});
