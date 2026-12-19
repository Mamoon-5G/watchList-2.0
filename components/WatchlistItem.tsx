"use client"

import React, { useState } from 'react';
import { WatchlistItem as WatchlistItemType } from '@/lib/types';
import { getSeasonProgress, supportsSeasonTracking } from '@/lib/seasonUtils';
import { Check, Trash2, Film, Tv, Book, Popcorn, BookOpen, Calendar, Layers } from 'lucide-react';
import { motion } from 'motion/react';

interface WatchlistItemProps {
  item: WatchlistItemType;
  isOwner: boolean;
  isPDrama?: boolean;
  onToggle: (id: string, current: boolean) => void;
  onDelete: (id: string, name?: string) => void;
  onOpenSeasons?: (item: WatchlistItemType) => void;
}

function getCategoryFallbackIcon(type: string) {
  switch (type) {
    case 'series':
      return <Tv className="w-6 h-6" />;
    case 'anime':
      return <Popcorn className="w-6 h-6" />;
    case 'books':
      return <Book className="w-6 h-6" />;
    case 'comics':
      return <BookOpen className="w-6 h-6" />;
    default:
      return <Film className="w-6 h-6" />;
  }
}

const MONTH_FORMATTER = new Intl.DateTimeFormat('en-US', { month: 'long' });

function formatAddedDate(timestamp?: number): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  return `${date.getDate()} ${MONTH_FORMATTER.format(date)} ${date.getFullYear()}`;
}

function CreditLine({ label, value }: { label: string; value: string }) {
  return (
    <span className="truncate">
      <span className="text-neutral-500 dark:text-neutral-400 mr-1.5 font-normal">{label}</span>
      <span className="text-neutral-600 dark:text-neutral-300">{value}</span>
    </span>
  );
}

