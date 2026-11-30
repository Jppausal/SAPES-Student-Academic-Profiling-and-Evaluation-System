import React from 'react';
import { AlertCircle, ArrowRightLeft, CheckCircle2, Clock, Lock, Play } from 'lucide-react';
import { RecordLockStatus } from '../../lib/api';

interface RecordLockBannerProps {
  lockStatus: RecordLockStatus | null;
  isOwner: boolean;
  isLockedByOther: boolean;
  conflictMessage: string | null;
  takeoverNotice?: string | null;
  justReleasedBySave?: boolean;
  onResumeEditing?: () => void;
}

export const RecordLockBanner: React.FC<RecordLockBannerProps> = ({
  lockStatus,
  isOwner,
  isLockedByOther,
  conflictMessage,
  takeoverNotice,
  justReleasedBySave,
  onResumeEditing,
}) => {
  if (isOwner) {
    const ownerName = lockStatus?.lockedBy?.fullName || lockStatus?.lockedBy?.username || 'You';
    const waitingUsers = lockStatus?.waitingUsers || [];

    return (
      <div className="space-y-2">
        {takeoverNotice && (
          <div role="status" className="flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-900 shadow-2xs">
            <ArrowRightLeft className="h-4 w-4 shrink-0 text-indigo-600" />
            <div>
              <span className="font-bold">Transaction Handover Complete:</span>{' '}
              <span>{takeoverNotice}</span>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-xs text-emerald-900 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
              <Lock className="h-3.5 w-3.5" />
            </span>
            <div>
              <span className="font-bold">Exclusive Lock Held by {ownerName}:</span>{' '}
              <span>Managed automatically by the backend — releases on save or exit.</span>
            </div>
          </div>
          {waitingUsers.length > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
              <Clock className="h-3 w-3" />
              Waiting: {waitingUsers.map((u) => u.fullName || u.username).join(', ')}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (isLockedByOther) {
    const holder = lockStatus?.lockedBy?.fullName || lockStatus?.lockedBy?.username || 'Another faculty member';
    const holderUsername = lockStatus?.lockedBy?.username;
    const remaining = lockStatus?.remainingSeconds || 60;
    const waitingUsers = lockStatus?.waitingUsers || [];

    return (
      <div role="alert" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 shadow-2xs">
        <div className="flex items-start gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-200/80 text-amber-900">
            <AlertCircle className="h-4 w-4" />
          </span>
          <div>
            <p className="font-bold text-amber-950">
              Locked by {holder}{holderUsername && holder !== holderUsername ? ` (${holderUsername})` : ''} · {lockStatus?.lockMode || 'EXCLUSIVE'} Lock
            </p>
            <p className="mt-0.5 text-amber-800 leading-relaxed">
              {conflictMessage || `This record is actively being edited by ${holder} (${remaining}s lease remaining).`}
            </p>
            {waitingUsers.length > 0 && (
              <p className="mt-1 text-[11px] font-medium text-amber-900">
                Queue: {waitingUsers.map((u) => u.fullName || u.username).join(', ')}
              </p>
            )}
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 rounded-full border border-amber-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-amber-900">
          <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
          Auto-takeover active
        </span>
      </div>
    );
  }

  if (justReleasedBySave) {
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700 shadow-2xs">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <span>
            <strong className="text-slate-900">Transaction Saved &amp; Lock Released:</strong>{' '}
            Other users can now access and update this record.
          </span>
        </div>
        {onResumeEditing && (
          <button
            type="button"
            onClick={onResumeEditing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
          >
            <Play className="h-3 w-3" /> Start New Edit
          </button>
        )}
      </div>
    );
  }

  return null;
};
