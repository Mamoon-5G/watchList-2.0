import { SearchResult } from './types';
import { cleanQuery, searchTMDBOptions } from './tmdb';
import axios from 'axios';

export async function searchBookOptions(query: string): Promise<SearchResult[]> {
  if (!query) return [];
  const cleanedQuery = cleanQuery(query);
  const results: SearchResult[] = [];

  try {
    const olResponse = await axios.get(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(cleanedQuery)}&limit=3`
    );
    const docs: any[] = olResponse.data?.docs || [];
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
  } catch (err) {
    console.error('OpenLibrary API error:', err);
  }

  try {
    const mdResponse = await axios.get(`/api/mangadex?title=${encodeURIComponent(cleanedQuery)}`);
    const mangaList: any[] = mdResponse.data?.data || [];
    for (const manga of mangaList) {
      const coverFile = manga.relationships?.find((rel: any) => rel.type === 'cover_art')?.attributes?.fileName;
      const author = manga.relationships?.find((rel: any) => rel.type === 'author')?.attributes?.name;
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
  } catch (err) {
    console.error('MangaDex API error:', err);
  }

  try {
    const tmdbResults = await searchTMDBOptions(cleanedQuery, 'series');
    for (const tmdbEntry of tmdbResults.slice(0, 3)) {
      results.push({ ...tmdbEntry, type: 'books' });
    }
  } catch (err) {
    console.error('TMDB fallback error for books:', err);
  }

  return results;
}

/**
 * Classifies a book/comic entry as ['COMIC'] or ['NOVEL'] using existing image URLs,
 * AniList manga/manhwa metadata, and OpenLibrary subjects.
 */
export async function resolveBookFormatTags(item: {
  name: string;
  author?: string | null;
  releaseYear?: string | null;
  imageUrl?: string | null;
}): Promise<string[] | null> {
  if (!item.name.trim()) return null;

  if (item.imageUrl && /mangadex\.org|anilistcdn\/media\/manga/i.test(item.imageUrl)) {
    return ['COMIC'];
  }

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const itemAuthorNorm = item.author ? norm(item.author) : '';
  const itemYearNum = item.releaseYear ? Number(item.releaseYear) : NaN;
  const cleanedName = cleanQuery(item.name);

  let anySuccess = false;

  // 1. Fast check against AniList MANGA/ONE_SHOT (catches manga & manhwa even with OpenLibrary covers)
  try {
    const aniRes = await axios.post(
      'https://graphql.anilist.co',
      {
        query: `query ($search: String) { Page(page: 1, perPage: 5) { media(search: $search, type: MANGA) { format startDate { year } title { romaji english } staff(perPage: 5) { edges { node { name { full } } } } } } }`,
        variables: { search: cleanedName.replace(/[’']/g, "'") },
      },
      { headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, timeout: 5000 }
    );
    anySuccess = true;
    const mediaList: any[] = aniRes.data?.data?.Page?.media || [];

    for (const m of mediaList) {
      if (m.format !== 'MANGA' && m.format !== 'ONE_SHOT') continue;
      const aniYearNum = m.startDate?.year ? Number(m.startDate.year) : NaN;
      if (!Number.isNaN(itemYearNum) && !Number.isNaN(aniYearNum) && Math.abs(itemYearNum - aniYearNum) > 5) {
        continue;
      }

      const staffNames: string[] = (m.staff?.edges || [])
        .map((e: any) => norm(e?.node?.name?.full || ''))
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
  } catch {
    // Fall through to OpenLibrary
  }

  // 2. Check OpenLibrary subjects (catches Western comics & graphic novels)
  const coverMatch = item.imageUrl?.match(/covers\.openlibrary\.org\/b\/id\/(\d+)/i);
  const coverId = coverMatch ? Number(coverMatch[1]) : null;
  try {
    const olRes = await axios.get(
      `https://openlibrary.org/search.json?q=${encodeURIComponent(cleanedName)}&limit=5&fields=title,subject,cover_i`,
      { timeout: 8000 }
    );
    anySuccess = true;
    const docs: any[] = olRes.data?.docs || [];
    const targetDocs = coverId
      ? docs.filter((d) => d.cover_i === coverId)
      : docs.slice(0, 3);
    const docsToInspect = targetDocs.length > 0 ? targetDocs : docs.slice(0, 1);

    for (const doc of docsToInspect) {
      const subjects: string[] = doc.subject || [];
      if (subjects.some((s) => /\b(comic|comics|manga|manhwa|manhua|graphic novel|graphic novels|superheroes)\b/i.test(s))) {
        return ['COMIC'];
      }
    }
  } catch {
    // Ignore OpenLibrary error
  }

  return anySuccess ? ['NOVEL'] : null;
}
