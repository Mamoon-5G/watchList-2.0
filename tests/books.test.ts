import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { NextRequest } from 'next/server';
import { searchBookOptions } from '../lib/books';
import {
  deduplicateOpenLibraryResults,
  filterAndNormalizeGoogleBooksResults,
  mergeBookSearchResults,
  resolveGoogleBooksApiKey,
  searchGoogleBooksDetailed,
} from '../lib/googleBooks';
import { GET as booksRouteGet } from '../app/api/books/route';

describe('Google Books filtering, matching, and normalization', () => {
  it('excludes summaries, magazines, spam bootlegs, and unrelated collisions while keeping legitimate books', () => {
    const raw = [
      {
        id: 'PouZEAAAQBAJ',
        volumeInfo: {
          title: 'Salat in Secret',
          authors: ['Jamilah Thompkins-Bigelow'],
          publishedDate: '2023-06-06',
          publisher: 'Random House Studio',
          printType: 'BOOK',
          imageLinks: { thumbnail: 'http://books.google.com/books/content?id=1' },
        },
      },
      {
        id: 'sGMq0QEACAAJ',
        volumeInfo: {
          title: 'JANNAT KE PATTEY',
          subtitle: 'A Tale of Hidden Truths, Faith, and Love that Transforms Lives in the Most... Unexpected Ways',
          authors: ['MATILDA. COXLOVE'],
          publishedDate: '2024',
          printType: 'BOOK',
        },
      },
      {
        id: 'nBKgBQAAQBAJ',
        volumeInfo: {
          title: 'Jannat Kay Patay Urdu Novel',
          subtitle: 'Urdu Books',
          authors: ['Nemra Ahmed'],
          publishedDate: '2014-11-28',
          publisher: 'NIMRA AHMAD',
          printType: 'BOOK',
          imageLinks: { thumbnail: 'http://books.google.com/books/content?id=2' },
        },
      },
    ];

    const results = filterAndNormalizeGoogleBooksResults(raw, 'Jannat Kay Pattay Nimra Ahmed');
    assert.equal(results.length, 1);
    assert.deepEqual(results[0], {
      id: 'nBKgBQAAQBAJ',
      title: 'Jannat Kay Patay Urdu Novel',
      releaseYear: '2014',
      imageUrl: 'https://books.google.com/books/content?id=2',
      source: 'Google Books',
      type: 'books',
      author: 'Nemra Ahmed',
      rating: null,
    });
  });

  it('does not blindly reject legitimate independently published titles without spam signals', () => {
    const raw = [
      {
        id: 'u8WO0QEACAAJ',
        volumeInfo: {
          title: 'Aab-e-Hayat',
          subtitle: "A Journey of Love, Faith, Spiritual, Inspirational, Sufi, Religious, Women's Fiction and Redemption",
          authors: ['Umera Ahmad'],
          publishedDate: '2025-08-06',
          publisher: 'Independently Published',
          printType: 'BOOK',
        },
      },
      {
        id: 'legitIndie1',
        volumeInfo: {
          title: 'Aab-e-Hayat',
          authors: ['Umera Ahmed'],
          publishedDate: '2018-05-10',
          publisher: 'Independently Published',
          description: 'Sequel to Peer-e-Kamil continuing the story.',
          printType: 'BOOK',
          industryIdentifiers: [{ type: 'ISBN_13', identifier: '9781234567897' }],
          imageLinks: { smallThumbnail: 'http://books.google.com/books/content?id=indie' },
        },
      },
    ];

    const results = filterAndNormalizeGoogleBooksResults(raw, 'Aab-e-Hayat Umera Ahmed');
    assert.equal(results.length, 1);
    assert.equal(results[0].id, 'legitIndie1');
    assert.equal(results[0].imageUrl, 'https://books.google.com/books/content?id=indie');
  });

  it('excludes summary/study guides, org-as-author glitches, magazines, and deduplicates editions', () => {
    const raw = [
      {
        id: 'mag1984',
        volumeInfo: {
          title: 'Ebony 1984',
          printType: 'MAGAZINE',
          publishedDate: '1984-12',
        },
      },
      {
        id: 'sumSP',
        volumeInfo: {
          title: 'Summary of the Silent Patient by Alex Michaelides',
          authors: ['Quill Quill Reads'],
          publishedDate: '2020-03-14',
          printType: 'BOOK',
        },
      },
      {
        id: 'glitchedSP',
        volumeInfo: {
          title: 'The Silent Patient',
          authors: ['Perfection Learning Corporation'],
          publishedDate: '2019',
          printType: 'BOOK',
        },
      },
      {
        id: 'spNoIsbn',
        volumeInfo: {
          title: 'The Silent Patient',
          authors: ['Alex Michaelides'],
          publishedDate: '2019',
          printType: 'BOOK',
        },
      },
      {
        id: 'a6NnDwAAQBAJ',
        volumeInfo: {
          title: 'The Silent Patient',
          subtitle: 'The bestselling thriller',
          authors: ['Alex Michaelides'],
          publishedDate: '2019-02-05',
          publisher: 'Hachette UK',
          description: 'Alicia Berenson...',
          printType: 'BOOK',
          industryIdentifiers: [{ type: 'ISBN_13', identifier: '9781409181644' }],
          imageLinks: { thumbnail: 'http://books.google.com/books/content?id=sp' },
        },
      },
    ];

    const results = filterAndNormalizeGoogleBooksResults(raw, 'The Silent Patient');
    assert.equal(results.length, 1);
    assert.equal(results[0].id, 'a6NnDwAAQBAJ');
  });

  it('handles cross-script South Asian queries and excludes unrelated long-title collisions', () => {
    const marathiRaw = [
      {
        id: 'unrelated',
        volumeInfo: {
          title: 'आत्मकथा',
          authors: ['रामप्रसाद बिस्मिल'],
          publishedDate: '1966',
          printType: 'BOOK',
        },
      },
      {
        id: 't2xGAwAAQBAJ',
        volumeInfo: {
          title: 'YAYATI',
          authors: ['V. S. KHANDEKAR'],
          publishedDate: '2014-12-01',
          publisher: 'MEHTA PUBLISHING HOUSE',
          printType: 'BOOK',
          imageLinks: { thumbnail: 'http://books.google.com/books/content?id=yayati' },
        },
      },
    ];

    const marathiResults = filterAndNormalizeGoogleBooksResults(marathiRaw, 'ययाती');
    assert.equal(marathiResults.length, 1);
    assert.equal(marathiResults[0].id, 't2xGAwAAQBAJ');

    const hindiRaw = [
      {
        id: 'collision',
        volumeInfo: {
          title: 'Godaan Setan Dalam Ibadah',
          authors: ['Fadlun'],
          publishedDate: '2020',
          printType: 'BOOK',
        },
      },
      {
        id: '99Qe0jfpQMMC',
        volumeInfo: {
          title: 'Godaan / गोदान',
          authors: ['Premchand'],
          publishedDate: '2012',
          publisher: 'Orient Paperbacks',
          printType: 'BOOK',
        },
      },
    ];

    const hindiResults = filterAndNormalizeGoogleBooksResults(hindiRaw, 'Godaan');
    assert.equal(hindiResults.length, 1);
    assert.equal(hindiResults[0].id, '99Qe0jfpQMMC');
  });
});

