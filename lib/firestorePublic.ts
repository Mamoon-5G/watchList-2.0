import { fromFirestoreFields } from './firestoreDecode';
import { sanitizeCustomFilters } from './filters';
import { CustomFiltersMap, WatchlistItem } from './types';

export interface PublicWatchlistResult {
  status: 'found' | 'not_found' | 'fallback';
  uid?: string;
  items?: WatchlistItem[];
  customFilters?: CustomFiltersMap;
}

const UID_CACHE_TTL_MS = 60_000;
const uidLookupCache = new Map<string, { uid: string; expiresAt: number }>();

async function fetchUserCustomFilters(
  baseUrl: string,
  uid: string,
  signal: AbortSignal
): Promise<CustomFiltersMap> {
  const userRes = await fetch(`${baseUrl}/users/${uid}`, {
    cache: 'no-store',
    signal,
  });
  if (!userRes.ok) return {};
  const userDoc = await userRes.json();
  const fields = fromFirestoreFields(userDoc?.fields);
  return sanitizeCustomFilters(fields.customFilters);
}

/**
 * Prefetches a user's public watchlist directly on the server via Firestore REST
 * so initial page loads and hard refreshes render cards immediately without waiting
 * for two sequential client-side Firestore SDK queries.
 */
export async function fetchPublicUserWatchlist(username: string): Promise<PublicWatchlistResult> {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId || projectId === 'mock-project' || !username) {
    return { status: 'fallback' };
  }

  const baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const cachedUid = uidLookupCache.get(username);
    let uid = cachedUid && Date.now() < cachedUid.expiresAt ? cachedUid.uid : '';
    let customFilters: CustomFiltersMap | null = null;

    if (!uid) {
      const queryRes = await fetch(`${baseUrl}:runQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'users' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'username' },
                op: 'EQUAL',
                value: { stringValue: username },
              },
            },
            limit: 1,
          },
        }),
        cache: 'no-store',
        signal: controller.signal,
      });

      if (!queryRes.ok) {
        return { status: 'fallback' };
      }

      const queryRows: any[] = await queryRes.json();
      const userDoc = queryRows.find((row) => row?.document?.name)?.document;
      if (!userDoc) {
        return { status: 'not_found' };
      }

      uid = String(userDoc.name).split('/').pop() || '';
      if (!uid) return { status: 'not_found' };

      const userFields = fromFirestoreFields(userDoc.fields);
      customFilters = sanitizeCustomFilters(userFields.customFilters);
      uidLookupCache.set(username, { uid, expiresAt: Date.now() + UID_CACHE_TTL_MS });
    }

    const fetchAllItems = async (): Promise<WatchlistItem[] | null> => {
      const items: WatchlistItem[] = [];
      let pageToken: string | undefined;

      do {
        const listUrl = new URL(`${baseUrl}/users/${uid}/watchlist`);
        listUrl.searchParams.set('pageSize', '300');
        listUrl.searchParams.set('orderBy', 'createdAt desc');
        if (pageToken) listUrl.searchParams.set('pageToken', pageToken);

        const listRes = await fetch(listUrl.toString(), {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!listRes.ok) return null;

        const listData = await listRes.json();
        const docs: any[] = Array.isArray(listData?.documents) ? listData.documents : [];
        for (const doc of docs) {
          const id = String(doc.name).split('/').pop() || '';
          if (!id) continue;
          items.push({ id, ...(fromFirestoreFields(doc.fields) as Omit<WatchlistItem, 'id'>) });
        }
        pageToken = listData?.nextPageToken;
      } while (pageToken);

      return items;
    };

    const [resolvedCustomFilters, items] = await Promise.all([
      customFilters !== null
        ? Promise.resolve(customFilters)
        : fetchUserCustomFilters(baseUrl, uid, controller.signal),
      fetchAllItems(),
    ]);

    if (!items) {
      return { status: 'fallback' };
    }

    return { status: 'found', uid, items, customFilters: resolvedCustomFilters };
  } catch {
    // Degrade gracefully to client-side Firestore listener on timeout or transient error
    return { status: 'fallback' };
  } finally {
    clearTimeout(timeout);
  }
}
