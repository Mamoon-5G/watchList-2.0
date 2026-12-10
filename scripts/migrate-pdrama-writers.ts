import { getAdminFirestore } from '../lib/firebaseAdmin';
import { migrateAllPDramaWriters } from '../lib/migrations/migratePDramaWriters';

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const uidArg = args.find((a) => a.startsWith('--uid='))?.split('=')[1];

  const db = getAdminFirestore();
  if (!db) {
    console.error(
      'Firebase Admin credentials not configured. Set FIREBASE_SERVICE_ACCOUNT_KEY or FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY.'
    );
    process.exit(1);
  }

  console.log(`Running P-Drama writer migration (dryRun=${dryRun}, uid=${uidArg ?? 'ALL'})...`);
  const summary = await migrateAllPDramaWriters(db, { dryRun, targetUid: uidArg });
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
