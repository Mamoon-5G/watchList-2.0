import { AdminFirestoreClient } from './firebaseAdmin';
import { WatchlistItem } from './types';
import { findTMDBMatchId, getTMDBDetails } from './tmdb';
import { fetchOMDbMetadata, resolveOMDbApiKey } from './omdb';
import {
  RATING_SYNC_BATCH_SIZE,
  RATING_SYNC_DOC_PATH,
  RATING_SYNC_INTERVAL_DAYS,
  RATING_SYNC_INTERVAL_MS,
  RATING_SYNC_LOCK_TIMEOUT_MS,
} from './syncConfig';

export interface RatingSyncSummary {
  skipped: boolean;
  skipReason?: string;
  usersScanned: number;
  itemsChecked: number;
  updated: number;
  unchanged: number;
  unmatched: number;
  failed: number;
  durationMs: number;
  lastSuccessfulSyncAt: number | null;
  intervalDays: number;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || '');
      const status = err?.response?.status;
      const isRetryable = status === 429 || status >= 500 || /429|timeout|ECONNRESET/i.test(msg);
      if (!isRetryable || attempt === retries) break;
      await sleep(750 * (attempt + 1));
    }
  }
  throw lastErr;
}

/**
 * Computes the minimal Firestore patch for a single movie or series item
 * by comparing newly fetched TMDB + OMDb ratings against stored fields.
 */
export async function computeItemRatingPatch(
  item: WatchlistItem
): Promise<{
  status: 'updated' | 'unchanged' | 'unmatched';
  patch: Record<string, any>;
  changedFields: string[];
}> {
  const tmdbId = item.tmdbId ?? (await withRetry(() => findTMDBMatchId(item)));
  let tmdbDetails: Awaited<ReturnType<typeof getTMDBDetails>> | null = null;

  if (tmdbId) {
    tmdbDetails = await withRetry(() => getTMDBDetails(String(tmdbId), item.type));
  }

  const imdbId = item.imdb_id || tmdbDetails?.imdbId || null;
  let omdbData: Awaited<ReturnType<typeof fetchOMDbMetadata>> | null = null;

  if (resolveOMDbApiKey() && (imdbId || item.name.trim())) {
    omdbData = await withRetry(() =>
      fetchOMDbMetadata({
        imdbId,
        title: imdbId ? null : item.name,
        year: imdbId ? null : item.releaseYear,
        type: item.type === 'series' ? 'series' : 'movie',
      })
    );
  }

  if (!tmdbId && !omdbData) {
    return { status: 'unmatched', patch: {}, changedFields: [] };
  }

  const patch: Record<string, any> = {};
  const changedFields: string[] = [];

  if (!item.tmdbId && tmdbId) {
    patch.tmdbId = tmdbId;
    changedFields.push('tmdbId');
  }

  const resolvedImdbId = imdbId || omdbData?.imdbId || null;
  if (!item.imdb_id && resolvedImdbId) {
    patch.imdb_id = resolvedImdbId;
    changedFields.push('imdb_id');
  }

  const nextTmdbRating = tmdbDetails?.tmdbRating ?? null;
  if (nextTmdbRating !== null && nextTmdbRating !== (item.tmdb_rating ?? null)) {
    patch.tmdb_rating = nextTmdbRating;
    changedFields.push('tmdb_rating');
    if (item.rating !== nextTmdbRating) {
      patch.rating = nextTmdbRating;
    }
  }

  const nextImdbRating = omdbData?.imdbRating ?? null;
  if (nextImdbRating !== null && nextImdbRating !== (item.imdb_rating ?? null)) {
    patch.imdb_rating = nextImdbRating;
    changedFields.push('imdb_rating');
  }

  if (changedFields.length === 0) {
    return { status: 'unchanged', patch: {}, changedFields: [] };
  }

  patch.last_rating_sync_at = Date.now();
  return { status: 'updated', patch, changedFields };
}

/**
 * Executes the weekly rating synchronization across all users' movie and series
 * watchlist documents with optimistic-concurrency locking, idempotency window checks,
 * and minimal-write comparison.
 */