describe('Open Library duplicate work deduplication and cover sharing', () => {
  const originalGet = axios.get;

  afterEach(() => {
    axios.get = originalGet;
  });

  it('merges Romanized and Urdu-script duplicate works, preserves ID/source/year, fills missing cover, and keeps existing covers intact', () => {
    const { results } = deduplicateOpenLibraryResults([
      {
        id: '/works/OL37782569W',
        title: 'Aab e hayat',
        releaseYear: '2005',
        imageUrl: null,
        source: 'Open Library',
        type: 'books',
        author: 'Umera Ahmed',
        rating: null,
      },
      {
        id: '/works/OL20086618W',
        title: 'Aab e Hayat',
        releaseYear: '2019',
        imageUrl: 'https://covers.openlibrary.org/b/id/8754819-S.jpg',
        source: 'Open Library',
        type: 'books',
        author: 'عمیرہ احمد',
        rating: 8.4,
      },
      {
        id: '/works/OL_COVERED_FIRST',
        title: 'Peer E Kamil',
        releaseYear: '2004',
        imageUrl: 'https://covers.openlibrary.org/b/id/15240011-S.jpg',
        source: 'Open Library',
        type: 'books',
        author: 'Umera Ahmed',
        rating: 9.2,
      },
      {
        id: '/works/OL_COVERED_SECOND',
        title: 'Peer e kamil',
        releaseYear: '2011',
        imageUrl: 'https://covers.openlibrary.org/b/id/9999999-S.jpg',
        source: 'Open Library',
        type: 'books',
        author: 'عمیرہ احمد',
        rating: 8.0,
      },
    ]);

    assert.equal(results.length, 2);

    // Different years (2005 vs 2019) merged; preferred ID, title, author, year, and source retained; missing cover filled
    assert.deepEqual(results[0], {
      id: '/works/OL37782569W',
      title: 'Aab e hayat',
      releaseYear: '2005',
      imageUrl: 'https://covers.openlibrary.org/b/id/8754819-S.jpg',
      source: 'Open Library',
      type: 'books',
      author: 'Umera Ahmed',
      rating: 8.4,
    });

    // Existing cover and rating on first Peer-e-Kamil entry are never overwritten
    assert.equal(results[1].id, '/works/OL_COVERED_FIRST');
    assert.equal(results[1].imageUrl, 'https://covers.openlibrary.org/b/id/15240011-S.jpg');
    assert.equal(results[1].rating, 9.2);
  });

  it('keeps sequels, distinct books by the same author, and uncertain cross-script author matches separate', () => {
    const { results } = deduplicateOpenLibraryResults([
      {
        id: '/works/OL_DUNE_1',
        title: 'Dune',
        releaseYear: '1965',
        imageUrl: null,
        source: 'Open Library',
        type: 'books',
        author: 'Frank Herbert',
      },
      {
        id: '/works/OL_DUNE_2',
        title: 'Dune Messiah',
        releaseYear: '1969',
        imageUrl: 'https://covers.openlibrary.org/b/id/222-S.jpg',
        source: 'Open Library',
        type: 'books',
        author: 'Frank Herbert',
      },
      {
        id: '/works/OL_PEER_1',
        title: 'Peer-e-Kamil',
        releaseYear: '2004',
        imageUrl: null,
        source: 'Open Library',
        type: 'books',
        author: 'Umera Ahmed',
      },
      {
        id: '/works/OL_PEER_PART2',
        title: 'Peer-e-Kamil Part 2',
        releaseYear: '2015',
        imageUrl: 'https://covers.openlibrary.org/b/id/333-S.jpg',
        source: 'Open Library',
        type: 'books',
        author: 'Umera Ahmed',
      },
      {
        id: '/works/OL_UMERA',
        title: 'The Light',
        releaseYear: '2012',
        imageUrl: null,
        source: 'Open Library',
        type: 'books',
        author: 'Umera Ahmed',
      },
      {
        id: '/works/OL_NIMRA_URDU',
        title: 'The Light',
        releaseYear: '2014',
        imageUrl: 'https://covers.openlibrary.org/b/id/444-S.jpg',
        source: 'Open Library',
        type: 'books',
        author: 'نمرہ احمد',
      },
      {
        id: '/works/OL_ROMAN_AB1',
        title: 'Dastan',
        releaseYear: '2010',
        imageUrl: null,
        source: 'Open Library',
        type: 'books',
        author: 'Ali Khan',
      },
      {
        id: '/works/OL_ROMAN_AB2',
        title: 'Dastan-e-Dil',
        releaseYear: '2012',
        imageUrl: 'https://covers.openlibrary.org/b/id/555-S.jpg',
        source: 'Open Library',
        type: 'books',
        author: 'Ali Khan',
      },
    ]);

    assert.equal(results.length, 8);
    assert.equal(results[0].imageUrl, null);
    assert.equal(results[2].imageUrl, null);
    assert.equal(results[4].imageUrl, null);
    assert.equal(results[6].imageUrl, null);
  });

  it('deduplicates Aab-e-Hayat end-to-end inside searchBookOptions while preserving Google Books additions and MangaDex', async () => {
    axios.get = (async (url: string) => {
      if (url.startsWith('https://openlibrary.org/')) {
        return {
          data: {
            docs: [
              {
                key: '/works/OL37782569W',
                title: 'Aab e hayat',
                first_publish_year: 2005,
                author_name: ['Umera Ahmed'],
              },
              {
                key: '/works/OL20086618W',
                title: 'Aab e Hayat',
                first_publish_year: 2019,
                cover_i: 8754819,
                author_name: ['عمیرہ احمد'],
              },
              {
                key: '/works/OL32347671W',
                title: 'Āb-i ḥayāt kī adabī maʻniviyat',
                first_publish_year: 2016,
                author_name: ['Nāzyah Imām'],
              },
            ],
          },
        };
      }
      if (url.startsWith('/api/books')) {
        return {
          data: {
            results: [
              {
                id: 'stuR0gEACAAJ',
                title: 'Aab E Hayat',
                releaseYear: '2020',
                imageUrl: null,
                source: 'Google Books',
                type: 'books',
                author: 'ʿUmairah Aḥmad',
                rating: null,
              },
              {
                id: 'iEVQcgAACAAJ',
                title: 'Aab e hayat',
                releaseYear: '1994',
                imageUrl: null,
                source: 'Google Books',
                type: 'books',
                author: 'Muḥammad Husain Azād',
                rating: null,
              },
            ],
            isbnsById: {
              stuR0gEACAAJ: ['8194893739', '9788194893738'],
            },
          },
        };
      }
      if (url.startsWith('/api/mangadex')) {
        return { data: { data: [] } };
      }
      return { data: { results: [] } };
    }) as typeof axios.get;

    const results = await searchBookOptions('aab e hayat');
    assert.equal(results.length, 3);

    // #1 Open Library merged OL20086618W's cover & absorbed Google Books duplicate stuR0gEACAAJ
    assert.equal(results[0].id, '/works/OL37782569W');
    assert.equal(results[0].source, 'Open Library');
    assert.equal(results[0].author, 'Umera Ahmed');
    assert.equal(results[0].releaseYear, '2005');
    assert.equal(results[0].imageUrl, 'https://covers.openlibrary.org/b/id/8754819-S.jpg');

    // #2 Distinct Open Library scholarly book stayed separate
    assert.equal(results[1].id, '/works/OL32347671W');

    // #3 Different author on Google Books ("Muḥammad Husain Azād") stayed separate
    assert.equal(results[2].id, 'iEVQcgAACAAJ');
    assert.equal(results[2].source, 'Google Books');
  });
});

