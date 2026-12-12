/**
 * Configurable weekly rating synchronization settings.
 * Override via environment variables without editing application code.
 */
function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export const RATING_SYNC_INTERVAL_DAYS = parsePositiveInt(
  process.env.RATING_SYNC_INTERVAL_DAYS,
  7
);

export const RATING_SYNC_INTERVAL_MS =
  RATING_SYNC_INTERVAL_DAYS * 24 * 60 * 60 * 1000;

export const RATING_SYNC_LOCK_TIMEOUT_MS = parsePositiveInt(
  process.env.RATING_SYNC_LOCK_TIMEOUT_MS,
  15 * 60 * 1000
);

export const RATING_SYNC_BATCH_SIZE = parsePositiveInt(
  process.env.RATING_SYNC_BATCH_SIZE,
  15
);

export const RATING_SYNC_DOC_PATH = 'system/ratingSync';
