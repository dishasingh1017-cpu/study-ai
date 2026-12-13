import { z } from 'zod';
import { callAI, type NexusToolDefinition } from '../ai/nexusClient.js';
import {
  addDaysYmdIST,
  fromDateAndTimeIST,
  getDateKeyIST,
  toISTIso,
} from '../utils/time.js';

export { addDaysYmdIST, fromDateAndTimeIST, getDateKeyIST, toISTIso };

export type TaskType = 'assignment' | 'quiz' | 'course' | 'lecture' | 'custom';
export type MoodMode = 'normal' | 'light_only' | 'revision_only' | 'pull_forward';

export interface SchedulerTaskInput {
  id: string;
  type: TaskType;
  title: string;
  courseName?: string;
  deadline: string;
  status: 'pending' | 'done' | 'missed';
  remainingMinutes: number;
  scheduledSlots: Array<{
    id: string;
    start: string;
    end: string;
    label?: string;
    completed?: boolean;
  }>;
}

export interface SchedulerBlockInput {
  id: string;
  start: string;
  end: string;
  kind: 'busy' | 'free';
  reason?: string;
}

export interface ProposedSlotOut {
  start: string;
  end: string;
  label: string;
}

export interface ProposedActionOut {
  id: string;
  tool:
    | 'create_task'
    | 'update_task'
    | 'reschedule_tasks'
    | 'update_availability'
    | 'generate_notes'
    | 'generate_practice_set';
  summary: string;
  enabled: boolean;
  args: Record<string, unknown>;
}

export interface AssistantPlanResponse {
  replyText: string;
  modelUsed: string;
  proposedPlan?: {
    id: string;
    headline: string;
    reasoning: string;
    actions: ProposedActionOut[];
  };
}

// -------------------- Deterministic Free-Slot Engine --------------------
export const IntentExtractionSchema = z.object({
  replyText: z.string().min(1),
  mood: z.enum(['normal', 'light_only', 'revision_only', 'pull_forward']).default('normal'),
  shouldReschedule: z.boolean().default(false),
  rescheduleScope: z.enum(['today', 'missed', 'all_pending']).default('all_pending'),
  newTasks: z
    .array(
      z.object({
        type: z.enum(['assignment', 'quiz', 'course', 'lecture', 'custom']).default('custom'),
        title: z.string().min(1).max(160),
        courseName: z.string().optional(),
        deadline: z.string().optional(),
        estimatedMinutes: z.number().int().min(15).max(600).default(45),
        youtubeUrl: z.string().optional(),
      }),
    )
    .default([]),
  updateTasks: z
    .array(
      z.object({
        taskId: z.string().optional(),
        titleMatch: z.string().optional(),
        status: z.enum(['pending', 'done', 'missed']).optional(),
        deadline: z.string().optional(),
        remainingMinutes: z.number().int().min(0).max(1200).optional(),
      }),
    )
    .default([]),
  availabilityBlocks: z
    .array(
      z.object({
        kind: z.enum(['busy', 'free']),
        start: z.string().min(10),
        end: z.string().min(10),
        reason: z.string().optional(),
      }),
    )
    .default([]),
  generateNotesRequest: z
    .object({
      title: z.string().min(1),
      videoUrl: z.string().optional(),
      language: z.enum(['english', 'hinglish']).optional(),
    })
    .nullable()
    .optional(),
  generatePracticeRequest: z
    .object({
      noteId: z.string().optional(),
      topicHint: z.string().optional(),
    })
    .nullable()
    .optional(),
});

export type ExtractedIntent = z.infer<typeof IntentExtractionSchema>;

