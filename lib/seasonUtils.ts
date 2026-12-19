import { Category, Season, SeasonStatus, WatchlistItem } from './types';

const VALID_STATUSES: ReadonlySet<SeasonStatus> = new Set([
  'not_started',
  'watching',
  'watched',
  'skipped',
]);

/**
 * Only Series and Anime support optional season-level tracking.
 */
export function supportsSeasonTracking(type: Category | string): boolean {
  return type === 'series' || type === 'anime';
}

/**
 * Returns true when season tracking is supported and enabled for an item.
 * If seasonTrackingEnabled is missing on a legacy/experimental document that
 * already has valid season entries, treat tracking as active to preserve progress.
 */
export function isSeasonTrackingActive(
  item: Pick<WatchlistItem, 'type' | 'seasonTrackingEnabled' | 'seasons'>
): boolean {
  if (!supportsSeasonTracking(item.type)) return false;
  if (item.seasonTrackingEnabled === true) return true;
  if (item.seasonTrackingEnabled === false) return false;
  return Array.isArray(item.seasons) && item.seasons.length > 0;
}

/**
 * Normalizes both current Season records and legacy boolean-only season records
 * (`{ watched: boolean }`) without deriving or altering title-level `watched`.
 */
export function normalizeSeasons(seasons?: unknown): Season[] {
  if (!Array.isArray(seasons)) return [];

  return seasons
    .filter(
      (raw): raw is Record<string, unknown> =>
        Boolean(raw && typeof raw === 'object' && typeof (raw as { id?: unknown }).id === 'string')
    )
    .map((s) => {
      const seasonNum = Number.isFinite(Number(s.seasonNumber))
        ? Math.max(0, Math.floor(Number(s.seasonNumber)))
        : 1;
      const trimmedName = typeof s.name === 'string' ? s.name.trim() : '';
      const rawStatus = typeof s.status === 'string' ? (s.status as SeasonStatus) : undefined;
      const status: SeasonStatus =
        rawStatus && VALID_STATUSES.has(rawStatus)
          ? rawStatus
          : s.watched === true
            ? 'watched'
            : 'not_started';
      const rawProviderId = s.providerId;
      const providerId =
        typeof rawProviderId === 'string' || typeof rawProviderId === 'number'
          ? rawProviderId !== ''
            ? rawProviderId
            : null
          : null;

      const provider: Season['provider'] =
        s.provider === 'tmdb' || s.provider === 'anilist' || s.provider === 'manual'
          ? s.provider
          : 'manual';

      return {
        id: s.id as string,
        seasonNumber: seasonNum,
        name: trimmedName || `Season ${seasonNum}`,
        status,
        airDate: typeof s.airDate === 'string' && s.airDate.trim() ? s.airDate.trim() : null,
        episodeCount: Number.isFinite(Number(s.episodeCount)) ? Number(s.episodeCount) : null,
        posterPath: typeof s.posterPath === 'string' && s.posterPath.trim() ? s.posterPath.trim() : null,
        providerId,
        provider,
      };
    })
    .sort((a, b) => a.seasonNumber - b.seasonNumber);
}

export interface SeasonProgress {
  watchedCount: number;
  watchingCount: number;
  skippedCount: number;
  notStartedCount: number;
  totalCount: number;
  watchedPercentage: number;
  watchingPercentage: number;
}

/**
 * Computes personal progress across seasons without conflating skipped seasons
 * with watched seasons or deriving overall title completion.
 */
export function getSeasonProgress(
  item: Pick<WatchlistItem, 'type' | 'seasonTrackingEnabled' | 'seasons'>
): SeasonProgress | null {
  if (!isSeasonTrackingActive(item)) return null;
  const seasons = normalizeSeasons(item.seasons);
  const totalCount = seasons.length;
  let watchedCount = 0;
  let watchingCount = 0;
  let skippedCount = 0;
  let notStartedCount = 0;

  for (const season of seasons) {
    switch (season.status) {
      case 'watched':
        watchedCount++;
        break;
      case 'watching':
        watchingCount++;
        break;
      case 'skipped':
        skippedCount++;
        break;
      default:
        notStartedCount++;
        break;
    }
  }

  return {
    watchedCount,
    watchingCount,
    skippedCount,
    notStartedCount,
    totalCount,
    watchedPercentage: totalCount === 0 ? 0 : Math.round((watchedCount / totalCount) * 100),
    watchingPercentage: totalCount === 0 ? 0 : Math.round((watchingCount / totalCount) * 100),
  };
}

/**
 * Prevents accidental duplicate or ambiguous season entries.
 * Multiple entries may share a seasonNumber only when given distinct names.
 */
export function validateSeasonEntry(
  seasons: Season[],
  candidate: { seasonNumber: number; name?: string },
  excludeId?: string
): string | null {
  if (!Number.isInteger(candidate.seasonNumber) || candidate.seasonNumber < 0) {
    return 'Enter a valid season number (0 or higher).';
  }

  const candidateName = (candidate.name ?? '').trim().toLowerCase();
  const sameNumberSeasons = seasons.filter(
    (s) => s.id !== excludeId && s.seasonNumber === candidate.seasonNumber
  );

  if (sameNumberSeasons.length === 0) {
    return null;
  }

  if (!candidateName) {
    return `Season ${candidate.seasonNumber} already exists. Add a distinct name (e.g. Part 2) to distinguish it.`;
  }

  const hasExactDuplicateName = sameNumberSeasons.some(
    (s) => s.name.trim().toLowerCase() === candidateName
  );
  if (hasExactDuplicateName) {
    return `Season ${candidate.seasonNumber} (${candidate.name?.trim()}) already exists.`;
  }

  return null;
}

