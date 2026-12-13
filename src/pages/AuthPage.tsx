import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { ArrowLeft, ArrowRight, Bell, Check, MailCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { seedSampleTasks } from '../services/firestoreService';
import type { LanguageStyle, NotesLang, VoiceLang } from '../types';

export function AuthPage() {
  const { t } = useTranslation();
  const {
    user,
    firebaseUser,
    needsEmailVerification,
    profileError,
    loginWithGoogle,
    loginWithEmail,
    signupWithEmail,
    resetPassword,
    resendVerificationEmail,
    refreshVerificationStatus,
    retryProfileLoad,
    updateProfile,
    logout,
  } = useAuth();
  const { showToast } = useToast();

  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Profile sync recovery gate if Firebase Auth succeeded but Firestore profile load failed
  if (firebaseUser && !needsEmailVerification && !user && profileError) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#111827] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-6 space-y-4 shadow-xs text-center">
          <div className="w-11 h-11 rounded-xl bg-[#B5656A]/12 mx-auto flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-[#B5656A]" />
          </div>
          <h1 className="text-lg font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
            Could not load your profile
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
            You&apos;re signed in as{' '}
            <span className="font-medium text-[#1F2937] dark:text-[#F3F4F6]">
              {firebaseUser.email}
            </span>
            , but we couldn&apos;t sync your StudyPilot profile right now.
          </p>
          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await retryProfileLoad();
                } catch (err) {
                  showToast(
                    err instanceof Error ? err.message : 'Still unable to load profile.',
                    'error',
                  );
                } finally {
                  setSubmitting(false);
                }
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium disabled:opacity-60"
            >
              {submitting ? 'Retrying...' : 'Retry Sync'}
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="py-2.5 px-4 rounded-xl border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#6B7280] hover:text-[#B5656A]"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3-step first-time onboarding state
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedLang, setSelectedLang] = useState<LanguageStyle>('both');
  const [dailyHours, setDailyHours] = useState<number>(3);
  const [voiceLang, setVoiceLang] = useState<VoiceLang>('en-IN');
  const [notesLang, setNotesLang] = useState<NotesLang>('english');
  const [enableReminders, setEnableReminders] = useState<boolean>(true);
  const [includeSampleTask, setIncludeSampleTask] = useState<boolean>(true);
  const [sampleTitle, setSampleTitle] = useState<string>('DBMS Normalization & B+ Trees Quiz');
  const [savingOnboarding, setSavingOnboarding] = useState(false);

  const handleGoogleLogin = async () => {
    setSubmitting(true);
    try {
      await loginWithGoogle();
      showToast('Signed in with Google.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google sign-in failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (mode === 'signup') {
        await signupWithEmail(name, email, password);
        showToast('Account created! Please check your email to verify.', 'success');
      } else {
        await loginWithEmail(email, password);
        showToast('Signed in to StudyPilot.', 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Authentication failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!email.trim()) {
      showToast('Enter your email address above first, then click Forgot password.', 'info');
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword(email);
      showToast('Password reset link sent! Check your inbox.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send reset email.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestBrowserAlerts = async () => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      const perm = await window.Notification.requestPermission();
      setEnableReminders(perm === 'granted');
      showToast(
        perm === 'granted' ? 'Notifications enabled for deadlines.' : 'Permission denied; in-app alerts stay active.',
        perm === 'granted' ? 'success' : 'info',
      );
    }
  };

  const handleCompleteOnboarding = async () => {
    if (!user) return;
    setSavingOnboarding(true);
    try {
      const updated = await updateProfile({
        language: selectedLang,
        notesLang,
        voiceLang,
        dailyHours,
        notificationsEnabled: enableReminders,
        onboarded: true,
      });
      if (includeSampleTask) {
        await seedSampleTasks(updated, sampleTitle);
      }
      showToast('Welcome to StudyPilot! Your planner is ready.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to finish setup.', 'error');
    } finally {
      setSavingOnboarding(false);
    }
  };

  // Verification gate if user signed up via email and hasn't verified yet
  if (firebaseUser && needsEmailVerification) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#111827] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-6 space-y-4 shadow-xs text-center">
          <div className="w-11 h-11 rounded-xl bg-[#3F7D7A]/12 mx-auto flex items-center justify-center">
            <MailCheck className="w-5 h-5 text-[#3F7D7A]" />
          </div>
          <h1 className="text-lg font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
            Verify your email
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
            We sent a verification link to <span className="font-medium text-[#1F2937] dark:text-[#F3F4F6]">{firebaseUser.email}</span>. Click the link in your inbox, then continue below.
          </p>
          <div className="space-y-2 pt-2">
            <button
              type="button"
              onClick={async () => {
                const ok = await refreshVerificationStatus();
                if (!ok) showToast('Not verified yet. Please check your inbox.', 'info');
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium"
            >
              I&apos;ve Verified My Email
            </button>
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={async () => {
                  await resendVerificationEmail();
                  showToast('Verification email resent.', 'info');
                }}
                className="text-xs text-[#3F7D7A] hover:underline"
              >
                Resend verification link
              </button>
              <button
                type="button"
                onClick={() => void logout()}
                className="text-xs text-[#6B7280] hover:underline"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Profile sync recovery gate if Firebase Auth succeeded but Firestore profile load failed
  if (firebaseUser && !needsEmailVerification && !user && profileError) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#111827] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-6 space-y-4 shadow-xs text-center">
          <div className="w-11 h-11 rounded-xl bg-[#B5656A]/12 mx-auto flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-[#B5656A]" />
          </div>
          <h1 className="text-lg font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
            Could not load your profile
          </h1>
          <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
            You&apos;re signed in as{' '}
            <span className="font-medium text-[#1F2937] dark:text-[#F3F4F6]">
              {firebaseUser.email}
            </span>
            , but we couldn&apos;t sync your StudyPilot profile right now.
          </p>
          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await retryProfileLoad();
                } catch (err) {
                  showToast(
                    err instanceof Error ? err.message : 'Still unable to load profile.',
                    'error',
                  );
                } finally {
                  setSubmitting(false);
                }
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium disabled:opacity-60"
            >
              {submitting ? 'Retrying...' : 'Retry Sync'}
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="py-2.5 px-4 rounded-xl border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#6B7280] hover:text-[#B5656A]"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3-step first-time onboarding
  if (user && !user.onboarded) {
    const langChoices: Array<{ id: LanguageStyle; title: string; subtitle: string }> = [
      {
        id: 'english',
        title: 'English',
        subtitle: 'Clear academic English for planning, notes, and deadline reminders.',
      },
      {
        id: 'hinglish',
        title: 'Hinglish',
        subtitle: 'Friendly Roman-script Hinglish (e.g., "Kal shaam 6 baje DSA quiz hai").',
      },
      {
        id: 'both',
        title: 'Both (Adaptive)',
        subtitle: 'Matches whichever style you type or speak in, effortlessly.',
      },
    ];

    return (
      <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#111827] flex items-center justify-center p-4">
        <motion.div
          key={step}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-xl rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-6 sm:p-8 space-y-6 shadow-xs"
        >
          {/* Step Progress Bar */}
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#3F7D7A] dark:text-[#529995]">
              Step {step} of 3 · Asia/Kolkata (IST)
            </p>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                {[1, 2, 3].map((n) => (
                  <span
                    key={n}
                    className={`h-1.5 rounded-full transition-all ${
                      n <= step ? 'w-7 bg-[#3F7D7A] dark:bg-[#529995]' : 'w-4 bg-[#E5E7EB] dark:bg-[#374151]'
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="text-xs text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#B5656A] underline"
              >
                Sign out
              </button>
            </div>
          </div>

          {step === 1 && (
            <>
              <div className="space-y-1">
                <h1 className="text-xl font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                  {t('auth.chooseLanguageTitle')}
                </h1>
                <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF]">
                  English, Hinglish, or both? You can switch anytime in Settings.
                </p>
              </div>

              <div className="space-y-2.5">
                {langChoices.map((opt) => {
                  const active = selectedLang === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSelectedLang(opt.id);
                        setNotesLang(opt.id === 'hinglish' ? 'hinglish' : 'english');
                        setVoiceLang(opt.id === 'hinglish' ? 'hi-IN' : 'en-IN');
                      }}
                      className={`w-full text-left p-4 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
                        active
                          ? 'border-[#3F7D7A] dark:border-[#529995] bg-[#3F7D7A]/5 dark:bg-[#529995]/10'
                          : 'border-[#E5E7EB] dark:border-[#374151] hover:bg-[#F7F8FA] dark:hover:bg-[#111827]'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                          {opt.title}
                        </div>
                        <div className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
                          {opt.subtitle}
                        </div>
                      </div>
                      {active && <Check className="w-4 h-4 text-[#3F7D7A] dark:text-[#529995] shrink-0 mt-0.5" />}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-medium text-[#1F2937] dark:text-[#F3F4F6]">
                  Daily available study hours:{' '}
                  <span className="font-mono tabular-nums text-[#3F7D7A] dark:text-[#529995]">
                    {dailyHours} hrs/day
                  </span>
                </label>
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={0.5}
                  value={dailyHours}
                  onChange={(e) => setDailyHours(Number(e.target.value))}
                  className="w-full accent-[#3F7D7A]"
                />
              </div>

              <button
                type="button"
                onClick={() => setStep(2)}
                className="w-full py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-sm font-medium inline-flex items-center justify-center gap-2"
              >
                <span>Next: Voice &amp; Reminders</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {step === 2 && (
            <>
              <div className="space-y-1">
                <h1 className="text-xl font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                  Voice input, Notes &amp; Deadline Alerts
                </h1>
                <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF]">
                  Pick your mic accent and reminders so you never miss a quiz or submission.
                </p>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">
                    Voice Input Accent
                  </label>
                  <select
                    value={voiceLang}
                    onChange={(e) => setVoiceLang(e.target.value as VoiceLang)}
                    className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2.5 text-sm"
                  >
                    <option value="en-IN">English (India) — en-IN</option>
                    <option value="hi-IN">Hindi / Hinglish — hi-IN</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">
                    Notes Explanation Language
                  </label>
                  <select
                    value={notesLang}
                    onChange={(e) => setNotesLang(e.target.value as NotesLang)}
                    className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2.5 text-sm"
                  >
                    <option value="english">English</option>
                    <option value="hinglish">Hinglish (technical terms in English)</option>
                  </select>
                </div>

                <div className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-4 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Bell className="w-4 h-4 text-[#C9A227] mt-0.5 shrink-0" />
                    <div>
                      <p className="text-xs font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                        Deadline Reminders
                      </p>
                      <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                        Get notified before quizzes, assignments, and missed deadlines.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRequestBrowserAlerts()}
                    className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-xs font-medium shrink-0"
                  >
                    {enableReminders ? 'Enabled' : 'Allow'}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-4 py-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#374151] text-sm font-medium inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-sm font-medium inline-flex items-center justify-center gap-2"
                >
                  <span>Next: Starter Study Plan</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div className="space-y-1">
                <h1 className="text-xl font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                  Start with a sample task
                </h1>
                <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF]">
                  We&apos;ll populate your dashboard and calendar with a sample study plan (plus today&apos;s IST block) so you can explore right away.
                </p>
              </div>

              <div className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3F7D7A] dark:text-[#529995]">
                    <Sparkles className="w-3.5 h-3.5" />
                    Sample Starter Plan
                  </span>
                  <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeSampleTask}
                      onChange={(e) => setIncludeSampleTask(e.target.checked)}
                      className="accent-[#3F7D7A]"
                    />
                    Include starter tasks
                  </label>
                </div>

                {includeSampleTask && (
                  <div className="space-y-1.5">
                    <label className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                      Customize your first quiz/task title
                    </label>
                    <input
                      type="text"
                      value={sampleTitle}
                      onChange={(e) => setSampleTitle(e.target.value)}
                      className="w-full rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] px-3 py-2 text-xs"
                    />
                    <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                      Also includes Linear Algebra Assignment &amp; OS Course Progress tracker.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-4 py-2.5 rounded-xl border border-[#E5E7EB] dark:border-[#374151] text-sm font-medium inline-flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="button"
                  disabled={savingOnboarding}
                  onClick={() => void handleCompleteOnboarding()}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-sm font-medium inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <span>{savingOnboarding ? 'Setting up...' : 'Launch StudyPilot'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </>
          )}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-[#111827] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] overflow-hidden shadow-xs">
        <div className="hidden lg:flex flex-col justify-between p-8 bg-[#F7F8FA] dark:bg-[#111827] border-r border-[#E5E7EB] dark:border-[#374151]">
          <div className="space-y-3">
            <span className="text-lg font-semibold tracking-tight text-[#1F2937] dark:text-[#F3F4F6]">
              StudyPilot
            </span>
            <h1 className="text-2xl font-semibold text-[#1F2937] dark:text-[#F3F4F6] leading-snug text-balance">
              Calm, adaptive study planning for busy semesters.
            </h1>
            <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
              Talk in English or Hinglish, turn long YouTube lectures into daily study blocks, generate structured notes, and practice every day without falling behind.
            </p>
          </div>

          <div className="rounded-xl overflow-hidden border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937]">
            <img
              src="/src/assets/images/study_desk_editorial_1795777339861.jpg"
              alt="Minimalist sunlit student study desk with open notebook"
              referrerPolicy="no-referrer"
              className="w-full h-56 object-cover"
            />
          </div>
        </div>

        <div className="p-6 sm:p-8 flex flex-col justify-center space-y-5">
          <div className="space-y-1">
            <div className="lg:hidden text-base font-semibold text-[#3F7D7A] dark:text-[#529995] mb-2">
              StudyPilot
            </div>
            <h2 className="text-xl font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
              {mode === 'signup' ? t('auth.createAccount') : t('auth.welcomeBack')}
            </h2>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              All deadlines and schedules run on Asia/Kolkata (IST).
            </p>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleGoogleLogin()}
            className="w-full py-2.5 px-4 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#111827] hover:bg-[#F7F8FA] dark:hover:bg-[#1F2937] text-[#1F2937] dark:text-[#F3F4F6] text-sm font-medium inline-flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.23 1.16-3.25 0-6.01-2.19-7-5.14H1.01v3.14C3.03 21.17 7.19 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5 14.01c-.25-.73-.39-1.52-.39-2.34s.14-1.61.39-2.34V6.19H1.01C.37 7.47 0 8.9 0 11.67s.37 4.2 1.01 5.48L5 14.01Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.19 0 3.03 2.83 1.01 6.96l3.99 3.14C5.99 6.94 8.75 4.75 12 4.75Z"
              />
            </svg>
            Continue with Google
          </button>

          <div className="flex items-center gap-3">
            <span className="h-px flex-1 bg-[#E5E7EB] dark:bg-[#374151]" />
            <span className="text-[11px] uppercase tracking-wide text-[#6B7280] dark:text-[#9CA3AF]">
              or with email
            </span>
            <span className="h-px flex-1 bg-[#E5E7EB] dark:bg-[#374151]" />
          </div>

          <div className="flex p-1 rounded-xl bg-[#F7F8FA] dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#374151]">
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                mode === 'signup'
                  ? 'bg-white dark:bg-[#1F2937] text-[#1F2937] dark:text-[#F3F4F6] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF]'
              }`}
            >
              Sign Up
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#1F2937] text-[#1F2937] dark:text-[#F3F4F6] shadow-xs'
                  : 'text-[#6B7280] dark:text-[#9CA3AF]'
              }`}
            >
              Sign In
            </button>
          </div>

          <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3.5">
            {mode === 'signup' && (
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2.5 text-sm text-[#1F2937] dark:text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#3F7D7A]/30"
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="student@university.edu"
                className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2.5 text-sm text-[#1F2937] dark:text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#3F7D7A]/30"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
                  Password
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handlePasswordReset()}
                    className="text-[11px] font-medium text-[#3F7D7A] dark:text-[#529995] hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2.5 text-sm text-[#1F2937] dark:text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#3F7D7A]/30"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] dark:bg-[#529995] dark:hover:bg-[#64ACA8] text-white text-sm font-medium transition-colors disabled:opacity-60"
            >
              {submitting ? 'Please wait...' : mode === 'signup' ? 'Create Account' : 'Sign In'}
            </button>

            {import.meta.env.DEV && (
              <div className="pt-1 text-center">
                <a
                  href="/setup"
                  className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#3F7D7A] underline"
                >
                  Open dev setup status check (/setup)
                </a>
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