describe('Deduplication and merging in mergeBookSearchResults', () => {
  it('merges confident title+author matches into Open Library while keeping unrelated books separate', () => {
    const olResults = [
      {
        id: '/works/OL20086597W',
        title: 'Peer E Kamil',
        releaseYear: '2004',
        imageUrl: null,
        source: 'Open Library',
        type: 'books' as const,
        author: 'عمیرہ احمد',
        rating: 9,
      },
      {
        id: '/works/OL44133247W',
        title: 'Aab-e-Hayat',
        releaseYear: '2015',
        imageUrl: 'https://covers.openlibrary.org/b/id/777-S.jpg',
        source: 'Open Library',
        type: 'books' as const,
        author: 'Umera Ahmed',
        rating: null,
      },
      {
        id: '/works/OL15375574W',
        title: 'Mrityunjay',
        releaseYear: '1967',
        imageUrl: null,
        source: 'Open Library',
        type: 'books' as const,
        author: 'Shivaji Sawant',
        rating: null,
      },
    ];

    const gbResults = [
      {
        id: 'xzcxEgAAQBAJ',
        title: 'Peer-E-Kamil',
        releaseYear: '2020',
        imageUrl: 'https://books.google.com/books/content?id=xzcxEgAAQBAJ',
        source: 'Google Books',
        type: 'books' as const,
        author: 'Umera Ahmed',
        rating: null,
      },
      {
        id: '1iLZ0QEACAAJ',
        title: 'Aab-e-Hayat',
        releaseYear: '2019',
        imageUrl: 'https://books.google.com/books/content?id=gb-overwrite',
        source: 'Google Books',
        type: 'books' as const,
        author: 'Umera Ahmad',
        rating: null,
      },
      {
        id: 'wrongAuthorMrityunjay',
        title: 'Mrityunjay',
        releaseYear: '1983',
        imageUrl: 'https://books.google.com/books/content?id=wrong-author',
        source: 'Google Books',
        type: 'books' as const,
        author: 'Birendra Kumar Bhattacharyya',
        rating: null,
      },
      {
        id: 'nBKgBQAAQBAJ',
        title: 'Jannat Kay Patay Urdu Novel',
        releaseYear: '2014',
        imageUrl: 'https://books.google.com/books/content?id=nBKgBQAAQBAJ',
        source: 'Google Books',
        type: 'books' as const,
        author: 'Nemra Ahmed',
        rating: null,
      },
    ];

    const merged = mergeBookSearchResults(olResults, gbResults);

    // 3 Open Library items (in order) + 2 non-matching Google Books items (wrong author kept separate + distinct book)
    assert.equal(merged.length, 5);

    // Peer-e-Kamil enriched via transliteration/Unicode match; OL ID, source, author & year preserved
    assert.deepEqual(merged[0], {
      id: '/works/OL20086597W',
      title: 'Peer E Kamil',
      releaseYear: '2004',
      imageUrl: 'https://books.google.com/books/content?id=xzcxEgAAQBAJ',
      source: 'Open Library',
      type: 'books',
      author: 'عمیرہ احمد',
      rating: 9,
    });

    // Existing Open Library cover & year never overwritten, and duplicate GB entry not appended
    assert.equal(merged[1].id, '/works/OL44133247W');
    assert.equal(merged[1].imageUrl, 'https://covers.openlibrary.org/b/id/777-S.jpg');
    assert.equal(merged[1].releaseYear, '2015');

    // Same-title different-author book is NOT merged into Shivaji Sawant's entry and remains separate
    assert.equal(merged[2].id, '/works/OL15375574W');
    assert.equal(merged[2].imageUrl, null);
    assert.equal(merged[3].id, 'wrongAuthorMrityunjay');
    assert.equal(merged[3].source, 'Google Books');

    // Additional independent Google Books result appears after Open Library results
    assert.equal(merged[4].id, 'nBKgBQAAQBAJ');
    assert.equal(merged[4].source, 'Google Books');
  });

  it('uses shared valid ISBNs conservatively when titles and authors are compatible, while blocking corrupt ISBN collisions', () => {
    const olResults = [
      {
        id: '/works/OL17047576W',
        title: 'Godaan',
        imageUrl: null,
        source: 'Open Library',
        type: 'books' as const,
        author: 'Munshi Premchand',
      },
      {
        id: '/works/OL_CORRUPT',
        title: 'Dune',
        imageUrl: null,
        source: 'Open Library',
        type: 'books' as const,
        author: 'Frank Herbert',
      },
    ];

    const gbResults = [
      {
        id: '99Qe0jfpQMMC',
        title: 'Godaan / गोदान — Special Unabridged Print',
        releaseYear: '2012',
        imageUrl: 'https://books.google.com/books/content?id=godaan-isbn',
        source: 'Google Books',
        type: 'books' as const,
        author: 'Premchand',
      },
      {
        id: 'corruptIsbnGb',
        title: 'Completely Unrelated Cookbook',
        imageUrl: 'https://books.google.com/books/content?id=cookbook',
        source: 'Google Books',
        type: 'books' as const,
        author: 'Chef Someone',
      },
    ];

    const merged = mergeBookSearchResults(olResults, gbResults, {
      olIsbnsById: {
        '/works/OL17047576W': ['978-81-222-0499-5'],
        '/works/OL_CORRUPT': ['9780441172719'],
      },
      gbIsbnsById: {
        '99Qe0jfpQMMC': ['9788122204995'],
        corruptIsbnGb: ['9780441172719'],
      },
    });

    // ISBN match merged Godaan and filled cover + missing releaseYear
    assert.equal(merged[0].id, '/works/OL17047576W');
    assert.equal(merged[0].imageUrl, 'https://books.google.com/books/content?id=godaan-isbn');
    assert.equal(merged[0].releaseYear, '2012');

    // Conflicting title+author is never merged even if a catalog shares a corrupt ISBN
    assert.equal(merged[1].id, '/works/OL_CORRUPT');
    assert.equal(merged[1].imageUrl, null);
    assert.equal(merged[2].id, 'corruptIsbnGb');
  });

  it('keeps sequels, omnibuses, and contradictory first names separate rather than merging', () => {
    const merged = mergeBookSearchResults(
      [
        {
          id: '/works/OL_SMITH',
          title: 'The Mirror',
          imageUrl: null,
          source: 'Open Library',
          type: 'books',
          author: 'John Smith',
        },
        {
          id: '/works/OL1168083W',
          title: '1984',
          imageUrl: null,
          source: 'Open Library',
          type: 'books',
          author: 'George Orwell',
        },
      ],
      [
        {
          id: 'jane',
          title: 'The Mirror',
          imageUrl: 'https://books.google.com/books/content?id=jane',
          source: 'Google Books',
          type: 'books',
          author: 'Jane Smith',
        },
        {
          id: 'omnibus',
          title: 'Animal Farm And 1984',
          imageUrl: 'https://books.google.com/books/content?id=omnibus',
          source: 'Google Books',
          type: 'books',
          author: 'George Orwell',
        },
      ]
    );

    assert.equal(merged.length, 4);
    assert.equal(merged[0].imageUrl, null);
    assert.equal(merged[1].imageUrl, null);
  });
});

