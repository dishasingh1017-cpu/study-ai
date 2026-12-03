import React, { useEffect, useMemo, useState } from 'react';
import {
  Youtube,
  Sparkles,
  Save,
  Trash2,
  CalendarPlus,
  FileText,
  ListVideo,
  CheckSquare,
  Square,
  Clock,
  CalendarDays,
  PlayCircle,
  Layers,
  ListOrdered,
  Pencil,
  BookOpen,
  Lightbulb,
  AlertCircle,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import {
  createNoteDoc,
  createTaskDoc,
  deleteNoteDoc,
  extractYouTubePlaylistIdClient,
  extractYouTubeVideoIdClient,
  getCachedVideoDoc,
  saveCachedVideoDoc,
  saveCachedVideosBatchClient,
  updateNoteDoc,
} from '../services/firestoreService';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Note, NotesLang, ScheduledSlot } from '../types';
import { formatDateTimeIST, formatTimeIST, getTodayIST } from '../utils/time';
import { NoteFlashcardsDeck } from '../components/NoteFlashcardsDeck';

interface LecturesNotesPageProps {
  notes: Note[];
  onRefresh: () => Promise<void>;
}

interface InspectedVideo {
  videoId: string;
  url: string;
  title: string;
  channelTitle: string;
  durationMinutes: number;
  thumbnailUrl: string;
  source: string;
}

interface InspectedPlaylistVideo {
  videoId: string;
  url: string;
  title: string;
  durationMinutes: number;
  index: number;
}

interface InspectedPlaylist {
  playlistId: string;
  url: string;
  title: string;
  channelTitle: string;
  videoCount: number;
  totalDurationMinutes: number;
  thumbnailUrl: string;
  videos: InspectedPlaylistVideo[];
}

interface InspectedResult {
  kind: 'video' | 'playlist';
  hasBothVideoAndPlaylist: boolean;
  cacheHit?: boolean;
  manualEntryRequired?: boolean;
  friendlyMessage?: string;
  info: InspectedVideo;
  playlist?: InspectedPlaylist;
  suggestedSlots: ScheduledSlot[];
}

