import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Mic,
  MicOff,
  Send,
  Check,
  X,
  Pencil,
  Sparkles,
  CheckSquare,
  Square,
  Copy,
  Bot,
  User as UserIcon,
  PlusCircle,
  History,
  MessageSquare,
  Trash2,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import {
  applyConfirmedPlanActions,
  createNoteDoc,
  createPracticeSetDoc,
  deleteChatSessionDoc,
  extractYouTubeVideoIdClient,
  getCachedVideoDoc,
  listChatSessions,
  readAiModelsStatusFromFirestore,
  saveCachedVideoDoc,
  saveChatSessionMessages,
} from '../services/firestoreService';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type {
  AiStatusInfo,
  AvailabilityBlock,
  ChatMessage,
  ChatSession,
  Note,
  PracticeQuestion,
  ProposedAction,
  ProposedPlan,
  Task,
  VoiceLang,
} from '../types';
import { formatDateTimeIST, formatTimeIST } from '../utils/time';
import { ChatMarkdown } from './ChatMarkdown';

interface AssistantPanelProps {
  tasks: Task[];
  notes: Note[];
  availabilityBlocks: AvailabilityBlock[];
  onPlanApplied: () => Promise<void>;
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
  compact?: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const QUICK_CHIPS = [
  { label: 'Add assignment', prompt: 'Add an assignment due Friday 11 PM, estimated 1 hour' },
  { label: "I'm busy today", prompt: 'Aaj shaam 5 se 9 busy hun, sirf 1 ghanta padh sakta hun' },
  { label: 'Make practice set', prompt: 'Make a practice set from my latest saved note' },
  { label: 'Sar dard hai', prompt: 'Sar dard hai, aaj sirf light tasks do aur heavy tasks kal shift karo' },
  { label: 'Exam in 2 days', prompt: 'Exam in 2 days, sirf revision aur practice plan banao' },
];

export function AssistantPanel({
  tasks,
  notes,
  availabilityBlocks,
  onPlanApplied,
  initialPrompt,
  onConsumeInitialPrompt,
  compact = false,
}: AssistantPanelProps) {
  const { user, updateProfile } = useAuth();
  const { showToast } = useToast();

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [draftActions, setDraftActions] = useState<Record<string, ProposedAction[]>>({});
  const [listening, setListening] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatusInfo | null>(null);
  const [failedPrompt, setFailedPrompt] = useState<{ messageId: string; prompt: string } | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const requestAbortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore mic cleanup errors
      }
      requestAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    let mounted = true;
    (async () => {
      try {
        const [sessionList, firestoreAi, apiAi] = await Promise.all([
          listChatSessions(user.uid),
          readAiModelsStatusFromFirestore().catch(() => null),
          apiRequest<{ status: AiStatusInfo }>('/api/ai/status').catch(() => null),
        ]);
        if (!mounted) return;
        setSessions(sessionList);
        if (sessionList[0]) {
          setActiveSessionId(sessionList[0].id);
          setMessages(sessionList[0].messages);
        }
        setAiStatus(firestoreAi ?? apiAi?.status ?? null);
      } catch {
        // Ignore initial load issues
      } finally {
        if (mounted) setLoadingHistory(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [user?.uid]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    if (initialPrompt && !loadingHistory) {
      setInput(initialPrompt);
      onConsumeInitialPrompt?.();
    }
  }, [initialPrompt, loadingHistory, onConsumeInitialPrompt]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [input]);

  const filteredSessions = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [sessions, chatSearch]);

  const handleSelectSession = (session: ChatSession) => {
    setActiveSessionId(session.id);
    setMessages(session.messages);
    setEditingMessageId(null);
    setDraftActions({});
    setFailedPrompt(null);
    setHistoryOpen(false);
  };

  const handleStartNewChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setEditingMessageId(null);
    setDraftActions({});
    setFailedPrompt(null);
    setHistoryOpen(false);
  };

