"use client"

import * as React from 'react';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { db, auth } from '@/lib/firebase';
import { collection, query, orderBy, onSnapshot, addDoc, updateDoc, doc, deleteDoc } from 'firebase/firestore';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { Category, CustomCountryFilter, CustomFiltersMap, WatchlistItem as WatchlistItemType } from '@/lib/types';
import {
  SecondaryFilter,
  SECONDARY_FILTER_OPTIONS,
  CountryFilterChoice,
  getAvailableCountryChoices,
  hasSecondaryFilters,
  matchesSecondaryFilter,
  getSecondaryFilterLabel,
  sanitizeCustomFilters,
  parseClassificationCacheEntry,
  createClassificationCacheEntry,
  getWatchlistItemDedupeKey,
} from '@/lib/filters';
import { serializeSeasonsForFirestore } from '@/lib/seasonUtils';
import { WatchlistItem } from './WatchlistItem';
import type { SaveSeasonsPayload } from './SeasonTracker';
import type { NewWatchlistItemInput } from './AddItemComposer';
import { ThemeToggle } from './ThemeToggle';
import { useModalFocus } from '@/lib/useModalFocus';
import { findTMDBMatchId, resolveTMDBOriginCountries } from '@/lib/tmdb';
import { fetchEnrichedMediaMetadata, WatchlistMetadataPatch } from '@/lib/metadataClient';
import { resolveBookFormatTags } from '@/lib/books';
import { toast } from 'sonner';
import { LogOut, Share2, Film, Tv, Book, Popcorn, Loader2, Plus, X, Check, Globe, Search } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useRouter } from 'next/navigation';

const AddItemComposer = dynamic(
  () => import('./AddItemComposer').then((mod) => mod.AddItemComposer),
  { ssr: false }
);

const SeasonTracker = dynamic(
  () => import('./SeasonTracker').then((mod) => mod.SeasonTracker),
  { ssr: false }
);

const ORIGIN_COUNTRY_CACHE_KEY = 'watchly_origin_countries_v1';
const HAS_FIREBASE_CONFIG = Boolean(
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY &&
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY !== 'mock-api-key'
);

const PRIMARY_TABS: ReadonlyArray<{ id: Category | 'all'; label: string }> = [
  { id: 'all', label: 'all' },
  { id: 'movie', label: 'movie' },
  { id: 'series', label: 'series' },
  { id: 'anime', label: 'anime' },
  { id: 'books', label: 'books' },
];

const CATEGORIES: ReadonlyArray<Category> = ['movie', 'series', 'anime', 'books'];

/** Maps legacy `'comics'` type entries into `'books'` so tabs and deduplication stay consistent. */
function normalizeCategoryKey(type: Category | string): Category {
  return type === 'comics' ? 'books' : (type as Category);
}

function getOriginCacheKey(item: Pick<WatchlistItemType, 'type' | 'name' | 'releaseYear'>): string {
  return `${item.type}:${item.name.trim().toLowerCase()}:${item.releaseYear ?? ''}`;
}

