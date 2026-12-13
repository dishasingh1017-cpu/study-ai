import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AiStatusInfo,
  AppNotification,
  AvailabilityBlock,
  ChatMessage,
  ChatSession,
  Note,
  NoteFlashcard,
  PracticeQuestion,
  PracticeSet,
  ProposedAction,
  ReminderItem,
  ReminderOffsetConfig,
  ScheduledSlot,
  Task,
  TaskStatus,
  TaskType,
  UserProfile,
} from '../types';
import { getTodayIST } from '../utils/time';

export const DEFAULT_REMINDER_OFFSETS: ReminderOffsetConfig = {
  assignment: [2880, 1440, 180],
  quiz: [4320, 1440, 60],
  course: [1440, 120],
  lecture: [1440, 60],
  custom: [60],
};

function toISTIso(date: Date | string | number): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return toISTIso(new Date());
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}+05:30`;
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return toISTIso(value.toDate());
  }
  if (typeof value === 'string' && value.trim()) {
    return value;
  }
  return toISTIso(new Date());
}

/**
 * Recursively removes undefined properties so Firestore rules never receive unexpected undefined keys.
 */
function stripUndefined<T>(obj: T): T {
  if (Array.isArray(obj)) {
    return obj.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (obj && typeof obj === 'object' && !(obj instanceof Date) && !(obj instanceof Timestamp)) {
    const proto = Object.getPrototypeOf(obj);
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (v !== undefined) {
          out[k] = stripUndefined(v);
        }
      }
      return out as T;
    }
  }
  return obj;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function reportSnapshotError(
  err: unknown,
  path: string,
  onError?: (err: Error) => void,
): void {
  console.error(`[Firestore] Subscription error on ${path}:`, err);
  if (onError) {
    onError(err instanceof Error ? err : new Error(String(err)));
  }
}

export function buildTaskReminders(
  type: TaskType,
  deadlineIso: string,
  offsetsConfig?: ReminderOffsetConfig,
): ReminderItem[] {
  const offsets = offsetsConfig?.[type] ?? DEFAULT_REMINDER_OFFSETS[type] ?? [60];
  const deadlineMs = new Date(deadlineIso).getTime();
  if (!Number.isFinite(deadlineMs)) return [];
  const nowMs = Date.now();
  return offsets
    .map((offsetMinutes, i) => {
      const triggerIso = toISTIso(new Date(deadlineMs - offsetMinutes * 60_000));
      return {
        id: `rem_${i + 1}_${offsetMinutes}`,
        time: triggerIso,
        sent: new Date(triggerIso).getTime() <= nowMs - 60_000,
        offsetMinutes,
      };
    })
    .sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
}

// -------------------- USER PROFILE --------------------

export async function getUserProfileDoc(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      id: uid,
      uid,
      name: String(d.name ?? 'Student'),
      email: String(d.email ?? ''),
      language: d.language ?? 'both',
      voiceLang: d.voiceLang ?? 'en-IN',
      notesLang: d.notesLang ?? 'english',
      dailyHours: Number(d.dailyHours ?? 3),
      theme: d.theme === 'dark' ? 'dark' : 'light',
      onboarded: Boolean(d.onboarded),
      notificationsEnabled: Boolean(d.notificationsEnabled),
      fcmToken: d.fcmToken ? String(d.fcmToken) : undefined,
      reminderOffsets: d.reminderOffsets ?? DEFAULT_REMINDER_OFFSETS,
      streakDays: Number(d.streakDays ?? 1),
      lastActiveDateIST: d.lastActiveDateIST ? String(d.lastActiveDateIST) : undefined,
      createdAt: timestampToIso(d.createdAt),
      updatedAt: timestampToIso(d.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createUserProfileDoc(params: {
  uid: string;
  name: string;
  email: string;
}): Promise<UserProfile> {
  const path = `users/${params.uid}`;
  const todayIST = getTodayIST();
  const payload = stripUndefined({
    uid: params.uid,
    name: params.name.trim().slice(0, 80) || 'Student',
    email: params.email.trim().toLowerCase(),
    language: 'both',
    voiceLang: 'en-IN',
    notesLang: 'english',
    dailyHours: 3,
    theme: 'light',
    onboarded: false,
    notificationsEnabled: false,
    reminderOffsets: DEFAULT_REMINDER_OFFSETS,
    streakDays: 1,
    lastActiveDateIST: todayIST,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'users', params.uid), payload);
    const created = await getUserProfileDoc(params.uid);
    if (!created) {
      throw new Error('Profile created but could not be reloaded.');
    }
    return created;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateUserProfileDoc(
  uid: string,
  patch: Partial<UserProfile>,
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const cleanPatch = stripUndefined({
    name: typeof patch.name === 'string' ? patch.name.trim().slice(0, 80) : undefined,
    language: patch.language,
    voiceLang: patch.voiceLang,
    notesLang: patch.notesLang,
    dailyHours:
      typeof patch.dailyHours === 'number' && Number.isFinite(patch.dailyHours)
        ? clampNumber(patch.dailyHours, 0.5, 16, 3)
        : undefined,
    theme: patch.theme,
    onboarded: typeof patch.onboarded === 'boolean' ? patch.onboarded : undefined,
    notificationsEnabled:
      typeof patch.notificationsEnabled === 'boolean' ? patch.notificationsEnabled : undefined,
    fcmToken: typeof patch.fcmToken === 'string' ? patch.fcmToken.slice(0, 512) : patch.fcmToken,
    reminderOffsets: patch.reminderOffsets,
    streakDays:
      typeof patch.streakDays === 'number' && Number.isFinite(patch.streakDays)
        ? Math.round(clampNumber(patch.streakDays, 0, 10000, 1))
        : undefined,
    lastActiveDateIST: patch.lastActiveDateIST,
    updatedAt: serverTimestamp(),
  });

  try {
    await updateDoc(doc(db, 'users', uid), cleanPatch);
    const updated = await getUserProfileDoc(uid);
    if (!updated) throw new Error('Profile update succeeded but reload failed.');
    return updated;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// -------------------- TASKS --------------------

function mapTaskDoc(id: string, d: Record<string, unknown>): Task {
  return {
    id,
    userId: String(d.userId),
    type: (d.type as TaskType) ?? 'custom',
    title: String(d.title ?? 'Task'),
    courseName: d.courseName ? String(d.courseName) : undefined,
    description: d.description ? String(d.description) : undefined,
    deadline: String(d.deadline ?? toISTIso(new Date())),
    scheduledSlots: Array.isArray(d.scheduledSlots) ? (d.scheduledSlots as ScheduledSlot[]) : [],
    status: (d.status as TaskStatus) ?? 'pending',
    youtubeUrl: d.youtubeUrl ? String(d.youtubeUrl) : undefined,
    videoTitle: d.videoTitle ? String(d.videoTitle) : undefined,
    totalUnits: typeof d.totalUnits === 'number' ? d.totalUnits : undefined,
    completedUnits: typeof d.completedUnits === 'number' ? d.completedUnits : undefined,
    remainingMinutes: Number(d.remainingMinutes ?? 45),
    reminders: Array.isArray(d.reminders) ? (d.reminders as ReminderItem[]) : [],
    createdAt: timestampToIso(d.createdAt),
    updatedAt: timestampToIso(d.updatedAt),
  };
}

export function subscribeTasks(
  uid: string,
  onData: (tasks: Task[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(collection(db, 'tasks'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapTaskDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => new Date(a.deadline).getTime() - new Date(b.deadline).getTime());
      onData(list);
    },
    (err) => {
      reportSnapshotError(err, 'tasks', onError);
    },
  );
}

export async function createTaskDoc(params: {
  userId: string;
  type: TaskType;
  title: string;
  courseName?: string;
  description?: string;
  deadline: string;
  scheduledSlots?: ScheduledSlot[];
  youtubeUrl?: string;
  videoTitle?: string;
  totalUnits?: number;
  completedUnits?: number;
  remainingMinutes?: number;
  reminderOffsets?: ReminderOffsetConfig;
}): Promise<string> {
  const deadlineIso = toISTIso(params.deadline);
  const payload = stripUndefined({
    userId: params.userId,
    type: params.type,
    title: params.title.trim().slice(0, 160),
    courseName: params.courseName?.trim().slice(0, 120) || undefined,
    description: params.description?.trim().slice(0, 2000) || undefined,
    deadline: deadlineIso,
    scheduledSlots: (params.scheduledSlots ?? []).slice(0, 120),
    status: 'pending' as TaskStatus,
    youtubeUrl: params.youtubeUrl?.trim().slice(0, 512) || undefined,
    videoTitle: params.videoTitle?.trim().slice(0, 200) || undefined,
    totalUnits:
      typeof params.totalUnits === 'number'
        ? Math.round(clampNumber(params.totalUnits, 0, 500, 1))
        : undefined,
    completedUnits:
      typeof params.completedUnits === 'number'
        ? Math.round(clampNumber(params.completedUnits, 0, 500, 0))
        : undefined,
    remainingMinutes: Math.round(clampNumber(params.remainingMinutes, 15, 20000, 45)),
    reminders: buildTaskReminders(params.type, deadlineIso, params.reminderOffsets),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    const ref = await addDoc(collection(db, 'tasks'), payload);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'tasks');
  }
}

export async function updateTaskDoc(
  taskId: string,
  patch: Partial<Task>,
  reminderOffsets?: ReminderOffsetConfig,
  taskType?: TaskType,
): Promise<void> {
  const path = `tasks/${taskId}`;
  const cleanDeadline = patch.deadline ? toISTIso(patch.deadline) : undefined;
  const computedReminders =
    patch.reminders ??
    (cleanDeadline && taskType ? buildTaskReminders(taskType, cleanDeadline, reminderOffsets) : undefined);

  const payload = stripUndefined({
    title: typeof patch.title === 'string' ? patch.title.trim().slice(0, 160) : undefined,
    courseName: typeof patch.courseName === 'string' ? patch.courseName.trim().slice(0, 120) : undefined,
    description: typeof patch.description === 'string' ? patch.description.trim().slice(0, 2000) : undefined,
    deadline: cleanDeadline,
    scheduledSlots: Array.isArray(patch.scheduledSlots)
      ? patch.scheduledSlots.slice(0, 120)
      : undefined,
    status: patch.status,
    youtubeUrl: typeof patch.youtubeUrl === 'string' ? patch.youtubeUrl.trim().slice(0, 512) : undefined,
    videoTitle: typeof patch.videoTitle === 'string' ? patch.videoTitle.trim().slice(0, 200) : undefined,
    totalUnits:
      typeof patch.totalUnits === 'number'
        ? Math.round(clampNumber(patch.totalUnits, 0, 500, 0))
        : undefined,
    completedUnits:
      typeof patch.completedUnits === 'number'
        ? Math.round(clampNumber(patch.completedUnits, 0, 500, 0))
        : undefined,
    remainingMinutes:
      patch.status === 'done'
        ? 0
        : typeof patch.remainingMinutes === 'number'
          ? Math.round(clampNumber(patch.remainingMinutes, 0, 20000, 0))
          : undefined,
    reminders: computedReminders,
    updatedAt: serverTimestamp(),
  });

  try {
    await updateDoc(doc(db, 'tasks', taskId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTaskDoc(taskId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'tasks', taskId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tasks/${taskId}`);
  }
}

