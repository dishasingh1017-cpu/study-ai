export type LanguageStyle = 'english' | 'hinglish' | 'both';
export type VoiceLang = 'en-IN' | 'hi-IN';
export type NotesLang = 'english' | 'hinglish';
export type ThemeMode = 'light' | 'dark';

export interface AiStatusInfo {
  overallStatus: 'Healthy' | 'Slow' | 'Unavailable';
  activeModel: string;
  lastChecked: string;
  roleChains?: {
    chat_intent: string[];
    notes: string[];
    practice: string[];
  };
}

export type TaskType = 'assignment' | 'quiz' | 'course' | 'lecture' | 'custom';
export type TaskStatus = 'pending' | 'done' | 'missed';

export interface ReminderOffsetConfig {
  assignment: number[];
  quiz: number[];
  course: number[];
  lecture: number[];
  custom: number[];
}

export interface UserProfile {
  id: string;
  uid: string;
  name: string;
  email: string;
  language: LanguageStyle;
  voiceLang: VoiceLang;
  notesLang: NotesLang;
  dailyHours: number;
  theme: ThemeMode;
  onboarded: boolean;
  notificationsEnabled: boolean;
  fcmToken?: string;
  reminderOffsets: ReminderOffsetConfig;
  streakDays: number;
  lastActiveDateIST?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ScheduledSlot {
  id: string;
  start: string; // ISO string in Asia/Kolkata (+05:30)
  end: string;   // ISO string in Asia/Kolkata (+05:30)
  label?: string;
  completed?: boolean;
}

export interface ReminderItem {
  id: string;
  time: string; // ISO string (+05:30)
  sent: boolean;
  offsetMinutes: number;
  message?: string;
}

export interface Task {
  id: string;
  userId: string;
  type: TaskType;
  title: string;
  courseName?: string;
  description?: string;
  deadline: string; // ISO string (+05:30)
  scheduledSlots: ScheduledSlot[];
  status: TaskStatus;
  youtubeUrl?: string;
  videoTitle?: string;
  totalUnits?: number;
  completedUnits?: number;
  remainingMinutes: number;
  reminders: ReminderItem[];
  createdAt: string;
  updatedAt: string;
}

export interface NoteFlashcard {
  id: string;
  front: string;
  back: string;
  highlightLine: string;
  tag?: string;
  mastered?: boolean;
}

export interface Note {
  id: string;
  userId: string;
  taskId?: string;
  title: string;
  videoUrl?: string;
  summary: string;
  keyPoints: string[];
  formulasAndDefinitions: string[];
  flashcards?: NoteFlashcard[];
  content: string; // Full editable markdown/text body
  language: NotesLang;
  createdAt: string;
  updatedAt: string;
}

export interface MCQQuestion {
  id: string;
  kind: 'mcq';
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  userAnswerIndex?: number;
}

export interface ShortQuestion {
  id: string;
  kind: 'short';
  question: string;
  sampleAnswer: string;
  keyPoints: string[];
  userAnswer?: string;
  aiFeedback?: string;
  isCorrect?: boolean;
}

export type PracticeQuestion = MCQQuestion | ShortQuestion;

export interface PracticeSet {
  id: string;
  userId: string;
  noteId: string;
  noteTitle: string;
  date: string; // YYYY-MM-DD in IST
  questions: PracticeQuestion[];
  score: number | null; // 0-100 percentage once submitted
  completedAt?: string;
  createdAt: string;
}

export interface AvailabilityBlock {
  id: string;
  userId: string;
  start: string; // ISO (+05:30)
  end: string;   // ISO (+05:30)
  kind: 'busy' | 'free';
  reason?: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  taskId?: string;
  kind: 'reminder' | 'missed' | 'system';
  title: string;
  body: string;
  actionLabel?: string;
  read: boolean;
  createdAt: string;
}

export interface ProposedAction {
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

export interface ProposedPlan {
  id: string;
  headline: string;
  reasoning: string;
  actions: ProposedAction[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  proposedPlan?: ProposedPlan;
  planStatus?: 'pending' | 'confirmed' | 'cancelled';
}

export interface ChatSession {
  id: string;
  userId: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  messageCount: number;
  lastMessagePreview: string;
  createdAt: string;
  updatedAt: string;
}
