import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import {
  CheckCircle2,
  Clock,
  Flame,
  AlertTriangle,
  ArrowRight,
  Sparkles,
  CalendarClock,
  Coffee,
  Zap,
  Target,
  Plus,
  Minus,
  Youtube,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { seedSampleTasks, updateTaskDoc } from '../services/firestoreService';
import type { Task } from '../types';
import { formatCountdown, formatDateTimeIST, formatTimeIST, getTodayIST } from '../utils/time';
import { TASK_TYPE_VISUALS } from '../utils/taskVisuals';
import { ProgressRing } from '../components/ProgressRing';
import { SkeletonCard } from '../components/Skeleton';
import type { PageKey } from '../components/Layout';

interface DashboardPageProps {
  tasks: Task[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNavigate: (page: PageKey) => void;
  onAskAssistant: (prompt: string) => void;
}

export function DashboardPage({
  tasks,
  loading,
  onRefresh,
  onNavigate,
  onAskAssistant,
}: DashboardPageProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { showToast } = useToast();
  const [seeding, setSeeding] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const todayIST = getTodayIST();

  const todaysSlots = tasks
    .flatMap((task) =>
      task.scheduledSlots
        .filter((s) => s.start.startsWith(todayIST))
        .map((slot) => ({ task, slot })),
    )
    .sort((a, b) => new Date(a.slot.start).getTime() - new Date(b.slot.start).getTime());

  const pendingTasks = tasks.filter((tk) => tk.status === 'pending');
  const missedTasks = tasks.filter((tk) => tk.status === 'missed');
  const doneTasks = tasks.filter((tk) => tk.status === 'done');

  const todayCompletedCount = todaysSlots.filter(
    ({ task, slot }) => task.status === 'done' || slot.completed,
  ).length;
  const todayProgressPct =
    todaysSlots.length > 0 ? Math.round((todayCompletedCount / todaysSlots.length) * 100) : 0;

  const upcomingDeadlines = pendingTasks
    .slice()
    .sort((a, b) => new Date(a.deadline).getTime() - new Date(b.deadline).getTime())
    .slice(0, 5);

  const courseTasks = tasks.filter((tk) => tk.type === 'course' || tk.type === 'lecture');

  const handleToggleSlotComplete = async (task: Task, slotId: string) => {
    setUpdatingId(slotId);
    try {
      const updatedSlots = task.scheduledSlots.map((s) =>
        s.id === slotId ? { ...s, completed: !s.completed } : s,
      );
      const completedCount = updatedSlots.filter((s) => s.completed).length;
      const allSlotsDone = updatedSlots.length > 0 && completedCount === updatedSlots.length;

      await updateTaskDoc(task.id, {
        scheduledSlots: updatedSlots,
        completedUnits: completedCount,
        status: allSlotsDone ? 'done' : 'pending',
      });
      await onRefresh();
      showToast(
        allSlotsDone ? `Completed all sessions for "${task.title}"!` : `Updated session progress for "${task.title}".`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update session.', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleAdjustUnit = async (course: Task, delta: number) => {
    const total = course.totalUnits ?? Math.max(1, course.scheduledSlots.length);
    const current = course.completedUnits ?? course.scheduledSlots.filter((s) => s.completed).length;
    const next = Math.max(0, Math.min(total, current + delta));
    if (next === current) return;

    setUpdatingId(course.id);
    try {
      await updateTaskDoc(course.id, {
        completedUnits: next,
        status: next >= total ? 'done' : 'pending',
      });
      await onRefresh();
      showToast(`Progress updated: ${next}/${total} units`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update progress.', 'error');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleLoadSample = async () => {
    if (!user) return;
    setSeeding(true);
    try {
      await seedSampleTasks(user);
      await onRefresh();
      showToast('Sample study tasks added for today and upcoming days.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load sample tasks.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  const quickSituations = [
    {
      label: 'Busy Day / Event',
      hint: 'Rebalance around busy hours',
      prompt: 'Kal shaam 5 se 9 busy hun, sirf subah 1 ghanta padh sakta hun. Tasks reschedule kar do.',
      Icon: CalendarClock,
      iconBg: 'bg-[#3F7D7A]/12 dark:bg-[#529995]/15',
      iconColor: 'text-[#3F7D7A] dark:text-[#529995]',
    },
    {
      label: 'Low Energy',
      hint: 'Switch to light tasks only',
      prompt: 'Sar dard hai, aaj sirf light tasks do aur heavy tasks kal par shift kar do.',
      Icon: Coffee,
      iconBg: 'bg-[#C9A227]/12 dark:bg-[#D9B443]/15',
      iconColor: 'text-[#C9A227] dark:text-[#D9B443]',
    },
    {
      label: 'Exam Sprint',
      hint: 'Revision & practice focus',
      prompt: 'Exam in 2 days, sirf revision aur practice sets schedule karo.',
      Icon: Target,
      iconBg: 'bg-[#B5656A]/12 dark:bg-[#CA7B80]/15',
      iconColor: 'text-[#B5656A] dark:text-[#CA7B80]',
    },
    {
      label: 'Extra Free Time',
      hint: 'Pull upcoming tasks forward',
      prompt: 'Aaj bahut free hun, aane wale pending tasks aaj ke free slots me pull forward karo.',
      Icon: Zap,
      iconBg: 'bg-[#5B8C6A]/12 dark:bg-[#6FA37E]/15',
      iconColor: 'text-[#5B8C6A] dark:text-[#6FA37E]',
    },
  ];

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <SkeletonCard rows={1} />
          <SkeletonCard rows={1} />
          <SkeletonCard rows={1} />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <SkeletonCard rows={4} />
          </div>
          <SkeletonCard rows={4} />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {missedTasks.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-xl border border-[#B5656A]/40 bg-[#B5656A]/8 dark:bg-[#CA7B80]/12 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-[#B5656A]/15 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4 text-[#B5656A] dark:text-[#CA7B80]" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                {missedTasks.length} missed deadline{missedTasks.length > 1 ? 's' : ''}
              </p>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                {user?.language === 'hinglish'
                  ? `${missedTasks.map((m) => m.title).join(', ')} ka deadline nikal gaya. Reschedule karun?`
                  : `${missedTasks.map((m) => m.title).join(', ')} passed deadline. Want AI to reschedule into free slots?`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onAskAssistant(
                `I have ${missedTasks.length} missed task(s): ${missedTasks.map((m) => m.title).join(', ')}. Reschedule karun? Please move them to upcoming free slots.`,
              )
            }
            className="px-3.5 py-2 rounded-lg bg-[#B5656A] hover:bg-[#9E5358] text-white text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            {user?.language === 'hinglish' ? 'Haan, Reschedule karein' : 'Reschedule with AI'}
          </button>
        </motion.div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <motion.button
          type="button"
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.99 }}
          onClick={() => onNavigate('tasks')}
          className="text-left rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 flex items-center justify-between hover:border-[#C9A227]/50 transition-colors"
        >
          <div>
            <p className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">{t('dashboard.pendingCard')}</p>
            <p className="text-2xl font-semibold tabular-nums mt-1 text-[#1F2937] dark:text-[#F3F4F6]">
              {pendingTasks.length}
            </p>
            <p className="text-xs text-[#5B8C6A] dark:text-[#6FA37E] mt-1 font-mono tabular-nums">
              {doneTasks.length} completed
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#C9A227]/12 dark:bg-[#D9B443]/15 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5 text-[#C9A227] dark:text-[#D9B443]" />
          </div>
        </motion.button>

        <motion.div
          whileHover={{ y: -2 }}
          className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 flex items-center justify-between"
        >
          <div>
            <p className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">{t('dashboard.streak')}</p>
            <p className="text-2xl font-semibold tabular-nums mt-1 text-[#1F2937] dark:text-[#F3F4F6]">
              {user?.streakDays ?? 1} {t('dashboard.days')}
            </p>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-1 font-mono tabular-nums">
              Goal: {user?.dailyHours ?? 3} hrs/day
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#5B8C6A]/12 dark:bg-[#6FA37E]/15 flex items-center justify-center shrink-0">
            <Flame className="w-5 h-5 text-[#5B8C6A] dark:text-[#6FA37E]" />
          </div>
        </motion.div>

        <motion.button
          type="button"
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.99 }}
          onClick={() => onNavigate('calendar')}
          className="text-left rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 flex items-center justify-between hover:border-[#3F7D7A]/50 transition-colors"
        >
          <div>
            <p className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">{t('common.todayIST')}</p>
            <p className="text-2xl font-semibold tabular-nums mt-1 text-[#1F2937] dark:text-[#F3F4F6]">
              {todaysSlots.length} blocks
            </p>
            <p className="text-xs font-medium text-[#3F7D7A] dark:text-[#529995] mt-1 inline-flex items-center gap-1">
              {todayProgressPct}% done · Open Calendar <ArrowRight className="w-3 h-3" />
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#3F7D7A]/12 dark:bg-[#529995]/15 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5 text-[#3F7D7A] dark:text-[#529995]" />
          </div>
        </motion.button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {quickSituations.map((sit) => {
          const Icon = sit.Icon;
          return (
            <motion.button
              key={sit.label}
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onAskAssistant(sit.prompt)}
              className="text-left rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-3.5 flex items-center gap-3 hover:border-[#3F7D7A]/50 dark:hover:border-[#529995]/50 transition-colors"
            >
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${sit.iconBg}`}>
                <Icon className={`w-4 h-4 ${sit.iconColor}`} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#1F2937] dark:text-[#F3F4F6] truncate">
                  {sit.label}
                </p>
                <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] truncate">{sit.hint}</p>
              </div>
            </motion.button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
                {t('dashboard.todaysPlan')}
              </h2>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] font-mono tabular-nums">
                {todayIST} · Asia/Kolkata
              </p>
            </div>
            <button
              type="button"
              onClick={() => onAskAssistant('Plan my study schedule for today in free slots.')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#3F7D7A] dark:text-[#529995] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Rebalance Today
            </button>
          </div>

          {todaysSlots.length > 0 && (
            <div className="h-1.5 w-full rounded-full bg-[#F7F8FA] dark:bg-[#111827] overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${todayProgressPct}%` }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                className="h-full rounded-full bg-[#5B8C6A] dark:bg-[#6FA37E]"
              />
            </div>
          )}

          {todaysSlots.length === 0 ? (
            <div className="py-10 text-center space-y-3 border-t border-[#E5E7EB] dark:border-[#374151]">
              <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF]">
                {t('dashboard.emptyPlan')}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onAskAssistant('Help me plan my study blocks for today.')}
                  className="px-4 py-2 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] dark:bg-[#529995] text-white text-xs font-medium transition-colors"
                >
                  {t('dashboard.askAiToPlan')}
                </button>
                {tasks.length === 0 && (
                  <button
                    type="button"
                    disabled={seeding}
                    onClick={() => void handleLoadSample()}
                    className="px-4 py-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#1F2937] dark:text-[#F3F4F6] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] transition-colors"
                  >
                    {seeding ? 'Adding...' : t('dashboard.loadSample')}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#E5E7EB] dark:divide-[#374151] border-t border-[#E5E7EB] dark:border-[#374151]">
              {todaysSlots.map(({ task, slot }) => {
                const isDone = task.status === 'done' || Boolean(slot.completed);
                const visual = TASK_TYPE_VISUALS[task.type] ?? TASK_TYPE_VISUALS.custom;
                const TypeIcon = visual.Icon;

                return (
                  <div key={slot.id} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        disabled={updatingId === slot.id}
                        onClick={() => void handleToggleSlotComplete(task, slot.id)}
                        aria-label={`Mark ${slot.label ?? task.title} as ${isDone ? 'pending' : 'done'}`}
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          isDone
                            ? 'bg-[#5B8C6A] border-[#5B8C6A] text-white'
                            : 'border-[#6B7280]/40 hover:border-[#3F7D7A]'
                        }`}
                      >
                        {isDone && <span className="text-[11px]">✓</span>}
                      </button>

                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${visual.iconBgClass}`}>
                        <TypeIcon className={`w-4 h-4 ${visual.iconTextClass}`} />
                      </div>

                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium truncate ${
                            isDone
                              ? 'line-through text-[#6B7280] dark:text-[#9CA3AF]'
                              : 'text-[#1F2937] dark:text-[#F3F4F6]'
                          }`}
                        >
                          {slot.label || task.title}
                        </p>
                        <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 truncate">
                          {visual.label} {task.courseName ? `· ${task.courseName}` : ''}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-[#475569] dark:text-[#94A3B8] shrink-0">
                      {formatTimeIST(slot.start)} – {formatTimeIST(slot.end)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
              {t('dashboard.deadlines')}
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="text-xs font-medium text-[#3F7D7A] dark:text-[#529995] hover:underline"
            >
              View all
            </button>
          </div>

          {upcomingDeadlines.length === 0 ? (
            <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] py-6 text-center border-t border-[#E5E7EB] dark:border-[#374151]">
              No tasks yet. Tell the assistant what&apos;s coming up!
            </p>
          ) : (
            <div className="divide-y divide-[#E5E7EB] dark:divide-[#374151] border-t border-[#E5E7EB] dark:border-[#374151]">
              {upcomingDeadlines.map((task) => {
                const cd = formatCountdown(task.deadline);
                const visual = TASK_TYPE_VISUALS[task.type] ?? TASK_TYPE_VISUALS.custom;
                const TypeIcon = visual.Icon;

                return (
                  <div key={task.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${visual.iconBgClass}`}>
                        <TypeIcon className={`w-3.5 h-3.5 ${visual.iconTextClass}`} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#1F2937] dark:text-[#F3F4F6] truncate">
                          {task.title}
                        </p>
                        <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5 font-mono tabular-nums">
                          {formatDateTimeIST(task.deadline)}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-mono tabular-nums font-medium shrink-0 ${
                        cd.isOverdue
                          ? 'text-[#B5656A] dark:text-[#CA7B80]'
                          : cd.isUrgent
                            ? 'text-[#C9A227] dark:text-[#D9B443]'
                            : 'text-[#5B8C6A] dark:text-[#6FA37E]'
                      }`}
                    >
                      {cd.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#1F2937] dark:text-[#F3F4F6]">
            {t('dashboard.courseProgress')}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('lectures')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#3F7D7A] dark:text-[#529995] hover:underline"
          >
            <Youtube className="w-3.5 h-3.5 text-[#B5656A]" />
            Add Video / Playlist
          </button>
        </div>

        {courseTasks.length === 0 ? (
          <p className="text-sm text-[#6B7280] dark:text-[#9CA3AF] py-4 border-t border-[#E5E7EB] dark:border-[#374151]">
            Add a course or YouTube video/playlist to track unit completion with progress rings.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border-t border-[#E5E7EB] dark:border-[#374151] pt-4">
            {courseTasks.map((course) => {
              const total = course.totalUnits ?? Math.max(1, course.scheduledSlots.length);
              const done =
                course.status === 'done'
                  ? total
                  : course.completedUnits ?? course.scheduledSlots.filter((s) => s.completed).length;
              const pct = total > 0 ? Math.round((done / total) * 100) : 0;
              const visual = TASK_TYPE_VISUALS[course.type] ?? TASK_TYPE_VISUALS.course;

              return (
                <div
                  key={course.id}
                  className="flex items-center gap-4 p-3.5 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827]"
                >
                  <ProgressRing percent={pct} color={visual.hex} />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-sm font-medium text-[#1F2937] dark:text-[#F3F4F6] truncate">
                      {course.title}
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-[#6B7280] dark:text-[#9CA3AF] font-mono tabular-nums">
                        {done}/{total} units
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={updatingId === course.id || done <= 0}
                          onClick={() => void handleAdjustUnit(course, -1)}
                          aria-label={`Decrease completed units for ${course.title}`}
                          className="p-1 rounded-md border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-[#6B7280] hover:text-[#1F2937] disabled:opacity-40"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={updatingId === course.id || done >= total}
                          onClick={() => void handleAdjustUnit(course, 1)}
                          aria-label={`Increase completed units for ${course.title}`}
                          className="p-1 rounded-md border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-[#3F7D7A] dark:text-[#529995] hover:bg-[#3F7D7A]/10 disabled:opacity-40"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