export async function seedSampleTasks(user: UserProfile, customTitle?: string): Promise<void> {
  const today = getTodayIST();
  const tomorrowDate = new Date(Date.now() + 86_400_000);
  const tomorrow = toISTIso(tomorrowDate).slice(0, 10);
  const day3 = toISTIso(new Date(Date.now() + 2 * 86_400_000)).slice(0, 10);

  const firstTitle = customTitle?.trim() || 'DBMS Normalization & B+ Trees Quiz';

  await Promise.all([
    createTaskDoc({
      userId: user.uid,
      type: 'quiz',
      title: firstTitle,
      courseName: 'CS302 Database Systems',
      deadline: `${tomorrow}T19:00:00+05:30`,
      scheduledSlots: [
        {
          id: `slt_${Math.random().toString(36).slice(2, 7)}`,
          start: `${today}T17:30:00+05:30`,
          end: `${today}T18:30:00+05:30`,
          label: `Prep: ${firstTitle}`,
          completed: false,
        },
      ],
      remainingMinutes: 60,
      reminderOffsets: user.reminderOffsets,
    }),
    createTaskDoc({
      userId: user.uid,
      type: 'assignment',
      title: 'Linear Algebra Eigenvalues Problem Set',
      courseName: 'MA201 Linear Algebra',
      deadline: `${day3}T23:59:00+05:30`,
      scheduledSlots: [
        {
          id: `slt_${Math.random().toString(36).slice(2, 7)}`,
          start: `${today}T19:00:00+05:30`,
          end: `${today}T20:00:00+05:30`,
          label: 'Solve Q1-Q4 matrix derivations',
          completed: false,
        },
      ],
      remainingMinutes: 90,
      reminderOffsets: user.reminderOffsets,
    }),
    createTaskDoc({
      userId: user.uid,
      type: 'course',
      title: 'Operating Systems: Deadlocks & Scheduling',
      courseName: 'CS304 Operating Systems',
      deadline: `${day3}T21:00:00+05:30`,
      totalUnits: 10,
      completedUnits: 4,
      scheduledSlots: [
        {
          id: `slt_${Math.random().toString(36).slice(2, 7)}`,
          start: `${tomorrow}T10:00:00+05:30`,
          end: `${tomorrow}T11:00:00+05:30`,
          label: 'Banker algorithm walkthrough',
          completed: false,
        },
      ],
      remainingMinutes: 60,
      reminderOffsets: user.reminderOffsets,
    }),
  ]);
}

