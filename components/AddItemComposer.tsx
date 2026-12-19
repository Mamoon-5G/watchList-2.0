"use client"

import * as React from 'react';
import { useState, useRef, useEffect } from 'react';
import { Send, X, Search, Loader2 } from 'lucide-react';
import { Category, SearchResult } from '@/lib/types';
import { motion, AnimatePresence } from 'motion/react';
import { searchTMDBOptions, getTMDBDetails } from '@/lib/tmdb';
import {
  fetchOMDbEnrichmentPatch,
  fetchPrimaryTMDBMetadata,
  WatchlistMetadataPatch,
} from '@/lib/metadataClient';
import { searchBookOptions } from '@/lib/books';
import { searchAniListOptions } from '@/lib/anilist';
import { toast } from 'sonner';

export interface NewWatchlistItemInput {
  name: string;
  type: Category;
  watched: boolean;
  imageUrl?: string | null;
  director?: string | null;
  writer?: string | null;
  leadActor?: string | null;
  releaseYear?: string | null;
  author?: string | null;
  rating?: number | null;
  tmdb_rating?: number | null;
  imdb_rating?: number | null;
  imdb_id?: string | null;
  tmdbId?: number | null;
  anilistId?: string | null;
}

interface AddItemComposerProps {
  onAdd: (data: NewWatchlistItemInput) => Promise<string | null> | string | null | void;
  onEnrichItem?: (docId: string, patch: WatchlistMetadataPatch) => Promise<void> | void;
  activeTab: Category | 'all';
}

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;

function buildSearchCacheKey(activeTab: Category | 'all', type: Category, queryText: string): string {
  return `${activeTab}:${type}:${queryText.toLowerCase()}`;
}

/** Searches the matching external providers for a category (interleaving movies and TV when in All view). */
async function fetchSearchSuggestions(
  query: string,
  selectedType: Category,
  activeTab: Category | 'all',
  signal?: AbortSignal
): Promise<SearchResult[]> {
  if (signal?.aborted) return [];

  if (selectedType === 'books') {
    const [bookResults, mangaResults] = await Promise.all([
      searchBookOptions(query, { signal }),
      searchAniListOptions(query, 'MANGA', { signal }),
    ]);
    return [...mangaResults, ...bookResults];
  }

  if (selectedType === 'anime') {
    const [animeResults, tmdbResults] = await Promise.all([
      searchAniListOptions(query, 'ANIME', { signal }),
      searchTMDBOptions(query, 'anime', { signal }),
    ]);
    return [...animeResults, ...tmdbResults.slice(0, 2)];
  }

  if (activeTab === 'all') {
    const [movieResults, seriesResults] = await Promise.all([
      searchTMDBOptions(query, 'movie', { signal }),
      searchTMDBOptions(query, 'series', { signal }),
    ]);
    const interleaved: SearchResult[] = [];
    const maxLen = Math.max(movieResults.length, seriesResults.length);
    for (let i = 0; i < maxLen; i++) {
      if (movieResults[i]) interleaved.push(movieResults[i]);
      if (seriesResults[i]) interleaved.push(seriesResults[i]);
    }
    return interleaved;
  }

  return searchTMDBOptions(query, selectedType, { signal });
}

