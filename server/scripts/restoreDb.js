const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { connectCloudDatabase } = require('../utils/database');
const { restoreDatabaseFromSnapshot } = require('../utils/backupManager');

async function main() {
  const filePath = process.argv[2];
  const passphrase = process.argv[3] || process.env.BACKUP_ENCRYPTION_KEY || '';

  if (!filePath) {
    console.error('Usage: node scripts/restoreDb.js <path-to-backup.json> [passphrase]');
    process.exit(1);
  }

  const resolvedPath = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(resolvedPath)) {
    console.error(`Backup file not found: ${resolvedPath}`);
    process.exit(1);
  }

  const snapshot = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
  await connectCloudDatabase({ serverSelectionTimeoutMS: 10000 });
  const result = await restoreDatabaseFromSnapshot(snapshot, { passphrase });

  console.log('Database restored successfully:', result);
  process.exit(0);
}

main().catch((error) => {
  console.error('Database restore failed:', error.message);
  process.exit(1);
});