const INTENT_TOOLS: NexusToolDefinition[] = [
  {
    name: 'submit_study_intent',
    description:
      'Extract structured study intent (tasks, availability busy/free overrides, mood, reschedule flag, notes/practice requests) plus a friendly student reply.',
    parameters: {
      type: 'object',
      properties: {
        replyText: { type: 'string', description: 'Friendly reply in student language (no Devanagari unless user used it).' },
        mood: { type: 'string', enum: ['normal', 'light_only', 'revision_only', 'pull_forward'] },
        shouldReschedule: { type: 'boolean' },
        rescheduleScope: { type: 'string', enum: ['today', 'missed', 'all_pending'] },
        newTasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['assignment', 'quiz', 'course', 'lecture', 'custom'] },
              title: { type: 'string' },
              courseName: { type: 'string' },
              deadline: { type: 'string', description: 'ISO 8601 in Asia/Kolkata (+05:30)' },
              estimatedMinutes: { type: 'number' },
              youtubeUrl: { type: 'string' },
            },
            required: ['type', 'title'],
          },
        },
        updateTasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              taskId: { type: 'string' },
              titleMatch: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'done', 'missed'] },
              deadline: { type: 'string' },
              remainingMinutes: { type: 'number' },
            },
          },
        },
        availabilityBlocks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['busy', 'free'] },
              start: { type: 'string', description: 'ISO 8601 +05:30' },
              end: { type: 'string', description: 'ISO 8601 +05:30' },
              reason: { type: 'string' },
            },
            required: ['kind', 'start', 'end'],
          },
        },
        generateNotesRequest: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            videoUrl: { type: 'string' },
            language: { type: 'string', enum: ['english', 'hinglish'] },
          },
        },
        generatePracticeRequest: {
          type: 'object',
          properties: {
            noteId: { type: 'string' },
            topicHint: { type: 'string' },
          },
        },
      },
      required: ['replyText'],
    },
  },
];

// -------------------- Deterministic Free-Slot Engine --------------------
const PRIORITY_WEIGHT: Record<TaskType, number> = {
  quiz: 5,
  assignment: 4,
  lecture: 3,
  course: 2,
  custom: 1,
};

interface TimeWindow {
  startMs: number;
  endMs: number;
}

function subtractIntervals(windows: TimeWindow[], busy: TimeWindow[]): TimeWindow[] {
  let result = windows.slice();
  for (const b of busy) {
    const next: TimeWindow[] = [];
    for (const w of result) {
      if (b.endMs <= w.startMs || b.startMs >= w.endMs) {
        next.push(w);
      } else {
        if (b.startMs > w.startMs) next.push({ startMs: w.startMs, endMs: b.startMs });
        if (b.endMs < w.endMs) next.push({ startMs: b.endMs, endMs: w.endMs });
      }
    }
    result = next;
  }
  return result.filter((w) => w.endMs - w.startMs >= 15 * 60 * 1000);
}

/**
 * Deterministically assigns free IST study slots for new + rescheduled tasks.
 * Enforces:
 * - Minimum chunk >= 15 minutes
 * - 15-minute break after every allocated study chunk
 * - Priority ranking: quiz > assignment > lecture > course > custom, then closer deadline & size
 * - Mood rules:
 *    - light_only ("sar dard hai"): only <= 30m chunks or light tasks today; heavy tasks pushed to tomorrow+
 *    - revision_only ("exam in 2 days"): prioritizes quizzes & short revision slots
 *    - pull_forward ("aaj bahut free hun"): pulls tasks forward into today's available free windows
 */
