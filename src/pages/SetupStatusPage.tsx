import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, XCircle, RefreshCw, Copy, Check, ArrowLeft, ShieldCheck } from 'lucide-react';
import { app, auth, db } from '../services/firebase';
import firebaseConfig from '../../firebase-applet-config.json';

interface SetupStatusResponse {
  env: {
    NEXUS_API_BASE_URL: 'set' | 'missing';
    NEXUS_API_KEY: 'set' | 'missing';
    YOUTUBE_API_KEY: 'set' | 'missing';
    YOUTUBE_API_KEY_BACKUP: 'set' | 'missing';
    NEXUS_MODELS: string;
    TZ: string;
  };
  nexus: {
    reachable: boolean;
    authError: boolean;
    discoverySource: string;
    discoveredCount: number;
    workingModelsCount: number;
    overallStatus: 'Healthy' | 'Slow' | 'Unavailable';
    message: string;
  };
  youtube: {
    ok: boolean;
    statusLabel: string;
    message: string;
  };
}

function StatusRow({
  ok,
  label,
  detail,
}: {
  ok: boolean;
  label: string;
  detail: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-4 py-3">
      <div className="flex items-start gap-2.5 min-w-0">
        {ok ? (
          <CheckCircle2 className="w-4 h-4 text-[#5B8C6A] shrink-0 mt-0.5" />
        ) : (
          <XCircle className="w-4 h-4 text-[#B5656A] shrink-0 mt-0.5" />
        )}
        <div className="min-w-0">
          <p className="text-sm font-medium text-[#1F2937] dark:text-[#F3F4F6]">{label}</p>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 break-words">{detail}</p>
        </div>
      </div>
      <span
        className={`text-[11px] font-medium px-2 py-0.5 rounded-md shrink-0 ${
          ok
            ? 'bg-[#5B8C6A]/15 text-[#5B8C6A]'
            : 'bg-[#B5656A]/15 text-[#B5656A]'
        }`}
      >
        {ok ? 'Ready' : 'Check'}
      </span>
    </div>
  );
}

export function SetupStatusPage() {
  const [data, setData] = useState<SetupStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const currentDomain = typeof window !== 'undefined' ? window.location.hostname : '';
  const firebaseInitialized = Boolean(
    app &&
      auth &&
      db &&
      firebaseConfig?.projectId &&
      !firebaseConfig.projectId.includes('remixed'),
  );

  const runCheck = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/setup/status');
      if (!resp.ok) {
        throw new Error('Could not load setup checks.');
      }
      const json = (await resp.json()) as SetupStatusResponse;
      setData(json);
    } catch {
      setError('Unable to contact the local StudyPilot server for checks.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const handleCopyDomain = async () => {
    if (!currentDomain) return;
    try {
      await navigator.clipboard.writeText(currentDomain);
      setCopiedDomain(true);
      setTimeout(() => setCopiedDomain(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const requiredEnvOk = Boolean(
    data &&
      data.env.NEXUS_API_BASE_URL === 'set' &&
      data.env.NEXUS_API_KEY === 'set' &&
      data.env.YOUTUBE_API_KEY === 'set' &&
      data.env.TZ === 'Asia/Kolkata',
  );

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#111827] text-[#1F2937] dark:text-[#F3F4F6] p-4 sm:p-8">
      <div className="max-w-2xl mx-auto space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#3F7D7A]/12 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-[#3F7D7A]" />
            </div>
            <div>
              <h1 className="text-lg font-semibold">StudyPilot Setup Status (Dev Only)</h1>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                This diagnostic page is hidden automatically in production builds.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void runCheck()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-xs font-medium disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Re-check
            </button>
            <a
              href="/"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#3F7D7A] text-white text-xs font-medium"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              App
            </a>
          </div>
        </div>

        {/* Authorized domain card */}
        <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-2.5">
          <h2 className="text-sm font-semibold">
            Current App Domain (for Firebase Authorized Domains)
          </h2>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
            Add this exact hostname in{' '}
            <span className="font-medium text-[#1F2937] dark:text-[#F3F4F6]">
              Firebase Console &rarr; Authentication &rarr; Settings &rarr; Authorized domains
            </span>
            :
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-xs font-mono break-all">
              {currentDomain || '(unknown)'}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyDomain()}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] text-xs font-medium shrink-0"
            >
              {copiedDomain ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#5B8C6A]" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>
        </section>

        {/* System checks */}
        <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-3">
          <h2 className="text-sm font-semibold">Live Connectivity &amp; Readiness Checks</h2>

          {error && (
            <div className="rounded-xl border border-[#B5656A]/40 bg-[#B5656A]/10 px-4 py-3 text-xs text-[#B5656A]">
              {error}
            </div>
          )}

          <StatusRow
            ok={firebaseInitialized}
            label="Firebase Initialized"
            detail={
              firebaseInitialized
                ? 'Firebase Auth & Firestore SDK initialized cleanly.'
                : 'Firebase configuration is missing or incomplete.'
            }
          />

          {loading && !data ? (
            <div className="text-xs text-[#6B7280] py-4 text-center">
              Running environment, Nexus AI, and YouTube checks...
            </div>
          ) : (
            data && (
              <>
                <StatusRow
                  ok={requiredEnvOk}
                  label="Environment Variables"
                  detail={`NEXUS_API_BASE_URL: ${data.env.NEXUS_API_BASE_URL} · NEXUS_API_KEY: ${data.env.NEXUS_API_KEY} · YOUTUBE_API_KEY: ${data.env.YOUTUBE_API_KEY} · YOUTUBE_API_KEY_BACKUP: ${data.env.YOUTUBE_API_KEY_BACKUP} · NEXUS_MODELS: ${data.env.NEXUS_MODELS} · TZ: ${data.env.TZ}`}
                />

                <StatusRow
                  ok={data.nexus.reachable}
                  label="Nexus Model List Reachable"
                  detail={data.nexus.message}
                />

                <StatusRow
                  ok={data.nexus.workingModelsCount > 0}
                  label={`Working AI Models: ${data.nexus.workingModelsCount}`}
                  detail={`AI Status: ${data.nexus.overallStatus} (source: ${data.nexus.discoverySource}). ${
                    data.nexus.workingModelsCount === 0
                      ? 'Manual tasks and calendar remain fully usable; run "npm run check-models" after setting Nexus credentials.'
                      : 'Role fallback chains are active.'
                  }`}
                />

                <StatusRow
                  ok={data.youtube.ok}
                  label={`YouTube API Reachable (${data.youtube.statusLabel})`}
                  detail={data.youtube.message}
                />
              </>
            )
          )}
        </section>
      </div>
    </div>
  );
}