export function AddItemComposer({ onAdd, onEnrichItem, activeTab }: AddItemComposerProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [name, setName] = useState('');
  const [customType, setCustomType] = useState<Category>('movie');
  const [status, setStatus] = useState<'pending' | 'finished'>('pending');
  const [fetchedEntry, setFetchedEntry] = useState<{ key: string; results: SearchResult[] } | null>(null);
  const [searchingKey, setSearchingKey] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [selectedOptionState, setSelectedOptionState] = useState<{
    option: SearchResult;
    tab: Category | 'all';
  } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchCacheRef = useRef<Map<string, { results: SearchResult[]; cachedAt: number }>>(new Map());

  const type: Category = activeTab !== 'all' ? activeTab : customType;
  const selectedOption = selectedOptionState?.tab === activeTab ? selectedOptionState.option : null;
  const trimmedName = name.trim();
  const activeQueryKey =
    isFocused && trimmedName.length > 2 && !selectedOption
      ? buildSearchCacheKey(activeTab, type, trimmedName)
      : null;

  const abortPendingRequest = () => {
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
  };

  // Debounced suggestion lookup with AbortController cancellation and in-memory cache
  useEffect(() => {
    if (!activeQueryKey) {
      abortPendingRequest();
      return;
    }

    const cached = searchCacheRef.current.get(activeQueryKey);
    const hasValidCache = Boolean(cached && Date.now() - cached.cachedAt < SEARCH_CACHE_TTL_MS);

    if (hasValidCache && cached) {
      abortPendingRequest();
      const cacheHit = cached.results;
      const timer = setTimeout(() => {
        setFetchedEntry({ key: activeQueryKey, results: cacheHit });
        setSearchingKey((prev) => (prev === activeQueryKey ? null : prev));
      }, 0);
      return () => clearTimeout(timer);
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      abortPendingRequest();
      searchAbortRef.current = controller;
      setSearchingKey(activeQueryKey);

      try {
        const results = await fetchSearchSuggestions(trimmedName, type, activeTab, controller.signal);
        if (controller.signal.aborted) return;
        searchCacheRef.current.set(activeQueryKey, {
          results,
          cachedAt: Date.now(),
        });
        setFetchedEntry({ key: activeQueryKey, results });
      } finally {
        if (!controller.signal.aborted) {
          setSearchingKey((prev) => (prev === activeQueryKey ? null : prev));
        }
      }
    }, 500);

    return () => {
      clearTimeout(timer);
      controller.abort();
      abortPendingRequest();
    };
  }, [activeQueryKey, trimmedName, type, activeTab]);

  const searchResults =
    activeQueryKey && fetchedEntry?.key === activeQueryKey ? fetchedEntry.results : [];
  const isSearching = Boolean(activeQueryKey && searchingKey === activeQueryKey);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsFocused(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const submittedName = name.trim();
    if (!submittedName || isAdding) return;

    abortPendingRequest();
    setSearchingKey(null);
    setIsAdding(true);
    try {
      let targetOption = selectedOption;
      if (!targetOption) {
        const cached = searchCacheRef.current.get(
          buildSearchCacheKey(activeTab, type, submittedName)
        );
        const autoResults =
          cached && Date.now() - cached.cachedAt < SEARCH_CACHE_TTL_MS
            ? cached.results
            : await fetchSearchSuggestions(submittedName, type, activeTab);
        targetOption = autoResults[0] ?? null;
      }

      const itemPayload: NewWatchlistItemInput = {
        name: submittedName,
        type,
        watched: status === 'finished',
        imageUrl: targetOption?.imageUrl || null,
        director: null,
        leadActor: null,
        releaseYear: targetOption?.releaseYear || null,
        author: targetOption?.author || null,
        rating: targetOption?.rating || null,
        tmdb_rating: null,
        imdb_rating: null,
        imdb_id: null,
      };

      const isTmdbCandidate =
        targetOption?.source === 'TMDB' && type !== 'books' && targetOption?.type !== 'books';
      const parsedTmdbId = isTmdbCandidate ? Number(targetOption.id) : NaN;
      const tmdbId = Number.isFinite(parsedTmdbId) && parsedTmdbId > 0 ? parsedTmdbId : null;
      const anilistId =
        targetOption?.source === 'AniList' && type === 'anime' ? targetOption.id : null;

      let detailsType: 'movie' | 'series' = type === 'series' ? 'series' : 'movie';
      let primaryOriginCountries: string[] = [];

      if (type === 'movie' || type === 'series') {
        detailsType =
          targetOption && (targetOption.type === 'movie' || targetOption.type === 'series')
            ? targetOption.type
            : type;
        const primary = await fetchPrimaryTMDBMetadata({
          tmdbId: isTmdbCandidate ? targetOption.id : null,
          releaseYear: itemPayload.releaseYear,
          type: detailsType,
          fallbackRating: targetOption?.rating ?? null,
        });
        if (primary.imageUrl) itemPayload.imageUrl = primary.imageUrl;
        itemPayload.director = primary.director;
        itemPayload.writer = primary.writer;
        itemPayload.leadActor = primary.leadActor;
        itemPayload.releaseYear = primary.releaseYear || itemPayload.releaseYear;
        itemPayload.tmdb_rating = primary.tmdb_rating;
        itemPayload.imdb_id = primary.imdb_id;
        itemPayload.rating = primary.tmdb_rating ?? itemPayload.rating;
        primaryOriginCountries = primary.originCountries;
      } else if (targetOption) {
        if (type !== 'books' && targetOption.source !== 'AniList') {
          const details = await getTMDBDetails(targetOption.id, type);
          if (details.imageUrl) itemPayload.imageUrl = details.imageUrl;
          itemPayload.director = details.director || null;
          itemPayload.leadActor = details.leadActor || null;
          itemPayload.releaseYear = details.releaseYear || itemPayload.releaseYear;
          itemPayload.tmdb_rating = details.tmdbRating ?? itemPayload.rating ?? null;
          itemPayload.rating = details.tmdbRating ?? itemPayload.rating ?? null;
        } else if (targetOption.imageUrl) {
          if (targetOption.source === 'Open Library') {
            itemPayload.imageUrl = targetOption.imageUrl.replace('-S.jpg', '-M.jpg');
          } else if (targetOption.source === 'MangaDex') {
            itemPayload.imageUrl = targetOption.imageUrl.replace('.256.jpg', '.512.jpg');
          }
        }
      }

      const createdId = await onAdd({
        ...itemPayload,
        tmdbId,
        anilistId,
      });

      if (createdId === null) {
        return;
      }

      setName('');
      setSelectedOptionState(null);
      setFetchedEntry(null);
      setIsFocused(true);
      setTimeout(() => inputRef.current?.focus(), 50);

      // Enrich missing metadata and IMDb rating via OMDb asynchronously after item is added
      if (
        (type === 'movie' || type === 'series') &&
        typeof createdId === 'string' &&
        createdId &&
        onEnrichItem
      ) {
        const isPDrama = detailsType === 'series' && primaryOriginCountries.includes('PK');
        void (async () => {
          const patch = await fetchOMDbEnrichmentPatch({
            title: submittedName,
            type: detailsType,
            imdbId: itemPayload.imdb_id,
            releaseYear: itemPayload.releaseYear,
            isPDrama,
            existing: itemPayload,
          });
          if (patch) {
            await onEnrichItem(createdId, patch);
          }
        })();
      }
    } catch (err) {
      console.error('Add item error:', err);
      toast.error('Unable to add item right now. Please try again.');
    } finally {
      setIsAdding(false);
    }
  };

  const handleSelectOption = (option: SearchResult) => {
    setSelectedOptionState({ option, tab: activeTab });
    const currentNormalized = name.trim().toLowerCase();
    const optionNormalized = option.title.toLowerCase();
    if (optionNormalized.includes(currentNormalized) && currentNormalized.length <= optionNormalized.length) {
      setName(`${option.title} `);
    }
    setFetchedEntry(null);
    inputRef.current?.focus();
  };

  const isDropdownOpen = isFocused;
  const isSubmitActive = isFocused || name.length > 0;

  return (
    <div ref={containerRef} className="relative w-full rounded-xl transition-all duration-300 group">
      <form onSubmit={handleSubmit} className={`relative flex flex-col transition-all ${selectedOption ? 'pt-7' : ''}`}>
        <div className="relative">
          {selectedOption && (
            <div className="absolute left-4 -top-[28px] bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-400 text-[10px] px-2.5 py-1 rounded-t-lg font-bold flex items-center gap-1 border border-b-0 border-indigo-200/50 dark:border-indigo-800/50 shadow-sm z-0 transition-all">
              <span>Matched: {selectedOption.title}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setSelectedOptionState(null);
                  inputRef.current?.focus();
                }}
                className="ml-1 hover:bg-indigo-200 dark:hover:bg-indigo-800/60 rounded-full p-0.5 transition-colors cursor-pointer"
                aria-label="Clear selected match"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-controls="composer-suggestions"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={() => setIsFocused(true)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setIsFocused(false);
                inputRef.current?.blur();
              }
            }}
            aria-label="Add item to watchlist"
            aria-expanded={isDropdownOpen}
            placeholder="What's next on your list?"
            className="w-full relative z-10 bg-neutral-100/50 dark:bg-neutral-800/40 border-2 border-neutral-200/40 dark:border-neutral-800/40 focus:border-indigo-500 py-3.5 pl-4 pr-12 rounded-xl text-sm outline-none transition-all placeholder:text-neutral-400/50 dark:placeholder:text-neutral-500/50 font-medium"
          />

          <AnimatePresence>
            {isSubmitActive ? (
              <motion.button
                key="active"
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.8 }}
                type="submit"
                disabled={!name.trim() || isAdding}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 z-20 text-neutral-400 hover:text-indigo-500 disabled:opacity-30 transition-colors cursor-pointer"
                aria-label="Add item"
              >
                {isAdding ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
              </motion.button>
            ) : (
              <motion.div
                key="inactive"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-neutral-300 dark:text-neutral-600 pointer-events-none"
              >
                <Send className="w-5 h-5" />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <AnimatePresence>
          {isDropdownOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="overflow-hidden absolute top-full left-0 right-0 mt-2 z-50 bg-white dark:bg-neutral-900 border border-neutral-200/40 dark:border-neutral-800/40 rounded-xl shadow-xl flex flex-col max-h-[60vh]"
            >
            <div className="p-4 flex flex-col gap-4 border-b border-neutral-100 dark:border-neutral-800/60 shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-4">
                {activeTab === 'all' && (
                  <div className="flex overflow-x-auto hide-scrollbar items-center gap-1 bg-neutral-100 dark:bg-neutral-800/50 p-1 rounded-xl w-full">
                    <CategoryButton selected={type === 'movie'} onClick={() => setCustomType('movie')} label="Movie" />
                    <CategoryButton selected={type === 'series'} onClick={() => setCustomType('series')} label="Series" />
                    <CategoryButton selected={type === 'anime'} onClick={() => setCustomType('anime')} label="Anime" />
                    <CategoryButton selected={type === 'books'} onClick={() => setCustomType('books')} label="Books & Comics" />
                  </div>
                )}

                <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-800/50 p-1 rounded-xl">
                  <StatusButton selected={status === 'pending'} onClick={() => setStatus('pending')} label="Pending" />
                  <StatusButton selected={status === 'finished'} onClick={() => setStatus('finished')} label="Finished" />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setIsFocused(false);
                    setName('');
                  }}
                  className="ml-auto p-2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white transition-colors rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                  aria-label="Close composer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {trimmedName.length > 2 && (
              <div
                id="composer-suggestions"
                role="listbox"
                className="overflow-y-auto p-2 flex flex-col gap-1 min-h-[100px]"
              >
                {isSearching ? (
                  <div className="flex items-center justify-center p-8 text-neutral-400">
                    <Loader2 className="w-5 h-5 animate-spin" />
                  </div>
                ) : searchResults.length > 0 ? (
                  searchResults.map((result) => (
                    <button
                      key={`${result.source}-${result.id}`}
                      type="button"
                      disabled={isAdding}
                      onClick={() => handleSelectOption(result)}
                      className="flex items-center gap-3 p-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors text-left disabled:opacity-50"
                    >
                      <SuggestionThumbnail imageUrl={result.imageUrl} title={result.title} />
                      <div className="flex flex-col flex-1 min-w-0">
                        <span className="font-semibold text-sm truncate text-neutral-900 dark:text-white">
                          {result.title}
                        </span>
                        <div className="flex items-center gap-2 text-xs text-neutral-500 mt-0.5">
                          <span className="text-neutral-500 truncate max-w-[200px]">
                            {[
                              result.releaseYear,
                              type !== 'books' && result.rating ? `${result.rating}⭐` : null,
                              result.author,
                            ]
                              .filter(Boolean)
                              .join(' • ')}
                          </span>
                          <span className="uppercase text-[9px] tracking-wider font-bold bg-neutral-100 dark:bg-neutral-800 px-1.5 py-0.5 rounded text-indigo-500">
                            {result.source}
                          </span>
                        </div>
                      </div>
                    </button>
                  ))
                ) : (
                  <div className="flex items-center justify-center p-8 text-neutral-500 text-sm">
                    No matching {type === 'books' ? 'books' : type} found. Press enter to add custom.
                  </div>
                )}
              </div>
            )}
            </motion.div>
          )}
        </AnimatePresence>
      </form>
    </div>
  );
}