export function buildDeterministicSchedule(params: {
  intent: ExtractedIntent;
  existingTasks: SchedulerTaskInput[];
  existingBlocks: SchedulerBlockInput[];
  dailyHours: number;
  language: 'english' | 'hinglish' | 'both';
}): {
  actions: ProposedActionOut[];
  headline: string;
  reasoning: string;
} {
  const { intent, existingTasks, existingBlocks } = params;
  const safeDailyHours = Number.isFinite(params.dailyHours) ? params.dailyHours : 3;
  const nowMs = Date.now();
  const todayYmd = getDateKeyIST(nowMs);
  const dailyBudgetMins = Math.max(30, Math.min(720, Math.round(safeDailyHours * 60)));

  const combinedBlocks: Array<{ startMs: number; endMs: number; kind: 'busy' | 'free' }> = [
    ...existingBlocks.map((b) => ({
      startMs: new Date(b.start).getTime(),
      endMs: new Date(b.end).getTime(),
      kind: b.kind,
    })),
    ...intent.availabilityBlocks.map((b) => ({
      startMs: new Date(b.start).getTime(),
      endMs: new Date(b.end).getTime(),
      kind: b.kind,
    })),
  ].filter((b) => Number.isFinite(b.startMs) && Number.isFinite(b.endMs) && b.endMs > b.startMs);

  const busyIntervals = combinedBlocks
    .filter((b) => b.kind === 'busy')
    .map((b) => ({ startMs: b.startMs, endMs: b.endMs }));

  const extraFreeIntervals = combinedBlocks
    .filter((b) => b.kind === 'free')
    .map((b) => ({ startMs: b.startMs, endMs: b.endMs }));

  // Build free windows across the next 7 IST days (default study hours 09:00-13:00 & 16:00-22:00 IST)
  const dayWindows: Array<{ ymd: string; remainingBudget: number; windows: TimeWindow[] }> = [];
  for (let offset = 0; offset < 7; offset += 1) {
    const ymd = addDaysYmdIST(todayYmd, offset);
    const defaultWindows: TimeWindow[] = [
      {
        startMs: new Date(fromDateAndTimeIST(ymd, '09:00')).getTime(),
        endMs: new Date(fromDateAndTimeIST(ymd, '13:00')).getTime(),
      },
      {
        startMs: new Date(fromDateAndTimeIST(ymd, '16:00')).getTime(),
        endMs: new Date(fromDateAndTimeIST(ymd, '22:30')).getTime(),
      },
    ];

    const dayExtraFree = extraFreeIntervals.filter((f) => getDateKeyIST(f.startMs) === ymd);
    const mergedRaw = [...defaultWindows, ...dayExtraFree].map((w) => ({
      startMs: Math.max(w.startMs, offset === 0 ? nowMs + 10 * 60 * 1000 : w.startMs),
      endMs: w.endMs,
    }));

    const available = subtractIntervals(mergedRaw, busyIntervals);
    const effectiveBudget =
      offset === 0 && intent.mood === 'light_only'
        ? Math.min(60, dailyBudgetMins)
        : offset === 0 && intent.mood === 'pull_forward'
          ? Math.min(540, dailyBudgetMins + 120)
          : dailyBudgetMins;

    dayWindows.push({
      ymd,
      remainingBudget: effectiveBudget,
      windows: available,
    });
  }

  const actions: ProposedActionOut[] = [];
  const makeId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 8)}`;

  // 1. Add availability block actions first
  for (const blk of intent.availabilityBlocks) {
    const startIso = toISTIso(blk.start);
    const endIso = toISTIso(blk.end);
    actions.push({
      id: makeId('act'),
      tool: 'update_availability',
      summary: `${blk.kind === 'busy' ? 'Block busy time' : 'Add extra free time'}${blk.reason ? `: ${blk.reason}` : ''}`,
      enabled: true,
      args: {
        kind: blk.kind,
        start: startIso,
        end: endIso,
        reason: blk.reason ?? (blk.kind === 'busy' ? 'Busy override' : 'Extra free time'),
      },
    });
  }

  // Helper to deterministically allocate study chunks for a task
  const allocateSlotsForTask = (paramsAlloc: {
    title: string;
    type: TaskType;
    minutes: number;
    deadlineIso: string;
    minDayOffset?: number;
  }): ProposedSlotOut[] => {
    const allocated: ProposedSlotOut[] = [];
    let rem = Math.max(15, paramsAlloc.minutes);
    const maxChunk = intent.mood === 'light_only' ? 30 : 75;
    const breakMs = 15 * 60 * 1000;
    const startOffset =
      paramsAlloc.minDayOffset ??
      (intent.mood === 'light_only' && (paramsAlloc.type === 'quiz' || paramsAlloc.type === 'assignment')
        ? 1
        : 0);

    for (let dIdx = startOffset; dIdx < dayWindows.length && rem >= 15; dIdx += 1) {
      const day = dayWindows[dIdx];
      for (let wIdx = 0; wIdx < day.windows.length && rem >= 15 && day.remainingBudget >= 15; wIdx += 1) {
        const win = day.windows[wIdx];
        const freeInWinMins = Math.floor((win.endMs - win.startMs) / 60_000);
        if (freeInWinMins < 15) continue;

        const chunk = Math.min(rem, maxChunk, freeInWinMins, day.remainingBudget);
        if (chunk < 15) continue;

        const slotStartMs = win.startMs;
        const slotEndMs = slotStartMs + chunk * 60_000;
        allocated.push({
          start: toISTIso(slotStartMs),
          end: toISTIso(slotEndMs),
          label: `${paramsAlloc.title}${rem > chunk ? ` (Part ${allocated.length + 1})` : ''}`,
        });

        rem -= chunk;
        day.remainingBudget -= chunk;
        win.startMs = slotEndMs + breakMs;
      }
    }

    return allocated;
  };

  // 2. Reserve existing untouched pending tasks so we don't double-book when not rescheduling everything
  const tasksToReschedule = new Set<string>();
  if (intent.shouldReschedule || intent.availabilityBlocks.some((b) => b.kind === 'busy') || intent.mood !== 'normal') {
    for (const t of existingTasks) {
      if (t.status === 'done') continue;
      if (intent.rescheduleScope === 'missed' && t.status !== 'missed') continue;
      if (intent.mood === 'revision_only' && t.type !== 'quiz' && !/revis|exam|practice/i.test(t.title)) {
        continue;
      }
      // If a busy block overlaps one of the task's slots, or general reschedule requested, include it
      const hasOverlapWithBusy = t.scheduledSlots.some((s) => {
        const s0 = new Date(s.start).getTime();
        const s1 = new Date(s.end).getTime();
        return busyIntervals.some((b) => s0 < b.endMs && s1 > b.startMs);
      });
      if (intent.shouldReschedule || hasOverlapWithBusy || intent.mood === 'pull_forward' || intent.mood === 'light_only') {
        tasksToReschedule.add(t.id);
      }
    }
  }

  // Subtract already-kept slots from day windows
  for (const t of existingTasks) {
    if (t.status === 'done' || tasksToReschedule.has(t.id)) continue;
    for (const s of t.scheduledSlots) {
      const s0 = new Date(s.start).getTime();
      const s1 = new Date(s.end).getTime();
      const ymd = getDateKeyIST(s0);
      const day = dayWindows.find((d) => d.ymd === ymd);
      if (day) {
        day.windows = subtractIntervals(day.windows, [{ startMs: s0, endMs: s1 + 10 * 60_000 }]);
        day.remainingBudget = Math.max(0, day.remainingBudget - Math.round((s1 - s0) / 60_000));
      }
    }
  }

  // 3. Create new task actions with deterministic slots
  const sortedNew = [...intent.newTasks].sort(
    (a, b) => (PRIORITY_WEIGHT[b.type] ?? 1) - (PRIORITY_WEIGHT[a.type] ?? 1),
  );
  let unscheduledCount = 0;
  for (const nt of sortedNew) {
    const deadlineIso = nt.deadline
      ? toISTIso(nt.deadline)
      : fromDateAndTimeIST(addDaysYmdIST(todayYmd, 1), '23:59');
    const slots = allocateSlotsForTask({
      title: nt.title,
      type: nt.type,
      minutes: nt.estimatedMinutes,
      deadlineIso,
    });
    if (slots.length === 0) unscheduledCount += 1;
    actions.push({
      id: makeId('act'),
      tool: 'create_task',
      summary: `Add ${nt.type}: ${nt.title}`,
      enabled: true,
      args: {
        type: nt.type,
        title: nt.title,
        courseName: nt.courseName,
        deadline: deadlineIso,
        remainingMinutes: nt.estimatedMinutes,
        youtubeUrl: nt.youtubeUrl,
        scheduledSlots: slots,
      },
    });
  }

  // 4. Direct task updates (mark done, rename, change deadline)
  for (const upd of intent.updateTasks) {
    const target = existingTasks.find(
      (t) =>
        (upd.taskId && t.id === upd.taskId) ||
        (upd.titleMatch && t.title.toLowerCase().includes(upd.titleMatch.toLowerCase())),
    );
    if (!target) continue;
    actions.push({
      id: makeId('act'),
      tool: 'update_task',
      summary: `Update "${target.title}"${upd.status ? ` → ${upd.status}` : ''}`,
      enabled: true,
      args: {
        taskId: target.id,
        status: upd.status,
        deadline: upd.deadline ? toISTIso(upd.deadline) : undefined,
        remainingMinutes: upd.remainingMinutes,
      },
    });
  }

  // 5. Deterministically reschedule impacted/ranked pending or missed tasks
  if (tasksToReschedule.size > 0) {
    const rankedReschedule = existingTasks
      .filter((t) => tasksToReschedule.has(t.id))
      .sort((a, b) => {
        const pDiff = (PRIORITY_WEIGHT[b.type] ?? 1) - (PRIORITY_WEIGHT[a.type] ?? 1);
        if (pDiff !== 0) return pDiff;
        const dDiff = new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
        if (dDiff !== 0) return dDiff;
        return b.remainingMinutes - a.remainingMinutes;
      });

    const updates: Array<{ taskId: string; title: string; status: 'pending'; scheduledSlots: ProposedSlotOut[] }> = [];
    for (const task of rankedReschedule) {
      const slots = allocateSlotsForTask({
        title: task.title,
        type: task.type,
        minutes: Math.max(15, task.remainingMinutes || 45),
        deadlineIso: task.deadline,
      });
      if (slots.length > 0) {
        updates.push({
          taskId: task.id,
          title: task.title,
          status: 'pending',
          scheduledSlots: slots,
        });
      } else {
        unscheduledCount += 1;
      }
    }

    if (updates.length > 0) {
      actions.push({
        id: makeId('act'),
        tool: 'reschedule_tasks',
        summary: `Reschedule ${updates.length} task(s) into free IST slots (min 15m blocks + 15m breaks)`,
        enabled: true,
        args: { updates },
      });
    }
  }

  // 6. Optional Notes or Practice Set actions
  if (intent.generateNotesRequest) {
    actions.push({
      id: makeId('act'),
      tool: 'generate_notes',
      summary: `Generate study notes for "${intent.generateNotesRequest.title}"`,
      enabled: true,
      args: intent.generateNotesRequest,
    });
  }

  if (intent.generatePracticeRequest) {
    actions.push({
      id: makeId('act'),
      tool: 'generate_practice_set',
      summary: 'Generate daily practice MCQ & short-answer quiz',
      enabled: true,
      args: intent.generatePracticeRequest,
    });
  }

  const moodLabel =
    intent.mood === 'light_only'
      ? 'Light energy-aware schedule'
      : intent.mood === 'revision_only'
        ? 'Focused exam revision plan'
        : intent.mood === 'pull_forward'
          ? 'Pulled-forward study plan'
          : 'Balanced IST study plan';

  const baseReasoning =
    'Ranked tasks (quiz > assignment > lecture > course) into free Asia/Kolkata slots with >=15 min blocks and 15 min breaks.';
  const reasoning =
    unscheduledCount > 0
      ? `${baseReasoning} Note: ${unscheduledCount} task(s) could not fit in the next 7 days' free budget.`
      : baseReasoning;

  return {
    actions,
    headline: moodLabel,
    reasoning,
  };
}

