import React, { useEffect, useState } from 'react';
import { BellRing, Save, Sliders, UserCog, Clock, Bot, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../services/api';
import { createNotificationDoc, readAiModelsStatusFromFirestore } from '../services/firestoreService';
import type {
  AiStatusInfo,
  LanguageStyle,
  NotesLang,
  ReminderOffsetConfig,
  TaskType,
  ThemeMode,
  VoiceLang,
} from '../types';
import { formatDateTimeIST } from '../utils/time';
import { TASK_TYPE_VISUALS } from '../utils/taskVisuals';

export function SettingsPage({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const { user, updateProfile, logout } = useAuth();
  const { showToast } = useToast();

  const [name, setName] = useState(user?.name ?? '');
  const [language, setLanguage] = useState<LanguageStyle>(user?.language ?? 'both');
  const [voiceLang, setVoiceLang] = useState<VoiceLang>(user?.voiceLang ?? 'en-IN');
  const [notesLang, setNotesLang] = useState<NotesLang>(user?.notesLang ?? 'english');
  const [aiStatus, setAiStatus] = useState<AiStatusInfo | null>(null);
  const [dailyHours, setDailyHours] = useState<number>(user?.dailyHours ?? 3);
  const [theme, setTheme] = useState<ThemeMode>(user?.theme ?? 'light');
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(user?.notificationsEnabled ?? false);
  const [offsets, setOffsets] = useState<ReminderOffsetConfig>(
    user?.reminderOffsets ?? {
      assignment: [2880, 1440, 180],
      quiz: [4320, 1440, 60],
      course: [1440, 120],
      lecture: [1440, 60],
      custom: [60],
    },
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      readAiModelsStatusFromFirestore().catch(() => null),
      apiRequest<{ status: AiStatusInfo }>('/api/ai/status').catch(() => null),
    ]).then(([fsStatus, apiRes]) => {
      if (mounted) {
        setAiStatus(fsStatus ?? apiRes?.status ?? null);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleEnableBrowserNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      showToast('Browser notifications are not supported here. In-app alerts remain active.', 'info');
      return;
    }
    const perm = await window.Notification.requestPermission();
    if (perm === 'granted') {
      setNotificationsEnabled(true);
      await updateProfile({ notificationsEnabled: true });
      showToast('Browser reminders enabled.', 'success');
    } else {
      setNotificationsEnabled(false);
      showToast('Notification permission denied by browser.', 'error');
    }
  };

  const handleTriggerTestReminder = async () => {
    if (!user) return;
    try {
      await createNotificationDoc({
        userId: user.uid,
        kind: 'system',
        title: user.language === 'hinglish' ? 'Test Yaad Dilana' : 'Test Reminder Alert',
        body:
          user.language === 'hinglish'
            ? 'StudyPilot reminders sahi se kaam kar rahe hain!'
            : 'StudyPilot deadline reminders are active for Asia/Kolkata.',
      });
      await onRefresh();
      showToast('Test reminder dispatched! Check the notification bell.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send test reminder.', 'error');
    }
  };

  const handleOffsetChange = (type: TaskType, raw: string) => {
    const nums = raw
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n >= 5);
    setOffsets((prev) => ({ ...prev, [type]: nums }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateProfile({
        name,
        language,
        voiceLang,
        notesLang,
        dailyHours,
        theme,
        notificationsEnabled,
        reminderOffsets: offsets,
      });
      showToast('Settings saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const statusPillColor =
    aiStatus?.overallStatus === 'Healthy'
      ? 'text-[#5B8C6A] bg-[#5B8C6A]/10 border-[#5B8C6A]/30'
      : aiStatus?.overallStatus === 'Slow'
        ? 'text-[#C9A227] bg-[#C9A227]/10 border-[#C9A227]/30'
        : 'text-[#B5656A] bg-[#B5656A]/10 border-[#B5656A]/30';

  return (
    <form onSubmit={(e) => void handleSave(e)} className="max-w-3xl space-y-6">
      {/* Profile & Language */}
      <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#3F7D7A]/12 dark:bg-[#529995]/15 flex items-center justify-center">
              <UserCog className="w-4 h-4 text-[#3F7D7A] dark:text-[#529995]" />
            </div>
            <div>
              <h2 className="text-base font-semibold">My Profile &amp; Language</h2>
              {user?.email && (
                <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Signed in as <span className="font-medium text-[#1F2937] dark:text-[#F3F4F6]">{user.email}</span>
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#B5656A]/40 text-xs font-medium text-[#B5656A] dark:text-[#CA7B80] hover:bg-[#B5656A]/10 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Student Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Assistant Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as LanguageStyle)}
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
            >
              <option value="english">English</option>
              <option value="hinglish">Hinglish (Roman script)</option>
              <option value="both">Both (Adaptive)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Voice Input Locale</label>
            <select
              value={voiceLang}
              onChange={(e) => setVoiceLang(e.target.value as VoiceLang)}
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
            >
              <option value="en-IN">English (India) — en-IN</option>
              <option value="hi-IN">Hindi / Hinglish — hi-IN</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Default Notes Language</label>
            <select
              value={notesLang}
              onChange={(e) => setNotesLang(e.target.value as NotesLang)}
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
            >
              <option value="english">English</option>
              <option value="hinglish">Hinglish (Technical terms in English)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Read-Only AI Status Card */}
      <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#3F7D7A]/12 dark:bg-[#529995]/15 flex items-center justify-center">
              <Bot className="w-4 h-4 text-[#3F7D7A] dark:text-[#529995]" />
            </div>
            <div>
              <h2 className="text-base font-semibold">AI Status</h2>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                Automatic health check &amp; role fallback (managed automatically)
              </p>
            </div>
          </div>

          <span className={`px-3 py-1 rounded-lg border text-xs font-semibold ${statusPillColor}`}>
            {aiStatus?.overallStatus ?? 'Unavailable'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-3.5 text-xs">
          <div>
            <span className="text-[#6B7280] dark:text-[#9CA3AF]">Active Model: </span>
            <span className="font-mono font-medium text-[#1F2937] dark:text-[#F3F4F6]">
              {aiStatus?.activeModel || 'Taking a short break'}
            </span>
          </div>
          <div>
            <span className="text-[#6B7280] dark:text-[#9CA3AF]">Last Checked: </span>
            <span className="font-mono tabular-nums text-[#1F2937] dark:text-[#F3F4F6]">
              {aiStatus?.lastChecked ? formatDateTimeIST(aiStatus.lastChecked) : 'Not checked yet'}
            </span>
          </div>
        </div>
      </section>

      {/* Study Capacity & Theme */}
      <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#5B8C6A]/12 dark:bg-[#6FA37E]/15 flex items-center justify-center">
            <Sliders className="w-4 h-4 text-[#5B8C6A] dark:text-[#6FA37E]" />
          </div>
          <h2 className="text-base font-semibold">Study Capacity &amp; Appearance</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">
              Daily Available Hours: <span className="font-mono tabular-nums text-[#3F7D7A] dark:text-[#529995]">{dailyHours}h</span>
            </label>
            <input
              type="range"
              min={1}
              max={12}
              step={0.5}
              value={dailyHours}
              onChange={(e) => setDailyHours(Number(e.target.value))}
              className="w-full accent-[#3F7D7A]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Theme</label>
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as ThemeMode)}
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
            >
              <option value="light">Light (#F7F8FA)</option>
              <option value="dark">Dark (#111827)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Reminder Offsets & Notifications */}
      <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#C9A227]/12 dark:bg-[#D9B443]/15 flex items-center justify-center shrink-0 mt-0.5">
              <Clock className="w-4 h-4 text-[#C9A227] dark:text-[#D9B443]" />
            </div>
            <div>
              <h2 className="text-base font-semibold">Reminders &amp; Notifications (IST)</h2>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                Minutes before deadline (comma-separated). Cloud Scheduler checks every 5 minutes.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleEnableBrowserNotifications()}
              className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium hover:bg-[#F7F8FA] dark:hover:bg-[#111827]"
            >
              {notificationsEnabled ? 'Browser Alerts Enabled' : 'Enable Browser Alerts'}
            </button>
            <button
              type="button"
              onClick={() => void handleTriggerTestReminder()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#3F7D7A] dark:text-[#529995]"
            >
              <BellRing className="w-3.5 h-3.5" />
              Test Alert
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(['assignment', 'quiz', 'course', 'lecture', 'custom'] as TaskType[]).map((tp) => {
            const visual = TASK_TYPE_VISUALS[tp];
            const Icon = visual.Icon;
            return (
              <div key={tp} className="space-y-1">
                <label className="inline-flex items-center gap-1.5 text-xs font-medium capitalize text-[#6B7280] dark:text-[#9CA3AF]">
                  <Icon className={`w-3.5 h-3.5 ${visual.iconTextClass}`} />
                  {tp} offsets (mins)
                </label>
                <input
                  type="text"
                  defaultValue={(offsets[tp] ?? []).join(', ')}
                  onBlur={(e) => handleOffsetChange(tp, e.target.value)}
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            );
          })}
        </div>
      </section>

      <button
        type="submit"
        disabled={saving}
        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] dark:bg-[#529995] text-white text-sm font-medium disabled:opacity-60"
      >
        <Save className="w-4 h-4" />
        {saving ? 'Saving...' : 'Save Settings'}
      </button>
    </form>
  );
}
