import { useEffect, useMemo, useState } from 'react';
import { ShieldAlert, ShieldCheck, ShieldQuestion, Loader2, Lock } from 'lucide-react';
import { checkPasswordBreach, type PasswordBreachCheckResult } from '../../lib/api';

interface PasswordBreachCheckProps {
  password: string;
  minLength?: number;
  onBreachStatusChange?: (isBreached: boolean) => void;
  compact?: boolean;
}

function evaluateStrength(password: string): { score: number; label: string; color: string; barClass: string } {
  if (!password) {
    return { score: 0, label: '', color: 'text-slate-400', barClass: 'bg-slate-200' };
  }
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  if (score <= 2) {
    return { score: 1, label: 'Weak', color: 'text-rose-600', barClass: 'bg-rose-500' };
  }
  if (score === 3) {
    return { score: 2, label: 'Fair', color: 'text-amber-600', barClass: 'bg-amber-500' };
  }
  if (score === 4) {
    return { score: 3, label: 'Good', color: 'text-sky-600', barClass: 'bg-sky-500' };
  }
  return { score: 4, label: 'Strong', color: 'text-emerald-600', barClass: 'bg-emerald-500' };
}

export function PasswordBreachCheck({
  password,
  minLength = 8,
  onBreachStatusChange,
  compact = false,
}: PasswordBreachCheckProps) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<PasswordBreachCheckResult | null>(null);

  const strength = useMemo(() => evaluateStrength(password), [password]);

  useEffect(() => {
    if (!password || password.length < minLength) {
      setChecking(false);
      setResult(null);
      onBreachStatusChange?.(false);
      return;
    }

    const controller = new AbortController();
    setChecking(true);

    const timer = window.setTimeout(async () => {
      try {
        const data = await checkPasswordBreach(password, controller.signal);
        if (!controller.signal.aborted) {
          setResult(data);
          onBreachStatusChange?.(Boolean(data.checked && data.pwned));
        }
      } catch {
        if (!controller.signal.aborted) {
          setResult(null);
          onBreachStatusChange?.(false);
        }
      } finally {
        if (!controller.signal.aborted) {
          setChecking(false);
        }
      }
    }, 450);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [password, minLength, onBreachStatusChange]);

  if (!password) return null;

  return (
    <div className={`mt-2 space-y-2 ${compact ? 'text-[11px]' : 'text-xs'}`}>
      {/* Strength Meter */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-slate-500">Password strength</span>
          <span className={`font-semibold ${result?.pwned ? 'text-rose-600' : strength.color}`}>
            {result?.pwned ? 'Compromised' : strength.label}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {[1, 2, 3, 4].map((segment) => {
            const active = result?.pwned ? segment === 1 : segment <= strength.score;
            const colorClass = result?.pwned
              ? 'bg-rose-500'
              : active
                ? strength.barClass
                : 'bg-slate-200';
            return <div key={segment} className={`h-1.5 rounded-full transition-colors ${colorClass}`} />;
          })}
        </div>
      </div>

      {/* HIBP k-Anonymity Verdict */}
      {password.length >= minLength && checking && (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600" />
          <span>Checking Have I Been Pwned breach database via SHA-1 k-anonymity…</span>
        </div>
      )}

      {password.length >= minLength && !checking && result?.checked && result.pwned && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-rose-800 space-y-1"
        >
          <div className="flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-rose-900">
                Exposed in {result.count.toLocaleString('en-US')} known data {result.count === 1 ? 'breach' : 'breaches'}
              </p>
              <p className="text-[11px] text-rose-700 leading-snug mt-0.5">
                SAPES blocks breached passwords to protect your account. Choose a unique passphrase instead.
              </p>
            </div>
          </div>
          {result.prefix && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-rose-700/90 font-mono">
              <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 border border-rose-200">
                <Lock className="h-2.5 w-2.5" />
                SHA-1 prefix: {result.prefix}
              </span>
              <span>k-anonymity · Add-Padding · {result.responseTimeMs}ms</span>
            </div>
          )}
        </div>
      )}

      {password.length >= minLength && !checking && result?.checked && !result.pwned && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/90 px-3 py-2 text-emerald-800">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="text-[11px] font-medium">
              Not found in Have I Been Pwned data breaches
            </span>
          </div>
          {result.prefix && (
            <span className="shrink-0 rounded bg-emerald-100/90 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 border border-emerald-200">
              {result.prefix} · {result.responseTimeMs}ms
            </span>
          )}
        </div>
      )}

      {password.length >= minLength && !checking && result && !result.checked && result.failOpen && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-1.5 text-[11px] text-amber-800">
          <ShieldQuestion className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span>Breach check temporarily unreachable — local password policy remains active.</span>
        </div>
      )}
    </div>
  );
}