describe('Parallel combined search in searchBookOptions', () => {
  const originalGet = axios.get;
  const originalError = console.error;

  afterEach(() => {
    axios.get = originalGet;
    console.error = originalError;
  });

  it('requests Open Library and Google Books concurrently and combines merged OL + additional GB + MangaDex results', async () => {
    let resolveOl!: (val: unknown) => void;
    let resolveGb!: (val: unknown) => void;
    const initiated: string[] = [];

    axios.get = ((url: string) => {
      initiated.push(url);
      if (url.startsWith('https://openlibrary.org/')) {
        return new Promise((r) => {
          resolveOl = r;
        });
      }
      if (url.startsWith('/api/books')) {
        return new Promise((r) => {
          resolveGb = r;
        });
      }
      if (url.startsWith('/api/mangadex')) {
        return Promise.resolve({
          data: {
            data: [
              {
                id: 'md-1',
                attributes: { title: { en: 'Sample Comic' }, year: 2021 },
                relationships: [],
              },
            ],
          },
        });
      }
      return Promise.resolve({ data: { results: [] } });
    }) as typeof axios.get;

    const searchPromise = searchBookOptions('Peer-e-Kamil');
    // Both OL and GB requests must be dispatched concurrently before either resolves
    assert.equal(initiated.some((u) => u.startsWith('https://openlibrary.org/')), true);
    assert.equal(initiated.some((u) => u.startsWith('/api/books?q=Peer-e-Kamil')), true);

    resolveOl({
      data: {
        docs: [
          {
            key: '/works/OL20086597W',
            title: 'Peer E Kamil',
            first_publish_year: 2004,
            author_name: ['عمیرہ احمد'],
          },
        ],
      },
    });
    resolveGb({
      data: {
        results: [
          {
            id: 'xzcxEgAAQBAJ',
            title: 'Peer-E-Kamil',
            releaseYear: '2020',
            imageUrl: 'https://books.google.com/books/content?id=xzcxEgAAQBAJ',
            source: 'Google Books',
            type: 'books',
            author: 'Umera Ahmed',
            rating: null,
          },
          {
            id: 'extra-gb',
            title: 'Peer-e-Kamil Complete Urdu Edition',
            releaseYear: '2016',
            imageUrl: 'https://books.google.com/books/content?id=extra',
            source: 'Google Books',
            type: 'books',
            author: 'Umera Ahmed',
            rating: null,
          },
        ],
        isbnsById: {},
      },
    });

    const results = await searchPromise;
    assert.equal(results.length, 3);
    assert.equal(results[0].id, '/works/OL20086597W');
    assert.equal(results[0].source, 'Open Library');
    assert.equal(results[0].imageUrl, 'https://books.google.com/books/content?id=xzcxEgAAQBAJ');
    assert.equal(results[1].id, 'extra-gb');
    assert.equal(results[1].source, 'Google Books');
    assert.equal(results[2].id, 'md-1');
    assert.equal(results[2].source, 'MangaDex');
  });

  it('shows Open Library results when Google Books fails and Google Books results when Open Library fails', async () => {
    console.error = () => {};

    // Case 1: Google Books fails, Open Library succeeds
    axios.get = (async (url: string) => {
      if (url.startsWith('https://openlibrary.org/')) {
        return {
          data: {
            docs: [
              {
                key: '/works/OL1168083W',
                title: '1984',
                first_publish_year: 1949,
                cover_i: 123,
                author_name: ['George Orwell'],
              },
            ],
          },
        };
      }
      if (url.startsWith('/api/books')) {
        throw new Error('503 Google Books unavailable');
      }
      if (url.startsWith('/api/mangadex')) {
        return { data: { data: [] } };
      }
      return { data: { results: [] } };
    }) as typeof axios.get;

    const olOnly = await searchBookOptions('1984');
    assert.equal(olOnly.length, 1);
    assert.equal(olOnly[0].id, '/works/OL1168083W');
    assert.equal(olOnly[0].source, 'Open Library');

    // Case 2: Open Library fails, Google Books succeeds
    axios.get = (async (url: string) => {
      if (url.startsWith('https://openlibrary.org/')) {
        throw new Error('OpenLibrary timeout');
      }
      if (url.startsWith('/api/books')) {
        return {
          data: {
            results: [
              {
                id: 'nBKgBQAAQBAJ',
                title: 'Jannat Kay Patay Urdu Novel',
                releaseYear: '2014',
                imageUrl: 'https://books.google.com/books/content?id=nBKgBQAAQBAJ',
                source: 'Google Books',
                type: 'books',
                author: 'Nemra Ahmed',
                rating: null,
              },
            ],
            isbnsById: {},
          },
        };
      }
      if (url.startsWith('/api/mangadex')) {
        return { data: { data: [] } };
      }
      return { data: { results: [] } };
    }) as typeof axios.get;

    const gbOnly = await searchBookOptions('Jannat Kay Pattay');
    assert.equal(gbOnly.length, 1);
    assert.equal(gbOnly[0].id, 'nBKgBQAAQBAJ');
    assert.equal(gbOnly[0].source, 'Google Books');

    // Case 3: Both fail -> empty array returned gracefully
    axios.get = (async (url: string) => {
      if (url.startsWith('https://openlibrary.org/') || url.startsWith('/api/books')) {
        throw new Error('Network failure');
      }
      if (url.startsWith('/api/mangadex')) {
        return { data: { data: [] } };
      }
      return { data: { results: [] } };
    }) as typeof axios.get;

    assert.deepEqual(await searchBookOptions('Nonexistent Book'), []);
  });

  it('ignores stale/aborted requests and excludes Open Library study guides', async () => {
    const controller = new AbortController();

    axios.get = (async (url: string) => {
      if (url.startsWith('https://openlibrary.org/')) {
        controller.abort();
        throw new axios.CanceledError('aborted');
      }
      if (url.startsWith('/api/books')) {
        throw new axios.CanceledError('aborted');
      }
      return { data: { results: [], data: [] } };
    }) as typeof axios.get;

    const abortedRes = await searchBookOptions('Dune', { signal: controller.signal });
    assert.deepEqual(abortedRes, []);

    // Open Library study guide excluded while Google Books real match still returned
    axios.get = (async (url: string) => {
      if (url.startsWith('https://openlibrary.org/')) {
        return { data: { docs: [{ key: '/works/OL99W', title: 'SparkNotes for Dune' }] } };
      }
      if (url.startsWith('/api/books')) {
        return {
          data: {
            results: [
              {
                id: 'dune-gb',
                title: 'Dune',
                source: 'Google Books',
                type: 'books',
                author: 'Frank Herbert',
                rating: null,
              },
            ],
            isbnsById: {},
          },
        };
      }
      if (url.startsWith('/api/mangadex')) {
        return { data: { data: [] } };
      }
      return { data: { results: [] } };
    }) as typeof axios.get;

    const studyGuideFiltered = await searchBookOptions('Dune');
    assert.equal(studyGuideFiltered.length, 1);
    assert.equal(studyGuideFiltered[0].id, 'dune-gb');
  });
});

