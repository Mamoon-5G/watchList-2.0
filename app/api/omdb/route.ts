import { NextRequest, NextResponse } from 'next/server';
import { fetchOMDbMetadata, resolveOMDbApiKey } from '@/lib/omdb';

export async function GET(req: NextRequest) {
  if (!resolveOMDbApiKey()) {
    return NextResponse.json(
      { error: 'OMDb API key is not configured.' },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(req.url);
  const imdbId = searchParams.get('imdbId');
  const title = searchParams.get('title');
  const year = searchParams.get('year');
  const rawType = searchParams.get('type');
  const type = rawType === 'series' ? 'series' : 'movie';

  if (!imdbId && !title) {
    return NextResponse.json(
      { error: 'Either imdbId or title is required.' },
      { status: 400 }
    );
  }

  try {
    const metadata = await fetchOMDbMetadata({
      imdbId,
      title,
      year,
      type,
    });
    return NextResponse.json({ metadata });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '';
    console.error('OMDb API route error:', message || error);
    return NextResponse.json(
      { error: message || 'OMDb API request failed.' },
      { status: 502 }
    );
  }
}
