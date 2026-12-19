import { NextRequest, NextResponse } from 'next/server';
import { resolveGoogleBooksApiKey, searchGoogleBooksDetailed } from '@/lib/googleBooks';
import { isRequestCanceled } from '@/lib/tmdb';

export async function GET(req: NextRequest) {
  if (!resolveGoogleBooksApiKey()) {
    return NextResponse.json(
      { error: 'Google Books API key is not configured.' },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(req.url);
  const query = (searchParams.get('q') || '').trim();

  if (!query) {
    return NextResponse.json(
      { error: 'Query parameter "q" is required.' },
      { status: 400 }
    );
  }

  try {
    const payload = await searchGoogleBooksDetailed(query, { signal: req.signal });
    return NextResponse.json(payload);
  } catch (error: unknown) {
    if (isRequestCanceled(error) || req.signal.aborted) {
      return NextResponse.json({ results: [], isbnsById: {} }, { status: 499 });
    }
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('Google Books API route error:', message);
    return NextResponse.json(
      { error: 'Google Books API request failed.' },
      { status: 502 }
    );
  }
}
