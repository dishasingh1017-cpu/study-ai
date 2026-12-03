import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Plus, Search, Sparkles, Trash2, X, Pencil, ChevronDown, ChevronUp, Calendar } from 'lucide-react';
import { createTaskDoc, deleteTaskDoc, updateTaskDoc } from '../services/firestoreService';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Task, TaskStatus, TaskType } from '../types';
import { formatCountdown, formatDateTimeIST, formatTimeIST, fromDateTimeLocalIST, toDateTimeLocalIST } from '../utils/time';
import { TASK_STATUS_VISUALS, TASK_TYPE_VISUALS } from '../utils/taskVisuals';

interface TasksPageProps {
  tasks: Task[];
  onRefresh: () => Promise<void>;
  onAskAssistant: (prompt: string) => void;
}

export function TasksPage({ tasks, onRefresh, onAskAssistant }: TasksPageProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [typeFilter, setTypeFilter] = useState<'all' | TaskType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('all');
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [title, setTitle] = useState('');
  const [type, setType] = useState<TaskType>('assignment');
  const [courseName, setCourseName] = useState('');
  const [deadlineLocal, setDeadlineLocal] = useState('');
  const [remainingMinutes, setRemainingMinutes] = useState(60);
  const [saving, setSaving] = useState(false);

  const statusCounts = useMemo(
    () => ({
      all: tasks.length,
      pending: tasks.filter((t) => t.status === 'pending').length,
      done: tasks.filter((t) => t.status === 'done').length,
      missed: tasks.filter((t) => t.status === 'missed').length,
    }),
    [tasks],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (q && !t.title.toLowerCase().includes(q) && !(t.courseName ?? '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tasks, typeFilter, statusFilter, search]);

  const openCreateModal = () => {
    setEditingTask(null);
    setTitle('');
    setType('assignment');
    setCourseName('');
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    setDeadlineLocal(toDateTimeLocalIST(tomorrow.toISOString()));
    setRemainingMinutes(60);
    setModalOpen(true);
  };

  const openEditModal = (task: Task) => {
    setEditingTask(task);
    setTitle(task.title);
    setType(task.type);
    setCourseName(task.courseName ?? '');
    setDeadlineLocal(toDateTimeLocalIST(task.deadline));
    setRemainingMinutes(task.remainingMinutes || 60);
    setModalOpen(true);
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    try {
      const deadlineIso = fromDateTimeLocalIST(deadlineLocal);
      if (editingTask) {
        await updateTaskDoc(
          editingTask.id,
          {
            title,
            courseName,
            deadline: deadlineIso,
            remainingMinutes,
          },
          user.reminderOffsets,
          editingTask.type,
        );
        showToast('Task updated.', 'success');
      } else {
        await createTaskDoc({
          userId: user.uid,
          title,
          type,
          courseName,
          deadline: deadlineIso,
          remainingMinutes,
          reminderOffsets: user.reminderOffsets,
        });
        showToast('Task added with deadline reminders.', 'success');
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save task.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async (task: Task) => {
    const nextStatus: TaskStatus = task.status === 'done' ? 'pending' : 'done';
    await updateTaskDoc(task.id, { status: nextStatus });
    await onRefresh();
    showToast(`Marked "${task.title}" as ${nextStatus}.`, 'success');
  };

  const handleDelete = async (task: Task) => {
    await deleteTaskDoc(task.id);
    await onRefresh();
    showToast(`Deleted "${task.title}".`, 'info');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks or courses..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-sm focus:outline-none focus:ring-2 focus:ring-[#3F7D7A]/30"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onAskAssistant('Help me add a new task and schedule it in my free slots.')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-xs font-medium text-[#3F7D7A] dark:text-[#529995] hover:bg-[#F7F8FA] dark:hover:bg-[#111827] transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Add via AI
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] dark:bg-[#529995] dark:hover:bg-[#64ACA8] text-white text-xs font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            New Task
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-white dark:bg-[#1F2937] border border-[#E5E7EB] dark:border-[#374151]">
          <button
            type="button"
            onClick={() => setTypeFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
              typeFilter === 'all'
                ? 'bg-[#3F7D7A] dark:bg-[#529995] text-white'
                : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#1F2937] dark:hover:text-[#F3F4F6]'
            }`}
          >
            All
          </button>
          {(['assignment', 'quiz', 'course', 'lecture', 'custom'] as TaskType[]).map((tp) => {
            const v = TASK_TYPE_VISUALS[tp];
            const Icon = v.Icon;
            const active = typeFilter === tp;
            return (
              <button
                key={tp}
                type="button"
                onClick={() => setTypeFilter(tp)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#F7F8FA] dark:bg-[#111827] text-[#1F2937] dark:text-[#F3F4F6] border border-[#E5E7EB] dark:border-[#374151]'
                    : 'text-[#6B7280] dark:text-[#9CA3AF] hover:text-[#1F2937] dark:hover:text-[#F3F4F6]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${v.iconTextClass}`} />
                <span className="capitalize">{tp}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#1F2937] border border-[#E5E7EB] dark:border-[#374151] self-start">
          {(['all', 'pending', 'done', 'missed'] as const).map((st) => {
            const active = statusFilter === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors whitespace-nowrap tabular-nums ${
                  active
                    ? 'bg-[#F7F8FA] dark:bg-[#111827] text-[#1F2937] dark:text-[#F3F4F6] border border-[#E5E7EB] dark:border-[#374151]'
                    : 'text-[#6B7280] dark:text-[#9CA3AF]'
                }`}
              >
                {st} ({statusCounts[st]})
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#1F2937] dark:text-[#F3F4F6]">No tasks yet</p>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              No tasks yet. Tell the assistant what&apos;s coming up!
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#374151]">
            <AnimatePresence initial={false}>
              {filtered.map((task) => {
                const cd = formatCountdown(task.deadline);
                const visual = TASK_TYPE_VISUALS[task.type] ?? TASK_TYPE_VISUALS.custom;
                const statusVis = TASK_STATUS_VISUALS[task.status];
                const TypeIcon = visual.Icon;
                const StatusIcon = statusVis.Icon;
                const isExpanded = expandedId === task.id;

                return (
                  <motion.div
                    key={task.id}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="hover:bg-[#F7F8FA]/60 dark:hover:bg-[#111827]/40 transition-colors"
                  >
                    <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => void handleStatusToggle(task)}
                          aria-label={`Toggle ${task.title}`}
                          className={`mt-1 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            task.status === 'done'
                              ? 'bg-[#5B8C6A] border-[#5B8C6A] text-white'
                              : 'border-[#6B7280]/40 hover:border-[#3F7D7A]'
                          }`}
                        >
                          {task.status === 'done' && <span className="text-[11px]">✓</span>}
                        </button>

                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${visual.iconBgClass}`}
                        >
                          <TypeIcon className={`w-4 h-4 ${visual.iconTextClass}`} />
                        </div>

                        <div className="min-w-0">
                          <p
                            className={`text-sm font-medium truncate ${
                              task.status === 'done' ? 'line-through text-[#6B7280] dark:text-[#9CA3AF]' : ''
                            }`}
                          >
                            {task.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">
                            <span className={`font-medium ${visual.iconTextClass}`}>{visual.label}</span>
                            {task.courseName && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{task.courseName}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{task.remainingMinutes}m left</span>
                            <span aria-hidden="true">·</span>
                            <span className={`inline-flex items-center gap-1 font-medium ${statusVis.textClass}`}>
                              <StatusIcon className="w-3 h-3" />
                              {statusVis.label}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-8 sm:pl-0">
                        <div className="text-left sm:text-right">
                          <p className="text-xs font-mono tabular-nums text-[#1F2937] dark:text-[#F3F4F6]">
                            {formatDateTimeIST(task.deadline)}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                            {task.status === 'done' ? 'Completed' : cd.label}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          {task.scheduledSlots.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : task.id)}
                              aria-label="Show scheduled sessions"
                              className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#3F7D7A] dark:text-[#9CA3AF]"
                            >
                              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(task)}
                            aria-label={`Edit ${task.title}`}
                            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#1F2937] dark:text-[#9CA3AF] dark:hover:text-[#F3F4F6]"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(task)}
                            aria-label={`Delete ${task.title}`}
                            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#B5656A] dark:text-[#9CA3AF]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {isExpanded && task.scheduledSlots.length > 0 && (
                      <div className="px-4 pb-4 pl-16 space-y-1.5">
                        <div className="rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-3 space-y-1">
                          <p className="text-[11px] font-medium text-[#6B7280] dark:text-[#9CA3AF] inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3" />
                            Scheduled Sessions ({task.scheduledSlots.length})
                          </p>
                          {task.scheduledSlots.map((slot) => (
                            <div
                              key={slot.id}
                              className="flex items-center justify-between text-xs font-mono tabular-nums"
                            >
                              <span className="truncate pr-2 text-[#1F2937] dark:text-[#F3F4F6]">
                                {slot.label || task.title}
                              </span>
                              <span className="text-[#6B7280] dark:text-[#9CA3AF] shrink-0">
                                {formatDateTimeIST(slot.start)} – {formatTimeIST(slot.end)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30">
          <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-6 space-y-4 shadow-lg">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {editingTask ? 'Edit Task' : 'New Task'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 text-[#6B7280]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveTask(e)} className="space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Algorithms Homework 3"
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Type</label>
                  <select
                    value={type}
                    disabled={Boolean(editingTask)}
                    onChange={(e) => setType(e.target.value as TaskType)}
                    className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm disabled:opacity-60"
                  >
                    <option value="assignment">Assignment</option>
                    <option value="quiz">Quiz / Exam</option>
                    <option value="course">Course</option>
                    <option value="lecture">Lecture</option>
                    <option value="custom">Custom</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Est. Minutes</label>
                  <input
                    type="number"
                    min={15}
                    max={1200}
                    step={5}
                    value={remainingMinutes}
                    onChange={(e) => setRemainingMinutes(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">Course (optional)</label>
                <input
                  type="text"
                  value={courseName}
                  onChange={(e) => setCourseName(e.target.value)}
                  placeholder="e.g. CS301"
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">
                  Deadline (IST)
                </label>
                <input
                  type="datetime-local"
                  required
                  value={deadlineLocal}
                  onChange={(e) => setDeadlineLocal(e.target.value)}
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