// -------------------- NOTES --------------------

function mapNoteDoc(id: string, d: Record<string, unknown>): Note {
  return {
    id,
    userId: String(d.userId),
    taskId: d.taskId ? String(d.taskId) : undefined,
    title: String(d.title ?? 'Note'),
    videoUrl: d.videoUrl ? String(d.videoUrl) : undefined,
    summary: String(d.summary ?? ''),
    keyPoints: Array.isArray(d.keyPoints) ? d.keyPoints.map(String) : [],
    formulasAndDefinitions: Array.isArray(d.formulasAndDefinitions)
      ? d.formulasAndDefinitions.map(String)
      : [],
    flashcards: Array.isArray(d.flashcards) ? (d.flashcards as NoteFlashcard[]) : [],
    content: String(d.content ?? ''),
    language: d.language === 'hinglish' ? 'hinglish' : 'english',
    createdAt: timestampToIso(d.createdAt),
    updatedAt: timestampToIso(d.updatedAt),
  };
}

export function subscribeNotes(
  uid: string,
  onData: (notes: Note[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(collection(db, 'notes'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapNoteDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      onData(list);
    },
    (err) => {
      reportSnapshotError(err, 'notes', onError);
    },
  );
}

export async function createNoteDoc(params: {
  userId: string;
  taskId?: string;
  title: string;
  videoUrl?: string;
  summary: string;
  keyPoints: string[];
  formulasAndDefinitions: string[];
  flashcards: Array<{ front: string; back: string; highlightLine: string; tag?: string; id?: string }>;
  content: string;
  language: 'english' | 'hinglish';
}): Promise<string> {
  const formattedCards: NoteFlashcard[] = (params.flashcards ?? []).map((fc, idx) => ({
    id: fc.id || `fc_${Date.now()}_${idx}`,
    front: fc.front,
    back: fc.back,
    highlightLine: fc.highlightLine || fc.back,
    tag: fc.tag || 'Concept',
    mastered: false,
  }));

  const payload = stripUndefined({
    userId: params.userId,
    taskId: params.taskId?.trim().slice(0, 128) || undefined,
    title: params.title.trim().slice(0, 200) || 'Untitled Note',
    videoUrl: params.videoUrl?.trim().slice(0, 512) || undefined,
    summary: params.summary.slice(0, 4000),
    keyPoints: params.keyPoints.slice(0, 40),
    formulasAndDefinitions: params.formulasAndDefinitions.slice(0, 40),
    flashcards: formattedCards.slice(0, 30),
    content: params.content.slice(0, 40000),
    language: params.language,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    const ref = await addDoc(collection(db, 'notes'), payload);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'notes');
  }
}

export async function updateNoteDoc(
  noteId: string,
  patch: Partial<Pick<Note, 'title' | 'summary' | 'content' | 'keyPoints' | 'formulasAndDefinitions' | 'flashcards' | 'language'>>,
): Promise<void> {
  const payload = stripUndefined({
    title: typeof patch.title === 'string' ? patch.title.trim().slice(0, 200) || 'Untitled Note' : undefined,
    summary: typeof patch.summary === 'string' ? patch.summary.slice(0, 4000) : undefined,
    content: typeof patch.content === 'string' ? patch.content.slice(0, 40000) : undefined,
    keyPoints: Array.isArray(patch.keyPoints) ? patch.keyPoints.slice(0, 40) : undefined,
    formulasAndDefinitions: Array.isArray(patch.formulasAndDefinitions)
      ? patch.formulasAndDefinitions.slice(0, 40)
      : undefined,
    flashcards: Array.isArray(patch.flashcards) ? patch.flashcards.slice(0, 30) : undefined,
    language: patch.language,
    updatedAt: serverTimestamp(),
  });
  try {
    await updateDoc(doc(db, 'notes', noteId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notes/${noteId}`);
  }
}

export async function deleteNoteDoc(noteId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notes', noteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `notes/${noteId}`);
  }
}

// -------------------- PRACTICE SETS --------------------

function mapPracticeDoc(id: string, d: Record<string, unknown>): PracticeSet {
  return {
    id,
    userId: String(d.userId),
    noteId: String(d.noteId),
    noteTitle: String(d.noteTitle),
    date: String(d.date),
    questions: Array.isArray(d.questions) ? (d.questions as PracticeQuestion[]) : [],
    score: typeof d.score === 'number' ? d.score : null,
    completedAt: d.completedAt ? String(d.completedAt) : undefined,
    createdAt: timestampToIso(d.createdAt),
  };
}

export function subscribePracticeSets(
  uid: string,
  onData: (sets: PracticeSet[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(collection(db, 'practiceSets'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapPracticeDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      onData(list);
    },
    (err) => {
      reportSnapshotError(err, 'practiceSets', onError);
    },
  );
}

export async function createPracticeSetDoc(params: {
  userId: string;
  noteId: string;
  noteTitle: string;
  questions: PracticeQuestion[];
}): Promise<string> {
  const payload = stripUndefined({
    userId: params.userId,
    noteId: params.noteId,
    noteTitle: params.noteTitle.slice(0, 200),
    date: getTodayIST(),
    questions: params.questions,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    const ref = await addDoc(collection(db, 'practiceSets'), payload);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'practiceSets');
  }
}

export async function submitPracticeSetDoc(
  practiceSet: PracticeSet,
  mcqAnswers: Record<string, number>,
  shortAnswers: Record<string, string>,
): Promise<number> {
  let earned = 0;
  const total = practiceSet.questions.length || 1;

  const gradedQuestions: PracticeQuestion[] = practiceSet.questions.map((q) => {
    if (q.kind === 'mcq') {
      const chosen = mcqAnswers[q.id];
      const userAnswerIndex = typeof chosen === 'number' ? chosen : undefined;
      if (userAnswerIndex === q.correctIndex) earned += 1;
      return stripUndefined({ ...q, userAnswerIndex });
    }
    const ans = (shortAnswers[q.id] ?? '').trim();
    const lower = ans.toLowerCase();
    const matched = q.keyPoints.filter((kp) =>
      kp
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length > 3)
        .some((tok) => lower.includes(tok)),
    );
    const ratio = q.keyPoints.length > 0 ? matched.length / q.keyPoints.length : ans.length > 15 ? 1 : 0;
    const isCorrect = ratio >= 0.4 || ans.length >= 40;
    if (isCorrect) earned += 1;
    return stripUndefined({
      ...q,
      userAnswer: ans,
      isCorrect,
      aiFeedback: isCorrect
        ? 'Good coverage of key concepts. Compare with the model answer below.'
        : 'Partial or brief answer. Review the model answer and key points below.',
    });
  });

  const score = Math.round((earned / total) * 100);
  try {
    await updateDoc(doc(db, 'practiceSets', practiceSet.id), {
      questions: gradedQuestions,
      score,
      completedAt: toISTIso(new Date()),
      updatedAt: serverTimestamp(),
    });
    return score;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `practiceSets/${practiceSet.id}`);
  }
}

// -------------------- AVAILABILITY BLOCKS --------------------

export function subscribeAvailabilityBlocks(
  uid: string,
  onData: (blocks: AvailabilityBlock[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(collection(db, 'availabilityBlocks'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            userId: String(data.userId),
            start: String(data.start),
            end: String(data.end),
            kind: (data.kind === 'free' ? 'free' : 'busy') as 'busy' | 'free',
            reason: data.reason ? String(data.reason) : undefined,
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
      onData(list);
    },
    (err) => {
      reportSnapshotError(err, 'availabilityBlocks', onError);
    },
  );
}

export async function createAvailabilityBlockDoc(params: {
  userId: string;
  start: string;
  end: string;
  kind: 'busy' | 'free';
  reason?: string;
}): Promise<string> {
  const payload = stripUndefined({
    userId: params.userId,
    start: toISTIso(params.start),
    end: toISTIso(params.end),
    kind: params.kind,
    reason: params.reason?.trim().slice(0, 200) || undefined,
    createdAt: serverTimestamp(),
  });
  try {
    const ref = await addDoc(collection(db, 'availabilityBlocks'), payload);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'availabilityBlocks');
  }
}

export async function deleteAvailabilityBlockDoc(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'availabilityBlocks', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `availabilityBlocks/${id}`);
  }
}

// -------------------- NOTIFICATIONS & REMINDER CHECKER --------------------

export function subscribeNotifications(
  uid: string,
  onData: (list: AppNotification[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(collection(db, 'notifications'), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            userId: String(data.userId),
            taskId: data.taskId ? String(data.taskId) : undefined,
            kind: (data.kind as AppNotification['kind']) ?? 'system',
            title: String(data.title ?? ''),
            body: String(data.body ?? ''),
            actionLabel: data.actionLabel ? String(data.actionLabel) : undefined,
            read: Boolean(data.read),
            createdAt: timestampToIso(data.createdAt),
          };
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      onData(list);
    },
    (err) => {
      reportSnapshotError(err, 'notifications', onError);
    },
  );
}

export async function createNotificationDoc(params: {
  userId: string;
  taskId?: string;
  kind: AppNotification['kind'];
  title: string;
  body: string;
  actionLabel?: string;
}): Promise<string> {
  const payload = stripUndefined({
    userId: params.userId,
    taskId: params.taskId || undefined,
    kind: params.kind,
    title: params.title.slice(0, 160),
    body: params.body.slice(0, 500),
    actionLabel: params.actionLabel?.slice(0, 60) || undefined,
    read: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    const ref = await addDoc(collection(db, 'notifications'), payload);
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'notifications');
  }
}

export async function markAllNotificationsReadDoc(notifications: AppNotification[]): Promise<void> {
  const unread = notifications.filter((n) => !n.read);
  if (unread.length === 0) return;

  try {
    for (let i = 0; i < unread.length; i += 450) {
      const batch = writeBatch(db);
      for (const n of unread.slice(i, i + 450)) {
        batch.update(doc(db, 'notifications', n.id), {
          read: true,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'notifications');
  }
}

export async function checkDueRemindersAndMissedTasksClient(
  user: UserProfile,
  tasks: Task[],
): Promise<number> {
  const nowMs = Date.now();
  const isHinglish = user.language === 'hinglish';
  let created = 0;

  for (const task of tasks) {
    if (task.status !== 'pending') continue;

    let remChanged = false;
    const dueReminders: ReminderItem[] = [];
    const updatedReminders = task.reminders.map((r) => {
      const remMs = new Date(r.time).getTime();
      if (!r.sent && Number.isFinite(remMs) && remMs <= nowMs) {
        remChanged = true;
        dueReminders.push(r);
        return { ...r, sent: true };
      }
      return r;
    });

    const deadlineMs = new Date(task.deadline).getTime();
    const isMissed = Number.isFinite(deadlineMs) && deadlineMs < nowMs;
    if (!remChanged && !isMissed) continue;

    try {
      const batch = writeBatch(db);

      for (const r of dueReminders) {
        const safeNotifId = `rem_${task.id}_${r.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
        batch.set(doc(db, 'notifications', safeNotifId), stripUndefined({
          userId: user.uid,
          taskId: task.id,
          kind: 'reminder' as const,
          title: (isHinglish ? `Yaad dilana: ${task.title}` : `Deadline reminder: ${task.title}`).slice(0, 160),
          body: (isHinglish
            ? `${task.title} ka deadline paas aa raha hai (IST).`
            : `Upcoming deadline for "${task.title}" (Asia/Kolkata).`).slice(0, 500),
          read: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }));
        created += 1;
      }

      if (isMissed) {
        const safeMissedId = `missed_${task.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
        batch.set(doc(db, 'notifications', safeMissedId), stripUndefined({
          userId: user.uid,
          taskId: task.id,
          kind: 'missed' as const,
          title: (isHinglish ? `Deadline nikal gaya: ${task.title}` : `Missed deadline: ${task.title}`).slice(0, 160),
          body: (isHinglish
            ? 'Reschedule karun? Free slots me daal sakte hain.'
            : 'Want me to reschedule this task into your upcoming free slots?').slice(0, 500),
          actionLabel: isHinglish ? 'Reschedule karun?' : 'Reschedule with AI',
          read: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }));
        batch.update(doc(db, 'tasks', task.id), {
          status: 'missed',
          reminders: updatedReminders,
          updatedAt: serverTimestamp(),
        });
        created += 1;
      } else if (remChanged) {
        batch.update(doc(db, 'tasks', task.id), {
          reminders: updatedReminders,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    } catch {
      // Concurrent tab or Cloud Function may have already created the deterministic notification
    }
  }
  return created;
}

// -------------------- CHAT SESSIONS & PLAN CONFIRMATION --------------------

export async function listChatSessions(uid: string): Promise<ChatSession[]> {
  try {
    const q = query(collection(db, 'chatSessions'), where('userId', '==', uid));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          userId: String(data.userId),
          title: String(data.title ?? 'Study Chat'),
          messages: Array.isArray(data.messages) ? (data.messages as ChatMessage[]) : [],
          createdAt: timestampToIso(data.createdAt),
          updatedAt: timestampToIso(data.updatedAt),
        };
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'chatSessions');
  }
}

export async function saveChatSessionMessages(params: {
  sessionId: string | null;
  userId: string;
  title: string;
  messages: ChatMessage[];
}): Promise<string> {
  const cleanMessages = stripUndefined(params.messages.slice(-80));
  if (!params.sessionId) {
    try {
      const ref = await addDoc(collection(db, 'chatSessions'), {
        userId: params.userId,
        title: params.title.slice(0, 120) || 'Study Chat',
        messages: cleanMessages,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return ref.id;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'chatSessions');
    }
  } else {
    try {
      await updateDoc(doc(db, 'chatSessions', params.sessionId), {
        title: params.title.slice(0, 120) || 'Study Chat',
        messages: cleanMessages,
        updatedAt: serverTimestamp(),
      });
      return params.sessionId;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `chatSessions/${params.sessionId}`);
    }
  }
}

export async function deleteChatSessionDoc(sessionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'chatSessions', sessionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `chatSessions/${sessionId}`);
  }
}

export async function applyConfirmedPlanActions(params: {
  user: UserProfile;
  tasks: Task[];
  actions: ProposedAction[];
}): Promise<string[]> {
  const summary: string[] = [];
  const enabled = params.actions.filter((a) => a.enabled);

  for (const act of enabled) {
    const args = act.args ?? {};
    if (act.tool === 'create_task') {
      const allowedTypes: TaskType[] = ['assignment', 'quiz', 'course', 'lecture', 'custom'];
      const tType = allowedTypes.includes(args.type as TaskType) ? (args.type as TaskType) : 'custom';
      const rawSlots = Array.isArray(args.scheduledSlots) ? args.scheduledSlots : [];
      const slots: ScheduledSlot[] = rawSlots
        .filter((s): s is { start: string; end: string; label?: string } =>
          Boolean(s && typeof s === 'object' && 'start' in s && 'end' in s),
        )
        .map((s) => ({
          id: `slt_${Math.random().toString(36).slice(2, 8)}`,
          start: toISTIso(s.start),
          end: toISTIso(s.end),
          label: s.label,
          completed: false,
        }));

      const title = String(args.title ?? 'Study Task').slice(0, 160);
      await createTaskDoc({
        userId: params.user.uid,
        type: tType,
        title,
        courseName: typeof args.courseName === 'string' ? args.courseName : undefined,
        deadline: typeof args.deadline === 'string' ? args.deadline : toISTIso(Date.now() + 86_400_000),
        scheduledSlots: slots,
        youtubeUrl: typeof args.youtubeUrl === 'string' ? args.youtubeUrl : undefined,
        totalUnits: tType === 'lecture' || tType === 'course' ? Math.max(1, slots.length) : undefined,
        completedUnits: tType === 'lecture' || tType === 'course' ? 0 : undefined,
        remainingMinutes: Math.round(clampNumber(args.remainingMinutes, 15, 20000, 45)),
        reminderOffsets: params.user.reminderOffsets,
      });
      summary.push(`Added "${title}"`);
    } else if (act.tool === 'update_task') {
      const targetId = String(args.taskId ?? '');
      const task = params.tasks.find((t) => t.id === targetId);
      if (task) {
        await updateTaskDoc(
          task.id,
          {
            status: args.status as TaskStatus | undefined,
            deadline: typeof args.deadline === 'string' ? args.deadline : undefined,
            remainingMinutes:
              typeof args.remainingMinutes === 'number' ? args.remainingMinutes : undefined,
          },
          params.user.reminderOffsets,
          task.type,
        );
        summary.push(`Updated "${task.title}"`);
      }
    } else if (act.tool === 'reschedule_tasks') {
      const updates = Array.isArray(args.updates) ? args.updates : [];
      for (const upd of updates) {
        if (!upd || typeof upd !== 'object') continue;
        const u = upd as {
          taskId?: string;
          status?: TaskStatus;
          scheduledSlots?: Array<{ start: string; end: string; label?: string }>;
        };
        if (!u.taskId) continue;
        const task = params.tasks.find((t) => t.id === u.taskId);
        if (!task) continue;
        const slots: ScheduledSlot[] = (u.scheduledSlots ?? []).slice(0, 120).map((s) => ({
          id: `slt_${Math.random().toString(36).slice(2, 8)}`,
          start: toISTIso(s.start),
          end: toISTIso(s.end),
          label: s.label,
          completed: false,
        }));
        await updateTaskDoc(task.id, {
          status: u.status ?? 'pending',
          scheduledSlots: slots,
        });
      }
      if (updates.length > 0) {
        summary.push(`Rescheduled ${updates.length} task(s)`);
      }
    } else if (act.tool === 'update_availability') {
      if (typeof args.start === 'string' && typeof args.end === 'string') {
        await createAvailabilityBlockDoc({
          userId: params.user.uid,
          start: args.start,
          end: args.end,
          kind: args.kind === 'free' ? 'free' : 'busy',
          reason: typeof args.reason === 'string' ? args.reason : undefined,
        });
        summary.push('Saved availability override');
      }
    }
  }
  return summary;
}

// -------------------- AI MODELS STATUS (READ-ONLY) --------------------

export async function readAiModelsStatusFromFirestore(): Promise<AiStatusInfo | null> {
  try {
    const snap = await getDoc(doc(db, 'config', 'aiModels'));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      overallStatus: (d.overallStatus as AiStatusInfo['overallStatus']) ?? 'Unavailable',
      activeModel: String(d.activeModel ?? ''),
      lastChecked: String(d.lastChecked ?? new Date().toISOString()),
      roleChains: d.roleChains,
    };
  } catch {
    return null;
  }
}

// -------------------- YOUTUBE VIDEO CACHE (videos/{videoId}) --------------------

export interface VideoCacheDoc {
  videoId: string;
  url: string;
  title: string;
  channelTitle: string;
  durationMinutes: number;
  thumbnailUrl: string;
  source: 'youtube_data_api_v3' | 'oembed_fallback' | 'manual';
}

const ALLOWED_YT_HOSTS_CLIENT = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'music.youtube.com',
]);

export function extractYouTubeVideoIdClient(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!ALLOWED_YT_HOSTS_CLIENT.has(parsed.hostname.toLowerCase())) return null;

    let candidate: string | null = null;
    if (parsed.hostname.toLowerCase().includes('youtu.be')) {
      candidate = parsed.pathname.replace(/^\//, '').split('/')[0] ?? null;
    } else if (
      parsed.pathname.startsWith('/shorts/') ||
      parsed.pathname.startsWith('/embed/') ||
      parsed.pathname.startsWith('/live/')
    ) {
      candidate = parsed.pathname.split('/')[2] ?? null;
    } else {
      candidate = parsed.searchParams.get('v');
    }

    return candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

export function extractYouTubePlaylistIdClient(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!ALLOWED_YT_HOSTS_CLIENT.has(parsed.hostname.toLowerCase())) return null;
    const listParam = parsed.searchParams.get('list')?.trim();
    return listParam && /^[a-zA-Z0-9_-]{10,64}$/.test(listParam) ? listParam : null;
  } catch {
    return null;
  }
}

export async function getCachedVideoDoc(videoId: string): Promise<VideoCacheDoc | null> {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  try {
    const snap = await getDoc(doc(db, 'videos', videoId));
    if (!snap.exists()) return null;
    const d = snap.data();
    const mins = Number(d.durationMinutes ?? 0);
    if (!Number.isFinite(mins) || mins < 1) return null;
    return {
      videoId,
      url: String(d.url ?? `https://www.youtube.com/watch?v=${videoId}`),
      title: String(d.title ?? `YouTube Lecture (${videoId})`),
      channelTitle: String(d.channelTitle ?? 'YouTube'),
      durationMinutes: Math.min(1440, Math.max(1, Math.round(mins))),
      thumbnailUrl: String(d.thumbnailUrl ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`),
      source:
        d.source === 'youtube_data_api_v3' || d.source === 'oembed_fallback' ? d.source : 'manual',
    };
  } catch {
    return null;
  }
}

export async function saveCachedVideoDoc(
  uid: string,
  video: {
    videoId: string;
    url: string;
    title: string;
    channelTitle?: string;
    durationMinutes: number;
    thumbnailUrl?: string;
    source?: string;
  },
): Promise<void> {
  if (!uid || !/^[a-zA-Z0-9_-]{11}$/.test(video.videoId)) return;
  const durationMinutes = Math.min(1440, Math.max(1, Math.round(Number(video.durationMinutes) || 45)));
  const cleanSource: VideoCacheDoc['source'] =
    video.source === 'youtube_data_api_v3' || video.source === 'oembed_fallback'
      ? video.source
      : 'manual';

  const docRef = doc(db, 'videos', video.videoId);
  try {
    const existing = await getDoc(docRef);
    const title = (video.title.trim() || `YouTube Lecture (${video.videoId})`).slice(0, 200);
    const channelTitle = (video.channelTitle?.trim() || 'YouTube').slice(0, 120);
    const thumbnailUrl = (
      video.thumbnailUrl?.trim() || `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`
    ).slice(0, 300);

    if (!existing.exists()) {
      await setDoc(docRef, {
        videoId: video.videoId,
        url: `https://www.youtube.com/watch?v=${video.videoId}`.slice(0, 200),
        title,
        channelTitle,
        durationMinutes,
        thumbnailUrl,
        source: cleanSource,
        cachedByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (existing.data()?.cachedByUid === uid) {
      await updateDoc(docRef, {
        title,
        channelTitle,
        durationMinutes,
        thumbnailUrl,
        source: cleanSource,
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking cache write: never disrupt student workflow if offline or cached by another user
  }
}

export async function saveCachedVideosBatchClient(
  uid: string,
  channelTitle: string,
  videos: Array<{ videoId: string; url: string; title: string; durationMinutes: number }>,
  source: VideoCacheDoc['source'] = 'youtube_data_api_v3',
): Promise<void> {
  if (!uid || videos.length === 0) return;
  await Promise.allSettled(
    videos.slice(0, 50).map((v) =>
      saveCachedVideoDoc(uid, {
        videoId: v.videoId,
        url: v.url,
        title: v.title,
        channelTitle,
        durationMinutes: v.durationMinutes,
        thumbnailUrl: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        source,
      }),
    ),
  );
}