function readOriginCache(): Record<string, unknown> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ORIGIN_COUNTRY_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function writeOriginCache(cache: Record<string, unknown>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ORIGIN_COUNTRY_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

export function Watchlist({
  profileUid,
  profileUsername,
  initialCustomFilters,
}: {
  profileUid: string;
  profileUsername: string;
  initialCustomFilters?: CustomFiltersMap;
}) {
  const [items, setItems] = useState<WatchlistItemType[]>([]);
  const [loading, setLoading] = useState(HAS_FIREBASE_CONFIG);
  const [isOwner, setIsOwner] = useState(false);
  const [authLoading, setAuthLoading] = useState(HAS_FIREBASE_CONFIG);

  const [activeTab, setActiveTab] = useState<Category | 'all'>('all');
  const [secondaryFilter, setSecondaryFilter] = useState<SecondaryFilter>('all');
  const [customFilters, setCustomFilters] = useState<CustomFiltersMap>(initialCustomFilters ?? {});
  const [isAddFilterOpen, setIsAddFilterOpen] = useState(false);
  const [resolvedCountries, setResolvedCountries] = useState<Record<string, string[]>>({});
  const [resolvingFilterKey, setResolvingFilterKey] = useState<string | null>(null);
  const [seasonTrackerItemId, setSeasonTrackerItemId] = useState<string | null>(null);
  const [hasOpenedSeasonTracker, setHasOpenedSeasonTracker] = useState(false);
  const [pendingDeleteIds, setPendingDeleteIds] = useState<Set<string>>(new Set());

  const deleteTimeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingDeleteIdsRef = useRef<Set<string>>(new Set());
  const itemsRef = useRef<WatchlistItemType[]>([]);
  const activeProfileUidRef = useRef(profileUid);
  const inFlightEnrichIdsRef = useRef<Set<string>>(new Set());
  const reportedDuplicatesRef = useRef<Set<string>>(new Set());
  const resolvedCountriesRef = useRef<Record<string, string[]>>({});
  const attemptedWriterBackfillRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    itemsRef.current = items;
    pendingDeleteIdsRef.current = pendingDeleteIds;
    activeProfileUidRef.current = profileUid;
  }, [items, pendingDeleteIds, profileUid]);

  const router = useRouter();

  const mergeResolvedCountries = useCallback((patch: Record<string, string[]>) => {
    resolvedCountriesRef.current = { ...resolvedCountriesRef.current, ...patch };
    setResolvedCountries(resolvedCountriesRef.current);
  }, []);

  useEffect(() => {
    const timeouts = deleteTimeoutsRef.current;
    return () => {
      timeouts.forEach((timeout, id) => {
        clearTimeout(timeout);
        deleteDoc(doc(db, 'users', profileUid, 'watchlist', id)).catch(console.error);
      });
    };
  }, [profileUid]);

  useEffect(() => {
    if (!HAS_FIREBASE_CONFIG) return;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      setIsOwner(user?.uid === profileUid);
      setAuthLoading(false);
    });
    return () => unsubscribeAuth();
  }, [profileUid]);

  useEffect(() => {
    if (!HAS_FIREBASE_CONFIG) return;

    // Paint cached items in the microtask queue before initial snapshot arrives without triggering cascading effect errors
    let cachedLoaded = false;
    void Promise.resolve().then(() => {
      if (cachedLoaded || typeof window === 'undefined') return;
      try {
        const cachedRaw = window.localStorage.getItem(`watchly_items_v1_${profileUid}`);
        if (cachedRaw) {
          const parsed = JSON.parse(cachedRaw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setItems(parsed);
            setLoading(false);
          }
        }
      } catch {
        // Ignore storage restrictions
      }
    });

    const watchlistQuery = query(
      collection(db, 'users', profileUid, 'watchlist'),
      orderBy('createdAt', 'desc')
    );

    const unsubscribeList = onSnapshot(
      watchlistQuery,
      (snapshot) => {
        cachedLoaded = true;
        const docs = snapshot.docs.map((d) => ({ id: d.id, ...d.data() } as WatchlistItemType));
        setItems(docs);
        setLoading(false);
        try {
          window.localStorage.setItem(`watchly_items_v1_${profileUid}`, JSON.stringify(docs));
        } catch {
          // Ignore storage quota errors
        }
      },
      (error) => {
        cachedLoaded = true;
        console.error('Firestore error:', error);
        toast.error('Failed to load watchlist items.');
        setLoading(false);
      }
    );

    const unsubscribeUser = onSnapshot(
      doc(db, 'users', profileUid),
      (userSnap) => {
        if (userSnap.exists()) {
          setCustomFilters(sanitizeCustomFilters(userSnap.data()?.customFilters));
        }
      },
      (err) => {
        console.error('Failed to subscribe to user filters:', err);
      }
    );

    return () => {
      unsubscribeList();
      unsubscribeUser();
    };
  }, [profileUid]);

  const handleAdd = async (data: NewWatchlistItemInput): Promise<string | null> => {
    if (!isOwner) return null;
    try {
      const docRef = await addDoc(collection(db, 'users', profileUid, 'watchlist'), {
        name: data.name,
        type: data.type,
        watched: data.watched,
        createdAt: Date.now(),
        imageUrl: data.imageUrl || null,
        director: data.director || null,
        ...(data.writer !== undefined ? { writer: data.writer || null } : {}),
        leadActor: data.leadActor || null,
        releaseYear: data.releaseYear || null,
        author: data.author || null,
        rating: data.tmdb_rating ?? data.rating ?? null,
        ...(data.tmdb_rating !== undefined ? { tmdb_rating: data.tmdb_rating } : {}),
        ...(data.imdb_rating !== undefined ? { imdb_rating: data.imdb_rating } : {}),
        ...(data.imdb_id !== undefined ? { imdb_id: data.imdb_id } : {}),
        ...(data.tmdbId ? { tmdbId: data.tmdbId } : {}),
        ...(data.anilistId ? { anilistId: data.anilistId } : {}),
      });
      toast.success('Added to watchlist');
      return docRef.id;
    } catch (err) {
      console.error(err);
      toast.error('Failed to add item');
      return null;
    }
  };

  /** Applies background OMDb metadata safely without overwriting valid fields or deleted items. */
  const handleEnrichItem = useCallback(
    async (docId: string, patch: WatchlistMetadataPatch) => {
      if (!isOwner || !docId || !patch) return;
      if (activeProfileUidRef.current !== profileUid) return;
      if (pendingDeleteIdsRef.current.has(docId) || inFlightEnrichIdsRef.current.has(docId)) return;

      const currentItem = itemsRef.current.find((i) => i.id === docId);
      const safePatch: Partial<Record<keyof WatchlistMetadataPatch, string | number>> = {};

      for (const [key, value] of Object.entries(patch) as Array<
        [keyof WatchlistMetadataPatch, string | number | null | undefined]
      >) {
        if (value === null || value === undefined || value === '') continue;
        const existingValue = currentItem ? currentItem[key] : undefined;
        const isExistingEmpty =
          existingValue === null ||
          existingValue === undefined ||
          (typeof existingValue === 'string' && existingValue.trim() === '');

        if (!currentItem || isExistingEmpty) {
          safePatch[key] = value;
        }
      }

      if (Object.keys(safePatch).length === 0) return;

      inFlightEnrichIdsRef.current.add(docId);
      try {
        await updateDoc(doc(db, 'users', profileUid, 'watchlist', docId), safePatch);
      } catch (err) {
        // Optional enrichment failure must not surface errors after the primary add succeeded
        console.warn(`Optional OMDb enrichment skipped for ${docId}:`, err);
      } finally {
        inFlightEnrichIdsRef.current.delete(docId);
      }
    },
    [isOwner, profileUid]
  );

  const handleToggle = useCallback(
    async (id: string, current: boolean) => {
      if (!isOwner) return;
      try {
        await updateDoc(doc(db, 'users', profileUid, 'watchlist', id), { watched: !current });
      } catch (err) {
        console.error(err);
        toast.error('Failed to update status');
      }
    },
    [isOwner, profileUid]
  );

  const handleSaveSeasons = useCallback(
    async (itemId: string, payload: SaveSeasonsPayload) => {
      if (!isOwner) return;
      try {
        const updatePayload: Record<string, unknown> = {
          seasonTrackingEnabled: payload.seasonTrackingEnabled,
          seasons: serializeSeasonsForFirestore(payload.seasons),
        };
        if (payload.tmdbId !== undefined) updatePayload.tmdbId = payload.tmdbId;
        if (payload.anilistId !== undefined) updatePayload.anilistId = payload.anilistId;

        await updateDoc(doc(db, 'users', profileUid, 'watchlist', itemId), updatePayload);
      } catch (err) {
        console.error(err);
        toast.error('Failed to update seasons');
        throw err;
      }
    },
    [isOwner, profileUid]
  );

  const handleOpenSeasons = useCallback((item: WatchlistItemType) => {
    setHasOpenedSeasonTracker(true);
    setSeasonTrackerItemId(item.id);
  }, []);

  const handleCloseSeasons = useCallback(() => {
    setSeasonTrackerItemId(null);
  }, []);

  const handleDelete = useCallback(
    (id: string, name?: string) => {
      if (!isOwner) return;

      const targetItem = itemsRef.current.find((i) => i.id === id);
      const itemName = name || targetItem?.name || 'Item';

      setPendingDeleteIds((prev) => new Set(prev).add(id));

      const timeoutId = setTimeout(async () => {
        try {
          await deleteDoc(doc(db, 'users', profileUid, 'watchlist', id));
        } catch (err) {
          console.error(err);
          toast.error('Failed to delete item');
        } finally {
          setPendingDeleteIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          deleteTimeoutsRef.current.delete(id);
        }
      }, 3000);

      deleteTimeoutsRef.current.set(id, timeoutId);

      toast(`${itemName} deleted`, {
        duration: 3000,
        action: {
          label: 'Undo',
          onClick: () => {
            const pendingTimeout = deleteTimeoutsRef.current.get(id);
            if (pendingTimeout) {
              clearTimeout(pendingTimeout);
              deleteTimeoutsRef.current.delete(id);
            }
            setPendingDeleteIds((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          },
        },
      });
    },
    [isOwner, profileUid]
  );

  const handleShare = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard API unavailable');
      }
      await navigator.clipboard.writeText(window.location.href);
      toast.success('Link copied to clipboard!');
    } catch {
      toast.error('Could not copy link. Please copy it from the address bar.');
    }
  };

  const handleLogout = async () => {
    try {
      try {
        window.localStorage.removeItem('watchly_auth_username');
      } catch {
        // Ignore storage restrictions
      }
      await signOut(auth);
      toast.success('Logged out');
      router.push('/');
    } catch (err) {
      console.error('Logout error:', err);
      toast.error('Failed to log out. Please try again.');
    }
  };

  const activeCategoryCustomFilters = useMemo<ReadonlyArray<CustomCountryFilter>>(() => {
    if (activeTab === 'movie') return customFilters.movie ?? [];
    if (activeTab === 'series') return customFilters.series ?? [];
    return [];
  }, [activeTab, customFilters]);

  const handleAddCustomFilter = useCallback(
    async (newFilter: CustomCountryFilter) => {
      if (!isOwner || (activeTab !== 'movie' && activeTab !== 'series')) return;
      const existingList = activeTab === 'movie' ? (customFilters.movie ?? []) : (customFilters.series ?? []);
      const nextList = [...existingList, newFilter];
      try {
        await updateDoc(doc(db, 'users', profileUid), {
          [`customFilters.${activeTab}`]: nextList,
        });
        setCustomFilters((prev) => ({ ...prev, [activeTab]: nextList }));
        setSecondaryFilter(newFilter.id as SecondaryFilter);
        toast.success(`Added "${newFilter.label}" tab`);
      } catch (err) {
        console.error('Failed to save custom category:', err);
        toast.error('Failed to save category.');
        throw err;
      }
    },
    [isOwner, activeTab, customFilters, profileUid]
  );

  const handleRemoveCustomFilter = useCallback(
    async (filterId: string, label: string) => {
      if (!isOwner || (activeTab !== 'movie' && activeTab !== 'series')) return;
      const existingList = activeTab === 'movie' ? (customFilters.movie ?? []) : (customFilters.series ?? []);
      const nextList = existingList.filter((f) => f.id !== filterId);
      try {
        await updateDoc(doc(db, 'users', profileUid), {
          [`customFilters.${activeTab}`]: nextList,
        });
        setCustomFilters((prev) => ({ ...prev, [activeTab]: nextList }));
        if (secondaryFilter === filterId) {
          setSecondaryFilter('all');
        }
        toast.success(`Removed "${label}"`);
      } catch (err) {
        console.error('Failed to remove custom category:', err);
        toast.error('Failed to remove category.');
      }
    },
    [isOwner, activeTab, customFilters, profileUid, secondaryFilter]
  );

  const { uniqueItems, duplicateEntries } = useMemo(() => {
    const seen = new Set<string>();
    const unique: WatchlistItemType[] = [];
    const duplicates: Array<{ id: string; dedupeKey: string }> = [];

    for (const item of items) {
      if (pendingDeleteIds.has(item.id)) continue;
      const dedupeKey = getWatchlistItemDedupeKey(item);
      if (seen.has(dedupeKey)) {
        duplicates.push({ id: item.id, dedupeKey });
        continue;
      }
      seen.add(dedupeKey);
      unique.push(item);
    }

    return { uniqueItems: unique, duplicateEntries: duplicates };
  }, [items, pendingDeleteIds]);

  useEffect(() => {
    for (const dup of duplicateEntries) {
      if (!reportedDuplicatesRef.current.has(dup.id)) {
        reportedDuplicatesRef.current.add(dup.id);
        console.info(`[Watchlist] Duplicate entry detected for display (${dup.dedupeKey}): doc ${dup.id}`);
      }
    }
  }, [duplicateEntries]);

  const handleTabChange = useCallback(
    (tab: Category | 'all') => {
      if (tab !== activeTab) {
        setActiveTab(tab);
        setSecondaryFilter('all');
      }
    },
    [activeTab]
  );

  const tabItems = useMemo(() => {
    return uniqueItems.filter(
      (item) => activeTab === 'all' || normalizeCategoryKey(item.type) === activeTab
    );
  }, [uniqueItems, activeTab]);

  const needsClassification =
    HAS_FIREBASE_CONFIG &&
    !loading &&
    hasSecondaryFilters(activeTab) &&
    secondaryFilter !== 'all' &&
    tabItems.length > 0;
  const activeClassificationKey = needsClassification ? `${activeTab}:${secondaryFilter}` : null;
  const isResolvingCountries = Boolean(
    activeClassificationKey && resolvingFilterKey === activeClassificationKey
  );

  // Only classify items when a specific secondary filter (not 'all') is active
  useEffect(() => {
    if (!activeClassificationKey) return;

    const controller = new AbortController();

    void (async () => {
      const now = Date.now();
      const cache = readOriginCache();
      const cachedPatch: Record<string, string[]> = {};
      const toFetch: WatchlistItemType[] = [];

      for (const item of tabItems) {
        if (resolvedCountriesRef.current[item.id] !== undefined) continue;
        const parsed = parseClassificationCacheEntry(cache[getOriginCacheKey(item)], now);
        if (parsed) {
          cachedPatch[item.id] = parsed.tags;
        } else {
          toFetch.push(item);
        }
      }

      if (Object.keys(cachedPatch).length > 0) {
        mergeResolvedCountries(cachedPatch);
      }

      if (toFetch.length === 0 || controller.signal.aborted) {
        return;
      }

      setResolvingFilterKey(activeClassificationKey);
      try {
        const BATCH_SIZE = 8;
        const updatedCache: Record<string, unknown> = { ...cache };

        for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
          if (controller.signal.aborted) break;
          const batch = toFetch.slice(i, i + BATCH_SIZE);
          const results = await Promise.all(
            batch.map(async (item) => ({
              item,
              tags:
                item.type === 'movie' || item.type === 'series'
                  ? await resolveTMDBOriginCountries(item, { signal: controller.signal })
                  : await resolveBookFormatTags(item, { signal: controller.signal }),
            }))
          );

          if (controller.signal.aborted) break;

          const statePatch: Record<string, string[]> = {};
          let cacheMutated = false;

          for (const { item, tags } of results) {
            // Leave API failures uncached so they remain retryable later
            if (tags === null) continue;
            statePatch[item.id] = tags;
            updatedCache[getOriginCacheKey(item)] = createClassificationCacheEntry(tags);
            cacheMutated = true;
          }

          if (Object.keys(statePatch).length > 0) {
            mergeResolvedCountries(statePatch);
          }
          if (cacheMutated) {
            writeOriginCache(updatedCache);
          }
        }
      } finally {
        if (!controller.signal.aborted) {
          setResolvingFilterKey((prev) => (prev === activeClassificationKey ? null : prev));
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [tabItems, activeClassificationKey, mergeResolvedCountries]);

  // Backfill writer/director for unmigrated P-Drama entries when the signed-in owner views Series
  useEffect(() => {
    if (!isOwner || authLoading || loading || !HAS_FIREBASE_CONFIG) return;

    const unmigratedPDramas = uniqueItems.filter((item) => {
      if (item.type !== 'series') return false;
      if (item.writer !== undefined) return false;
      if (attemptedWriterBackfillRef.current.has(item.id)) return false;
      return Boolean(resolvedCountries[item.id]?.includes('PK'));
    });

    if (unmigratedPDramas.length === 0) return;

    (async () => {
      for (const item of unmigratedPDramas) {
        attemptedWriterBackfillRef.current.add(item.id);
        try {
          const tmdbId = item.tmdbId ?? (await findTMDBMatchId(item));
          const enriched = await fetchEnrichedMediaMetadata({
            tmdbId: tmdbId ? String(tmdbId) : null,
            title: item.name,
            releaseYear: item.releaseYear,
            type: 'series',
          });
          const patch: {
            writer: string | null;
            director?: string | null;
            tmdbId?: number;
            imdb_id?: string | null;
          } = { writer: enriched.writer ?? null };
          if (!enriched.writer && !item.director && enriched.director) {
            patch.director = enriched.director;
          }
          if (!item.tmdbId && tmdbId) patch.tmdbId = tmdbId;
          if (!item.imdb_id && enriched.imdb_id) patch.imdb_id = enriched.imdb_id;
          await updateDoc(doc(db, 'users', profileUid, 'watchlist', item.id), patch);
        } catch (err) {
          console.error(`Failed to backfill P-Drama writer for ${item.name}:`, err);
        }
      }
    })();
  }, [isOwner, authLoading, loading, uniqueItems, resolvedCountries, profileUid]);

  const filteredItems = useMemo(() => {
    if (!hasSecondaryFilters(activeTab) || secondaryFilter === 'all') {
      return tabItems;
    }
    return tabItems.filter((item) =>
      matchesSecondaryFilter(
        item.type,
        resolvedCountries[item.id],
        secondaryFilter,
        activeCategoryCustomFilters
      )
    );
  }, [tabItems, activeTab, secondaryFilter, resolvedCountries, activeCategoryCustomFilters]);

  const pendingItems = useMemo(() => filteredItems.filter((item) => !item.watched), [filteredItems]);
  const finishedItems = useMemo(() => filteredItems.filter((item) => item.watched), [filteredItems]);

  // Single-pass grouping keeps All-tab rendering O(N) and preserves array identities for StatusGridSection
  const groupedByCategory = useMemo(() => {
    const groups: Record<
      Category,
      { total: number; pending: WatchlistItemType[]; finished: WatchlistItemType[] }
    > = {
      movie: { total: 0, pending: [], finished: [] },
      series: { total: 0, pending: [], finished: [] },
      anime: { total: 0, pending: [], finished: [] },
      books: { total: 0, pending: [], finished: [] },
    };

    for (const item of uniqueItems) {
      const cat = normalizeCategoryKey(item.type);
      const bucket = groups[cat];
      if (!bucket) continue;
      bucket.total += 1;
      if (item.watched) {
        bucket.finished.push(item);
      } else {
        bucket.pending.push(item);
      }
    }

    return groups;
  }, [uniqueItems]);

  const seasonTrackerItem = useMemo(
    () =>
      seasonTrackerItemId && !pendingDeleteIds.has(seasonTrackerItemId)
        ? items.find((i) => i.id === seasonTrackerItemId) ?? null
        : null,
    [items, pendingDeleteIds, seasonTrackerItemId]
  );

  if (!HAS_FIREBASE_CONFIG) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="p-8 text-center bg-red-50 dark:bg-red-950/30 rounded-2xl border border-red-200 dark:border-red-900/50 max-w-md w-full">
          <h3 className="text-red-800 dark:text-red-400 font-medium mb-2">Firebase Configuration Missing</h3>
          <p className="text-sm text-red-600 dark:text-red-500">
            Please add your Firebase config to the environment variables to view this watchlist.
          </p>
        </div>
      </div>
    );
  }

  // Only wait for Firestore items on initial render; auth resolves in the background without blocking public visitors
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-neutral-400" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-10 pb-6 sm:py-12 flex flex-col min-h-screen">
      {/* Header */}
      <nav className="flex items-center justify-between border-b border-neutral-200/40 dark:border-neutral-800/40 pb-6 mb-8">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-indigo-500 flex items-center justify-center text-white">
            <Tv className="w-4 h-4" />
          </div>
          <span className="text-lg font-black tracking-tighter uppercase text-neutral-900 dark:text-white">
            Watchly
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <button
            onClick={handleShare}
            className="p-2 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg transition-all text-indigo-500"
            aria-label="Share link"
            title="Share link"
          >
            <Share2 className="w-4 h-4" />
          </button>
          <ThemeToggle />
          {!authLoading &&
            (isOwner ? (
              <button
                onClick={handleLogout}
                className="p-2 hover:bg-red-500/10 text-red-500 rounded-lg transition-all cursor-pointer"
                aria-label="Logout"
                title="Logout"
              >
                <LogOut className="w-4 h-4" />
              </button>
            ) : (
              <button
                onClick={() => router.push('/')}
                className="px-3 py-1.5 rounded-lg bg-indigo-500 text-white text-xs font-medium hover:bg-indigo-600 transition-colors shadow-sm"
              >
                Create Mine
              </button>
            ))}
        </div>
      </nav>

      <header className="flex items-center gap-2 animate-slide-down mb-8">
        <h1 className="text-xl sm:text-2xl font-black tracking-tight whitespace-nowrap">
          <span className="uppercase text-neutral-900 dark:text-white">{profileUsername}&apos;s</span>
          <span className="text-indigo-500 ml-1 italic uppercase">Watchlist</span>
        </h1>
        <div className="h-px flex-1 bg-neutral-200/40 dark:bg-neutral-800/40"></div>
        <div className="h-2 w-2 rounded-full bg-pink-400/80"></div>
      </header>

      {isOwner && (
        <div className="space-y-4 relative z-20 mb-6">
          <AddItemComposer
            onAdd={handleAdd}
            onEnrichItem={handleEnrichItem}
            activeTab={activeTab}
          />
        </div>
      )}

      {/* Primary Tabs */}
      <div
        role="tablist"
        aria-label="Watchlist categories"
        className={`grid grid-cols-5 sm:flex sm:justify-center gap-1 sm:gap-2 pb-2 border-b border-neutral-200/40 dark:border-neutral-800/40 px-1 sm:px-0 ${
          hasSecondaryFilters(activeTab) ? 'mb-3 sm:mb-4' : 'mb-6 sm:mb-8'
        }`}
      >
        {PRIMARY_TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onMouseDown={(e) => {
              e.preventDefault();
              handleTabChange(id);
            }}
            onClick={() => handleTabChange(id)}
            className={`flex items-center justify-center sm:flex-none text-center px-1 sm:px-4 py-1.5 rounded-full text-[10px] sm:text-xs font-bold transition-all whitespace-nowrap capitalize cursor-pointer ${
              activeTab === id
                ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 shadow-sm'
                : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Secondary Regional / Format Filters */}
      <AnimatePresence initial={false}>
        {hasSecondaryFilters(activeTab) && (
          <motion.div
            key={`secondary-filters-${activeTab}`}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            className="flex items-center sm:justify-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-1 mb-5 sm:mb-6 px-1 sm:px-0"
            role="tablist"
            aria-label={
              activeTab === 'movie'
                ? 'Movie regional filters'
                : activeTab === 'series'
                  ? 'Series regional filters'
                  : 'Book format filters'
            }
          >
            {SECONDARY_FILTER_OPTIONS[activeTab]?.map((option) => {
              const isSelected = secondaryFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSecondaryFilter(option.id)}
                  className={`px-3 py-1 rounded-full text-[11px] font-medium transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-500 text-white'
                      : 'bg-neutral-200/60 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-neutral-200'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}

            {activeCategoryCustomFilters.map((custom) => {
              const filterId = custom.id as SecondaryFilter;
              const isSelected = secondaryFilter === filterId;
              return (
                <div
                  key={custom.id}
                  className={`inline-flex items-center rounded-full text-[11px] font-medium transition-all duration-200 whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-indigo-500 text-white'
                      : 'bg-neutral-200/60 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-neutral-200'
                  }`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setSecondaryFilter(filterId)}
                    className={`py-1 cursor-pointer ${isOwner ? 'pl-3 pr-1.5' : 'px-3'}`}
                  >
                    {custom.label}
                  </button>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => handleRemoveCustomFilter(custom.id, custom.label)}
                      className={`pr-2 pl-0.5 py-1 rounded-r-full transition-colors cursor-pointer ${
                        isSelected
                          ? 'text-white/80 hover:text-white'
                          : 'text-neutral-400 hover:text-red-500'
                      }`}
                      title={`Remove ${custom.label}`}
                      aria-label={`Remove ${custom.label} filter`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            {isOwner && (activeTab === 'movie' || activeTab === 'series') && (
              <button
                type="button"
                onClick={() => setIsAddFilterOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border border-dashed border-neutral-300 dark:border-neutral-700 text-neutral-500 dark:text-neutral-400 hover:border-indigo-500/60 hover:text-indigo-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Add country category"
                aria-label="Add country category"
              >
                <Plus className="w-3 h-3" />
                Add
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Watchlist Sections */}
      <main className="space-y-6 flex-1">
        {activeTab === 'all' ? (
          <div className="space-y-8 sm:space-y-12">
            {CATEGORIES.map((category) => {
              const { total, pending, finished } = groupedByCategory[category];
              if (total === 0) return null;

              return (
                <div key={category} className="space-y-6 sm:space-y-8">
                  <CategoryHeader category={category} count={total} />

                  {pending.length > 0 && (
                    <StatusGridSection
                      status="pending"
                      items={pending}
                      isOwner={isOwner}
                      resolvedCountries={resolvedCountries}
                      onToggle={handleToggle}
                      onDelete={handleDelete}
                      onOpenSeasons={handleOpenSeasons}
                    />
                  )}

                  {finished.length > 0 && (
                    <StatusGridSection
                      status="finished"
                      items={finished}
                      isOwner={isOwner}
                      resolvedCountries={resolvedCountries}
                      onToggle={handleToggle}
                      onDelete={handleDelete}
                      onOpenSeasons={handleOpenSeasons}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-8 sm:space-y-12">
            <CategoryHeader category={activeTab} count={filteredItems.length} />

            {pendingItems.length > 0 && (
              <StatusGridSection
                status="pending"
                items={pendingItems}
                isOwner={isOwner}
                resolvedCountries={resolvedCountries}
                onToggle={handleToggle}
                onDelete={handleDelete}
                onOpenSeasons={handleOpenSeasons}
              />
            )}

            {finishedItems.length > 0 && (
              <StatusGridSection
                status="finished"
                items={finishedItems}
                isOwner={isOwner}
                resolvedCountries={resolvedCountries}
                onToggle={handleToggle}
                onDelete={handleDelete}
                onOpenSeasons={handleOpenSeasons}
              />
            )}
          </div>
        )}

        {filteredItems.length === 0 && (
          <div className="py-12 border border-dashed border-neutral-200/40 dark:border-neutral-800/40 rounded-2xl text-center mt-4">
            {hasSecondaryFilters(activeTab) && secondaryFilter !== 'all' && isResolvingCountries ? (
              <div className="flex items-center justify-center gap-2 text-neutral-400 dark:text-neutral-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <p className="text-[10px] font-bold uppercase tracking-widest opacity-70">
                  Filtering {activeTab === 'movie' ? 'movies' : activeTab === 'series' ? 'series' : 'books'}...
                </p>
              </div>
            ) : (
              <p className="text-[10px] font-bold text-neutral-400 dark:text-neutral-500 uppercase tracking-widest opacity-50 italic">
                {hasSecondaryFilters(activeTab) && secondaryFilter !== 'all'
                  ? activeTab === 'books'
                    ? `No ${getSecondaryFilterLabel(activeTab, secondaryFilter, activeCategoryCustomFilters).toLowerCase()} yet`
                    : `No ${getSecondaryFilterLabel(activeTab, secondaryFilter, activeCategoryCustomFilters)} ${activeTab === 'movie' ? 'movies' : 'series'} yet`
                  : 'No entries yet'}
              </p>
            )}
          </div>
        )}
      </main>

      {hasOpenedSeasonTracker && (
        <SeasonTracker
          item={seasonTrackerItem}
          isOwner={isOwner}
          onClose={handleCloseSeasons}
          onSave={handleSaveSeasons}
        />
      )}

      {isOwner && isAddFilterOpen && (activeTab === 'movie' || activeTab === 'series') && (
        <CountryFilterModal
          isOpen={isAddFilterOpen}
          category={activeTab}
          existingCustomFilters={activeCategoryCustomFilters}
          onClose={() => setIsAddFilterOpen(false)}
          onAddFilter={handleAddCustomFilter}
        />
      )}

      <footer className="mt-auto flex flex-col gap-2 pt-6 text-[9px] font-bold text-neutral-400/50 dark:text-neutral-500/50 uppercase tracking-[0.2em] text-center border-t border-neutral-200/40 dark:border-neutral-800/40">
        <div>Watchly • Share your taste</div>
        <div>
          Created by{' '}
          <a
            href="https://github.com/Mamoon-5G"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-indigo-500 transition-colors"
          >
            Mamoon Siddiqui
          </a>
          .
        </div>
        <div>2026 &copy; All Rights Reserved</div>
      </footer>
    </div>
  );
}

function CategoryHeader({ category, count }: { category: Category; count: number }) {
  const [animeIconError, setAnimeIconError] = useState(false);

  return (
    <div className="flex items-baseline justify-between border-b border-neutral-200 dark:border-neutral-800 pb-2 sm:pb-4 mb-1 sm:mb-2">
      <h2 className="flex items-center gap-2 text-lg sm:text-2xl font-bold capitalize text-neutral-900 dark:text-white">
        {category === 'series' ? (
          <>
            <Tv className="w-6 h-6" /> Series / TV Shows
          </>
        ) : category === 'movie' ? (
          <>
            <Film className="w-6 h-6" /> Movies
          </>
        ) : category === 'books' ? (
          <>
            <Book className="w-6 h-6" /> Books &amp; Comics
          </>
        ) : category === 'anime' ? (
          <>
            {animeIconError ? (
              <Popcorn className="w-6 h-6" />
            ) : (
              <img
                src="https://static.thenounproject.com/png/straw-hat-pirates-icon-5421603-512.png"
                alt=""
                aria-hidden="true"
                width={24}
                height={24}
                decoding="async"
                onError={() => setAnimeIconError(true)}
                className="w-6 h-6 dark:invert"
              />
            )}{' '}
            Anime
          </>
        ) : (
          <>
            <Popcorn className="w-6 h-6" /> {category}
          </>
        )}
      </h2>
      <span className="text-neutral-500 dark:text-neutral-400 font-normal text-lg">({count})</span>
    </div>
  );
}

const StatusGridSection = React.memo(function StatusGridSection({
  status,
  items,
  isOwner,
  resolvedCountries,
  onToggle,
  onDelete,
  onOpenSeasons,
}: {
  status: 'pending' | 'finished';
  items: WatchlistItemType[];
  isOwner: boolean;
  resolvedCountries: Record<string, string[]>;
  onToggle: (id: string, current: boolean) => void;
  onDelete: (id: string, name?: string) => void;
  onOpenSeasons: (item: WatchlistItemType) => void;
}) {
  const isPending = status === 'pending';
  return (
    <section>
      <div className="flex flex-col gap-2 mb-6">
        <div
          className={`inline-flex items-center gap-2 self-start px-2 py-0.5 rounded border ${
            isPending
              ? 'bg-amber-100/50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-500 border-amber-500/20 dark:border-amber-500/35'
              : 'bg-emerald-100/50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-500 border-emerald-500/20 dark:border-emerald-500/35'
          }`}
        >
          <div className={`w-1.5 h-1.5 rounded-full ${isPending ? 'bg-amber-500' : 'bg-emerald-500'}`}></div>
          <h3 className="text-[10px] font-extrabold uppercase tracking-widest">
            {isPending ? 'Pending' : 'Finished'} ({items.length})
          </h3>
        </div>
        <div
          className={`h-[2px] w-full rounded-full ${
            isPending ? 'bg-amber-500/30 dark:bg-amber-500/20' : 'bg-emerald-500/30 dark:bg-emerald-500/20'
          }`}
        ></div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        <AnimatePresence mode="popLayout" initial={false}>
          {items.map((item) => (
            <WatchlistItem
              key={item.id}
              item={item}
              isOwner={isOwner}
              isPDrama={item.type === 'series' && Boolean(resolvedCountries[item.id]?.includes('PK') || item.writer)}
              onToggle={onToggle}
              onDelete={onDelete}
              onOpenSeasons={onOpenSeasons}
            />
          ))}
        </AnimatePresence>
      </div>
    </section>
  );
});

function CountryFilterModal({
  isOpen,
  category,
  existingCustomFilters,
  onClose,
  onAddFilter,
}: {
  isOpen: boolean;
  category: 'movie' | 'series';
  existingCustomFilters: ReadonlyArray<CustomCountryFilter>;
  onClose: () => void;
  onAddFilter: (newFilter: CustomCountryFilter) => Promise<void>;
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedChoice, setSelectedChoice] = useState<CountryFilterChoice | null>(null);
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useModalFocus(isOpen, dialogRef, onClose, searchInputRef);

  const availableChoices = useMemo(
    () => getAvailableCountryChoices(category, existingCustomFilters),
    [category, existingCustomFilters]
  );

  const filteredChoices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return availableChoices.slice(0, 24);
    return availableChoices
      .filter(
        (c) =>
          c.countryName.toLowerCase().includes(q) ||
          c.suggestedLabel.toLowerCase().includes(q) ||
          c.code.toLowerCase() === q
      )
      .slice(0, 24);
  }, [availableChoices, searchTerm]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    if (!selectedChoice) {
      setError('Please select a country from the list.');
      return;
    }
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setError('Please enter a tab name (e.g. Turkish, Chinese).');
      return;
    }
    if (existingCustomFilters.some((f) => f.label.trim().toLowerCase() === trimmedLabel.toLowerCase())) {
      setError(`"${trimmedLabel}" already exists.`);
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      await onAddFilter({
        id: `custom_${selectedChoice.code.toLowerCase()}`,
        label: trimmedLabel,
        countryCode: selectedChoice.code,
      });
      onClose();
    } catch {
      setError('Could not save category. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-filter-modal-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-[#121316] border border-neutral-200 dark:border-neutral-800 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden outline-none"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-9 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700" />
        </div>

        <div className="px-5 py-4 border-b border-neutral-200/70 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Globe className="w-4 h-4 text-indigo-500 shrink-0" />
            <h2
              id="custom-filter-modal-title"
              className="text-sm sm:text-base font-bold text-neutral-900 dark:text-white truncate"
            >
              Add {category === 'movie' ? 'Movie' : 'Series'} Region
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Pick a country to give it its own filter tab. Titles from that country will move out of{' '}
            <span className="font-semibold text-neutral-700 dark:text-neutral-200">International</span>{' '}
            automatically.
          </p>

          <div className="relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search country (e.g. Turkey, China, Japan...)"
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 focus:border-indigo-500 outline-none text-xs text-neutral-900 dark:text-white placeholder:text-neutral-400"
            />
          </div>

          <div className="max-h-44 overflow-y-auto rounded-xl border border-neutral-200/80 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800/70">
            {filteredChoices.length > 0 ? (
              filteredChoices.map((choice) => {
                const isSelected = selectedChoice?.code === choice.code;
                return (
                  <button
                    key={choice.code}
                    type="button"
                    onClick={() => {
                      setSelectedChoice(choice);
                      setLabel(choice.suggestedLabel);
                      setError(null);
                    }}
                    className={`w-full px-3 py-2 flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-semibold'
                        : 'hover:bg-neutral-100/70 dark:hover:bg-neutral-800/60 text-neutral-700 dark:text-neutral-200'
                    }`}
                  >
                    <span className="truncate">
                      {choice.countryName}
                      {choice.suggestedLabel !== choice.countryName && (
                        <span className="text-neutral-400 dark:text-neutral-500 font-normal ml-1.5">
                          ({choice.suggestedLabel})
                        </span>
                      )}
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
                  </button>
                );
              })
            ) : (
              <div className="p-4 text-center text-xs text-neutral-400">No matching country available</div>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="custom-filter-label"
              className="block text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400"
            >
              Tab Name
            </label>
            <input
              id="custom-filter-label"
              type="text"
              maxLength={24}
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
                if (error) setError(null);
              }}
              placeholder="e.g. Turkish, Chinese, C-Drama"
              className="w-full px-3 py-2 rounded-xl bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 focus:border-indigo-500 outline-none text-xs text-neutral-900 dark:text-white placeholder:text-neutral-400"
            />
          </div>

          {error && <p className="text-xs text-red-500 font-medium">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || !selectedChoice || !label.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {isSaving ? 'Adding...' : 'Add Category'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