  const handleDeleteSession = async (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteChatSessionDoc(sessionId);
      const remaining = sessions.filter((s) => s.id !== sessionId);
      setSessions(remaining);
      if (activeSessionId === sessionId) {
        if (remaining[0]) {
          setActiveSessionId(remaining[0].id);
          setMessages(remaining[0].messages);
        } else {
          setActiveSessionId(null);
          setMessages([]);
        }
      }
      showToast('Chat deleted.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete chat.', 'error');
    }
  };

  const sendMessage = async (textOverride?: string) => {
    if (!user) return;
    const content = (textOverride ?? input).trim();
    if (!content || sending) return;
    if (!textOverride) setInput('');

    setFailedPrompt(null);
    const userMsg: ChatMessage = {
      id: `msg_${Date.now()}_u`,
      role: 'user',
      text: content,
      createdAt: new Date().toISOString(),
    };

    const historySnapshot = [...messages, userMsg];
    setMessages(historySnapshot);
    setSending(true);

    const controller = new AbortController();
    requestAbortRef.current = controller;

    try {
      // Check Firestore video cache first if chat message contains a YouTube URL
      let prefetchedYoutube: { title: string; url: string; totalMinutes: number } | null = null;
      const ytMatch = content.match(/https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\/\S+/i);
      if (ytMatch?.[0]) {
        const cleanUrl = ytMatch[0].replace(/[),.!?]+$/, '');
        const vid = extractYouTubeVideoIdClient(cleanUrl);
        if (vid) {
          const cached = await getCachedVideoDoc(vid);
          if (cached) {
            prefetchedYoutube = {
              title: cached.title,
              url: cached.url,
              totalMinutes: cached.durationMinutes,
            };
          }
        }
      }

      const res = await apiRequest<{
        unavailable: boolean;
        replyText: string;
        modelUsed?: string;
        proposedPlan?: ProposedPlan;
        discoveredVideo?: {
          videoId: string;
          url: string;
          title: string;
          channelTitle?: string;
          durationMinutes: number;
          thumbnailUrl?: string;
          source?: string;
        } | null;
      }>('/api/assistant/plan', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          message: content,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
          language: user.language,
          dailyHours: user.dailyHours,
          prefetchedYoutube,
          tasks: tasks.map((t) => ({
            id: t.id,
            type: t.type,
            title: t.title,
            courseName: t.courseName,
            deadline: t.deadline,
            status: t.status,
            remainingMinutes: t.remainingMinutes,
            scheduledSlots: t.scheduledSlots,
          })),
          availabilityBlocks: availabilityBlocks.map((b) => ({
            id: b.id,
            start: b.start,
            end: b.end,
            kind: b.kind,
            reason: b.reason,
          })),
          notes: notes.map((n) => ({ id: n.id, title: n.title })),
        }),
      });

      if (res.discoveredVideo) {
        void saveCachedVideoDoc(user.uid, res.discoveredVideo);
      }

      const assistantMsg: ChatMessage = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        text: res.replyText,
        createdAt: new Date().toISOString(),
        proposedPlan: res.proposedPlan,
        planStatus: res.proposedPlan ? 'pending' : undefined,
      };

      const nextMessages = [...historySnapshot, assistantMsg];
      setMessages(nextMessages);
      if (assistantMsg.proposedPlan) {
        setDraftActions((prev) => ({
          ...prev,
          [assistantMsg.id]: assistantMsg.proposedPlan!.actions,
        }));
      }

      // Do not pollute saved Firestore chat history with temporary AI-unavailable error replies
      if (res.unavailable) {
        setFailedPrompt({ messageId: assistantMsg.id, prompt: content });
        return;
      }

      const sessionTitle =
        sessions.find((s) => s.id === activeSessionId)?.title ||
        (content.length > 48 ? `${content.slice(0, 45).trimEnd()}...` : content);

      const savedId = await saveChatSessionMessages({
        sessionId: activeSessionId,
        userId: user.uid,
        title: sessionTitle,
        messages: nextMessages,
      });
      setActiveSessionId(savedId);

      const updatedSession: ChatSession = {
        id: savedId,
        userId: user.uid,
        title: sessionTitle,
        messages: nextMessages,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setSessions((prev) => [updatedSession, ...prev.filter((s) => s.id !== savedId)]);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setInput((prev) => prev || content);
        return;
      }
      const errId = `msg_${Date.now()}_err`;
      const fallbackMsg: ChatMessage = {
        id: errId,
        role: 'assistant',
        text:
          err instanceof Error && err.message
            ? `${err.message} You can still add tasks manually or retry.`
            : 'Assistant is taking a short break, you can still add tasks manually.',
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, fallbackMsg]);
      setFailedPrompt({ messageId: errId, prompt: content });
    } finally {
      if (requestAbortRef.current === controller) {
        requestAbortRef.current = null;
      }
      setSending(false);
    }
  };

  const handlePlanDecision = async (messageId: string, decision: 'confirm' | 'cancel') => {
    if (!user) return;
    setConfirmingId(messageId);
    const msg = messages.find((m) => m.id === messageId);
    const actionsToSubmit = draftActions[messageId] ?? msg?.proposedPlan?.actions ?? [];
    const succeededActionIds = new Set<string>();

    try {
      const appliedSummary: string[] = [];

      if (decision === 'confirm') {
        for (const act of actionsToSubmit.filter((a) => a.enabled)) {
          if (act.tool === 'generate_notes') {
            const title = String(act.args?.title ?? 'Study Note');
            const res = await apiRequest<{
              needsTranscript: boolean;
              message?: string;
              generated?: {
                title: string;
                videoUrl?: string;
                summary: string;
                keyPoints: string[];
                formulasAndDefinitions: string[];
                flashcards: Array<{ front: string; back: string; highlightLine: string; tag: string }>;
                content: string;
                language: 'english' | 'hinglish';
              };
            }>('/api/notes/generate', {
              method: 'POST',
              body: JSON.stringify({
                title,
                videoUrl: act.args?.videoUrl,
                language: user.notesLang,
              }),
            });
            if (!res.needsTranscript && res.generated) {
              await createNoteDoc({ userId: user.uid, ...res.generated });
              appliedSummary.push(`Created notes for "${title}"`);
            } else if (res.message) {
              showToast(res.message, 'info');
            }
            succeededActionIds.add(act.id);
          } else if (act.tool === 'generate_practice_set') {
            const topicHint =
              typeof act.args?.topicHint === 'string' ? act.args.topicHint.trim().toLowerCase() : '';
            const targetNote =
              notes.find((n) => n.id === act.args?.noteId) ??
              (topicHint
                ? notes.find(
                    (n) =>
                      n.title.toLowerCase().includes(topicHint) ||
                      n.summary.toLowerCase().includes(topicHint),
                  )
                : undefined) ??
              notes[0];
            if (!targetNote) {
              showToast('Save a study note first before generating a practice set.', 'info');
              succeededActionIds.add(act.id);
              continue;
            }
            const res = await apiRequest<{ questions: PracticeQuestion[] }>('/api/practice/generate', {
              method: 'POST',
              body: JSON.stringify({
                noteTitle: targetNote.title,
                noteContent: `${targetNote.summary}\n\n${targetNote.keyPoints.join('\n')}\n\n${targetNote.content}`,
                language: targetNote.language,
              }),
            });
            await createPracticeSetDoc({
              userId: user.uid,
              noteId: targetNote.id,
              noteTitle: targetNote.title,
              questions: res.questions,
            });
            appliedSummary.push(`Created practice set from "${targetNote.title}"`);
            succeededActionIds.add(act.id);
          } else {
            const partSummary = await applyConfirmedPlanActions({
              user,
              tasks,
              actions: [act],
            });
            appliedSummary.push(...partSummary);
            succeededActionIds.add(act.id);
          }
        }
      }

      const nextMessages = messages.map((m) =>
        m.id === messageId
          ? {
              ...m,
              planStatus: decision === 'confirm' ? ('confirmed' as const) : ('cancelled' as const),
              proposedPlan: m.proposedPlan ? { ...m.proposedPlan, actions: actionsToSubmit } : undefined,
            }
          : m,
      );
      setMessages(nextMessages);
      setEditingMessageId(null);

      if (activeSessionId) {
        const title = sessions.find((s) => s.id === activeSessionId)?.title ?? 'Study Chat';
        await saveChatSessionMessages({
          sessionId: activeSessionId,
          userId: user.uid,
          title,
          messages: nextMessages,
        });
      }

      if (decision === 'confirm') {
        await onPlanApplied();
        showToast(
          appliedSummary.length > 0 ? `Saved: ${appliedSummary.join(', ')}` : 'Study plan saved.',
          'success',
        );
      } else {
        showToast('Plan cancelled. Nothing was saved.', 'info');
      }
    } catch (err) {
      // Disable already-succeeded actions so retrying Confirm won't duplicate saved items
      if (succeededActionIds.size > 0) {
        setDraftActions((prev) => ({
          ...prev,
          [messageId]: actionsToSubmit.map((a) =>
            succeededActionIds.has(a.id) ? { ...a, enabled: false } : a,
          ),
        }));
      }
      showToast(err instanceof Error ? err.message : 'Could not apply plan.', 'error');
    } finally {
      setConfirmingId(null);
    }
  };

  const toggleActionEnabled = (messageId: string, actionId: string) => {
    const msg = messages.find((m) => m.id === messageId);
    const current = draftActions[messageId] ?? msg?.proposedPlan?.actions ?? [];
    setDraftActions((prev) => ({
      ...prev,
      [messageId]: current.map((a) => (a.id === actionId ? { ...a, enabled: !a.enabled } : a)),
    }));
  };

  const updateActionSummary = (messageId: string, actionId: string, nextTitle: string) => {
    const msg = messages.find((m) => m.id === messageId);
    const current = draftActions[messageId] ?? msg?.proposedPlan?.actions ?? [];
    setDraftActions((prev) => ({
      ...prev,
      [messageId]: current.map((a) =>
        a.id === actionId
          ? {
              ...a,
              summary: nextTitle,
              args: a.tool === 'create_task' ? { ...a.args, title: nextTitle } : a.args,
            }
          : a,
      ),
    }));
  };

  const toggleVoice = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice input is not supported in this browser.', 'error');
      return;
    }

    try {
      const recognition = new SpeechRec();
      recognition.lang = user?.voiceLang ?? 'en-IN';
      recognition.interimResults = false;
      recognition.continuous = false;

      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript ?? '';
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      recognition.onerror = () => {
        setListening(false);
        showToast('Could not capture voice audio. Check microphone permission.', 'error');
      };
      recognition.onend = () => setListening(false);

      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
    } catch {
      setListening(false);
      showToast('Unable to start microphone.', 'error');
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId((c) => (c === msg.id ? null : c)), 1600);
    } catch {
      showToast('Copy not supported.', 'error');
    }
  };

  const statusBadgeColor =
    aiStatus?.overallStatus === 'Healthy'
      ? 'text-[#5B8C6A] dark:text-[#6FA37E]'
      : aiStatus?.overallStatus === 'Slow'
        ? 'text-[#C9A227] dark:text-[#D9B443]'
        : 'text-[#B5656A] dark:text-[#CA7B80]';

  return (
    <div className="flex h-full bg-white dark:bg-[#1F2937] rounded-xl border border-[#E5E7EB] dark:border-[#374151] overflow-hidden relative">
      <AnimatePresence>
        {historyOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setHistoryOpen(false)}
              className="absolute inset-0 z-10 bg-black/25 backdrop-blur-[1px]"
            />
            <motion.aside
              initial={{ opacity: 0, x: -24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -24 }}
              className="absolute inset-y-0 left-0 z-20 w-72 max-w-[85%] shadow-xl flex flex-col bg-[#F7F8FA] dark:bg-[#111827] border-r border-[#E5E7EB] dark:border-[#374151]"
            >
              <div className="p-3 border-b border-[#E5E7EB] dark:border-[#374151] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <History className="w-3.5 h-3.5 text-[#3F7D7A]" />
                    Previous Chats ({sessions.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleStartNewChat}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#3F7D7A] text-white text-[11px] font-medium"
                    >
                      <PlusCircle className="w-3 h-3" />
                      New
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryOpen(false)}
                      className="p-1 rounded-lg text-[#6B7280]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {sessions.length > 2 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={chatSearch}
                      onChange={(e) => setChatSearch(e.target.value)}
                      placeholder="Search chats..."
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {filteredSessions.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#6B7280]">
                    <MessageSquare className="w-5 h-5 mx-auto mb-1 opacity-60" />
                    No saved chats yet.
                  </div>
                ) : (
                  filteredSessions.map((s) => (
                    <div
                      key={s.id}
                      onClick={() => handleSelectSession(s)}
                      className={`group rounded-lg p-2.5 cursor-pointer border transition-colors flex items-start justify-between gap-2 ${
                        s.id === activeSessionId
                          ? 'bg-white dark:bg-[#1F2937] border-[#3F7D7A]/60'
                          : 'border-transparent hover:bg-white/70 dark:hover:bg-[#1F2937]/70'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium truncate">{s.title}</p>
                        <p className="text-[10px] font-mono text-[#6B7280] mt-0.5">
                          {formatDateTimeIST(s.updatedAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => void handleDeleteSession(s.id, e)}
                        className="p-1 text-[#6B7280] hover:text-[#B5656A] opacity-70 group-hover:opacity-100"
                        aria-label="Delete chat"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#E5E7EB] dark:border-[#374151]">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setHistoryOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#475569] dark:text-[#94A3B8]"
            >
              {historyOpen ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeftOpen className="w-3.5 h-3.5" />}
              <span>{compact ? `Chats (${sessions.length})` : `History (${sessions.length})`}</span>
            </button>
            <div className="w-7 h-7 rounded-lg bg-[#3F7D7A]/12 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[#3F7D7A]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold truncate">StudyPilot AI Assistant</h2>
              <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] hidden sm:block truncate">
                <span className={statusBadgeColor}>
                  {aiStatus?.overallStatus ?? 'Checking'}
                </span>
                {aiStatus?.activeModel ? ` · ${aiStatus.activeModel}` : ''} · IST
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <select
              value={user?.voiceLang ?? 'en-IN'}
              onChange={(e) => void updateProfile({ voiceLang: e.target.value as VoiceLang })}
              aria-label="Voice language"
              className="text-xs rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-2 py-1"
            >
              <option value="en-IN">Mic: en-IN</option>
              <option value="hi-IN">Mic: hi-IN</option>
            </select>
            <button
              type="button"
              onClick={handleStartNewChat}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E5E7EB] dark:border-[#374151] text-xs font-medium text-[#3F7D7A] dark:text-[#529995]"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">New</span>
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {loadingHistory ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-12 w-3/4 rounded-xl bg-[#F7F8FA] dark:bg-[#111827]" />
              <div className="h-16 w-2/3 ml-auto rounded-xl bg-[#F7F8FA] dark:bg-[#111827]" />
            </div>
          ) : messages.length === 0 && !sending ? (
            <div className="py-6 space-y-5 max-w-xl mx-auto text-center">
              <div className="w-10 h-10 rounded-xl bg-[#3F7D7A]/12 flex items-center justify-center mx-auto">
                <Bot className="w-5 h-5 text-[#3F7D7A]" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-semibold">
                  Tell StudyPilot what&apos;s coming up, {user?.name?.split(' ')[0] || 'Student'}
                </h3>
                <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Type or speak in English or Hinglish. Nothing is saved until you click Confirm on the proposed plan card.
                </p>
              </div>

              <div className="flex flex-wrap justify-center gap-2">
                {QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    onClick={() => void sendMessage(chip.prompt)}
                    className="px-3 py-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] hover:border-[#3F7D7A] text-xs font-medium transition-colors"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const plan = msg.proposedPlan;
              const currentActions = draftActions[msg.id] ?? plan?.actions ?? [];
              const isEditing = editingMessageId === msg.id;

              return (
                <div key={msg.id} className={`flex items-start gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}>
                  {!isUser && (
                    <div className="w-7 h-7 rounded-lg bg-[#3F7D7A]/12 flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="w-4 h-4 text-[#3F7D7A]" />
                    </div>
                  )}

                  <div className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} gap-1.5 max-w-[88%] min-w-0`}>
                    <div
                      className={`rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                        isUser
                          ? 'bg-[#3F7D7A] text-white whitespace-pre-wrap'
                          : 'bg-[#F7F8FA] dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#374151] w-full'
                      }`}
                    >
                      {isUser ? msg.text : <ChatMarkdown content={msg.text} />}
                    </div>

                    {plan && (
                      <div className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-4 space-y-3 shadow-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold">{plan.headline}</p>
                            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] mt-0.5">{plan.reasoning}</p>
                          </div>
                          <span className="text-xs font-medium shrink-0 text-[#6B7280]">
                            {msg.planStatus === 'confirmed'
                              ? 'Saved'
                              : msg.planStatus === 'cancelled'
                                ? 'Cancelled'
                                : 'Confirm plan'}
                          </span>
                        </div>

                        <div className="divide-y divide-[#E5E7EB] dark:divide-[#374151] border-y border-[#E5E7EB] dark:border-[#374151]">
                          {currentActions.map((act) => {
                            const slots = Array.isArray(act.args?.scheduledSlots)
                              ? (act.args.scheduledSlots as Array<{ start: string; end: string }>)
                              : [];
                            return (
                              <div key={act.id} className="py-2.5 flex items-start gap-2.5">
                                {msg.planStatus === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() => toggleActionEnabled(msg.id, act.id)}
                                    className="mt-0.5 text-[#3F7D7A]"
                                  >
                                    {act.enabled ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                                  </button>
                                )}
                                <div className={`flex-1 min-w-0 ${!act.enabled ? 'opacity-50 line-through' : ''}`}>
                                  {isEditing && act.tool === 'create_task' ? (
                                    <input
                                      type="text"
                                      value={String(act.args?.title ?? act.summary)}
                                      onChange={(e) => updateActionSummary(msg.id, act.id, e.target.value)}
                                      className="w-full text-sm px-2.5 py-1 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827]"
                                    />
                                  ) : (
                                    <p className="text-sm font-medium">{act.summary}</p>
                                  )}
                                  {typeof act.args?.deadline === 'string' && (
                                    <p className="text-xs text-[#6B7280] mt-0.5 font-mono tabular-nums">
                                      Deadline: {formatDateTimeIST(act.args.deadline)}
                                    </p>
                                  )}
                                  {slots.length > 0 && (
                                    <p className="text-xs text-[#475569] dark:text-[#94A3B8] mt-0.5 font-mono tabular-nums">
                                      Slots: {slots.map((s) => `${formatTimeIST(s.start)}–${formatTimeIST(s.end)}`).join(', ')}
                                    </p>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {msg.planStatus === 'pending' && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={confirmingId === msg.id}
                              onClick={() => void handlePlanDecision(msg.id, 'confirm')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[#3F7D7A] hover:bg-[#346865] text-white disabled:opacity-60"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMessageId(isEditing ? null : msg.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[#E5E7EB] dark:border-[#374151]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              {isEditing ? 'Done editing' : 'Edit'}
                            </button>
                            <button
                              type="button"
                              disabled={confirmingId === msg.id}
                              onClick={() => void handlePlanDecision(msg.id, 'cancel')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#B5656A]"
                            >
                              <X className="w-3.5 h-3.5" />
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-2.5 px-1 text-[11px] text-[#6B7280]">
                      <span className="font-mono tabular-nums">{formatTimeIST(msg.createdAt)}</span>
                      {!isUser && (
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg)}
                          className="inline-flex items-center gap-1 hover:text-[#1F2937] dark:hover:text-[#F3F4F6]"
                        >
                          {copiedId === msg.id ? <Check className="w-3 h-3 text-[#5B8C6A]" /> : <Copy className="w-3 h-3" />}
                          {copiedId === msg.id ? 'Copied' : 'Copy'}
                        </button>
                      )}
                      {!isUser && failedPrompt?.messageId === msg.id && !sending && (
                        <button
                          type="button"
                          onClick={() => void sendMessage(failedPrompt.prompt)}
                          className="inline-flex items-center gap-1 text-[#3F7D7A] dark:text-[#529995] font-medium hover:underline"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>

                  {isUser && (
                    <div className="w-7 h-7 rounded-lg bg-[#475569]/15 flex items-center justify-center shrink-0 mt-0.5">
                      <UserIcon className="w-4 h-4 text-[#475569]" />
                    </div>
                  )}
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex items-start gap-2.5">
              <div className="w-7 h-7 rounded-lg bg-[#3F7D7A]/12 flex items-center justify-center shrink-0 mt-0.5">
                <Bot className="w-4 h-4 text-[#3F7D7A]" />
              </div>
              <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#F7F8FA] dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#374151]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#3F7D7A] animate-bounce [animation-delay:-0.2s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#3F7D7A] animate-bounce [animation-delay:-0.1s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#3F7D7A] animate-bounce" />
                <span className="text-xs text-[#6B7280] ml-1">Planning your IST slots...</span>
                <button
                  type="button"
                  onClick={() => requestAbortRef.current?.abort()}
                  className="ml-2 text-[11px] font-medium text-[#B5656A] hover:underline"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* Quick-reply chips bar */}
        {messages.length > 0 && !sending && (
          <div className="px-3 py-1.5 border-t border-[#E5E7EB] dark:border-[#374151] flex items-center gap-1.5 overflow-x-auto">
            {QUICK_CHIPS.slice(0, 3).map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => void sendMessage(chip.prompt)}
                className="px-2.5 py-1 rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] hover:border-[#3F7D7A] text-[11px] font-medium whitespace-nowrap"
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="p-3 border-t border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] flex items-end gap-2"
        >
          <button
            type="button"
            onClick={toggleVoice}
            aria-label={listening ? 'Stop voice input' : 'Start voice input'}
            className={`relative p-2.5 rounded-xl border transition-colors shrink-0 ${
              listening
                ? 'bg-[#B5656A] border-[#B5656A] text-white'
                : 'bg-white dark:bg-[#1F2937] border-[#E5E7EB] dark:border-[#374151] text-[#475569]'
            }`}
          >
            {listening && <span className="absolute inset-0 rounded-xl animate-ping bg-[#B5656A]/40 pointer-events-none" />}
            {listening ? <MicOff className="w-4 h-4 relative z-10" /> : <Mic className="w-4 h-4 relative z-10" />}
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            placeholder={
              user?.language === 'hinglish'
                ? 'Kuch bhi batayein (e.g. Kal 5 baje quiz hai)...'
                : 'Tell StudyPilot what to plan or adjust...'
            }
            className="flex-1 min-w-0 resize-none rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] px-3.5 py-2.5 text-sm max-h-36 focus:outline-none focus:ring-2 focus:ring-[#3F7D7A]/30"
          />

          <button
            type="submit"
            disabled={!input.trim() || sending}
            className="px-4 py-2.5 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
