import { NextRequest, NextResponse } from 'next/server';
import { getAdminFirestore } from '@/lib/firebaseAdmin';
import { runWeeklyRatingSync } from '@/lib/ratingSync';

export const maxDuration = 60;

function isAuthorized(req: NextRequest): { ok: boolean; status?: number; error?: string } {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return {
      ok: false,
      status: 500,
      error: 'CRON_SECRET environment variable is not configured.',
    };
  }

  const authHeader = req.headers.get('authorization');
  if (authHeader !== `Bearer ${secret}`) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  return { ok: true };
}

async function handleSync(req: NextRequest) {
  const authCheck = isAuthorized(req);
  if (!authCheck.ok) {
    return NextResponse.json({ error: authCheck.error }, { status: authCheck.status });
  }

  const db = getAdminFirestore();
  if (!db) {
    return NextResponse.json(
      {
        error:
          'Firebase Admin credentials are not configured. Set FIREBASE_SERVICE_ACCOUNT_KEY (or FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY).',
      },
      { status: 503 }
    );
  }

  const { searchParams } = new URL(req.url);
  const force = searchParams.get('force') === 'true';

  try {
    const summary = await runWeeklyRatingSync(db, { force });
    const statusCode =
      summary.skipped && summary.skipReason?.includes('already running') ? 409 : 200;
    return NextResponse.json(summary, { status: statusCode });
  } catch (error: unknown) {
    console.error('[cron/sync-ratings] Fatal sync error:', error);
    const message = error instanceof Error ? error.message : 'Rating synchronization failed.';
    return NextResponse.json(
      { error: message || 'Rating synchronization failed.' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return handleSync(req);
}

export async function POST(req: NextRequest) {
  return handleSync(req);
}
