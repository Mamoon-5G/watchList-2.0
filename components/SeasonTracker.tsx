"use client"

import React, { useState, useRef, useCallback } from 'react';
import { SearchResult, Season, SeasonStatus, WatchlistItem } from '@/lib/types';
import { useModalFocus } from '@/lib/useModalFocus';
import {
  createSeasonId,
  getNextSeasonNumber,
  getSeasonProgress,
  isSeasonTrackingActive,
  mergeRefreshedSeasons,
  normalizeSeasons,
  SeasonProgress,
  validateSeasonEntry,
} from '@/lib/seasonUtils';
import { fetchTMDBSeasons, findTMDBSeriesMatch } from '@/lib/tmdb';
import {
  extractAniListIdFromImageUrl,
  fetchAniListAnimeSeasons,
  searchAniListOptions,
} from '@/lib/anilist';
import {
  Check,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';

export interface SaveSeasonsPayload {
  seasonTrackingEnabled: boolean;
  seasons: Season[];
  tmdbId?: number | null;
  anilistId?: string | null;
}

interface SeasonTrackerProps {
  item: WatchlistItem | null;
  isOwner: boolean;
  onClose: () => void;
  onSave: (itemId: string, payload: SaveSeasonsPayload) => Promise<void>;
}

const STATUS_OPTIONS: ReadonlyArray<{
  value: SeasonStatus;
  label: string;
  activeClass: string;
  badgeClass: string;
}> = [
  {
    value: 'not_started',
    label: 'Not Started',
    activeClass: 'bg-neutral-700 text-white dark:bg-neutral-200 dark:text-neutral-900',
    badgeClass: 'bg-neutral-200/70 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400',
  },
  {
    value: 'watching',
    label: 'Watching',
    activeClass: 'bg-indigo-500 text-white',
    badgeClass: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
  },
  {
    value: 'watched',
    label: 'Watched',
    activeClass: 'bg-emerald-500 text-white',
    badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  },
  {
    value: 'skipped',
    label: 'Skipped',
    activeClass: 'bg-amber-500/90 text-white',
    badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  },
];

function getStatusMeta(status: SeasonStatus) {
  return STATUS_OPTIONS.find((opt) => opt.value === status) ?? STATUS_OPTIONS[0];
}

export function SeasonTracker({ item, isOwner, onClose, onSave }: SeasonTrackerProps) {
  return (
    <AnimatePresence>
      {item && (
        <SeasonTrackerDialog
          key={item.id}
          item={item}
          isOwner={isOwner}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </AnimatePresence>
  );
}

function SeasonTrackerDialog({
  item,
  isOwner,
  onClose,
  onSave,
}: {
  item: WatchlistItem;
  isOwner: boolean;
  onClose: () => void;
  onSave: (itemId: string, payload: SaveSeasonsPayload) => Promise<void>;
}) {
  const seasons = normalizeSeasons(item.seasons);
  const trackingActive = isSeasonTrackingActive(item);
  const progress = getSeasonProgress(item);

  const [newNumber, setNewNumber] = useState(() => String(getNextSeasonNumber(seasons)));
  const [newName, setNewName] = useState('');
  const [newStatus, setNewStatus] = useState<SeasonStatus>('not_started');
  const [addError, setAddError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNumber, setEditNumber] = useState('');
  const [editName, setEditName] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isFetchingMetadata, setIsFetchingMetadata] = useState(false);
  const [metadataError, setMetadataError] = useState<string | null>(null);
  const [metadataNotice, setMetadataNotice] = useState<string | null>(null);
  const [matchCandidates, setMatchCandidates] = useState<SearchResult[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);

  const handleModalEscape = useCallback(() => {
    if (editingId) {
      setEditingId(null);
      setEditError(null);
    } else if (confirmDeleteId) {
      setConfirmDeleteId(null);
    } else {
      onClose();
    }
  }, [editingId, confirmDeleteId, onClose]);

  useModalFocus(true, panelRef, handleModalEscape);

  const persist = async (payload: SaveSeasonsPayload): Promise<boolean> => {
    if (!isOwner || isSaving) return false;
    setIsSaving(true);
    try {
      await onSave(item.id, payload);
      return true;
    } catch {
      // onSave surfaces user-facing toast feedback
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const applyFetchedSeasons = async (
    fetchedSeasons: Season[],
    providerUpdates: { tmdbId?: number | null; anilistId?: string | null }
  ) => {
    const { merged, addedCount, missingFromProviderCount } = mergeRefreshedSeasons(seasons, fetchedSeasons);

    await onSave(item.id, {
      seasonTrackingEnabled: true,
      seasons: merged,
      ...providerUpdates,
    });
    setNewNumber(String(getNextSeasonNumber(merged)));

    if (merged.length === 0) {
      setMetadataNotice('No numbered seasons found from metadata provider. You can add seasons manually below.');
      return;
    }

    const parts: string[] = [];
    if (seasons.length === 0) {
      parts.push(`Loaded ${addedCount} ${addedCount === 1 ? 'season' : 'seasons'}.`);
    } else if (addedCount > 0) {
      parts.push(`Added ${addedCount} new ${addedCount === 1 ? 'season' : 'seasons'}.`);
    } else {
      parts.push('Seasons are up to date.');
    }

    if (missingFromProviderCount > 0) {
      parts.push(
        `${missingFromProviderCount} previously stored ${
          missingFromProviderCount === 1 ? 'season' : 'seasons'
        } no longer returned by the provider ${missingFromProviderCount === 1 ? 'was' : 'were'} preserved.`
      );
    }

    setMetadataNotice(parts.join(' '));
    toast.success(addedCount > 0 ? `Synced ${addedCount} new season(s)` : 'Seasons refreshed');
  };

  const fetchAndSyncByProvider = async (
    targetTmdbId?: number | null,
    targetAnilistId?: string | null
  ) => {
    if (!item) return;
    if (item.type === 'series') {
      if (targetTmdbId) {
        const fetched = await fetchTMDBSeasons(targetTmdbId);
        await applyFetchedSeasons(fetched, { tmdbId: targetTmdbId });
        return;
      }

      const { matchedId, candidates } = await findTMDBSeriesMatch(item);
      if (matchedId) {
        const fetched = await fetchTMDBSeasons(matchedId);
        await applyFetchedSeasons(fetched, { tmdbId: matchedId });
        return;
      }

      await onSave(item.id, { seasonTrackingEnabled: true, seasons });
      if (candidates.length > 0) {
        setMatchCandidates(candidates);
        setMetadataNotice('Confirm the matching series below to load seasons, or manage seasons manually.');
      } else {
        setMetadataNotice('No TMDB match found. You can add seasons manually below.');
      }
      return;
    }

    // Anime prefers AniList ID so sequel chains group cleanly, falling back to TMDB when unavailable
    const resolvedAniListId = targetAnilistId || extractAniListIdFromImageUrl(item.imageUrl);
    if (resolvedAniListId) {
      let fetched = await fetchAniListAnimeSeasons(resolvedAniListId);
      const resolvedTmdb = targetTmdbId ?? null;
      if (fetched.length === 0 && resolvedTmdb) {
        fetched = await fetchTMDBSeasons(resolvedTmdb);
      }
      await applyFetchedSeasons(fetched, {
        anilistId: resolvedAniListId,
        ...(resolvedTmdb ? { tmdbId: resolvedTmdb } : {}),
      });
      return;
    }

    if (targetTmdbId) {
      const fetched = await fetchTMDBSeasons(targetTmdbId);
      await applyFetchedSeasons(fetched, { tmdbId: targetTmdbId });
      return;
    }

    const [aniCandidates, tmdbMatch] = await Promise.all([
      searchAniListOptions(item.name, 'ANIME'),
      findTMDBSeriesMatch({ ...item, type: 'anime' }),
    ]);

    if (tmdbMatch.matchedId) {
      const fetched = await fetchTMDBSeasons(tmdbMatch.matchedId);
      await applyFetchedSeasons(fetched, { tmdbId: tmdbMatch.matchedId });
      return;
    }

    const combinedCandidates = [...aniCandidates, ...tmdbMatch.candidates];
    await onSave(item.id, { seasonTrackingEnabled: true, seasons });
    if (combinedCandidates.length > 0) {
      setMatchCandidates(combinedCandidates);
      setMetadataNotice('Select the matching anime entry below to load seasons, or manage manually.');
    } else {
      setMetadataNotice('Could not find an automatic match. You can add seasons manually below.');
    }
  };

  const runProviderFetch = async (action: () => Promise<void>, fallbackErrorMessage: string, saveOnError = false) => {
    if (!item) return;
    setIsFetchingMetadata(true);
    setMetadataError(null);
    setMetadataNotice(null);
    setMatchCandidates([]);
    try {
      await action();
    } catch (err) {
      console.error('Season metadata fetch error:', err);
      if (saveOnError) {
        try {
          await onSave(item.id, { seasonTrackingEnabled: true, seasons });
        } catch {
          // onSave already surfaces toast feedback; keep metadataError visible
        }
      }
      setMetadataError(fallbackErrorMessage);
    } finally {
      setIsFetchingMetadata(false);
    }
  };

  const handleToggleTracking = async () => {
    if (!item || !isOwner || isSaving || isFetchingMetadata) return;

    if (trackingActive) {
      setMatchCandidates([]);
      setMetadataError(null);
      setMetadataNotice(null);
      await persist({ seasonTrackingEnabled: false, seasons });
      return;
    }

    if (seasons.length > 0) {
      await persist({ seasonTrackingEnabled: true, seasons });
      return;
    }

    await runProviderFetch(
      () => fetchAndSyncByProvider(item.tmdbId, item.anilistId),
      'Failed to retrieve seasons from metadata provider. You can retry or add seasons manually.',
      true
    );
  };

  const handleRefreshSeasons = async () => {
    if (!item || !isOwner || isSaving || isFetchingMetadata) return;
    await runProviderFetch(
      () => fetchAndSyncByProvider(item.tmdbId, item.anilistId),
      'Failed to refresh seasons. Your existing season progress has been preserved.'
    );
  };

  const handleSelectCandidate = async (candidate: SearchResult) => {
    if (!isOwner || isSaving || isFetchingMetadata) return;
    await runProviderFetch(
      () =>
        candidate.source === 'TMDB'
          ? fetchAndSyncByProvider(Number(candidate.id), null)
          : fetchAndSyncByProvider(null, candidate.id),
      'Could not load seasons for the selected match. Please try again or add manually.'
    );
  };

  const handleAddSeason = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || isSaving) return;

    const parsedNum = Number(newNumber.trim());
    const trimmedName = newName.trim();
    const validationError = validateSeasonEntry(seasons, {
      seasonNumber: parsedNum,
      name: trimmedName,
    });

    if (validationError) {
      setAddError(validationError);
      return;
    }

    setAddError(null);
    const added: Season = {
      id: createSeasonId(),
      seasonNumber: parsedNum,
      name: trimmedName || `Season ${parsedNum}`,
      status: newStatus,
      airDate: null,
      episodeCount: null,
      posterPath: null,
      providerId: null,
      provider: 'manual',
    };

    const nextSeasons = normalizeSeasons([...seasons, added]);
    if (await persist({ seasonTrackingEnabled: true, seasons: nextSeasons })) {
      setNewName('');
      setNewStatus('not_started');
      setNewNumber(String(getNextSeasonNumber(nextSeasons)));
    }
  };

  const handleChangeSeasonStatus = async (seasonId: string, status: SeasonStatus) => {
    if (!isOwner || isSaving) return;
    const nextSeasons = seasons.map((s) => (s.id === seasonId ? { ...s, status } : s));
    await persist({ seasonTrackingEnabled: true, seasons: nextSeasons });
  };

  const startEdit = (season: Season) => {
    setConfirmDeleteId(null);
    setEditingId(season.id);
    setEditNumber(String(season.seasonNumber));
    setEditName(season.name);
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent, seasonId: string) => {
    e.preventDefault();
    if (!isOwner || isSaving) return;

    const parsedNum = Number(editNumber.trim());
    const trimmedName = editName.trim();
    const validationError = validateSeasonEntry(
      seasons,
      { seasonNumber: parsedNum, name: trimmedName },
      seasonId
    );

    if (validationError) {
      setEditError(validationError);
      return;
    }

    const nextSeasons = normalizeSeasons(
      seasons.map((s) =>
        s.id === seasonId
          ? { ...s, seasonNumber: parsedNum, name: trimmedName || `Season ${parsedNum}` }
          : s
      )
    );

    setEditError(null);
    if (await persist({ seasonTrackingEnabled: true, seasons: nextSeasons })) {
      setEditingId(null);
    }
  };

  const handleDeleteSeason = async (seasonId: string) => {
    if (!isOwner || isSaving) return;
    const nextSeasons = seasons.filter((s) => s.id !== seasonId);
    if (await persist({ seasonTrackingEnabled: true, seasons: nextSeasons })) {
      setConfirmDeleteId(null);
    }
  };

  return (
    <motion.div
      key="season-tracker-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="season-tracker-title"
    >
      <motion.div
        ref={panelRef}
        tabIndex={-1}
        key="season-tracker-panel"
        initial={{ opacity: 0, y: 24, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.98 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl bg-white dark:bg-[#121316] border border-neutral-200 dark:border-neutral-800 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden outline-none"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-9 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700" />
        </div>

        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200/70 dark:border-neutral-800/80 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2
                id="season-tracker-title"
                className="text-base sm:text-lg font-bold text-neutral-900 dark:text-white truncate"
              >
                {item.name}
              </h2>
              <span
                title="Overall watchlist status (controlled independently on the card)"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider border ${
                  item.watched
                    ? 'bg-emerald-100/60 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400 border-emerald-500/25'
                    : 'bg-amber-100/60 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 border-amber-500/25'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${item.watched ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                {item.watched ? 'Finished' : 'Pending'}
              </span>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 capitalize">
              {item.type}
              {item.releaseYear ? ` · ${item.releaseYear}` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
            aria-label="Close season tracker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          <SeasonSummaryCard
            isOwner={isOwner}
            trackingActive={trackingActive}
            progress={progress}
            isBusy={isSaving || isFetchingMetadata}
            isFetching={isFetchingMetadata}
            onToggleTracking={handleToggleTracking}
            onRefreshSeasons={handleRefreshSeasons}
          />

          {metadataError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 flex items-center justify-between gap-3">
              <p className="text-xs text-red-600 dark:text-red-400">{metadataError}</p>
              {isOwner && (
                <button
                  type="button"
                  onClick={handleRefreshSeasons}
                  className="px-2.5 py-1 rounded-md bg-red-500 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {metadataNotice && !metadataError && (
            <div className="px-3 py-2 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-900/40 text-xs text-indigo-700 dark:text-indigo-300">
              {metadataNotice}
            </div>
          )}

          {isOwner && matchCandidates.length > 0 && (
            <CandidateMatchPicker
              candidates={matchCandidates}
              disabled={isFetchingMetadata}
              onSelect={handleSelectCandidate}
              onDismiss={() => setMatchCandidates([])}
            />
          )}

          {!trackingActive ? (
            <div className="py-8 px-4 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-xl text-center space-y-3">
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {isOwner
                  ? 'Season tracking is off. Enable it to retrieve seasons automatically or track your viewing history season by season.'
                  : 'Season tracking is not enabled for this title.'}
              </p>
              {isOwner && (
                <button
                  type="button"
                  disabled={isSaving || isFetchingMetadata}
                  onClick={handleToggleTracking}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isFetchingMetadata || isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Layers className="w-3.5 h-3.5" />
                  )}
                  Enable Season Tracking
                </button>
              )}
            </div>
          ) : (
            <>
              {isFetchingMetadata && seasons.length === 0 ? (
                <div className="py-8 flex flex-col items-center justify-center gap-2 text-neutral-500">
                  <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
                  <p className="text-xs">Retrieving season information...</p>
                </div>
              ) : seasons.length === 0 ? (
                <div className="py-6 px-4 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-xl text-center">
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    No seasons retrieved yet. Try refreshing metadata or add seasons manually below.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {seasons.map((season) =>
                    editingId === season.id && isOwner ? (
                      <SeasonEditRow
                        key={season.id}
                        editNumber={editNumber}
                        editName={editName}
                        editError={editError}
                        isSaving={isSaving}
                        onNumberChange={(val) => {
                          setEditNumber(val);
                          if (editError) setEditError(null);
                        }}
                        onNameChange={(val) => {
                          setEditName(val);
                          if (editError) setEditError(null);
                        }}
                        onCancel={() => {
                          setEditingId(null);
                          setEditError(null);
                        }}
                        onSubmit={(e) => handleSaveEdit(e, season.id)}
                      />
                    ) : (
                      <SeasonCard
                        key={season.id}
                        season={season}
                        isOwner={isOwner}
                        isSaving={isSaving}
                        isConfirmingDelete={confirmDeleteId === season.id}
                        onStartEdit={() => startEdit(season)}
                        onRequestDelete={() => {
                          setEditingId(null);
                          setConfirmDeleteId(season.id);
                        }}
                        onCancelDelete={() => setConfirmDeleteId(null)}
                        onConfirmDelete={() => handleDeleteSeason(season.id)}
                        onChangeStatus={(status) => handleChangeSeasonStatus(season.id, status)}
                      />
                    )
                  )}
                </div>
              )}

              {isOwner && (
                <form
                  onSubmit={handleAddSeason}
                  className="pt-3 border-t border-neutral-200/70 dark:border-neutral-800/80 space-y-2"
                >
                  <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                    Add Season Manually
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="flex gap-2 flex-1">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        required
                        value={newNumber}
                        onChange={(e) => {
                          setNewNumber(e.target.value);
                          if (addError) setAddError(null);
                        }}
                        aria-label="Season number"
                        placeholder="#"
                        className="w-16 shrink-0 px-2.5 py-2 rounded-lg bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 focus:border-indigo-500 outline-none text-xs font-medium text-neutral-900 dark:text-white"
                      />
                      <input
                        type="text"
                        value={newName}
                        onChange={(e) => {
                          setNewName(e.target.value);
                          if (addError) setAddError(null);
                        }}
                        aria-label="Season name"
                        placeholder="Season name (e.g. Part 2, OVA)"
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 focus:border-indigo-500 outline-none text-xs text-neutral-900 dark:text-white placeholder:text-neutral-400"
                      />
                    </div>
                    <div className="flex gap-2">
                      <select
                        value={newStatus}
                        onChange={(e) => setNewStatus(e.target.value as SeasonStatus)}
                        aria-label="Initial season status"
                        className="px-2.5 py-2 rounded-lg bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 focus:border-indigo-500 outline-none text-xs text-neutral-900 dark:text-white"
                      >
                        {STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={isSaving}
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    </div>
                  </div>
                  {addError && <p className="text-[11px] text-red-500 font-medium px-0.5">{addError}</p>}
                </form>
              )}
            </>
              )}
            </div>
          </motion.div>
        </motion.div>
  );
}

function SeasonSummaryCard({
  isOwner,
  trackingActive,
  progress,
  isBusy,
  isFetching,
  onToggleTracking,
  onRefreshSeasons,
}: {
  isOwner: boolean;
  trackingActive: boolean;
  progress: SeasonProgress | null;
  isBusy: boolean;
  isFetching: boolean;
  onToggleTracking: () => void;
  onRefreshSeasons: () => void;
}) {
  return (
    <div className="rounded-xl bg-neutral-100/70 dark:bg-neutral-900/80 border border-neutral-200/70 dark:border-neutral-800/80 p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-indigo-500 shrink-0" />
          <div>
            <p className="text-xs font-bold text-neutral-900 dark:text-white">Season Tracking</p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Personal progress per season · independent from overall title status
            </p>
          </div>
        </div>

        {isOwner && (
          <button
            type="button"
            role="switch"
            aria-checked={trackingActive}
            aria-label="Toggle season tracking"
            disabled={isBusy}
            onClick={onToggleTracking}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${
              trackingActive ? 'bg-indigo-500' : 'bg-neutral-300 dark:bg-neutral-700'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition duration-200 ${
                trackingActive ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        )}
      </div>

      {trackingActive && progress && (
        <div className="space-y-2 pt-2 border-t border-neutral-200/60 dark:border-neutral-800">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                {progress.watchedCount}/{progress.totalCount} watched
              </span>
              {progress.watchingCount > 0 && (
                <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                  {progress.watchingCount} watching
                </span>
              )}
              {progress.skippedCount > 0 && (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  {progress.skippedCount} skipped
                </span>
              )}
            </div>

            {isOwner && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onRefreshSeasons}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:border-indigo-500/60 hover:text-indigo-500 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isFetching ? 'animate-spin' : ''}`} />
                Refresh Seasons
              </button>
            )}
          </div>

          <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden flex">
            {progress.watchedPercentage > 0 && (
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${progress.watchedPercentage}%` }}
              />
            )}
            {progress.watchingPercentage > 0 && (
              <div
                className="h-full bg-indigo-500 transition-all duration-300"
                style={{ width: `${progress.watchingPercentage}%` }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SeasonThumbnail({
  imageUrl,
  title,
  size,
}: {
  imageUrl?: string | null;
  title: string;
  size: 'sm' | 'md';
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const failed = Boolean(imageUrl && failedUrl === imageUrl);
  const sizeClass = size === 'sm' ? 'w-8 h-11' : 'w-9 h-12';
  const [w, h] = size === 'sm' ? [32, 44] : [36, 48];

  if (!imageUrl || failed) {
    return (
      <div className={`${sizeClass} rounded bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-neutral-400 shrink-0`}>
        <Layers className="w-3.5 h-3.5" />
      </div>
    );
  }

  return (
    <img
      src={imageUrl}
      alt={title}
      width={w}
      height={h}
      loading="lazy"
      decoding="async"
      onError={() => setFailedUrl(imageUrl)}
      className={`${sizeClass} rounded object-cover bg-neutral-200 dark:bg-neutral-800 shrink-0`}
    />
  );
}

function CandidateMatchPicker({
  candidates,
  disabled,
  onSelect,
  onDismiss,
}: {
  candidates: SearchResult[];
  disabled: boolean;
  onSelect: (candidate: SearchResult) => void;
  onDismiss: () => void;
}) {
  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-800 dark:text-neutral-200">
          <Search className="w-3.5 h-3.5 text-indigo-500" />
          Confirm matching title
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="text-[11px] font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
        >
          Manage manually
        </button>
      </div>
      <div className="space-y-1.5 max-h-52 overflow-y-auto">
        {candidates.map((candidate) => (
          <button
            key={`${candidate.source}-${candidate.id}`}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(candidate)}
            className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800/80 transition-colors text-left cursor-pointer disabled:opacity-50"
          >
            <SeasonThumbnail imageUrl={candidate.imageUrl} title={candidate.title} size="md" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-neutral-900 dark:text-white truncate">{candidate.title}</p>
              <div className="flex items-center gap-2 mt-0.5">
                {candidate.releaseYear && <span className="text-[11px] text-neutral-500">{candidate.releaseYear}</span>}
                <span className="uppercase text-[9px] tracking-wider font-bold px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-indigo-500">
                  {candidate.source}
                </span>
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function SeasonEditRow({
  editNumber,
  editName,
  editError,
  isSaving,
  onNumberChange,
  onNameChange,
  onCancel,
  onSubmit,
}: {
  editNumber: string;
  editName: string;
  editError: string | null;
  isSaving: boolean;
  onNumberChange: (val: string) => void;
  onNameChange: (val: string) => void;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <form
      onSubmit={onSubmit}
      className="p-3 rounded-xl border border-indigo-500/40 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-2"
    >
      <div className="flex gap-2">
        <input
          type="number"
          min={0}
          step={1}
          required
          value={editNumber}
          onChange={(e) => onNumberChange(e.target.value)}
          aria-label="Edit season number"
          className="w-20 shrink-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 focus:border-indigo-500 outline-none text-xs font-medium"
        />
        <input
          type="text"
          value={editName}
          onChange={(e) => onNameChange(e.target.value)}
          aria-label="Edit season name"
          placeholder="Season name"
          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 focus:border-indigo-500 outline-none text-xs"
        />
      </div>
      {editError && <p className="text-[11px] text-red-500 font-medium">{editError}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1 rounded-md text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isSaving}
          className="px-3 py-1 rounded-md bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          Save
        </button>
      </div>
    </form>
  );
}

function SeasonCard({
  season,
  isOwner,
  isSaving,
  isConfirmingDelete,
  onStartEdit,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onChangeStatus,
}: {
  season: Season;
  isOwner: boolean;
  isSaving: boolean;
  isConfirmingDelete: boolean;
  onStartEdit: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
  onChangeStatus: (status: SeasonStatus) => void;
}) {
  const statusMeta = getStatusMeta(season.status);

  return (
    <div className="p-3 rounded-xl border border-neutral-200/70 dark:border-neutral-800/80 bg-neutral-50/60 dark:bg-neutral-900/40 space-y-2.5">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          {season.posterPath && (
            <SeasonThumbnail imageUrl={season.posterPath} title={season.name} size="sm" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 shrink-0">
                S{season.seasonNumber}
              </span>
              <span className="text-xs font-semibold text-neutral-900 dark:text-white truncate">{season.name}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
              {season.airDate && <span>{season.airDate}</span>}
              {season.episodeCount != null && <span>{season.episodeCount} eps</span>}
              {season.provider && (
                <span className="uppercase text-[9px] font-bold tracking-wider text-neutral-400 dark:text-neutral-500">
                  {season.provider}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isOwner && (
            <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${statusMeta.badgeClass}`}>
              {statusMeta.label}
            </span>
          )}

          {isOwner && !isConfirmingDelete && (
            <>
              <button
                type="button"
                disabled={isSaving}
                onClick={onStartEdit}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-indigo-500 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                title="Edit season"
                aria-label={`Edit Season ${season.seasonNumber}`}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={onRequestDelete}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                title="Delete season"
                aria-label={`Delete Season ${season.seasonNumber}`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {isOwner && isConfirmingDelete && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={isSaving}
                onClick={onConfirmDelete}
                className="px-2 py-1 rounded-md bg-red-500 hover:bg-red-600 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
              >
                Delete
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={onCancelDelete}
                className="px-2 py-1 rounded-md text-[10px] font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {isOwner && (
        <div className="grid grid-cols-4 gap-1 bg-neutral-200/50 dark:bg-neutral-800/60 p-1 rounded-lg">
          {STATUS_OPTIONS.map((opt) => {
            const selected = season.status === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={isSaving}
                aria-pressed={selected}
                onClick={() => onChangeStatus(opt.value)}
                className={`px-1.5 py-1 rounded-md text-[10px] sm:text-[11px] font-semibold transition-all flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                  selected ? opt.activeClass : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                {selected && opt.value === 'watched' && <Check className="w-3 h-3 shrink-0" />}
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
