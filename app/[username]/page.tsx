"use client"

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { Watchlist } from '@/components/Watchlist';
import { Loader2 } from 'lucide-react';
import Link from 'next/link';

export default function UserWatchlistPage() {
  const params = useParams();
  const username = params.username as string;
  
  const [uid, setUid] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [firebaseError, setFirebaseError] = useState(false);

  useEffect(() => {
    if (!username) return;

    if (process.env.NEXT_PUBLIC_FIREBASE_API_KEY === 'mock-api-key' || !process.env.NEXT_PUBLIC_FIREBASE_API_KEY) {
      setFirebaseError(true);
      setLoading(false);
      return;
    }

    const findUser = async () => {
      try {
        const usersRef = collection(db, 'users');
        const q = query(usersRef, where('username', '==', username));
        const snapshot = await getDocs(q);
        
        if (snapshot.empty) {
          setError(true);
        } else {
          // Username is unique
          setUid(snapshot.docs[0].id);
        }
      } catch (err) {
        console.error(err);
        setError(true);
      } finally {
        setLoading(false);
      }
    };

    findUser();
  }, [username]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-neutral-400" />
      </div>
    );
  }

  if (firebaseError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="p-8 text-center bg-red-50 dark:bg-red-950/30 rounded-2xl border border-red-200 dark:border-red-900/50 max-w-md w-full">
          <h3 className="text-red-800 dark:text-red-400 font-medium mb-2">Firebase Configuration Missing</h3>
          <p className="text-sm text-red-600 dark:text-red-500">Please add your Firebase config to the environment variables to view this watchlist.</p>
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

  if (error || !uid) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 bg-neutral-100 dark:bg-neutral-900 rounded-2xl flex items-center justify-center mb-6">
          <span className="text-2xl">👀</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight mb-2">User Not Found</h1>
        <p className="text-neutral-500 dark:text-neutral-400 mb-8 max-w-sm">
          We couldn't find a watchlist for "{username}". They might have changed their username or deleted their account.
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

  return <Watchlist profileUid={uid} profileUsername={username} />;
}
