import Link from 'next/link';
import { Watchlist } from '@/components/Watchlist';
import { UserWatchlistClient } from '@/components/UserWatchlistClient';
import { fetchPublicUserWatchlist } from '@/lib/firestorePublic';

export const dynamic = 'force-dynamic';

export default async function UserWatchlistPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const decodedUsername = decodeURIComponent(username);
  const prefetched = await fetchPublicUserWatchlist(decodedUsername);

  if (prefetched.status === 'not_found') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 bg-neutral-100 dark:bg-neutral-900 rounded-2xl flex items-center justify-center mb-6">
          <span className="text-2xl">👀</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight mb-2">User Not Found</h1>
        <p className="text-neutral-500 dark:text-neutral-400 mb-8 max-w-sm">
          We couldn&apos;t find a watchlist for &quot;{decodedUsername}&quot;. They might have
          changed their username or deleted their account.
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

  if (prefetched.status === 'found' && prefetched.uid) {
    return (
      <Watchlist
        profileUid={prefetched.uid}
        profileUsername={decodedUsername}
        initialItems={prefetched.items}
        initialCustomFilters={prefetched.customFilters}
      />
    );
  }

  return <UserWatchlistClient username={decodedUsername} />;
}
