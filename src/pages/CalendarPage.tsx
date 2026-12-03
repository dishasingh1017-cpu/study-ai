import { useMemo, useState } from 'react';
import FullCalendar, {
  type EventClickInfo,
  type EventDropInfo,
  type EventInput,
  type EventResizeDoneInfo,
} from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import classicTheme from '@fullcalendar/react/themes/classic';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import { Check, CalendarDays, Clock, X } from 'lucide-react';
import { updateTaskDoc } from '../services/firestoreService';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Task, TaskType } from '../types';
import { formatDateTimeIST, formatTimeIST } from '../utils/time';
import { TASK_TYPE_VISUALS } from '../utils/taskVisuals';

interface CalendarPageProps {
  tasks: Task[];
  onRefresh: () => Promise<void>;
}

const TYPE_COLORS: Record<TaskType, { bg: string; border: string }> = {
  quiz: { bg: '#B5656A', border: '#9E5358' },
  assignment: { bg: '#3F7D7A', border: '#346865' },
  course: { bg: '#475569', border: '#334155' },
  lecture: { bg: '#5B8C6A', border: '#4A7557' },
  custom: { bg: '#C9A227', border: '#AD8B1F' },
};

function toISTFromDate(date: Date): string {
  const istMs = date.getTime() + 330 * 60 * 1000;
  const ist = new Date(istMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}+05:30`;
}

export function CalendarPage({ tasks, onRefresh }: CalendarPageProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [selectedEvent, setSelectedEvent] = useState<{ task: Task; slotId?: string } | null>(null);

  const events: EventInput[] = useMemo(() => {
    const list: EventInput[] = [];
    for (const task of tasks) {
      const palette = TYPE_COLORS[task.type] ?? TYPE_COLORS.custom;
      const isDone = task.status === 'done';

      for (const slot of task.scheduledSlots) {
        list.push({
          id: `${task.id}::${slot.id}`,
          title: `${isDone ? '✓ ' : ''}${task.title}`,
          start: slot.start,
          end: slot.end,
          editable: true,
          backgroundColor: isDone ? '#5B8C6A' : palette.bg,
          borderColor: isDone ? '#4A7557' : palette.border,
          textColor: '#FFFFFF',
          extendedProps: { taskId: task.id, slotId: slot.id, isDeadline: false },
        });
      }

      if (task.scheduledSlots.length === 0) {
        const endDate = new Date(new Date(task.deadline).getTime() + 30 * 60 * 1000);
        list.push({
          id: `${task.id}::deadline`,
          title: `Due: ${task.title}`,
          start: task.deadline,
          end: toISTFromDate(endDate),
          editable: true,
          backgroundColor: palette.bg,
          borderColor: palette.border,
          textColor: '#FFFFFF',
          extendedProps: { taskId: task.id, slotId: null, isDeadline: true },
        });
      }
    }
    return list;
  }, [tasks]);

  const handleEventMoveOrResize = async (arg: EventDropInfo | EventResizeDoneInfo) => {
    const props = arg.event.extendedProps as { taskId?: string; slotId?: string | null; isDeadline?: boolean };
    const task = tasks.find((t) => t.id === props.taskId);
    if (!task || !arg.event.start) {
      arg.revert();
      return;
    }

    const newStart = toISTFromDate(arg.event.start);
    const newEnd = arg.event.end
      ? toISTFromDate(arg.event.end)
      : toISTFromDate(new Date(arg.event.start.getTime() + 60 * 60 * 1000));

    try {
      if (props.isDeadline) {
        await updateTaskDoc(task.id, { deadline: newStart }, user?.reminderOffsets, task.type);
      } else {
        const updatedSlots = task.scheduledSlots.map((s) =>
          s.id === props.slotId ? { ...s, start: newStart, end: newEnd } : s,
        );
        await updateTaskDoc(task.id, { scheduledSlots: updatedSlots });
      }
      await onRefresh();
      showToast(`Rescheduled "${task.title}" to ${formatDateTimeIST(newStart)}.`, 'success');
    } catch (err) {
      arg.revert();
      showToast(err instanceof Error ? err.message : 'Failed to reschedule.', 'error');
    }
  };

  const handleEventClick = (arg: EventClickInfo) => {
    const props = arg.event.extendedProps as { taskId?: string; slotId?: string | null };
    const task = tasks.find((t) => t.id === props.taskId);
    if (task) {
      setSelectedEvent({ task, slotId: props.slotId ?? undefined });
    }
  };

  const handleToggleStatus = async (task: Task) => {
    const nextStatus = task.status === 'done' ? 'pending' : 'done';
    await updateTaskDoc(task.id, { status: nextStatus });
    await onRefresh();
    setSelectedEvent(null);
    showToast(`Marked "${task.title}" as ${nextStatus}.`, 'success');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] px-4 py-3">
        <div className="flex flex-wrap items-center gap-4 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
          {(['quiz', 'assignment', 'course', 'lecture', 'custom'] as TaskType[]).map((tp) => {
            const visual = TASK_TYPE_VISUALS[tp];
            const Icon = visual.Icon;
            return (
              <span key={tp} className="inline-flex items-center gap-1.5 capitalize">
                <span className={`w-5 h-5 rounded-md inline-flex items-center justify-center ${visual.iconBgClass}`}>
                  <Icon className={`w-3 h-3 ${visual.iconTextClass}`} />
                </span>
                {tp}
              </span>
            );
          })}
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
          <CalendarDays className="w-3.5 h-3.5 text-[#3F7D7A] dark:text-[#529995]" />
          Drag &amp; drop or resize blocks to reschedule (IST)
        </span>
      </div>

      <div className="sp-calendar rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-4 overflow-x-auto">
        <FullCalendar
          plugins={[classicTheme, dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView="timeGridWeek"
          headerToolbar={{
            left: 'prev,next today',
            center: 'title',
            right: 'dayGridMonth,timeGridWeek,timeGridDay',
          }}
          timeZone="local"
          height="auto"
          slotMinTime="06:00:00"
          slotMaxTime="23:30:00"
          nowIndicator
          editable
          selectable={false}
          events={events}
          eventDrop={(arg) => void handleEventMoveOrResize(arg)}
          eventResize={(arg) => void handleEventMoveOrResize(arg)}
          eventClick={handleEventClick}
        />
      </div>

      {selectedEvent && (() => {
        const modalVisual = TASK_TYPE_VISUALS[selectedEvent.task.type] ?? TASK_TYPE_VISUALS.custom;
        const ModalIcon = modalVisual.Icon;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30">
            <div className="w-full max-w-md rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4 shadow-lg">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-3">
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${modalVisual.iconBgClass}`}>
                    <ModalIcon className={`w-4 h-4 ${modalVisual.iconTextClass}`} />
                  </div>
                  <div>
                    <p className={`text-xs font-medium uppercase ${modalVisual.iconTextClass}`}>
                      {modalVisual.label}
                    </p>
                    <h3 className="text-base font-semibold text-[#1F2937] dark:text-[#F3F4F6] mt-0.5">
                      {selectedEvent.task.title}
                    </h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEvent(null)}
                  className="p-1 text-[#6B7280] hover:text-[#1F2937] dark:text-[#9CA3AF]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="text-xs text-[#6B7280] dark:text-[#9CA3AF] space-y-1.5 font-mono tabular-nums">
                <p className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#3F7D7A] dark:text-[#529995]" />
                  Deadline: {formatDateTimeIST(selectedEvent.task.deadline)}
                </p>
                <p>Status: {selectedEvent.task.status}</p>
                {selectedEvent.slotId && (
                  <p>
                    Session:{' '}
                    {(() => {
                      const s = selectedEvent.task.scheduledSlots.find((x) => x.id === selectedEvent.slotId);
                      return s ? `${formatTimeIST(s.start)} – ${formatTimeIST(s.end)}` : '';
                    })()}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedEvent(null)}
                  className="px-3.5 py-2 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleStatus(selectedEvent.task)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium"
                >
                  <Check className="w-3.5 h-3.5" />
                  {selectedEvent.task.status === 'done' ? 'Mark Pending' : 'Mark Done'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