function buildClientLectureSchedule(
  title: string,
  totalMinutes: number,
  dailyHours: number,
  startDateYMD: string,
  startTimeHM: string,
): ScheduledSlot[] {
  const maxDailyMins = Math.max(30, Math.min(240, Math.round(dailyHours * 60)));
  const sessionCap = Math.min(maxDailyMins, 90);
  const slots: ScheduledSlot[] = [];

  let remaining = Math.max(15, totalMinutes);
  let dayOffset = 0;

  while (remaining > 0) {
    const chunk = remaining <= sessionCap + 15 ? remaining : sessionCap;
    const base = new Date(`${startDateYMD}T00:00:00+05:30`);
    base.setUTCDate(base.getUTCDate() + dayOffset);
    const ist = new Date(base.getTime() + 330 * 60000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const ymd = `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;

    const start = `${ymd}T${startTimeHM}:00+05:30`;
    const end = addMinutesLocalIST(start, chunk);
    slots.push({
      id: `slot_${dayOffset + 1}_${title.slice(0, 6).replace(/\W/g, '')}`,
      start,
      end,
      label: `${title} (Part ${slots.length + 1})`,
      completed: false,
    });

    remaining -= chunk;
    dayOffset += 1;
  }

  return slots;
}

function addMinutesLocalIST(iso: string, mins: number): string {
  const d = new Date(new Date(iso).getTime() + mins * 60000);
  const ist = new Date(d.getTime() + 330 * 60000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:00+05:30`;
}

function buildClientPlaylistSchedule(
  videos: InspectedPlaylistVideo[],
  dailyHours: number,
  startDateYMD: string,
  startTimeHM: string,
): ScheduledSlot[] {
  const dailyBudget = Math.max(30, Math.min(360, Math.round(dailyHours * 60)));
  const slots: ScheduledSlot[] = [];
  let dayOffset = 0;
  let usedToday = 0;
  let cursor = `${startDateYMD}T${startTimeHM}:00+05:30`;

  const nextDay = () => {
    dayOffset += 1;
    usedToday = 0;
    const base = new Date(`${startDateYMD}T00:00:00+05:30`);
    base.setUTCDate(base.getUTCDate() + dayOffset);
    const ist = new Date(base.getTime() + 330 * 60000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const ymd = `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;
    cursor = `${ymd}T${startTimeHM}:00+05:30`;
  };

  for (const video of videos) {
    let remaining = Math.max(15, video.durationMinutes);
    let part = 1;
    const willSplit = remaining > dailyBudget;

    while (remaining > 0) {
      if (dailyBudget - usedToday < 15) nextDay();
      const room = dailyBudget - usedToday;
      const chunk = remaining <= room ? remaining : room;
      const endIso = addMinutesLocalIST(cursor, chunk);
      const suffix = willSplit || part > 1 ? ` (Part ${part})` : '';
      slots.push({
        id: `pl_${video.videoId}_${part}`,
        start: cursor,
        end: endIso,
        label: `${video.index}. ${video.title}${suffix}`,
        completed: false,
      });
      remaining -= chunk;
      usedToday += chunk;
      part += 1;
      if (remaining > 0) {
        nextDay();
      } else if (dailyBudget - usedToday >= 25) {
        usedToday += 10;
        cursor = addMinutesLocalIST(endIso, 10);
      } else {
        nextDay();
      }
    }
  }
  return slots;
}

export function LecturesNotesPage({ notes, onRefresh }: LecturesNotesPageProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [ytUrl, setYtUrl] = useState('');
  const [startDate, setStartDate] = useState(getTodayIST());
  const [startTime, setStartTime] = useState('18:00');
  const [inspecting, setInspecting] = useState(false);
  const [inspected, setInspected] = useState<InspectedResult | null>(null);
  const [youtubeNotice, setYoutubeNotice] = useState<string | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualDuration, setManualDuration] = useState<number>(45);
  const [selectedVideoIds, setSelectedVideoIds] = useState<Set<string>>(new Set());
  const [scheduling, setScheduling] = useState(false);

  const [notesLang, setNotesLang] = useState<NotesLang>(user?.notesLang ?? 'english');
  const [customTopic, setCustomTopic] = useState('');
  const [selectedPlaylistVideoUrl, setSelectedPlaylistVideoUrl] = useState<string>('');
  const [sourceContext, setSourceContext] = useState('');
  const [transcriptNotice, setTranscriptNotice] = useState<string | null>(null);
  const [generatingNotes, setGeneratingNotes] = useState(false);

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(notes[0]?.id ?? null);
  const [noteViewMode, setNoteViewMode] = useState<'pointwise' | 'flashcards' | 'edit'>('pointwise');
  const [checkedPoints, setCheckedPoints] = useState<Record<string, boolean>>({});
  const [generatingFlashcards, setGeneratingFlashcards] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editContent, setEditContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const selectedNote = notes.find((n) => n.id === selectedNoteId) ?? notes[0] ?? null;

  useEffect(() => {
    if (selectedNote) {
      setEditTitle(selectedNote.title);
      setEditSummary(selectedNote.summary);
      setEditContent(selectedNote.content);
      setCheckedPoints({});
    }
  }, [selectedNote?.id]);

  const parsedContentSections = useMemo(() => {
    const raw = selectedNote?.content ?? '';
    const lines = raw.split('\n');
    const sections: Array<{ heading: string; bullets: string[] }> = [];
    let current = { heading: 'Lecture Breakdown', bullets: [] as string[] };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
      if (headingMatch) {
        if (current.bullets.length > 0) sections.push(current);
        current = { heading: headingMatch[1].replace(/[*_`]/g, '').trim(), bullets: [] };
      } else {
        const cleaned = line
          .replace(/^[-*•]\s+/, '')
          .replace(/^\d+\.\s+/, '')
          .replace(/\*\*(.*?)\*\*/g, '$1')
          .replace(/`([^`]+)`/g, '$1')
          .trim();
        if (cleaned) current.bullets.push(cleaned);
      }
    }
    if (current.bullets.length > 0) sections.push(current);
    return sections;
  }, [selectedNote?.content]);

  const activeDurationMinutes = useMemo(() => {
    if (!inspected) return 0;
    if (inspected.kind === 'playlist' && inspected.playlist) {
      return inspected.playlist.videos
        .filter((v) => selectedVideoIds.has(v.videoId))
        .reduce((acc, v) => acc + v.durationMinutes, 0);
    }
    if (manualMode) {
      return Math.max(5, Math.min(1440, Number(manualDuration) || 45));
    }
    return inspected.info.durationMinutes;
  }, [inspected, selectedVideoIds, manualMode, manualDuration]);

  const effectiveVideoTitle = useMemo(() => {
    if (!inspected) return '';
    if (manualMode && manualTitle.trim()) return manualTitle.trim();
    return inspected.info.title;
  }, [inspected, manualMode, manualTitle]);

  const activeSlots = useMemo(() => {
    if (!inspected) return [];
    if (inspected.kind === 'playlist' && inspected.playlist) {
      const picked = inspected.playlist.videos.filter((v) => selectedVideoIds.has(v.videoId));
      return buildClientPlaylistSchedule(picked, user?.dailyHours ?? 3, startDate, startTime);
    }
    if (manualMode) {
      return buildClientLectureSchedule(
        effectiveVideoTitle || 'YouTube Lecture',
        activeDurationMinutes,
        user?.dailyHours ?? 3,
        startDate,
        startTime,
      );
    }
    return inspected.suggestedSlots;
  }, [
    inspected,
    selectedVideoIds,
    user?.dailyHours,
    startDate,
    startTime,
    manualMode,
    effectiveVideoTitle,
    activeDurationMinutes,
  ]);

  const inspectYouTube = async (mode: 'auto' | 'video' | 'playlist' = 'auto') => {
    if (!ytUrl.trim()) return;
    setInspecting(true);
    setTranscriptNotice(null);
    setYoutubeNotice(null);

    const trimmedUrl = ytUrl.trim();
    const videoId = extractYouTubeVideoIdClient(trimmedUrl);
    const playlistId = extractYouTubePlaylistIdClient(trimmedUrl);
    const isRadioMix = Boolean(playlistId && playlistId.startsWith('RD'));
    const isSingleVideoLookup =
      Boolean(videoId) && (mode === 'video' || (mode === 'auto' && (!playlistId || isRadioMix)));

    try {
      // 1. Check Firestore videos/{videoId} cache FIRST before calling YouTube API
      if (isSingleVideoLookup && videoId) {
        const cached = await getCachedVideoDoc(videoId);
        if (cached) {
          const slots = buildClientLectureSchedule(
            cached.title,
            cached.durationMinutes,
            user?.dailyHours ?? 3,
            startDate,
            startTime,
          );
          setInspected({
            kind: 'video',
            hasBothVideoAndPlaylist: Boolean(playlistId),
            cacheHit: true,
            manualEntryRequired: false,
            info: { ...cached, source: 'cache' },
            suggestedSlots: slots,
          });
          setManualMode(false);
          setManualTitle(cached.title);
          setManualDuration(cached.durationMinutes);
          setSelectedVideoIds(new Set());
          setSelectedPlaylistVideoUrl('');
          showToast(`Loaded "${cached.title}" (${cached.durationMinutes} min) from cache.`, 'success');
          return;
        }
      }

      // 2. Call server YouTube metadata service (backed by Cloud Functions & backup key rotation)
      const res = await apiRequest<InspectedResult>('/api/youtube/inspect', {
        method: 'POST',
        body: JSON.stringify({
          url: trimmedUrl,
          mode,
          startDate,
          startTime,
          dailyHours: user?.dailyHours ?? 3,
        }),
      });

      setInspected(res);
      if (res.manualEntryRequired) {
        setYoutubeNotice(
          res.friendlyMessage ??
            "YouTube couldn't auto-fetch the duration right now. Enter the title and duration below to schedule it manually.",
        );
        setManualMode(res.kind === 'video');
        setManualTitle(res.info.title);
        setManualDuration(res.info.durationMinutes || 45);
      } else {
        setManualMode(false);
        setManualTitle(res.info.title);
        setManualDuration(res.info.durationMinutes);
      }

      if (res.kind === 'playlist' && res.playlist) {
        setSelectedVideoIds(new Set(res.playlist.videos.map((v) => v.videoId)));
        setSelectedPlaylistVideoUrl(res.playlist.videos[0]?.url ?? '');
        if (user && res.playlist.videos.length > 0 && !res.manualEntryRequired) {
          void saveCachedVideosBatchClient(
            user.uid,
            res.playlist.channelTitle,
            res.playlist.videos,
            res.info.source === 'youtube_data_api_v3' ? 'youtube_data_api_v3' : 'oembed_fallback',
          );
        }
        if (!res.manualEntryRequired) {
          showToast(
            `Loaded playlist "${res.playlist.title}" (${res.playlist.videoCount} videos, ${res.playlist.totalDurationMinutes} min).`,
            'success',
          );
        }
      } else {
        setSelectedVideoIds(new Set());
        setSelectedPlaylistVideoUrl('');
        if (user && !res.manualEntryRequired && !res.cacheHit) {
          void saveCachedVideoDoc(user.uid, res.info);
        }
        if (!res.manualEntryRequired) {
          showToast(`Found "${res.info.title}" (${res.info.durationMinutes} min).`, 'success');
        }
      }
    } catch {
      // Never show raw 403/400/network error messages — enable calm manual duration entry
      const fallbackId = videoId ?? 'lecture';
      const fallbackUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}` : trimmedUrl;
      const friendly = videoId
        ? "YouTube couldn't auto-fetch this lecture right now. Enter the title and duration below to schedule it manually."
        : 'Please check your YouTube link, or enter the lecture title and duration manually below.';

      setYoutubeNotice(friendly);
      setManualMode(true);
      setManualTitle(videoId ? `YouTube Lecture (${fallbackId})` : 'Lecture Session');
      setManualDuration(45);
      setSelectedVideoIds(new Set());
      setSelectedPlaylistVideoUrl('');
      setInspected({
        kind: 'video',
        hasBothVideoAndPlaylist: false,
        manualEntryRequired: true,
        friendlyMessage: friendly,
        info: {
          videoId: fallbackId,
          url: fallbackUrl,
          title: videoId ? `YouTube Lecture (${fallbackId})` : 'Lecture Session',
          channelTitle: 'YouTube',
          durationMinutes: 45,
          thumbnailUrl: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '',
          source: 'manual',
        },
        suggestedSlots: [],
      });
    } finally {
      setInspecting(false);
    }
  };

  const handleScheduleLecture = async () => {
    if (!user || !inspected || activeSlots.length === 0) {
      showToast('Select at least one video or enter a duration to schedule.', 'error');
      return;
    }
    setScheduling(true);
    try {
      const totalUnits =
        inspected.kind === 'playlist' ? selectedVideoIds.size : activeSlots.length;
      const lastEnd =
        activeSlots[activeSlots.length - 1]?.end ?? addMinutesLocalIST(new Date().toISOString(), 48 * 60);
      const finalTitle = effectiveVideoTitle || inspected.info.title;

      await createTaskDoc({
        userId: user.uid,
        type: 'lecture',
        title: finalTitle,
        courseName: inspected.info.channelTitle,
        youtubeUrl: inspected.info.url,
        videoTitle: finalTitle,
        totalUnits,
        completedUnits: 0,
        deadline: lastEnd,
        scheduledSlots: activeSlots,
        remainingMinutes: Math.max(15, activeDurationMinutes),
        reminderOffsets: user.reminderOffsets,
      });

      // Cache manually entered or adjusted duration in Firestore videos/{videoId}
      if (inspected.kind === 'video' && /^[a-zA-Z0-9_-]{11}$/.test(inspected.info.videoId)) {
        await saveCachedVideoDoc(user.uid, {
          ...inspected.info,
          title: finalTitle,
          durationMinutes: activeDurationMinutes,
          source: manualMode ? 'manual' : inspected.info.source,
        });
      }

      await onRefresh();
      showToast(`Scheduled ${activeSlots.length} study session(s) on your calendar.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to schedule sessions.', 'error');
    } finally {
      setScheduling(false);
    }
  };

  const handleGenerateNotes = async (overrideVideo?: InspectedPlaylistVideo) => {
    if (!user) return;
    const chosenPlaylistVideo =
      overrideVideo ??
      (inspected?.kind === 'playlist' && inspected.playlist
        ? inspected.playlist.videos.find((v) => v.url === selectedPlaylistVideoUrl)
        : undefined);

    const titleToUse = chosenPlaylistVideo?.title || inspected?.info.title || customTopic.trim();
    const urlToUse =
      chosenPlaylistVideo?.url ||
      inspected?.info.url ||
      (ytUrl.trim().startsWith('http') ? ytUrl.trim() : undefined);

    if (!titleToUse && !urlToUse) {
      showToast('Paste a YouTube link or enter a topic title first.', 'error');
      return;
    }

    setGeneratingNotes(true);
    setTranscriptNotice(null);
    try {
      const playlistOutline =
        inspected?.kind === 'playlist' && inspected.playlist && !chosenPlaylistVideo
          ? `Playlist topics:\n${inspected.playlist.videos.map((v) => `${v.index}. ${v.title}`).join('\n')}`
          : '';
      const combinedSource = [playlistOutline, sourceContext.trim()].filter(Boolean).join('\n\n');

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
          title: titleToUse,
          videoUrl: urlToUse,
          sourceText: combinedSource || undefined,
          language: notesLang,
        }),
      });

      if (res.needsTranscript || !res.generated) {
        setTranscriptNotice(
          res.message ??
            'No captions/transcript found for this lecture. Paste your notes or transcript below to generate notes.',
        );
        return;
      }

      const newId = await createNoteDoc({
        userId: user.uid,
        ...res.generated,
      });
      await onRefresh();
      setSelectedNoteId(newId);
      setNoteViewMode('pointwise');
      showToast(
        `Generated notes & ${res.generated.flashcards.length} flashcards for "${res.generated.title}".`,
        'success',
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Assistant is taking a short break, you can still add notes manually.',
        'error',
      );
    } finally {
      setGeneratingNotes(false);
    }
  };

  const handleToggleFlashcardMastered = async (cardId: string) => {
    if (!selectedNote) return;
    const nextCards = (selectedNote.flashcards ?? []).map((fc) =>
      fc.id === cardId ? { ...fc, mastered: !fc.mastered } : fc,
    );
    await updateNoteDoc(selectedNote.id, { flashcards: nextCards });
    await onRefresh();
  };

  const handleRegenerateFlashcards = async () => {
    if (!selectedNote) return;
    setGeneratingFlashcards(true);
    try {
      const res = await apiRequest<{
        flashcards: Array<{ front: string; back: string; highlightLine: string; tag: string }>;
      }>('/api/notes/flashcards', {
        method: 'POST',
        body: JSON.stringify({
          title: selectedNote.title,
          content: selectedNote.content,
          keyPoints: selectedNote.keyPoints,
          language: selectedNote.language,
        }),
      });
      const cards = res.flashcards.map((fc, idx) => ({
        id: `fc_${Date.now()}_${idx}`,
        ...fc,
        mastered: false,
      }));
      await updateNoteDoc(selectedNote.id, { flashcards: cards });
      await onRefresh();
      showToast(`Created ${cards.length} flashcards.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate flashcards.', 'error');
    } finally {
      setGeneratingFlashcards(false);
    }
  };

  const handleSaveNoteEdits = async () => {
    if (!selectedNote) return;
    setSavingNote(true);
    try {
      await updateNoteDoc(selectedNote.id, {
        title: editTitle,
        summary: editSummary,
        content: editContent,
      });
      await onRefresh();
      setNoteViewMode('pointwise');
      showToast('Note changes saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save note.', 'error');
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (id: string) => {
    await deleteNoteDoc(id);
    await onRefresh();
    if (selectedNoteId === id) setSelectedNoteId(null);
    showToast('Note deleted.', 'info');
  };

  const formatTotalDuration = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#B5656A]/12 dark:bg-[#CA7B80]/15 flex items-center justify-center">
                <Youtube className="w-4 h-4 text-[#B5656A] dark:text-[#CA7B80]" />
              </div>
              <h2 className="text-base font-semibold">YouTube Video &amp; Playlist Scheduler</h2>
            </div>
            {inspected?.hasBothVideoAndPlaylist && (
              <div className="flex p-0.5 rounded-lg bg-[#F7F8FA] dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#374151] text-xs">
                <button
                  type="button"
                  onClick={() => void inspectYouTube('playlist')}
                  className={`px-2.5 py-1 rounded-md font-medium ${
                    inspected.kind === 'playlist' ? 'bg-white dark:bg-[#1F2937] shadow-xs' : 'text-[#6B7280]'
                  }`}
                >
                  Playlist
                </button>
                <button
                  type="button"
                  onClick={() => void inspectYouTube('video')}
                  className={`px-2.5 py-1 rounded-md font-medium ${
                    inspected.kind === 'video' ? 'bg-white dark:bg-[#1F2937] shadow-xs' : 'text-[#6B7280]'
                  }`}
                >
                  Single Video
                </button>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void inspectYouTube('auto');
            }}
            className="space-y-2.5"
          >
            <div className="flex gap-2">
              <input
                type="url"
                value={ytUrl}
                onChange={(e) => setYtUrl(e.target.value)}
                placeholder="Paste YouTube video or playlist URL"
                className="flex-1 min-w-0 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={inspecting || !ytUrl.trim()}
                className="px-4 py-2 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium whitespace-nowrap disabled:opacity-50"
              >
                {inspecting ? 'Fetching...' : 'Fetch'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="inline-flex items-center gap-1 text-[11px] text-[#6B7280]">
                  <CalendarDays className="w-3 h-3 text-[#3F7D7A]" />
                  Start Date (IST)
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="inline-flex items-center gap-1 text-[11px] text-[#6B7280]">
                  <Clock className="w-3 h-3 text-[#5B8C6A]" />
                  Daily Start Time
                </label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-2.5 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>
            </div>
          </form>

          {youtubeNotice && (
            <div className="rounded-xl border border-[#C9A227]/40 bg-[#C9A227]/10 p-3 text-xs text-[#1F2937] dark:text-[#F3F4F6] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-[#C9A227] shrink-0 mt-0.5" />
              <span>{youtubeNotice}</span>
            </div>
          )}

          {inspected && (
            <div className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-4 space-y-3">
              <div className="flex gap-3">
                {inspected.info.thumbnailUrl && (
                  <img
                    src={inspected.info.thumbnailUrl}
                    alt={effectiveVideoTitle || inspected.info.title}
                    referrerPolicy="no-referrer"
                    className="w-28 h-16 rounded-lg object-cover shrink-0 border border-[#E5E7EB]"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold line-clamp-2">
                      {effectiveVideoTitle || inspected.info.title}
                    </p>
                    {inspected.kind === 'video' && (
                      <button
                        type="button"
                        onClick={() => setManualMode((prev) => !prev)}
                        className="text-[11px] font-medium text-[#3F7D7A] hover:underline shrink-0"
                      >
                        {manualMode ? 'Done editing' : 'Edit duration'}
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-[#6B7280] mt-1 font-mono tabular-nums">
                    {inspected.info.channelTitle}
                    {inspected.kind === 'playlist' && inspected.playlist
                      ? ` · ${selectedVideoIds.size}/${inspected.playlist.videoCount} selected · ${formatTotalDuration(activeDurationMinutes)}`
                      : ` · ${activeDurationMinutes} min`}
                    {inspected.cacheHit ? ' · cached' : ''}
                  </p>
                </div>
              </div>

              {inspected.kind === 'video' && manualMode && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#E5E7EB] dark:border-[#374151]">
                  <div className="sm:col-span-2 space-y-1">
                    <label className="text-[11px] font-medium text-[#6B7280]">
                      Lecture Title
                    </label>
                    <input
                      type="text"
                      value={manualTitle}
                      onChange={(e) => setManualTitle(e.target.value)}
                      placeholder="Enter lecture title"
                      className="w-full rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-[#6B7280]">
                      Duration (min)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={manualDuration}
                      onChange={(e) =>
                        setManualDuration(Math.max(5, Math.min(1440, Number(e.target.value) || 45)))
                      }
                      className="w-full rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] px-2.5 py-1.5 text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>
              )}

              {inspected.kind === 'playlist' && inspected.playlist && (
                <div className="border-t border-[#E5E7EB] dark:border-[#374151] pt-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <ListVideo className="w-3.5 h-3.5 text-[#5B8C6A]" />
                      Select Videos
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!inspected.playlist) return;
                        setSelectedVideoIds(
                          selectedVideoIds.size === inspected.playlist.videos.length
                            ? new Set()
                            : new Set(inspected.playlist.videos.map((v) => v.videoId)),
                        );
                      }}
                      className="text-[#3F7D7A] font-medium hover:underline"
                    >
                      {selectedVideoIds.size === inspected.playlist.videos.length ? 'Unselect all' : 'Select all'}
                    </button>
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                    {inspected.playlist.videos.map((v) => {
                      const checked = selectedVideoIds.has(v.videoId);
                      return (
                        <div
                          key={v.videoId}
                          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg ${
                            checked ? 'bg-white dark:bg-[#1F2937]' : 'opacity-55'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedVideoIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(v.videoId)) next.delete(v.videoId);
                                else next.add(v.videoId);
                                return next;
                              })
                            }
                            className="flex items-center gap-2 min-w-0 flex-1 text-left"
                          >
                            {checked ? (
                              <CheckSquare className="w-3.5 h-3.5 text-[#3F7D7A] shrink-0" />
                            ) : (
                              <Square className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
                            )}
                            <span className="text-xs truncate">
                              {v.index}. {v.title}
                            </span>
                          </button>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[11px] font-mono text-[#6B7280]">{v.durationMinutes}m</span>
                            <button
                              type="button"
                              disabled={generatingNotes}
                              onClick={() => void handleGenerateNotes(v)}
                              className="p-1 rounded text-[#3F7D7A]"
                              title="Generate notes from this video"
                            >
                              <Sparkles className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5 border-t border-[#E5E7EB] dark:border-[#374151] pt-3">
                <p className="text-xs font-medium inline-flex items-center gap-1.5">
                  <PlayCircle className="w-3.5 h-3.5 text-[#3F7D7A]" />
                  Live Schedule Preview ({activeSlots.length} blocks · {user?.dailyHours ?? 3} hrs/day)
                </p>
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  {activeSlots.map((slot) => (
                    <div key={slot.id} className="flex items-center justify-between text-xs font-mono tabular-nums">
                      <span className="truncate pr-2">{slot.label}</span>
                      <span className="shrink-0 text-[#6B7280]">
                        {formatDateTimeIST(slot.start)} – {formatTimeIST(slot.end)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={scheduling || activeSlots.length === 0}
                onClick={() => void handleScheduleLecture()}
                className="w-full py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <CalendarPlus className="w-4 h-4" />
                {scheduling ? 'Scheduling...' : `Add ${activeSlots.length} Sessions to Calendar`}
              </button>
            </div>
          )}
        </section>

        {/* Generate Notes */}
        <section className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#3F7D7A]/12 flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-[#3F7D7A]" />
              </div>
              <h2 className="text-base font-semibold">Generate Notes from Transcript</h2>
            </div>

            <select
              value={notesLang}
              onChange={(e) => setNotesLang(e.target.value as NotesLang)}
              aria-label="Notes language"
              className="text-xs rounded-lg border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-2.5 py-1.5"
            >
              <option value="english">Notes: English</option>
              <option value="hinglish">Notes: Hinglish (tech terms in English)</option>
            </select>
          </div>

          <div className="space-y-3">
            {inspected?.kind === 'playlist' && inspected.playlist ? (
              <div className="space-y-1">
                <label className="text-xs font-medium text-[#6B7280]">Generate notes for:</label>
                <select
                  value={selectedPlaylistVideoUrl}
                  onChange={(e) => setSelectedPlaylistVideoUrl(e.target.value)}
                  className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
                >
                  <option value="">Entire Playlist: {inspected.playlist.title}</option>
                  {inspected.playlist.videos.map((v) => (
                    <option key={v.videoId} value={v.url}>
                      {v.index}. {v.title}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <input
                type="text"
                value={inspected ? inspected.info.title : customTopic}
                onChange={(e) => setCustomTopic(e.target.value)}
                disabled={Boolean(inspected)}
                placeholder="Topic or lecture title (or fetch YouTube video on the left)"
                className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2 text-sm disabled:opacity-75"
              />
            )}

            {transcriptNotice && (
              <div className="rounded-xl border border-[#C9A227]/40 bg-[#C9A227]/10 p-3 text-xs text-[#1F2937] dark:text-[#F3F4F6] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#C9A227] shrink-0 mt-0.5" />
                <span>{transcriptNotice}</span>
              </div>
            )}

            <textarea
              rows={4}
              value={sourceContext}
              onChange={(e) => setSourceContext(e.target.value)}
              placeholder="Paste lecture transcript or notes here (automatically fetched when YouTube captions are available)..."
              className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2 text-sm"
            />
            <button
              type="button"
              disabled={generatingNotes}
              onClick={() => void handleGenerateNotes()}
              className="w-full py-2.5 px-4 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4" />
              {generatingNotes ? 'Chunking & Summarizing...' : 'Generate Notes'}
            </button>
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <aside className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-4 space-y-3">
          <h3 className="text-sm font-semibold">Saved Notes ({notes.length})</h3>
          {notes.length === 0 ? (
            <p className="text-xs text-[#6B7280] py-6 text-center">
              No saved notes yet. Generate notes from any lecture or transcript above.
            </p>
          ) : (
            <div className="space-y-2">
              {notes.map((n) => (
                <div
                  key={n.id}
                  className={`p-3 rounded-xl border flex items-start justify-between gap-2 ${
                    selectedNote?.id === n.id
                      ? 'border-[#3F7D7A] bg-[#3F7D7A]/5'
                      : 'border-[#E5E7EB] dark:border-[#374151]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedNoteId(n.id)}
                    className="text-left flex-1 min-w-0"
                  >
                    <p className="text-sm font-medium truncate">{n.title}</p>
                    <p className="text-[11px] text-[#6B7280] mt-0.5 capitalize">
                      {n.language} · {formatDateTimeIST(n.updatedAt)}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteNote(n.id)}
                    className="p-1 text-[#6B7280] hover:text-[#B5656A]"
                    aria-label={`Delete note ${n.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </aside>

        <section className="lg:col-span-2 rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-white dark:bg-[#1F2937] p-5 space-y-5">
          {!selectedNote ? (
            <div className="py-16 text-center space-y-2">
              <FileText className="w-6 h-6 text-[#6B7280] mx-auto" />
              <p className="text-sm text-[#6B7280]">
                Select a saved note to read point-wise notes, study flashcards, or edit.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E7EB] dark:border-[#374151] pb-3.5">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold truncate">{selectedNote.title}</h3>
                  <p className="text-[11px] text-[#6B7280] capitalize mt-0.5 font-mono">
                    {selectedNote.language} · {selectedNote.keyPoints.length} key points ·{' '}
                    {selectedNote.flashcards?.length ?? 0} flashcards
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 rounded-xl bg-[#F7F8FA] dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#374151]">
                  <button
                    type="button"
                    onClick={() => setNoteViewMode('pointwise')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                      noteViewMode === 'pointwise' ? 'bg-white dark:bg-[#1F2937] text-[#3F7D7A] shadow-xs' : 'text-[#6B7280]'
                    }`}
                  >
                    <ListOrdered className="w-3.5 h-3.5" />
                    Point-Wise
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteViewMode('flashcards')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                      noteViewMode === 'flashcards' ? 'bg-white dark:bg-[#1F2937] text-[#C9A227] shadow-xs' : 'text-[#6B7280]'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Flashcards ({selectedNote.flashcards?.length ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteViewMode('edit')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                      noteViewMode === 'edit' ? 'bg-white dark:bg-[#1F2937] shadow-xs' : 'text-[#6B7280]'
                    }`}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit
                  </button>
                </div>
              </div>

              {noteViewMode === 'flashcards' && (
                <NoteFlashcardsDeck
                  noteId={selectedNote.id}
                  flashcards={selectedNote.flashcards ?? []}
                  generating={generatingFlashcards}
                  onToggleMastered={handleToggleFlashcardMastered}
                  onRegenerateFlashcards={handleRegenerateFlashcards}
                />
              )}

              {noteViewMode === 'pointwise' && (
                <div className="space-y-5">
                  <div className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-4 space-y-1.5">
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3F7D7A]">
                      <Lightbulb className="w-3.5 h-3.5" />
                      Summary
                    </p>
                    <p className="text-sm leading-relaxed">{selectedNote.summary}</p>
                  </div>

                  {selectedNote.keyPoints.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5B8C6A]">
                        <ListOrdered className="w-3.5 h-3.5" />
                        Key Points
                      </p>
                      <div className="space-y-2">
                        {selectedNote.keyPoints.map((kp, i) => {
                          const key = `kp-${i}`;
                          const done = Boolean(checkedPoints[key]);
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setCheckedPoints((prev) => ({ ...prev, [key]: !prev[key] }))}
                              className={`w-full text-left p-3 rounded-xl border flex items-start gap-3 ${
                                done
                                  ? 'border-[#5B8C6A]/50 bg-[#5B8C6A]/8'
                                  : 'border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827]'
                              }`}
                            >
                              <span className="w-6 h-6 rounded-lg text-xs font-mono font-semibold flex items-center justify-center shrink-0 bg-[#3F7D7A]/12 text-[#3F7D7A]">
                                {done ? '✓' : i + 1}
                              </span>
                              <span className={`text-sm leading-relaxed ${done ? 'line-through text-[#6B7280]' : ''}`}>
                                {kp}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {selectedNote.formulasAndDefinitions.length > 0 && (
                    <div className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-4 space-y-2">
                      <p className="inline-flex items-center gap-1.5 text-xs font-semibold">
                        <BookOpen className="w-3.5 h-3.5 text-[#3F7D7A]" />
                        Formulas &amp; Definitions
                      </p>
                      <ul className="space-y-1.5">
                        {selectedNote.formulasAndDefinitions.map((fd, i) => (
                          <li key={i} className="text-xs sm:text-sm flex items-start gap-2">
                            <span className="text-[#3F7D7A] font-bold">•</span>
                            <span>{fd}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {parsedContentSections.map((sec, sIdx) => (
                    <div
                      key={sIdx}
                      className="rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] p-4 space-y-2"
                    >
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-[#3F7D7A]">
                        {sec.heading}
                      </h4>
                      <ul className="space-y-1.5">
                        {sec.bullets.map((b, bIdx) => (
                          <li key={bIdx} className="text-sm flex items-start gap-2.5 leading-relaxed">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#3F7D7A] shrink-0 mt-2" />
                            <span>{b}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}

              {noteViewMode === 'edit' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="text-base font-semibold bg-[#F7F8FA] dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#374151] rounded-xl px-3 py-2 flex-1"
                    />
                    <button
                      type="button"
                      disabled={savingNote}
                      onClick={() => void handleSaveNoteEdits()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#3F7D7A] hover:bg-[#346865] text-white text-xs font-medium shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingNote ? 'Saving...' : 'Save Edits'}
                    </button>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-[#6B7280]">Summary</label>
                    <textarea
                      rows={2}
                      value={editSummary}
                      onChange={(e) => setEditSummary(e.target.value)}
                      className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium text-[#6B7280]">Editable Notes (Markdown)</label>
                    <textarea
                      rows={12}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#374151] bg-[#F7F8FA] dark:bg-[#111827] px-3.5 py-2.5 text-sm font-mono leading-relaxed"
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
