const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const SuperAdminUser = require('../models/SuperAdminUser');
const { connectCloudDatabase } = require('../utils/database');
const { findAccountByIdentifier } = require('../utils/accountCollections');
const { isInstitutionalEmail } = require('../utils/institutionalIdentity');

async function createSuperAdmin() {
  const username = process.env.SUPERADMIN_USERNAME?.trim();
  const email = process.env.SUPERADMIN_EMAIL?.trim().toLowerCase();
  const firstName = process.env.SUPERADMIN_FIRST_NAME?.trim();
  const lastName = process.env.SUPERADMIN_LAST_NAME?.trim();
  const password = process.env.SUPERADMIN_PASSWORD;

  if (!username || !email || !firstName || !lastName || !password) {
    throw new Error('Set SUPERADMIN_USERNAME, SUPERADMIN_EMAIL, SUPERADMIN_FIRST_NAME, SUPERADMIN_LAST_NAME, and SUPERADMIN_PASSWORD before running this script.');
  }
  if (!isInstitutionalEmail(email)) {
    throw new Error('SUPERADMIN_EMAIL must be a valid BukSU institutional email.');
  }
  if (password.length < 12) {
    throw new Error('SUPERADMIN_PASSWORD must be at least 12 characters.');
  }

  await connectCloudDatabase();
  const [usernameMatch, emailMatch] = await Promise.all([
    findAccountByIdentifier(username, ['username']),
    findAccountByIdentifier(email, ['email'])
  ]);
  if (usernameMatch.account || usernameMatch.ambiguous || emailMatch.account || emailMatch.ambiguous) {
    throw new Error('The Superadmin username or email is already in use.');
  }

  await SuperAdminUser.create({
    username,
    email,
    firstName,
    lastName,
    passwordHash: await bcrypt.hash(password, 12),
    role: 'superadmin',
    accountStatus: 'active'
  });
  console.log(`Created Superadmin account for ${username}.`);
}

createSuperAdmin()
  .catch((error) => {
    console.error('Unable to create Superadmin account:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.connection.close();
  });
