const mongoose = require('mongoose');
const accountSchema = require('./accountSchema');

module.exports = mongoose.models.SuperAdminUser
  || mongoose.model('SuperAdminUser', accountSchema, 'superadmin users');