/**
 * Merges refreshed provider seasons into existing stored seasons:
 * - Preserves personal statuses (watched, watching, skipped, not_started)
 * - Updates metadata for matched provider seasons
 * - Adds newly discovered seasons as 'not_started'
 * - Preserves manually added seasons and seasons no longer returned by provider
 * - Prevents duplicate entries across repeated refreshes
 */
export function mergeRefreshedSeasons(
  existingRaw: Season[],
  fetchedRaw: Season[]
): {
  merged: Season[];
  addedCount: number;
  updatedCount: number;
  missingFromProviderCount: number;
} {
  const existing = normalizeSeasons(existingRaw);
  const fetchedDeduped: Season[] = [];
  const seenFetchedKeys = new Set<string>();

  for (const item of normalizeSeasons(fetchedRaw)) {
    const dedupeKey =
      item.providerId !== null && item.providerId !== undefined
        ? `${item.provider ?? 'provider'}:${String(item.providerId)}`
        : `num:${item.seasonNumber}:${item.name.trim().toLowerCase()}`;
    if (seenFetchedKeys.has(dedupeKey)) continue;
    seenFetchedKeys.add(dedupeKey);
    fetchedDeduped.push(item);
  }

  const matchedExistingIds = new Set<string>();
  const matchedFetchedKeys = new Set<number>();
  let addedCount = 0;
  let updatedCount = 0;

  const updatedExisting = existing.map((ex) => {
    let matchIdx = -1;

    // 1. Match by stable providerId
    if (ex.providerId !== null && ex.providerId !== undefined) {
      matchIdx = fetchedDeduped.findIndex(
        (f, idx) =>
          !matchedFetchedKeys.has(idx) &&
          f.providerId !== null &&
          f.providerId !== undefined &&
          String(f.providerId) === String(ex.providerId) &&
          (!f.provider || !ex.provider || f.provider === ex.provider)
      );
    }

    // 2. Fallback match for legacy / unlinked entries sharing the exact seasonNumber
    if (matchIdx === -1 && (ex.providerId === null || ex.providerId === undefined)) {
      const sameNumberExistingCount = existing.filter((s) => s.seasonNumber === ex.seasonNumber).length;
      matchIdx = fetchedDeduped.findIndex((f, idx) => {
        if (matchedFetchedKeys.has(idx) || f.seasonNumber !== ex.seasonNumber) return false;
        const exName = ex.name.trim().toLowerCase();
        const fName = f.name.trim().toLowerCase();
        return (
          sameNumberExistingCount === 1 ||
          exName === fName ||
          exName === `season ${ex.seasonNumber}`
        );
      });
    }

    if (matchIdx === -1) {
      return ex;
    }

    matchedExistingIds.add(ex.id);
    matchedFetchedKeys.add(matchIdx);
    const fetched = fetchedDeduped[matchIdx];
    updatedCount++;

    return {
      ...ex,
      seasonNumber: fetched.seasonNumber,
      name: fetched.name || ex.name,
      airDate: fetched.airDate ?? ex.airDate ?? null,
      episodeCount: fetched.episodeCount ?? ex.episodeCount ?? null,
      posterPath: fetched.posterPath ?? ex.posterPath ?? null,
      providerId: fetched.providerId ?? ex.providerId ?? null,
      provider: fetched.provider ?? ex.provider ?? 'manual',
      status: ex.status, // Always preserve personal viewing progress
    };
  });

  const newlyAdded: Season[] = [];
  fetchedDeduped.forEach((f, idx) => {
    if (matchedFetchedKeys.has(idx)) return;
    addedCount++;
    newlyAdded.push({
      ...f,
      id: f.id || createSeasonId(),
      status: 'not_started',
    });
  });

  const missingFromProviderCount = existing.filter(
    (ex) =>
      !matchedExistingIds.has(ex.id) &&
      ex.provider !== 'manual' &&
      ex.providerId !== null &&
      ex.providerId !== undefined
  ).length;

  return {
    merged: normalizeSeasons([...updatedExisting, ...newlyAdded]),
    addedCount,
    updatedCount,
    missingFromProviderCount,
  };
}

export function getNextSeasonNumber(seasons: Season[]): number {
  if (seasons.length === 0) return 1;
  return Math.max(...seasons.map((s) => s.seasonNumber)) + 1;
}

export function createSeasonId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `season-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Sanitizes seasons for Firestore persistence without undefined fields.
 */
export function serializeSeasonsForFirestore(seasons: Season[]): Season[] {
  return normalizeSeasons(seasons).map((s) => ({
    id: s.id,
    seasonNumber: s.seasonNumber,
    name: s.name,
    status: s.status,
    airDate: s.airDate ?? null,
    episodeCount: s.episodeCount ?? null,
    posterPath: s.posterPath ?? null,
    providerId: s.providerId ?? null,
    provider: s.provider ?? 'manual',
  }));
}
