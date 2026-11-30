import { SearchResult } from './types';
import { cleanQuery, searchTMDBOptions } from './tmdb';
import axios from 'axios';

export async function searchBookOptions(query: string): Promise<SearchResult[]> {
  if (!query) return [];
  const cleanedQuery = cleanQuery(query);
  let results: SearchResult[] = [];

  try {
    const response = await axios.get(`https://openlibrary.org/search.json?q=${encodeURIComponent(cleanedQuery)}&limit=3`);
    const data = response.data;
    if (data.docs && data.docs.length > 0) {
      const olResults = data.docs.map((doc: any) => ({
        id: doc.key, // e.g. /works/OL123456W
        title: doc.title,
        releaseYear: doc.first_publish_year ? doc.first_publish_year.toString() : undefined,
        imageUrl: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-S.jpg` : null,
        source: 'Open Library',
        type: 'books' as const,
        author: doc.author_name && doc.author_name.length > 0 ? doc.author_name[0] : undefined,
        rating: doc.ratings_average ? Math.round((doc.ratings_average * 2) * 10) / 10 : null,
      }));
      results = [...results, ...olResults];
    }
  } catch (err) {
    console.error("OpenLibrary API error:", err);
  }

  try {
    const mdResponse = await axios.get(`/api/mangadex?title=${encodeURIComponent(cleanedQuery)}`);
    const data = mdResponse.data;
    if (data.data && data.data.length > 0) {
      const mdResults = data.data.map((manga: any) => {
        let author = undefined;
        let imageUrl = null;
        
        const coverArt = manga.relationships.find((r: any) => r.type === 'cover_art');
        if (coverArt && coverArt.attributes && coverArt.attributes.fileName) {
          imageUrl = `https://uploads.mangadex.org/covers/${manga.id}/${coverArt.attributes.fileName}.256.jpg`;
        }
        
        const authorRel = manga.relationships.find((r: any) => r.type === 'author');
        if (authorRel && authorRel.attributes && authorRel.attributes.name) {
          author = authorRel.attributes.name;
        }

        const title = manga.attributes.title.en || manga.attributes.title['ja-ro'] || Object.values(manga.attributes.title)[0] || 'Unknown';

        return {
          id: manga.id,
          title,
          releaseYear: manga.attributes.year ? manga.attributes.year.toString() : undefined,
          imageUrl,
          source: 'MangaDex',
          type: 'books' as const,
          author,
        };
      });
      results = [...results, ...mdResults];
    }
  } catch (err) {
    console.error("MangaDex API error:", err);
  }

  try {
    // Also search TMDB for comics/manga which might be registered as TV/Movie
    const tmdbResults = await searchTMDBOptions(cleanedQuery, 'series');
    // Map them to say source is TMDB but type is still 'books' or 'comics'
    const tmdbMapped = tmdbResults.slice(0, 3).map(r => ({ ...r, type: 'books' as const }));
    results = [...results, ...tmdbMapped];
  } catch (err) {
    console.error("TMDB fallback error for books:", err);
  }

  return results;
}

export async function getBookDetails(id: string): Promise<{ imageUrl: string | null; author?: string; releaseYear?: string }> {
  return { imageUrl: null };
}

export async function searchGoogleBooksImage(query: string): Promise<string | null> {
  const options = await searchBookOptions(query);
  if (options.length > 0 && options[0].imageUrl) {
    return options[0].imageUrl.replace('-S.jpg', '-M.jpg');
  }
  return null;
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
