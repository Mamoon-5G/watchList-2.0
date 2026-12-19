"use client"

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { Watchlist } from '@/components/Watchlist';
import { CustomFiltersMap } from '@/lib/types';
import { sanitizeCustomFilters } from '@/lib/filters';
import { Loader2 } from 'lucide-react';
import Link from 'next/link';

const PROFILE_CACHE_PREFIX = 'watchly_profile_v1_';
const HAS_FIREBASE_CONFIG = Boolean(
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY &&
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY !== 'mock-api-key'
);

function readCachedProfile(username: string): { uid: string; customFilters: CustomFiltersMap } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${PROFILE_CACHE_PREFIX}${username.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.uid === 'string' && parsed.uid) {
      return {
        uid: parsed.uid,
        customFilters: sanitizeCustomFilters(parsed.customFilters),
      };
    }
  } catch {
    // Ignore storage restrictions
  }
  return null;
}

function writeCachedProfile(username: string, uid: string, customFilters: CustomFiltersMap) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${PROFILE_CACHE_PREFIX}${username.toLowerCase()}`,
      JSON.stringify({ uid, customFilters })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export default function UserWatchlistPage() {
  const params = useParams();
  const username = params.username as string;

  const [uid, setUid] = useState<string | null>(null);
  const [customFilters, setCustomFilters] = useState<CustomFiltersMap>({});
  const [loading, setLoading] = useState(HAS_FIREBASE_CONFIG);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  const handleRetry = useCallback(() => {
    setLoadError(false);
    setNotFound(false);
    setLoading(true);
    setRetryToken((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!username || !HAS_FIREBASE_CONFIG) return;
    let cancelled = false;

    let hasCachedProfile = false;
    const findUser = async () => {
      // Defer cache hydration cleanly into the async task so React avoids synchronous setState cascades
      const cached = readCachedProfile(username);
      if (cached && !cancelled) {
        hasCachedProfile = true;
        setUid(cached.uid);
        setCustomFilters(cached.customFilters);
        setLoading(false);
      }

      try {
        const snapshot = await getDocs(
          query(collection(db, 'users'), where('username', '==', username))
        );
        if (cancelled) return;

        if (snapshot.empty) {
          setUid(null);
          setNotFound(true);
          try {
            window.localStorage.removeItem(`${PROFILE_CACHE_PREFIX}${username.toLowerCase()}`);
          } catch {
            // Ignore storage restrictions
          }
        } else {
          const userDoc = snapshot.docs[0];
          const nextFilters = sanitizeCustomFilters(userDoc.data()?.customFilters);
          setUid(userDoc.id);
          setCustomFilters(nextFilters);
          setNotFound(false);
          setLoadError(false);
          writeCachedProfile(username, userDoc.id, nextFilters);
        }
      } catch (err) {
        console.error('Profile lookup error:', err);
        if (!cancelled && !hasCachedProfile) {
          setLoadError(true);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void findUser();
    return () => {
      cancelled = true;
    };
  }, [username, retryToken]);

  if (!HAS_FIREBASE_CONFIG) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="p-8 text-center bg-red-50 dark:bg-red-950/30 rounded-2xl border border-red-200 dark:border-red-900/50 max-w-md w-full">
          <h3 className="text-red-800 dark:text-red-400 font-medium mb-2">
            Firebase Configuration Missing
          </h3>
          <p className="text-sm text-red-600 dark:text-red-500">
            Please add your Firebase config to the environment variables to view this watchlist.
          </p>
          <Link
            href="/"
            className="mt-6 inline-block px-6 py-2 bg-red-800 text-white rounded-lg hover:bg-red-900 transition-colors"
          >
            Return Home
          </Link>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-neutral-400" />
      </div>
    );
  }

  if (loadError && !uid) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 bg-neutral-100 dark:bg-neutral-900 rounded-2xl flex items-center justify-center mb-6">
          <span className="text-2xl">⚠️</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight mb-2">Unable to Load Profile</h1>
        <p className="text-neutral-500 dark:text-neutral-400 mb-8 max-w-sm">
          We couldn&apos;t connect right now to load &quot;{username}&quot;&apos;s watchlist. Please check your connection and try again.
        </p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleRetry}
            className="px-6 py-3 bg-indigo-500 hover:bg-indigo-600 text-white rounded-xl font-medium transition-colors cursor-pointer"
          >
            Retry
          </button>
          <Link
            href="/"
            className="px-6 py-3 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 rounded-xl font-medium hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors"
          >
            Return Home
          </Link>
        </div>
      </div>
    );
  }

  if (notFound || !uid) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 bg-neutral-100 dark:bg-neutral-900 rounded-2xl flex items-center justify-center mb-6">
          <span className="text-2xl">👀</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight mb-2">User Not Found</h1>
        <p className="text-neutral-500 dark:text-neutral-400 mb-8 max-w-sm">
          We couldn&apos;t find a watchlist for &quot;{username}&quot;. They might have changed
          their username or deleted their account.
        </p>
        <Link
          href="/"
          className="px-6 py-3 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 rounded-xl font-medium hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors"
        >
          Return Home
        </Link>
      </div>
    );
  }

  return (
    <Watchlist
      key={uid}
      profileUid={uid}
      profileUsername={username}
      initialCustomFilters={customFilters}
    />
  );
}
