import { SearchResult } from './types';
import { cleanQuery, isRequestCanceled, searchTMDBOptions } from './tmdb';
import axios from 'axios';

interface OpenLibraryDoc {
  key: string;
  title: string;
  first_publish_year?: number;
  cover_i?: number;
  author_name?: string[];
  ratings_average?: number;
  subject?: string[];
}

interface MangaDexRelationship {
  type?: string;
  attributes?: { fileName?: string; name?: string };
}

interface MangaDexManga {
  id: string;
  attributes?: {
    title?: Record<string, string | undefined>;
    year?: number | null;
  };
  relationships?: MangaDexRelationship[];
}

interface AniListMangaMatch {
  format?: string | null;
  startDate?: { year?: number | null } | null;
  title?: { romaji?: string | null; english?: string | null } | null;
  staff?: { edges?: Array<{ node?: { name?: { full?: string | null } | null } | null }> | null } | null;
}

export async function searchBookOptions(
  query: string,
  options?: { signal?: AbortSignal }
): Promise<SearchResult[]> {
  if (!query || options?.signal?.aborted) return [];
  const cleanedQuery = cleanQuery(query);
  const results: SearchResult[] = [];
  const signal = options?.signal;

  const [olRes, mdRes, tmdbRes] = await Promise.allSettled([
    axios.get(`https://openlibrary.org/search.json?q=${encodeURIComponent(cleanedQuery)}&limit=3`, {
      timeout: 6000,
      signal,
    }),
    axios.get(`/api/mangadex?title=${encodeURIComponent(cleanedQuery)}`, {
      timeout: 6000,
      signal,
    }),
    searchTMDBOptions(cleanedQuery, 'series', { signal, timeoutMs: 6000 }),
  ]);

  if (signal?.aborted) return [];

  if (olRes.status === 'fulfilled') {
    const docs: OpenLibraryDoc[] = olRes.value.data?.docs || [];
    for (const entry of docs) {
      results.push({
        id: entry.key,
        title: entry.title,
        releaseYear: entry.first_publish_year ? String(entry.first_publish_year) : undefined,
        imageUrl: entry.cover_i ? `https://covers.openlibrary.org/b/id/${entry.cover_i}-S.jpg` : null,
        source: 'Open Library',
        type: 'books',
        author: entry.author_name?.[0],
        rating: entry.ratings_average ? Math.round(entry.ratings_average * 2 * 10) / 10 : null,
      });
    }
  } else if (!isRequestCanceled(olRes.reason)) {
    console.error('OpenLibrary API error:', olRes.reason);
  }

  if (mdRes.status === 'fulfilled') {
    const mangaList: MangaDexManga[] = mdRes.value.data?.data || [];
    for (const manga of mangaList) {
      const coverFile = manga.relationships?.find((rel) => rel.type === 'cover_art')?.attributes?.fileName;
      const author = manga.relationships?.find((rel) => rel.type === 'author')?.attributes?.name;
      const localizedTitles = manga.attributes?.title || {};
      const title =
        localizedTitles.en || localizedTitles['ja-ro'] || Object.values(localizedTitles)[0] || 'Unknown';

      results.push({
        id: manga.id,
        title: String(title),
        releaseYear: manga.attributes?.year ? String(manga.attributes.year) : undefined,
        imageUrl: coverFile ? `https://uploads.mangadex.org/covers/${manga.id}/${coverFile}.256.jpg` : null,
        source: 'MangaDex',
        type: 'books',
        author,
      });
    }
  } else if (!isRequestCanceled(mdRes.reason)) {
    console.error('MangaDex API error:', mdRes.reason);
  }

  if (tmdbRes.status === 'fulfilled') {
    for (const tmdbEntry of tmdbRes.value.slice(0, 3)) {
      results.push({ ...tmdbEntry, type: 'books' });
    }
  }

  return results;
}