function SuggestionThumbnail({ imageUrl, title }: { imageUrl?: string | null; title: string }) {
  const [failed, setFailed] = useState(false);

  if (!imageUrl || failed) {
    return (
      <div className="w-10 h-14 bg-neutral-100 dark:bg-neutral-800 rounded flex items-center justify-center text-neutral-400 shrink-0">
        <Search className="w-4 h-4" />
      </div>
    );
  }

  return (
    <img
      src={imageUrl}
      alt={title}
      width={40}
      height={56}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="w-10 h-14 object-cover rounded shadow-sm bg-neutral-200 dark:bg-neutral-700 shrink-0"
    />
  );
}

function CategoryButton({ selected, onClick, label }: { selected: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm transition-all flex-shrink-0 whitespace-nowrap ${
        selected
          ? 'bg-white dark:bg-neutral-700 text-indigo-600 dark:text-indigo-400 font-bold shadow-sm ring-1 ring-neutral-200/50 dark:ring-neutral-600/50'
          : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white font-medium'
      }`}
    >
      <span>{label}</span>
    </button>
  );
}

function StatusButton({ selected, onClick, label }: { selected: boolean; onClick: () => void; label: string }) {
  const isPending = label.toLowerCase() === 'pending';
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`px-2.5 py-1 rounded-md transition-all text-[11px] font-bold flex items-center gap-1.5 ${
        selected
          ? isPending
            ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400'
            : 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400'
          : 'bg-transparent text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-300'
      }`}
    >
      <div
        className={`w-1.5 h-1.5 rounded-full ${
          selected ? (isPending ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-neutral-300 dark:bg-neutral-600'
        }`}
      />
      {label}
    </button>
  );
}
