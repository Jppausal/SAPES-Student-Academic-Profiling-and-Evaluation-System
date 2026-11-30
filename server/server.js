const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dns = require('node:dns');
const { connectCloudDatabase } = require('./utils/database');
const studentRoutes = require('./routes/studentRoutes');
const facultyEvaluationRoutes = require('./routes/facultyEvaluationRoutes');
const authRoutes = require('./routes/authRoutes');
const auditLogRoutes = require('./routes/auditLogRoutes');
const userRoutes = require('./routes/userRoutes');
const meRoutes = require('./routes/meRoutes');
const permissionRoutes = require('./routes/permissionRoutes');
const { syncAllDepartmentMetrics } = require('./utils/departmentMetrics');
const globalRateLimiter = require('./middleware/globalRateLimiter');
const { securityHeaders, buildCorsOptions } = require('./middleware/securityHeaders');
const { createInjectionGuard } = require('./middleware/injectionGuard');
const { triggerEmergencyBackup } = require('./utils/backupManager');

const app = express();
const DEFAULT_JSON_BODY_LIMIT = '2mb';
const LARGE_JSON_BODY_LIMIT = '70mb';

app.use(securityHeaders);
app.use(cors(buildCorsOptions()));
app.use('/api/me', express.json({ limit: LARGE_JSON_BODY_LIMIT }));
app.use('/api/backups', express.json({ limit: LARGE_JSON_BODY_LIMIT }));
app.use(express.json({ limit: DEFAULT_JSON_BODY_LIMIT }));
app.use(
  createInjectionGuard({
    onThreatDetected: ({ type, reason, actor }) =>
      triggerEmergencyBackup({
        trigger: 'threat_detected',
        reason: `${type}: ${reason}`,
        createdBy: actor?.userId ? actor : null
      })
  })
);
app.use(globalRateLimiter);

app.get('/api/health', (req, res) => {
  const databaseConnected = mongoose.connection.readyState === 1;
  return res.status(databaseConnected ? 200 : 503).json({
    status: databaseConnected ? 'ok' : 'degraded',
    database: databaseConnected ? mongoose.connection.name : 'disconnected'
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/settings', require('./routes/settingsRoutes'));
app.use('/api/academic-periods', require('./routes/academicPeriodRoutes'));
app.use('/api/students', studentRoutes);
app.use('/api/faculty-evaluations', facultyEvaluationRoutes);
app.use('/api/audit-logs', auditLogRoutes);
app.use('/api/users', userRoutes);
app.use('/api/me', meRoutes);
app.use('/api/permissions', permissionRoutes);
app.use('/api/locks', require('./controllers/lockController'));
app.use('/api/backups', require('./routes/backupRoutes'));

// Catch-all 404 for unhandled API requests
app.use('/api', (req, res) => {
  return res.status(404).json({
    success: false,
    message: `API endpoint ${req.method} ${req.originalUrl} not found. If this is a newly added feature, please restart the server.`
  });
});

app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({
      success: false,
      message: 'Request payload is too large. Please reduce the file or request size.'
    });
  }
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      message: 'Malformed JSON in request body.'
    });
  }
  console.error('Unhandled server error:', error);
  return res.status(error?.status || 500).json({
    success: false,
    message: 'Internal server error.'
  });
});

const startServer = async () => {
  if (!process.env.JWT_SECRET?.trim()) {
    throw new Error('JWT_SECRET is required. Set a unique secret in server/.env before starting the API.');
  }

  const dnsServers = (process.env.MONGO_DNS_SERVERS || '')
    .split(',')
    .map((server) => server.trim())
    .filter(Boolean);
  if (dnsServers.length > 0) {
    dns.setServers(dnsServers);
  }

  await connectCloudDatabase({ serverSelectionTimeoutMS: 10000 });
  console.log(`Connected to the cloud database: ${mongoose.connection.name}`);
  await syncAllDepartmentMetrics();
  console.log('Synchronized department enrollment metrics');

  const port = Number(process.env.PORT || 5001);
  const server = app.listen(port, () => console.log(`Server running on port ${port}`));
  server.on('error', (error) => {
    console.error(`Server listen failed: ${error.message}`);
    process.exitCode = 1;
  });
};

startServer().catch((error) => {
  console.error(`Server startup failed: ${error.message}`);
  process.exitCode = 1;
});