/**
 * Classifies a book/comic entry as ['COMIC'], ['NOVEL'], or [] (no data found).
 * Returns null only when provider lookups failed/aborted so failures stay retryable.
 */
export async function resolveBookFormatTags(
  item: {
    name: string;
    author?: string | null;
    releaseYear?: string | null;
    imageUrl?: string | null;
  },
  options?: { signal?: AbortSignal }
): Promise<string[] | null> {
  if (!item.name.trim() || options?.signal?.aborted) return null;

  if (item.imageUrl && /mangadex\.org|anilistcdn\/media\/manga/i.test(item.imageUrl)) {
    return ['COMIC'];
  }

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const itemAuthorNorm = item.author ? norm(item.author) : '';
  const itemYearNum = item.releaseYear ? Number(item.releaseYear) : NaN;
  const cleanedName = cleanQuery(item.name);

  let anySuccess = false;
  let foundAnyMatches = false;

  try {
    const aniRes = await axios.post(
      'https://graphql.anilist.co',
      {
        query: `query ($search: String) { Page(page: 1, perPage: 5) { media(search: $search, type: MANGA) { format startDate { year } title { romaji english } staff(perPage: 5) { edges { node { name { full } } } } } } }`,
        variables: { search: cleanedName.replace(/[’']/g, "'") },
      },
      {
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        timeout: 5000,
        signal: options?.signal,
      }
    );
    anySuccess = true;
    const mediaList: AniListMangaMatch[] = aniRes.data?.data?.Page?.media || [];
    if (mediaList.length > 0) foundAnyMatches = true;

    for (const m of mediaList) {
      if (m.format !== 'MANGA' && m.format !== 'ONE_SHOT') continue;
      const aniYearNum = m.startDate?.year ? Number(m.startDate.year) : NaN;
      if (!Number.isNaN(itemYearNum) && !Number.isNaN(aniYearNum) && Math.abs(itemYearNum - aniYearNum) > 5) {
        continue;
      }

      const staffNames: string[] = (m.staff?.edges || [])
        .map((e) => norm(e?.node?.name?.full || ''))
        .filter(Boolean);
      const authorMatches = Boolean(
        itemAuthorNorm && staffNames.some((sn) => sn.includes(itemAuthorNorm) || itemAuthorNorm.includes(sn))
      );
      const yearClose =
        !Number.isNaN(itemYearNum) && !Number.isNaN(aniYearNum) && Math.abs(itemYearNum - aniYearNum) <= 2;
      const titleMatches =
        norm(m.title?.english || '') === norm(cleanedName) || norm(m.title?.romaji || '') === norm(cleanedName);

      if (authorMatches || (yearClose && titleMatches)) {
        return ['COMIC'];
      }
    }
  } catch (err) {
    if (isRequestCanceled(err)) return null;
  }

  const coverMatch = item.imageUrl?.match(/covers\.openlibrary\.org\/b\/id\/(\d+)/i);
  const coverId = coverMatch ? Number(coverMatch[1]) : null;
  try {
    const olRes = await axios.get(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(cleanedName)}&limit=5&fields=title,subject,cover_i`,
      { timeout: 6000, signal: options?.signal }
    );
    anySuccess = true;
    const docs: OpenLibraryDoc[] = olRes.data?.docs || [];
    if (docs.length > 0) foundAnyMatches = true;
    const targetDocs = coverId ? docs.filter((d) => d.cover_i === coverId) : docs.slice(0, 3);
    const docsToInspect = targetDocs.length > 0 ? targetDocs : docs.slice(0, 1);

    for (const doc of docsToInspect) {
      const subjects: string[] = doc.subject || [];
      if (subjects.some((s) => /\b(comic|comics|manga|manhwa|manhua|graphic novel|graphic novels|superheroes)\b/i.test(s))) {
        return ['COMIC'];
      }
    }
  } catch (err) {
    if (isRequestCanceled(err)) return null;
  }

  if (!anySuccess) return null;
  return foundAnyMatches ? ['NOVEL'] : [];
}
