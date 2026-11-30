import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileCheck2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  BackupOverviewResponse,
  downloadSavedBackupFile,
  exportDatabaseBackup,
  fetchBackupOverview,
  restoreDatabaseBackup,
  verifyDatabaseBackup,
} from '../../lib/api';

function triggerJsonDownload(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const BackupRecoveryPanel: React.FC = () => {
  const [overview, setOverview] = useState<BackupOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [saveServerCopy, setSaveServerCopy] = useState(true);

  const [restoreFileText, setRestoreFileText] = useState('');
  const [restoreFilename, setRestoreFilename] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [verifiedPreview, setVerifiedPreview] = useState<{
    valid: boolean;
    encrypted: boolean;
    createdAt: string;
    trigger: string;
    database: string;
    checksum: string;
    collectionCounts: Record<string, number>;
    totalRecords: number;
  } | null>(null);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadOverview = async () => {
    setLoading(true);
    try {
      const data = await fetchBackupOverview();
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load backup & security overview.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const handleExport = async () => {
    setExporting(true);
    setError('');
    setSuccess('');
    try {
      const { filename, snapshot } = await exportDatabaseBackup({
        passphrase: exportPassphrase.trim() || undefined,
        saveLocalCopy: saveServerCopy,
        reason: 'Manual Superadmin Export',
      });
      triggerJsonDownload(filename, JSON.stringify(snapshot, null, 2));
      setSuccess(
        `Full database snapshot exported (${filename})${exportPassphrase.trim() ? ' with AES-256-GCM encryption' : ''}.`
      );
      setExportPassphrase('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Database export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadSaved = async (filename: string) => {
    setError('');
    try {
      const content = await downloadSavedBackupFile(filename);
      triggerJsonDownload(filename, content);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to download saved backup.');
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setVerifiedPreview(null);
    setError('');
    setSuccess('');
    if (!file) {
      setRestoreFileText('');
      setRestoreFilename('');
      return;
    }
    try {
      const text = await file.text();
      setRestoreFileText(text);
      setRestoreFilename(file.name);
    } catch {
      setError('Unable to read the selected backup file.');
    }
  };

  const handleVerifyBackup = async () => {
    if (!restoreFileText) {
      setError('Please select a SAPES backup (.json) file first.');
      return;
    }
    setVerifying(true);
    setError('');
    setSuccess('');
    setVerifiedPreview(null);
    try {
      const parsed = JSON.parse(restoreFileText);
      const result = await verifyDatabaseBackup(parsed, restorePassphrase.trim());
      setVerifiedPreview(result);
      setSuccess(`Integrity verified (SHA-256 matched). Snapshot contains ${result.totalRecords} records.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup integrity verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreFileText || !verifiedPreview) {
      setError('Verify the backup integrity checksum before restoring.');
      return;
    }
    setRestoring(true);
    setError('');
    setSuccess('');
    try {
      const parsed = JSON.parse(restoreFileText);
      const res = await restoreDatabaseBackup(parsed, restorePassphrase.trim());
      setSuccess(
        `Database restored successfully.${res.preRestoreBackup ? ` Safety pre-restore backup saved: ${res.preRestoreBackup}.` : ''}`
      );
      setVerifiedPreview(null);
      setRestoreFileText('');
      setRestoreFilename('');
      setRestorePassphrase('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Database restore failed.');
    } finally {
      setRestoring(false);
    }
  };

  const backups = overview?.backups || [];
  const blockedCount = overview?.securitySummary?.blockedInjectionCount || 0;

  return (
    <div className="admin-page-stack space-y-5">
      {error && (
        <div role="alert" className="admin-alert admin-alert-error flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div role="status" className="admin-alert admin-alert-success flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {/* Security & Injection Shield Status Cards */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="admin-panel p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
            <ShieldCheck className="h-4 w-4" />
            <span>Injection Defense Active</span>
          </div>
          <p className="mt-2 text-lg font-extrabold text-slate-900">NoSQL · XSS · CSV · ReDoS</p>
          <p className="mt-1 text-xs text-slate-500">
            Global query-operator &amp; prototype-pollution firewall + CSP headers enabled.
          </p>
        </div>

        <div className="admin-panel p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-700">
            <ShieldAlert className="h-4 w-4" />
            <span>Blocked Injection Attempts</span>
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900">{blockedCount}</p>
          <p className="mt-1 text-xs text-slate-500">
            Blocked threats automatically log to Audit Logs &amp; trigger emergency snapshots.
          </p>
        </div>

        <div className="admin-panel p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-brand-700">
            <DatabaseBackup className="h-4 w-4" />
            <span>Saved Emergency Snapshots</span>
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900">{backups.length}</p>
          <p className="mt-1 text-xs text-slate-500">
            Zero-cost rotated JSON snapshots with SHA-256 integrity checksums.
          </p>
        </div>
      </section>

      {/* Manual Database Export Card */}
      <section className="admin-panel p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Download className="h-4 w-4 text-brand-700" />
              Export Full Database Backup
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Downloads a complete, SHA-256 checksummed JSON snapshot of all 13 SAPES collections without requiring an external backup server.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 items-end">
          <label className="block text-xs font-semibold text-slate-700">
            Optional AES-256-GCM Encryption Passphrase
            <div className="relative mt-1">
              <input
                type="password"
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
                placeholder="Leave blank for plain SHA-256 JSON"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 pl-9 text-xs"
              />
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            </div>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-700 pb-2">
            <input
              type="checkbox"
              checked={saveServerCopy}
              onChange={(e) => setSaveServerCopy(e.target.checked)}
              className="h-4 w-4 accent-brand-700"
            />
            Also retain a copy in local emergency backup history
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className="admin-primary-button"
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Exporting Snapshot…' : 'Export & Download Backup'}
          </button>
        </div>
      </section>

      {/* Emergency / Auto-Saved Backups Table */}
      <section className="admin-panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Emergency &amp; Saved Snapshots</h2>
            <p className="text-xs text-slate-500">Auto-created when security threats occur, before restores, or on manual save.</p>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="admin-secondary-button"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table" aria-label="Saved database backups">
            <thead>
              <tr>
                <th className="py-2.5 px-4">Snapshot File</th>
                <th className="py-2.5 px-4">Trigger</th>
                <th className="py-2.5 px-4">Created At</th>
                <th className="py-2.5 px-4">Size</th>
                <th className="py-2.5 px-4">Integrity</th>
                <th className="py-2.5 px-4">Action</th>
              </tr>
            </thead>
            <tbody>
              {backups.map((b) => (
                <tr key={b.filename}>
                  <td className="py-2.5 px-4 font-mono text-xs">{b.filename}</td>
                  <td className="py-2.5 px-4">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        b.trigger === 'threat_detected'
                          ? 'bg-rose-100 text-rose-800'
                          : b.trigger === 'pre_restore'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {b.trigger.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">
                    {new Date(b.createdAt).toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">{formatBytes(b.sizeBytes)}</td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                    {b.checksum ? `SHA256:${b.checksum.slice(0, 10)}…` : '—'}
                    {b.encrypted ? ' (AES)' : ''}
                  </td>
                  <td className="py-2.5 px-4">
                    <button
                      type="button"
                      onClick={() => void handleDownloadSaved(b.filename)}
                      className="admin-secondary-button"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </button>
                  </td>
                </tr>
              ))}
              {backups.length === 0 && (
                <tr>
                  <td colSpan={6} className="admin-empty-state">
                    <DatabaseBackup />
                    <strong>No saved local snapshots yet</strong>
                    <span>Export a backup above or a snapshot will auto-save if a security threat occurs.</span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Verify & Restore Card */}
      <section className="admin-panel p-5 space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Upload className="h-4 w-4 text-amber-700" />
            Verify &amp; Restore from Exported Backup
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Validates the SHA-256 checksum (and AES-256 passphrase if encrypted) and automatically creates a safety pre-restore backup before overwriting collections.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 items-end">
          <label className="block text-xs font-semibold text-slate-700">
            Select Backup File (.json)
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleFileUpload(e)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
            />
          </label>

          <label className="block text-xs font-semibold text-slate-700">
            Decryption Passphrase (if encrypted)
            <input
              type="password"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              placeholder="Enter passphrase if backup was encrypted"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </label>
        </div>

        {restoreFilename && (
          <p className="text-xs text-slate-600">
            Loaded file: <span className="font-mono font-semibold">{restoreFilename}</span>
          </p>
        )}

        {verifiedPreview && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-950 space-y-2">
            <div className="flex items-center gap-2 font-bold">
              <FileCheck2 className="h-4 w-4 text-emerald-700" />
              <span>Checksum Verified — Ready to Restore</span>
            </div>
            <p>
              Created: <strong>{new Date(verifiedPreview.createdAt).toLocaleString()}</strong> · Trigger:{' '}
              <strong>{verifiedPreview.trigger}</strong> · Total Records: <strong>{verifiedPreview.totalRecords}</strong>
            </p>
            <p className="font-mono text-[11px] text-emerald-800 break-all">
              SHA-256: {verifiedPreview.checksum}
            </p>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => void handleVerifyBackup()}
            disabled={!restoreFileText || verifying || restoring}
            className="admin-secondary-button"
          >
            <FileCheck2 className="h-4 w-4" />
            {verifying ? 'Verifying…' : 'Verify Checksum'}
          </button>
          <button
            type="button"
            onClick={() => void handleRestore()}
            disabled={!verifiedPreview || restoring}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <DatabaseBackup className="h-4 w-4" />
            {restoring ? 'Restoring Database…' : 'Restore Database'}
          </button>
        </div>
      </section>
    </div>
  );
};
