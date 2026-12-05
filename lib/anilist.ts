import axios from 'axios';
import { SearchResult, Season } from './types';
import { cleanQuery } from './tmdb';
import { createSeasonId } from './seasonUtils';

const ANILIST_API_URL = 'https://graphql.anilist.co';

export async function searchAniListOptions(query: string, mediaType: 'ANIME' | 'MANGA' = 'ANIME'): Promise<SearchResult[]> {
  if (!query) return [];
  const cleanedQuery = cleanQuery(query);

  const graphqlQuery = `
    query ($search: String) {
      Page (page: 1, perPage: 3) {
        media (search: $search, type: ${mediaType}) {
          id
          title {
            romaji
            english
          }
          startDate {
            year
          }
          averageScore
          coverImage {
            large
          }
          staff(perPage: 3) {
            edges {
              role
              node {
                name {
                  full
                }
              }
            }
          }
        }
      }
    }
  `;

  try {
    const response = await axios.post(
      ANILIST_API_URL,
      {
        query: graphqlQuery,
        variables: { search: cleanedQuery },
      },
      {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      }
    );

    const mediaList = response.data?.data?.Page?.media || [];
    
    return mediaList.map((item: any) => {
      let author = undefined;
      if (item.staff && item.staff.edges) {
        const creatorEdge = item.staff.edges.find((edge: any) => 
          edge.role?.toLowerCase().includes('original creator') || 
          edge.role?.toLowerCase().includes('story') || 
          edge.role?.toLowerCase().includes('art') || 
          edge.role?.toLowerCase().includes('director')
        );
        if (creatorEdge && creatorEdge.node && creatorEdge.node.name) {
          author = creatorEdge.node.name.full;
        } else if (item.staff.edges.length > 0 && item.staff.edges[0].node && item.staff.edges[0].node.name) {
          author = item.staff.edges[0].node.name.full;
        }
      }

      return {
        id: item.id.toString(),
        title: item.title.english || item.title.romaji || 'Unknown Title',
        releaseYear: item.startDate?.year ? item.startDate.year.toString() : undefined,
        imageUrl: item.coverImage?.large || null,
        source: 'AniList',
        type: (mediaType === 'MANGA' ? 'books' : 'anime') as any,
        author,
        rating: item.averageScore ? item.averageScore / 10 : null,
      };
    });
  } catch (error) {
    console.error('AniList API error:', error);
    return [];
  }
}

/**
 * Extracts an AniList media ID from legacy AniList CDN cover image URLs when present.
 */
export function extractAniListIdFromImageUrl(imageUrl?: string | null): string | null {
  if (!imageUrl) return null;
  const match = imageUrl.match(/anilistcdn\/media\/anime\/cover\/[^/]+\/(?:bx|nx|b)?(\d+)-/i);
  return match ? match[1] : null;
}

function parseExplicitSeasonNumber(title: string): number | null {
  const m1 = title.match(/\bseason\s+(\d+)\b/i);
  if (m1) return Number(m1[1]);
  const m2 = title.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/i);
  if (m2) return Number(m2[1]);
  return null;
}

function isPartOrCour(title: string): boolean {
  return /\b(?:part|cour)\s*[2-9]\b|\b(?:2nd|3rd|4th)\s+(?:part|cour)\b/i.test(title);
}

async function fetchAniListMediaWithRelations(id: number): Promise<any | null> {
  const graphqlQuery = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id
        format
        episodes
        startDate {
          year
          month
          day
        }
        title {
          romaji
          english
        }
        coverImage {
          medium
          large
        }
        relations {
          edges {
            relationType
            node {
              id
              type
              format
              episodes
              startDate {
                year
                month
                day
              }
              title {
                romaji
                english
              }
              coverImage {
                medium
                large
              }
            }
          }
        }
      }
    }
  `;

  const response = await axios.post(
    ANILIST_API_URL,
    { query: graphqlQuery, variables: { id } },
    {
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      timeout: 8000,
    }
  );
  return response.data?.data?.Media ?? null;
}

/**
 * Resolves anime TV season entries from AniList starting at the selected anime ID.
 * Follows only forward TV SEQUEL links (excluding movies, OVAs, specials, and spin-offs)
 * and keeps split cours grouped under their parent season number.
 */
export async function fetchAniListAnimeSeasons(anilistId: string): Promise<Season[]> {
  const numericId = Number(anilistId);
  if (!Number.isFinite(numericId)) {
    throw new Error('Invalid AniList ID.');
  }

  const root = await fetchAniListMediaWithRelations(numericId);
  if (!root) return [];

  // Standalone anime films/OVAs/specials do not have numbered TV seasons
  if (root.format !== 'TV' && root.format !== 'TV_SHORT') {
    return [];
  }

  const chain: any[] = [root];
  const visited = new Set<number>([root.id]);
  let current = root;
  const MAX_HOPS = 12;

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const sequels = (current.relations?.edges || [])
      .filter(
        (e: any) =>
          e?.relationType === 'SEQUEL' &&
          e?.node?.type === 'ANIME' &&
          (e?.node?.format === 'TV' || e?.node?.format === 'TV_SHORT') &&
          !visited.has(e.node.id)
      )
      .map((e: any) => e.node)
      .sort((a: any, b: any) => (a.startDate?.year || 9999) - (b.startDate?.year || 9999));

    if (sequels.length === 0) break;
    const nextNode = sequels[0];
    visited.add(nextNode.id);

    const hasScheduleOrEpisodes =
      (typeof nextNode.episodes === 'number' && nextNode.episodes > 0) ||
      Boolean(nextNode.startDate?.year);
    if (!hasScheduleOrEpisodes) break;

    const fullNext = await fetchAniListMediaWithRelations(nextNode.id);
    if (!fullNext) break;
    chain.push(fullNext);
    current = fullNext;
  }

  let currentSeasonNum = 0;
  return chain.map((m, idx) => {
    const title = m.title?.english || m.title?.romaji || `Season ${idx + 1}`;
    const explicit = parseExplicitSeasonNumber(title);
    if (idx === 0) {
      currentSeasonNum = explicit ?? 1;
    } else if (isPartOrCour(title)) {
      // Preserve parent seasonNumber for split cours/parts
    } else if (explicit !== null && explicit >= currentSeasonNum) {
      currentSeasonNum = explicit;
    } else {
      currentSeasonNum += 1;
    }

    const d = m.startDate;
    const airDate = d?.year
      ? `${d.year}${
          d.month
            ? `-${String(d.month).padStart(2, '0')}${
                d.day ? `-${String(d.day).padStart(2, '0')}` : ''
              }`
            : ''
        }`
      : null;

    return {
      id: createSeasonId(),
      seasonNumber: currentSeasonNum,
      name: title,
      status: 'not_started' as const,
      airDate,
      episodeCount: typeof m.episodes === 'number' ? m.episodes : null,
      posterPath: m.coverImage?.medium || m.coverImage?.large || null,
      providerId: String(m.id),
      provider: 'anilist' as const,
    };
  });
}