function tryOfflineFallbackIntent(
  message: string,
  language: 'english' | 'hinglish' | 'both',
): ExtractedIntent | null {
  const lower = message.toLowerCase();
  const useHinglish =
    language === 'hinglish' ||
    (language === 'both' && /\b(aaj|kal|parso|sar dard|thak|karun|nahi|hun|baje|shaam)\b/i.test(lower));

  let mood: ExtractedIntent['mood'] | null = null;
  let rescheduleScope: ExtractedIntent['rescheduleScope'] = 'all_pending';
  let replyText = '';

  if (/sar dard|headache|tired|thak|sick|unwell/i.test(lower)) {
    mood = 'light_only';
    replyText = useHinglish
      ? 'Koi baat nahi, aaram karo. Aaj sirf light tasks rakhe hain aur heavy tasks kal shift kar diye hain.'
      : 'No worries, take it easy. I kept today light and shifted heavy tasks to tomorrow.';
  } else if (/exam|revision|revise/i.test(lower)) {
    mood = 'revision_only';
    replyText = useHinglish
      ? 'Exam mode on! Quizzes aur revision tasks ko priority de kar slots set kar diye hain.'
      : 'Exam revision mode on! Prioritized quizzes and revision tasks into your free slots.';
  } else if (/bahut free|extra free|pull forward|aaj free/i.test(lower)) {
    mood = 'pull_forward';
    replyText = useHinglish
      ? 'Badhiya! Aaj ke free slots me upcoming tasks pull forward kar diye hain.'
      : 'Great! Pulled upcoming tasks forward into your free slots today.';
  } else if (/missed|nahi hua|reschedule/i.test(lower)) {
    mood = 'normal';
    rescheduleScope = /missed|nahi hua/i.test(lower) ? 'missed' : 'all_pending';
    replyText = useHinglish
      ? 'Chalo missed aur pending tasks ko upcoming free IST slots me reschedule kar dete hain.'
      : 'Let us reschedule your tasks into upcoming free IST slots.';
  }

  if (!mood) return null;

  return {
    replyText,
    mood,
    shouldReschedule: true,
    rescheduleScope,
    newTasks: [],
    updateTasks: [],
    availabilityBlocks: [],
  };
}