export const WatchlistItem = React.memo(function WatchlistItem({
  item,
  isOwner,
  isPDrama = false,
  onToggle,
  onDelete,
  onOpenSeasons,
}: WatchlistItemProps) {
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const imgError = Boolean(item.imageUrl && failedImageUrl === item.imageUrl);
  const canTrackSeasons = supportsSeasonTracking(item.type);
  const seasonProgress = getSeasonProgress(item);
  const seasonProgressSummary = seasonProgress
    ? [
        `${seasonProgress.watchedCount}/${seasonProgress.totalCount} watched`,
        seasonProgress.watchingCount > 0 ? `${seasonProgress.watchingCount} watching` : null,
        seasonProgress.skippedCount > 0 ? `${seasonProgress.skippedCount} skipped` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const showPDramaWriter = item.type === 'series' && (isPDrama || Boolean(item.writer));
  const isMovieOrSeries = item.type === 'movie' || item.type === 'series';

  // Prefer IMDb rating when present, falling back to TMDB/stored rating without exposing provider labels
  const displayRating = isMovieOrSeries
    ? (item.imdb_rating ?? item.tmdb_rating ?? item.rating ?? null)
    : (item.type === 'anime' ? (item.rating ?? null) : null);

  const hasCredits =
    item.type !== 'anime' && Boolean(item.director || item.writer || item.leadActor || item.author);
  const showMetadataBlock = isOwner || hasCredits || Boolean(item.releaseYear) || displayRating !== null;
  const statusBorderClass = item.watched
    ? 'border-emerald-500/20 dark:border-emerald-500/30 hover:border-emerald-500/40 dark:hover:border-emerald-500/50 hover:shadow-emerald-500/5'
    : 'border-amber-500/20 dark:border-amber-500/30 hover:border-amber-500/40 dark:hover:border-amber-500/50 hover:shadow-amber-500/5';

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.92 }}
      transition={{ type: 'spring', bounce: 0.15, duration: 0.35 }}
      className={`group relative flex flex-col rounded-2xl border transition-all duration-300 ease-out overflow-hidden h-full shadow-sm hover:shadow-md hover:-translate-y-1.5 bg-white dark:bg-[#121316] text-neutral-900 dark:text-white ${statusBorderClass}`}
    >
      {/* Poster Image */}
      <div className="w-full aspect-[2/3] bg-neutral-950 flex-shrink-0 flex items-center justify-center relative overflow-hidden">
        {item.imageUrl && !imgError ? (
          <img
            src={item.imageUrl}
            alt={item.name}
            width={300}
            height={450}
            loading="lazy"
            decoding="async"
            onError={() => setFailedImageUrl(item.imageUrl ?? null)}
            className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
          />
        ) : (
          <div className="text-neutral-500 opacity-50 flex flex-col items-center justify-center gap-2 p-4 text-center">
            {getCategoryFallbackIcon(item.type as string)}
            <span className="text-xs font-semibold line-clamp-2">{item.name}</span>
          </div>
        )}

        {/* Added Date Badge */}
        <div
          className={`absolute top-3 left-3 z-10 px-2 py-0.5 rounded bg-neutral-950/80 font-semibold text-[10px] flex items-center gap-1 shadow-sm border ${
            item.watched ? 'text-emerald-400 border-emerald-500/50' : 'text-amber-400 border-amber-500/50'
          }`}
        >
          <Calendar className="w-3 h-3 shrink-0" />
          <span className="whitespace-nowrap">{formatAddedDate(item.createdAt)}</span>
        </div>

        {/* Watched Toggle */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (isOwner) onToggle(item.id, item.watched);
          }}
          disabled={!isOwner}
          className={`absolute top-3 right-3 z-10 w-5 h-5 rounded-md border-2 bg-neutral-950/80 transition-all duration-200 flex items-center justify-center shadow-md ${
            isOwner ? 'cursor-pointer hover:scale-110' : 'cursor-default'
          } ${
            item.watched
              ? 'border-emerald-500 text-emerald-400 hover:bg-emerald-900/80'
              : 'border-amber-500 text-amber-400 hover:bg-amber-900/80 hover:border-amber-400'
          }`}
          title={isOwner ? (item.watched ? 'Mark as pending' : 'Mark as watched') : undefined}
          aria-label={
            isOwner
              ? item.watched
                ? `Mark ${item.name} as pending`
                : `Mark ${item.name} as watched`
              : `${item.name}: ${item.watched ? 'watched' : 'pending'}`
          }
          aria-pressed={item.watched}
        >
          {item.watched && <Check className="w-4 h-4 stroke-[3]" />}
        </button>
      </div>

      {/* Card Body */}
      <div className="p-4 flex flex-col flex-1 justify-start gap-3 relative z-10">
        <div className="flex flex-col space-y-1">
          <h3
            className="font-bold text-neutral-900 dark:text-white text-base leading-snug line-clamp-2 tracking-tight h-12"
            title={item.name}
          >
            {item.name}
          </h3>

          {showMetadataBlock && (
            <div className="flex flex-col space-y-1 text-xs text-neutral-500 dark:text-neutral-400 font-normal pt-1 leading-tight">
              <div className="flex items-center justify-between gap-2 min-h-[24px]">
                <span className="text-neutral-500 dark:text-neutral-400 font-normal truncate">
                  {[item.releaseYear, displayRating !== null ? `${displayRating}⭐` : null]
                    .filter(Boolean)
                    .join('   ·  ')}
                </span>
                {isOwner && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(item.id, item.name);
                    }}
                    className="p-1 -mr-1 rounded-lg text-red-500/70 hover:text-red-500 hover:bg-red-500/10 opacity-70 md:opacity-60 group-hover:opacity-100 transition-all duration-200 hover:scale-110 cursor-pointer shrink-0 z-20"
                    title="Delete item"
                    aria-label={`Delete ${item.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {item.type !== 'anime' && item.author && (
                <CreditLine label="By" value={item.author} />
              )}
              {item.type !== 'anime' && showPDramaWriter && item.writer ? (
                <CreditLine label="Writer" value={item.writer} />
              ) : item.type !== 'anime' && item.director ? (
                <CreditLine label="Dir" value={item.director} />
              ) : null}
              {item.type !== 'anime' && item.leadActor && (
                <CreditLine label="With" value={item.leadActor} />
              )}
            </div>
          )}
        </div>

        {/* Fixed-height season footer keeps Series/Anime grid rows aligned in both owner and read-only views */}
        {canTrackSeasons && onOpenSeasons && (
          <div className="mt-auto pt-2.5 border-t border-neutral-100 dark:border-white/[0.06]">
            {seasonProgress ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSeasons(item);
                }}
                className="w-full min-h-[26px] flex flex-col justify-between text-left group/seasons cursor-pointer"
                title={isOwner ? 'Manage seasons' : 'View seasons'}
                aria-label={`${seasonProgressSummary} — ${isOwner ? 'Manage' : 'View'} seasons for ${item.name}`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] leading-4 font-medium text-neutral-600 dark:text-neutral-300 group-hover/seasons:text-indigo-500 dark:group-hover/seasons:text-indigo-400 transition-colors">
                  <span className="truncate">{seasonProgressSummary}</span>
                  <Layers className="w-3 h-3 shrink-0 opacity-60 group-hover/seasons:opacity-100 transition-opacity" />
                </div>
                <div className="mt-1.5 h-1 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden flex">
                  {seasonProgress.watchedPercentage > 0 && (
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${seasonProgress.watchedPercentage}%` }}
                    />
                  )}
                  {seasonProgress.watchingPercentage > 0 && (
                    <div
                      className="h-full bg-indigo-500 transition-all duration-300"
                      style={{ width: `${seasonProgress.watchingPercentage}%` }}
                    />
                  )}
                </div>
              </button>
            ) : isOwner ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSeasons(item);
                }}
                className="w-full min-h-[26px] flex items-center justify-between gap-2 text-[11px] leading-4 font-medium text-neutral-500 dark:text-neutral-400 hover:text-indigo-500 dark:hover:text-indigo-400 transition-colors cursor-pointer group/seasons"
                title="Track seasons"
                aria-label="Track seasons"
              >
                <span className="truncate">Track seasons</span>
                <Layers className="w-3.5 h-3.5 shrink-0 opacity-70 group-hover/seasons:opacity-100 transition-opacity" />
              </button>
            ) : (
              <div className="w-full min-h-[26px] flex items-center justify-between gap-2 text-[11px] leading-4 text-neutral-400/75 dark:text-neutral-500/75">
                <span className="truncate">Seasons not tracked</span>
                <Layers className="w-3 h-3 shrink-0 opacity-50" />
              </div>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
});