export async function runWeeklyRatingSync(
  db: AdminFirestoreClient,
  options: { force?: boolean } = {}
): Promise<RatingSyncSummary> {
  const startedAt = Date.now();
  const existingSyncDoc = await db.getDoc(RATING_SYNC_DOC_PATH);
  const state = existingSyncDoc?.data ?? {};

  const isRunning = Boolean(state.isRunning);
  const lockStartedAt = typeof state.startedAt === 'number' ? state.startedAt : 0;
  const lockStillFresh = isRunning && startedAt - lockStartedAt < RATING_SYNC_LOCK_TIMEOUT_MS;
  const lastSuccessful =
    typeof state.lastSuccessfulSyncAt === 'number' ? state.lastSuccessfulSyncAt : null;

  if (lockStillFresh) {
    return {
      skipped: true,
      skipReason: 'Sync job is already running.',
      usersScanned: 0,
      itemsChecked: 0,
      updated: 0,
      unchanged: 0,
      unmatched: 0,
      failed: 0,
      durationMs: Date.now() - startedAt,
      lastSuccessfulSyncAt: lastSuccessful,
      intervalDays: RATING_SYNC_INTERVAL_DAYS,
    };
  }

  if (
    !options.force &&
    lastSuccessful !== null &&
    startedAt - lastSuccessful < RATING_SYNC_INTERVAL_MS
  ) {
    return {
      skipped: true,
      skipReason: `Skipped: last successful sync ran within the ${RATING_SYNC_INTERVAL_DAYS}-day interval.`,
      usersScanned: 0,
      itemsChecked: 0,
      updated: 0,
      unchanged: 0,
      unmatched: 0,
      failed: 0,
      durationMs: Date.now() - startedAt,
      lastSuccessfulSyncAt: lastSuccessful,
      intervalDays: RATING_SYNC_INTERVAL_DAYS,
    };
  }

  const lockAcquired = await db.patchDoc(
    RATING_SYNC_DOC_PATH,
    { isRunning: true, startedAt, intervalDays: RATING_SYNC_INTERVAL_DAYS },
    existingSyncDoc ? { updateTime: existingSyncDoc.updateTime } : { exists: false }
  );

  if (!lockAcquired) {
    return {
      skipped: true,
      skipReason: 'Sync job is already running.',
      usersScanned: 0,
      itemsChecked: 0,
      updated: 0,
      unchanged: 0,
      unmatched: 0,
      failed: 0,
      durationMs: Date.now() - startedAt,
      lastSuccessfulSyncAt: lastSuccessful,
      intervalDays: RATING_SYNC_INTERVAL_DAYS,
    };
  }

  let usersScanned = 0;
  let itemsChecked = 0;
  let updated = 0;
  let unchanged = 0;
  let unmatched = 0;
  let failed = 0;
  let lastSuccessfulSyncAt = lastSuccessful;

  try {
    const userDocs = await db.listCollection('users');
    usersScanned = userDocs.length;

    const tasks: Array<{ uid: string; docPath: string; item: WatchlistItem }> = [];

    for (const userDoc of userDocs) {
      const watchlistDocs = await db.listCollection(`users/${userDoc.id}/watchlist`);
      for (const itemDoc of watchlistDocs) {
        const type = itemDoc.data.type;
        if (type === 'movie' || type === 'series') {
          tasks.push({
            uid: userDoc.id,
            docPath: `users/${userDoc.id}/watchlist/${itemDoc.id}`,
            item: { ...(itemDoc.data as WatchlistItem), id: itemDoc.id },
          });
        }
      }
    }

    for (let i = 0; i < tasks.length; i += RATING_SYNC_BATCH_SIZE) {
      const batch = tasks.slice(i, i + RATING_SYNC_BATCH_SIZE);
      await Promise.all(
        batch.map(async ({ uid, docPath, item }) => {
          itemsChecked++;
          try {
            const outcome = await computeItemRatingPatch(item);
            if (outcome.status === 'updated') {
              await db.patchDoc(docPath, outcome.patch);
              updated++;
              console.log(
                `[rating-sync] Updated ${uid}/${item.id} (${item.name}): ${outcome.changedFields.join(', ')}`
              );
            } else if (outcome.status === 'unchanged') {
              unchanged++;
            } else {
              unmatched++;
              console.warn(`[rating-sync] Unmatched ${uid}/${item.id} (${item.name})`);
            }
          } catch (err: any) {
            failed++;
            console.error(
              `[rating-sync] Failed ${uid}/${item.id} (${item.name}):`,
              err?.message || err
            );
          }
        })
      );

      if (i + RATING_SYNC_BATCH_SIZE < tasks.length) {
        await sleep(100);
      }
    }

    const finishedAt = Date.now();
    if (failed === 0 || updated > 0 || unchanged > 0) {
      lastSuccessfulSyncAt = finishedAt;
    }

    await db.patchDoc(RATING_SYNC_DOC_PATH, {
      isRunning: false,
      finishedAt,
      lastSuccessfulSyncAt,
      intervalDays: RATING_SYNC_INTERVAL_DAYS,
      lastRunSummary: {
        usersScanned,
        itemsChecked,
        updated,
        unchanged,
        unmatched,
        failed,
        durationMs: finishedAt - startedAt,
      },
    });

    return {
      skipped: false,
      usersScanned,
      itemsChecked,
      updated,
      unchanged,
      unmatched,
      failed,
      durationMs: finishedAt - startedAt,
      lastSuccessfulSyncAt,
      intervalDays: RATING_SYNC_INTERVAL_DAYS,
    };
  } catch (err: any) {
    await db
      .patchDoc(RATING_SYNC_DOC_PATH, {
        isRunning: false,
        finishedAt: Date.now(),
        lastError: err?.message || String(err),
      })
      .catch(console.error);
    throw err;
  }
}
