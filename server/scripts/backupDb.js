const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { connectCloudDatabase } = require('../utils/database');
const { triggerEmergencyBackup } = require('../utils/backupManager');

async function main() {
  const passphrase = process.argv[2] || process.env.BACKUP_ENCRYPTION_KEY || '';
  if (passphrase) {
    process.env.BACKUP_ENCRYPTION_KEY = passphrase;
  }

  await connectCloudDatabase({ serverSelectionTimeoutMS: 10000 });
  const result = await triggerEmergencyBackup({
    trigger: 'cli',
    reason: 'Manual CLI database backup export',
    force: true
  });

  console.log('Backup created successfully:', result);
  process.exit(0);
}

main().catch((error) => {
  console.error('Database backup failed:', error.message);
  process.exit(1);
});