describe('/api/books route security and Google Books params', () => {
  const originalGet = axios.get;
  const originalError = console.error;
  const prevGoogleBookApi = process.env.GOOGLE_BOOK_API;
  const prevGoogleBooksApiKey = process.env.GOOGLE_BOOKS_API_KEY;

  afterEach(() => {
    axios.get = originalGet;
    console.error = originalError;
    if (prevGoogleBookApi === undefined) delete process.env.GOOGLE_BOOK_API;
    else process.env.GOOGLE_BOOK_API = prevGoogleBookApi;
    if (prevGoogleBooksApiKey === undefined) delete process.env.GOOGLE_BOOKS_API_KEY;
    else process.env.GOOGLE_BOOKS_API_KEY = prevGoogleBooksApiKey;
  });

  it('returns 503 when Google Books API key is missing and 400 when q is empty', async () => {
    delete process.env.GOOGLE_BOOK_API;
    delete process.env.GOOGLE_BOOKS_API_KEY;
    assert.equal(resolveGoogleBooksApiKey(), null);

    const missingKeyRes = await booksRouteGet(new NextRequest('http://localhost/api/books?q=Godaan'));
    assert.equal(missingKeyRes.status, 503);

    process.env.GOOGLE_BOOK_API = 'test-secret-key';
    const missingQueryRes = await booksRouteGet(new NextRequest('http://localhost/api/books?q=%20%20'));
    assert.equal(missingQueryRes.status, 400);
  });

  it('passes key and printType=books server-side only, returns isbnsById, and handles 502 failures', async () => {
    console.error = () => {};
    process.env.GOOGLE_BOOK_API = 'server-only-key';

    let capturedConfig: Record<string, unknown> | undefined;
    axios.get = (async (_url: string, config?: Record<string, unknown>) => {
      capturedConfig = config;
      return {
        data: {
          items: [
            {
              id: 'gb1',
              volumeInfo: {
                title: 'Godaan',
                authors: ['Premchand'],
                publishedDate: '2012',
                printType: 'BOOK',
                industryIdentifiers: [{ type: 'ISBN_13', identifier: '9788122204995' }],
              },
            },
          ],
        },
      };
    }) as typeof axios.get;

    const okRes = await booksRouteGet(new NextRequest('http://localhost/api/books?q=Godaan'));
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.results.length, 1);
    assert.equal(body.results[0].source, 'Google Books');
    assert.deepEqual(body.isbnsById, { gb1: ['9788122204995'] });
    assert.deepEqual((capturedConfig?.params as Record<string, unknown>)?.printType, 'books');
    assert.deepEqual((capturedConfig?.params as Record<string, unknown>)?.key, 'server-only-key');
    assert.equal(JSON.stringify(body).includes('server-only-key'), false);

    axios.get = (async () => {
      throw new Error('Upstream failure');
    }) as typeof axios.get;
    const errRes = await booksRouteGet(new NextRequest('http://localhost/api/books?q=Godaan'));
    assert.equal(errRes.status, 502);

    process.env.GOOGLE_BOOK_API = 'secret-check';
    axios.get = (async () => ({ data: { items: [] } })) as typeof axios.get;
    assert.deepEqual(await searchGoogleBooksDetailed('Godaan'), { results: [], isbnsById: {} });
  });
});
