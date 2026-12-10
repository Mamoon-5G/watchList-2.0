import type { AdminFirestoreClient } from '../firebaseAdmin';
import { WatchlistItem } from '../types';
import { findTMDBMatchId, getTMDBDetails } from '../tmdb';
import { fetchOMDbMetadata, resolveOMDbApiKey } from '../omdb';

export interface PDramaWriterResolution {
  isPDrama: boolean;
  writer: string | null;
  tmdbId: number | null;
  imdbId: string | null;
}

/**
 * Resolves P-Drama status and writer name for a series item using TMDB primary
 * and OMDb fallback. Returns null writer only if neither provider lists one.
 */
export async function resolvePDramaWriter(
  item: Pick<WatchlistItem, 'name' | 'type' | 'releaseYear' | 'imageUrl' | 'tmdbId' | 'imdb_id' | 'writer'>,
  omdbFetcher?: (params: {
    imdbId?: string | null;
    title?: string | null;
    year?: string | null;
  }) => Promise<{ writer: string | null; imdbId: string | null } | null>
): Promise<PDramaWriterResolution> {
  if (item.type !== 'series') {
    return { isPDrama: false, writer: null, tmdbId: item.tmdbId ?? null, imdbId: item.imdb_id ?? null };
  }

  const tmdbId = item.tmdbId ?? (await findTMDBMatchId(item));
  const details = tmdbId ? await getTMDBDetails(String(tmdbId), 'series') : null;
  const originCountries = details?.originCountries ?? [];
  const isPDrama = originCountries.includes('PK');

  if (!isPDrama) {
    return {
      isPDrama: false,
      writer: null,
      tmdbId: tmdbId ?? null,
      imdbId: details?.imdbId ?? item.imdb_id ?? null,
    };
  }

  // Preserve valid existing writer if already stored
  const existingWriter = typeof item.writer === 'string' && item.writer.trim() ? item.writer.trim() : null;
  let writer = existingWriter || details?.writer || null;
  let imdbId = item.imdb_id || details?.imdbId || null;

  if (!writer) {
    const omdbResult = omdbFetcher
      ? await omdbFetcher({
          imdbId,
          title: imdbId ? null : item.name,
          year: imdbId ? null : item.releaseYear,
        })
      : resolveOMDbApiKey()
        ? await fetchOMDbMetadata({
            imdbId,
            title: imdbId ? null : item.name,
            year: imdbId ? null : item.releaseYear,
            type: 'series',
          }).catch(() => null)
        : null;

    if (omdbResult) {
      if (omdbResult.writer) writer = omdbResult.writer;
      if (!imdbId && omdbResult.imdbId) imdbId = omdbResult.imdbId;
    }
  }

  return {
    isPDrama: true,
    writer,
    tmdbId: tmdbId ?? null,
    imdbId,
  };
}

export interface MigrationResult {
  usersProcessed: number;
  seriesScanned: number;
  pdramasFound: number;
  updated: number;
  skippedExistingWriter: number;
  noWriterAvailable: number;
  failed: number;
  details: Array<{
    uid: string;
    itemId: string;
    name: string;
    status: 'updated' | 'skipped_existing' | 'no_writer' | 'failed';
    writer?: string | null;
    error?: string;
  }>;
}

/**
 * Idempotent migration across all Firestore users to populate `writer`
 * on existing P-Drama series records without overwriting valid existing writers
 * or unrelated metadata.
 */
export async function migrateAllPDramaWriters(
  db: AdminFirestoreClient,
  options: { dryRun?: boolean; targetUid?: string } = {}
): Promise<MigrationResult> {
  const result: MigrationResult = {
    usersProcessed: 0,
    seriesScanned: 0,
    pdramasFound: 0,
    updated: 0,
    skippedExistingWriter: 0,
    noWriterAvailable: 0,
    failed: 0,
    details: [],
  };

  const userIds = options.targetUid
    ? [options.targetUid]
    : (await db.listCollection('users')).map((d) => d.id);

  for (const uid of userIds) {
    result.usersProcessed++;
    const allDocs = await db.listCollection(`users/${uid}/watchlist`);
    const seriesDocs = allDocs.filter((d) => d.data.type === 'series');

    for (const docSnap of seriesDocs) {
      result.seriesScanned++;
      const data = docSnap.data as WatchlistItem;
      const item: WatchlistItem = { ...data, id: docSnap.id };

      try {
        const resolution = await resolvePDramaWriter(item);
        if (!resolution.isPDrama) continue;

        result.pdramasFound++;

        const existingWriter =
          typeof item.writer === 'string' && item.writer.trim() ? item.writer.trim() : null;
        if (existingWriter) {
          result.skippedExistingWriter++;
          result.details.push({
            uid,
            itemId: docSnap.id,
            name: item.name,
            status: 'skipped_existing',
            writer: existingWriter,
          });
          continue;
        }

        if (!resolution.writer) {
          result.noWriterAvailable++;
          result.details.push({
            uid,
            itemId: docSnap.id,
            name: item.name,
            status: 'no_writer',
          });
          continue;
        }

        const patch: Record<string, any> = { writer: resolution.writer };
        if (!item.tmdbId && resolution.tmdbId) patch.tmdbId = resolution.tmdbId;
        if (!item.imdb_id && resolution.imdbId) patch.imdb_id = resolution.imdbId;

        if (!options.dryRun) {
          await db.patchDoc(`users/${uid}/watchlist/${docSnap.id}`, patch);
        }

        result.updated++;
        result.details.push({
          uid,
          itemId: docSnap.id,
          name: item.name,
          status: 'updated',
          writer: resolution.writer,
        });
      } catch (err: any) {
        result.failed++;
        result.details.push({
          uid,
          itemId: docSnap.id,
          name: item.name,
          status: 'failed',
          error: err?.message || String(err),
        });
      }
    }
  }

  return result;
}