/**
 * Runs Nexus AI ('chat_intent' role) to extract structured intent from student chat/voice,
 * then builds a deterministic IST schedule proposal awaiting student confirmation.
 */
export async function runAssistantPlannerTurn(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  language: 'english' | 'hinglish' | 'both';
  dailyHours: number;
  tasks: SchedulerTaskInput[];
  availabilityBlocks: SchedulerBlockInput[];
  notes: Array<{ id: string; title: string }>;
  youtubeContext?: {
    title: string;
    url: string;
    totalMinutes: number;
  } | null;
}): Promise<AssistantPlanResponse> {
  const nowIst = toISTIso(Date.now());
  const todayYmd = getDateKeyIST(Date.now());

  const langRule =
    params.language === 'hinglish'
      ? 'Reply ONLY in friendly Roman-script Hinglish (never Devanagari script).'
      : params.language === 'english'
        ? 'Reply in clear, warm English.'
        : 'Match the user language (English or Roman-script Hinglish). Never use Devanagari script unless user wrote in Devanagari.';

  const prioritizedTasks = [...params.tasks].sort((a, b) => {
    const aActive = a.status === 'done' ? 1 : 0;
    const bActive = b.status === 'done' ? 1 : 0;
    if (aActive !== bActive) return aActive - bActive;
    return new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
  });

  const systemPrompt = [
    'You are StudyPilot, a calm Indian student planner AI operating strictly in Asia/Kolkata (+05:30).',
    langRule,
    `Current IST timestamp: ${nowIst} (today=${todayYmd}). Student daily study budget: ${params.dailyHours} hrs/day.`,
    'Understand Indian student phrasing: aaj, kal, parso, subah (09:00), dopahar (14:00), shaam (18:00), raat (21:00), "Friday tak", "ek ghanta" (60m), "aadha ghanta" (30m).',
    'Special situations:',
    '- "kal shaadi hai / event / busy 11 se 9": create availabilityBlocks(kind="busy") and set shouldReschedule=true.',
    '- "aaj practice nahi hua": set shouldReschedule=true, rescheduleScope="missed".',
    '- "sar dard hai / tired / thak gaya": set mood="light_only", shouldReschedule=true.',
    '- "exam in 2 days": set mood="revision_only", shouldReschedule=true.',
    '- "aaj bahut free hun": set mood="pull_forward", shouldReschedule=true.',
    'Do NOT invent timestamps arbitrarily for slots; return clean intent and let StudyPilot deterministic scheduler assign free slots.',
    `Existing tasks summary: ${JSON.stringify(
      prioritizedTasks.slice(0, 20).map((t) => ({
        id: t.id,
        type: t.type,
        title: t.title,
        status: t.status,
        deadline: t.deadline,
        remainingMinutes: t.remainingMinutes,
      })),
    )}`,
    `Saved notes summary: ${JSON.stringify(params.notes.slice(0, 12))}`,
    params.youtubeContext ? `YouTube link metadata detected: ${JSON.stringify(params.youtubeContext)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const messages = [
    ...params.history.slice(-6).map((m) => ({ role: m.role, content: m.text })),
    { role: 'user' as const, content: params.message },
  ];

  const jsonSchema =
    '{"replyText":string,"mood":"normal"|"light_only"|"revision_only"|"pull_forward","shouldReschedule":boolean,"rescheduleScope":"today"|"missed"|"all_pending","newTasks":[{"type":"assignment"|"quiz"|"course"|"lecture"|"custom","title":string,"courseName"?:string,"deadline"?:ISO+05:30,"estimatedMinutes":number,"youtubeUrl"?:string}],"updateTasks":[{"taskId"?:string,"titleMatch"?:string,"status"?:"pending"|"done"|"missed","deadline"?:ISO+05:30,"remainingMinutes"?:number}],"availabilityBlocks":[{"kind":"busy"|"free","start":ISO+05:30,"end":ISO+05:30,"reason"?:string}],"generateNotesRequest":null|{"title":string,"videoUrl"?:string,"language"?:"english"|"hinglish"},"generatePracticeRequest":null|{"noteId"?:string,"topicHint"?:string}}';

  let intent: ExtractedIntent;
  let modelUsed = 'deterministic-offline-fallback';

  try {
    const result = await callAI<ExtractedIntent>({
      role: 'chat_intent',
      system: systemPrompt,
      messages,
      tools: INTENT_TOOLS,
      jsonSchema,
      zodSchema: IntentExtractionSchema,
      temperature: 0.25,
    });
    modelUsed = result.modelUsed;

    if (result.parsedJson) {
      intent = result.parsedJson;
    } else if (result.toolCalls.length > 0 && result.toolCalls[0].name === 'submit_study_intent') {
      intent = IntentExtractionSchema.parse(result.toolCalls[0].args);
    } else {
      intent = {
        replyText: result.text || 'Got it! Let me know what you want to schedule next.',
        mood: 'normal',
        shouldReschedule: false,
        rescheduleScope: 'all_pending',
        newTasks: [],
        updateTasks: [],
        availabilityBlocks: [],
      };
    }
  } catch (err) {
    const offlineIntent = tryOfflineFallbackIntent(params.message, params.language);
    if (!offlineIntent) {
      throw err;
    }
    intent = offlineIntent;
  }

  const hasPlanIntent =
    intent.newTasks.length > 0 ||
    intent.updateTasks.length > 0 ||
    intent.availabilityBlocks.length > 0 ||
    intent.shouldReschedule ||
    Boolean(intent.generateNotesRequest) ||
    Boolean(intent.generatePracticeRequest);

  if (!hasPlanIntent) {
    return {
      replyText: intent.replyText,
      modelUsed,
    };
  }

  const scheduled = buildDeterministicSchedule({
    intent,
    existingTasks: params.tasks,
    existingBlocks: params.availabilityBlocks,
    dailyHours: params.dailyHours,
    language: params.language,
  });

  return {
    replyText: intent.replyText,
    modelUsed,
    proposedPlan:
      scheduled.actions.length > 0
        ? {
            id: `pln_${Math.random().toString(36).slice(2, 9)}`,
            headline: scheduled.headline,
            reasoning: scheduled.reasoning,
            actions: scheduled.actions,
          }
        : undefined,
  };
}
