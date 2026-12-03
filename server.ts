import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';
import {
  AiUnavailableError,
  callAI,
  discoverNexusModels,
  getCachedAiReport,
  getEffectiveNexusModelsEnv,
  isNexusConfigured,
  normalizeNexusBaseUrl,
} from './functions/src/ai/nexusClient.js';
import {
  formatModelReportTable,
  loadModelReportFromDisk,
  runNexusModelHealthCheck,
} from './functions/src/ai/modelHealth.js';
import {
  runAssistantPlannerTurn,
  type SchedulerBlockInput,
  type SchedulerTaskInput,
} from './functions/src/scheduler/deterministicScheduler.js';
import { generateChunkedStudyNotes } from './functions/src/youtube/transcriptService.js';
import {
  extractYouTubeVideoId,
  inspectYouTubeTarget,
  probeYouTubeApiTiny,
  type CachedVideoRecord,
  type YouTubeVideoInfo,
} from './functions/src/youtube/metadataService.js';

process.env.TZ = 'Asia/Kolkata';

const PORT = 3000;
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Initialize Firebase Admin Auth only with projectId (zero IAM required on Starter Tier)
const firebaseConfigRaw = fs.readFileSync(
  path.resolve(process.cwd(), 'firebase-applet-config.json'),
  'utf-8',
);
const firebaseConfig = JSON.parse(firebaseConfigRaw) as { projectId: string };
const adminApp =
  getApps()[0] ?? initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

interface AuthedRequest extends Request {
  firebaseUser?: DecodedIdToken;
}

// Lightweight CSRF guard for mutating API requests
function requireCsrfHeader(req: Request, res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const hasBearer = req.headers.authorization?.startsWith('Bearer ');
    const hasCustomHeader = req.headers['x-requested-with'] === 'StudyPilot';
    if (!hasBearer && !hasCustomHeader) {
      res.status(403).json({ error: 'Missing required request verification header.' });
      return;
    }
  }
  next();
}

async function requireFirebaseAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    next();
  } catch (err) {
    console.error('[Auth] Failed verifyIdToken:', err);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }
}

app.use('/api', requireCsrfHeader);

// -------------------- DEV-ONLY SETUP DIAGNOSTICS (HIDDEN IN PRODUCTION) --------------------

if (process.env.NODE_ENV !== 'production') {
  app.get('/api/setup/status', async (req: Request, res: Response) => {
    const rawNexusModels = (process.env.NEXUS_MODELS ?? '').trim();
    const effectiveEnvModels = getEffectiveNexusModelsEnv(rawNexusModels);

    const env = {
      NEXUS_API_BASE_URL: normalizeNexusBaseUrl(process.env.NEXUS_API_BASE_URL ?? '') ? 'set' : 'missing',
      NEXUS_API_KEY: process.env.NEXUS_API_KEY?.trim() ? 'set' : 'missing',
      YOUTUBE_API_KEY: process.env.YOUTUBE_API_KEY?.trim() ? 'set' : 'missing',
      YOUTUBE_API_KEY_BACKUP: process.env.YOUTUBE_API_KEY_BACKUP?.trim() ? 'set' : 'missing',
      NEXUS_MODELS:
        effectiveEnvModels.length > 0
          ? 'set'
          : rawNexusModels.toLowerCase() === 'auto'
            ? 'ignored (auto)'
            : 'missing',
      TZ: process.env.TZ || 'Asia/Kolkata',
    };

    if (req.query.refresh === '1' && isNexusConfigured()) {
      await runNexusModelHealthCheck({ writeFile: true });
    }

    const [discovery, youtube] = await Promise.all([
      discoverNexusModels(8_000),
      probeYouTubeApiTiny(),
    ]);

    const cachedReport = getCachedAiReport();
    const workingModelsCount = cachedReport
      ? Object.values(cachedReport.models).filter((m) => m.passed).length
      : 0;

    res.json({
      env,
      nexus: {
        reachable: discovery.reachable,
        authError: discovery.authError,
        discoverySource: discovery.source,
        discoveredCount: discovery.models.length,
        workingModelsCount,
        overallStatus: cachedReport?.overallStatus ?? 'Unavailable',
        activeModel: cachedReport?.activeModel ?? '',
        roleChains: cachedReport?.roleChains ?? { chat_intent: [], notes: [], practice: [] },
        reportTable: cachedReport ? formatModelReportTable(cachedReport) : '',
        message: discovery.message,
      },
      youtube,
    });
  });
}

// -------------------- AI STATUS (READ-ONLY) --------------------

app.get('/api/ai/status', requireFirebaseAuth, (_req: AuthedRequest, res: Response) => {
  const report = getCachedAiReport();
  if (!report) {
    res.json({
      status: {
        overallStatus: 'Unavailable',
        activeModel: '',
        lastChecked: new Date().toISOString(),
        roleChains: { chat_intent: [], notes: [], practice: [] },
      },
    });
    return;
  }
  res.json({
    status: {
      overallStatus: report.overallStatus,
      activeModel: report.activeModel,
      lastChecked: report.lastChecked,
      roleChains: report.roleChains,
    },
  });
});

// -------------------- AI ASSISTANT PLANNER (INTENT + DETERMINISTIC SCHEDULER) --------------------

app.post('/api/assistant/plan', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body as {
      message?: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      language?: 'english' | 'hinglish' | 'both';
      dailyHours?: number;
      tasks?: SchedulerTaskInput[];
      availabilityBlocks?: SchedulerBlockInput[];
      notes?: Array<{ id: string; title: string }>;
      prefetchedYoutube?: { title: string; url: string; totalMinutes: number } | null;
    };

    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }

    const dailyHours = Math.max(0.5, Math.min(16, Number(body.dailyHours ?? 3)));
    let youtubeContext: { title: string; url: string; totalMinutes: number } | null =
      body.prefetchedYoutube ?? null;
    let discoveredVideo: YouTubeVideoInfo | null = null;

    if (!youtubeContext) {
      const ytMatch = message.match(/https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\/\S+/i);
      if (ytMatch?.[0]) {
        try {
          const cleanUrl = ytMatch[0].replace(/[),.!?]+$/, '');
          const inspected = await inspectYouTubeTarget(cleanUrl, dailyHours);
          if (!inspected.manualEntryRequired) {
            youtubeContext = {
              title: inspected.info.title,
              url: inspected.info.url,
              totalMinutes: inspected.info.durationMinutes,
            };
            discoveredVideo = inspected.info;
          }
        } catch (err) {
          console.error('[AssistantPlan] YouTube inspect failed cleanly:', err);
        }
      }
    }

    const planResult = await runAssistantPlannerTurn({
      message,
      history: Array.isArray(body.history) ? body.history : [],
      language: body.language ?? 'both',
      dailyHours,
      tasks: Array.isArray(body.tasks) ? body.tasks : [],
      availabilityBlocks: Array.isArray(body.availabilityBlocks) ? body.availabilityBlocks : [],
      notes: Array.isArray(body.notes) ? body.notes : [],
      youtubeContext,
    });

    res.json({
      unavailable: false,
      replyText: planResult.replyText,
      modelUsed: planResult.modelUsed,
      proposedPlan: planResult.proposedPlan,
      discoveredVideo,
    });
  } catch (err) {
    if (err instanceof AiUnavailableError) {
      res.json({
        unavailable: true,
        replyText: 'Assistant is taking a short break, you can still add tasks manually.',
      });
      return;
    }
    console.error('[AssistantPlan] Server error:', err);
    res.json({
      unavailable: true,
      replyText: 'Assistant is taking a short break, you can still add tasks manually.',
    });
  }
});

// -------------------- YOUTUBE INSPECTION (CLOUD FUNCTION SERVICE + CACHE + SAFE FALLBACK) --------------------

app.post('/api/youtube/inspect', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
  const body = req.body as {
    url?: string;
    mode?: 'auto' | 'video' | 'playlist';
    startDate?: string;
    startTime?: string;
    dailyHours?: number;
    cachedVideos?: Record<string, CachedVideoRecord>;
  };

  if (!body.url?.trim()) {
    res.status(400).json({ error: 'Please paste a YouTube video or playlist link first.' });
    return;
  }

  const dailyHours = Math.max(0.5, Math.min(16, Number(body.dailyHours ?? 3)));
  const cachedRecordMap = new Map<string, CachedVideoRecord>(
    Object.entries(body.cachedVideos ?? {}),
  );

  try {
    const result = await inspectYouTubeTarget(body.url, dailyHours, {
      mode: body.mode,
      startDate: body.startDate,
      startTime: body.startTime,
      cache: {
        async getVideo(videoId) {
          return cachedRecordMap.get(videoId) ?? null;
        },
        async getVideosBatch(videoIds) {
          const map = new Map<string, CachedVideoRecord>();
          for (const id of videoIds) {
            const hit = cachedRecordMap.get(id);
            if (hit) map.set(id, hit);
          }
          return map;
        },
      },
    });
    res.json(result);
  } catch (err) {
    console.error('[YouTubeInspect] Handled failure:', err);
    const vid = extractYouTubeVideoId(body.url);
    if (!vid) {
      res.status(400).json({ error: 'Please enter a valid YouTube link (youtube.com or youtu.be).' });
      return;
    }
    res.json({
      kind: 'video',
      hasBothVideoAndPlaylist: false,
      cacheHit: false,
      manualEntryRequired: true,
      friendlyMessage:
        "YouTube couldn't auto-fetch this lecture's duration right now. Enter the title and duration below to schedule it manually.",
      info: {
        videoId: vid,
        url: `https://www.youtube.com/watch?v=${vid}`,
        title: `YouTube Lecture (${vid})`,
        channelTitle: 'YouTube',
        durationMinutes: 45,
        thumbnailUrl: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        source: 'manual',
      },
      suggestedSlots: [],
    });
  }
});

// -------------------- NOTES GENERATION (CHUNKED YOUTUBE TRANSCRIPT / TEXT) --------------------

app.post('/api/notes/generate', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body as {
      title?: string;
      videoUrl?: string;
      sourceText?: string;
      language?: 'english' | 'hinglish';
    };

    let title = body.title?.trim() ?? '';
    if (!title && body.videoUrl) {
      try {
        const inspected = await inspectYouTubeTarget(body.videoUrl, 3);
        title = inspected.info.title;
      } catch {
        title = 'YouTube Lecture Notes';
      }
    }
    if (!title) {
      res.status(400).json({ error: 'Please provide a lecture title or YouTube URL.' });
      return;
    }

    const result = await generateChunkedStudyNotes({
      title,
      videoUrl: body.videoUrl?.trim() || undefined,
      sourceText: body.sourceText?.trim() || undefined,
      language: body.language === 'hinglish' ? 'hinglish' : 'english',
    });

    if (result.needsTranscript) {
      res.json({
        needsTranscript: true,
        message: result.message,
      });
      return;
    }

    res.json({
      needsTranscript: false,
      generated: {
        title,
        videoUrl: body.videoUrl?.trim() || undefined,
        summary: result.summary,
        keyPoints: result.keyPoints,
        formulasAndDefinitions: result.formulasAndDefinitions,
        flashcards: result.flashcards,
        content: result.content,
        language: body.language === 'hinglish' ? 'hinglish' : 'english',
        usedTranscript: result.usedTranscript,
      },
    });
  } catch (err) {
    if (err instanceof AiUnavailableError) {
      res.status(503).json({
        error: 'Assistant is taking a short break, you can still add notes or tasks manually.',
      });
      return;
    }
    console.error('[NotesGenerate] Server error:', err);
    res.status(503).json({
      error: 'Assistant is taking a short break, you can still add notes or tasks manually.',
    });
  }
});

// -------------------- FLASHCARDS GENERATION --------------------

const FlashcardsListSchema = z.object({
  flashcards: z
    .array(
      z.object({
        front: z.string().min(4),
        back: z.string().min(4),
        highlightLine: z.string().min(4),
        tag: z.string().default('Key Concept'),
      }),
    )
    .min(3),
});

app.post('/api/notes/flashcards', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body as {
      title?: string;
      content?: string;
      keyPoints?: string[];
      language?: 'english' | 'hinglish';
    };

    const noteBody = `${body.title ?? ''}\n\n${(body.keyPoints ?? []).join('\n')}\n\n${body.content ?? ''}`.trim();
    if (!noteBody) {
      res.status(400).json({ error: 'Note content is required to generate flashcards.' });
      return;
    }

    const langRule =
      body.language === 'hinglish'
        ? 'Write in simple Roman Hinglish (no Devanagari), keeping technical terms in English.'
        : 'Write in clear English.';

    const aiRes = await callAI<z.infer<typeof FlashcardsListSchema>>({
      role: 'notes',
      system: `Extract 6 high-yield study flashcards from these notes. ${langRule}`,
      messages: [{ role: 'user', content: noteBody.slice(0, 8000) }],
      jsonSchema:
        '{"flashcards":[{"front":string,"back":string,"highlightLine":string,"tag":string}]}',
      zodSchema: FlashcardsListSchema,
      temperature: 0.25,
    });

    res.json({ flashcards: aiRes.parsedJson?.flashcards ?? [] });
  } catch (err) {
    if (err instanceof AiUnavailableError) {
      res.status(503).json({
        error: 'Assistant is taking a short break, you can still add tasks manually.',
      });
      return;
    }
    console.error('[FlashcardsGenerate] Server error:', err);
    res.status(503).json({
      error: 'Assistant is taking a short break, you can still add tasks manually.',
    });
  }
});

// -------------------- PRACTICE SET GENERATION --------------------

const PracticeQuestionsSchema = z.object({
  mcqs: z
    .array(
      z.object({
        question: z.string().min(5),
        options: z.array(z.string().min(1)).length(4),
        correctIndex: z.number().int().min(0).max(3),
        explanation: z.string().min(4),
      }),
    )
    .min(3)
    .max(6),
  shortQuestions: z
    .array(
      z.object({
        question: z.string().min(5),
        sampleAnswer: z.string().min(8),
        keyPoints: z.array(z.string().min(2)).min(2),
      }),
    )
    .min(1)
    .max(3),
});

app.post('/api/practice/generate', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body as {
      noteTitle?: string;
      noteContent?: string;
      language?: 'english' | 'hinglish';
    };

    if (!body.noteTitle || !body.noteContent) {
      res.status(400).json({ error: 'Saved note content is required to create a practice set.' });
      return;
    }

    const langRule =
      body.language === 'hinglish'
        ? 'Write questions and explanations in friendly Roman Hinglish (no Devanagari), keeping technical terms in English.'
        : 'Write in clear English.';

    const aiRes = await callAI<z.infer<typeof PracticeQuestionsSchema>>({
      role: 'practice',
      system: `Generate 4 MCQs (with 4 options each) and 2 short-answer questions based strictly on the provided student note. ${langRule}`,
      messages: [
        {
          role: 'user',
          content: `Title: ${body.noteTitle}\n\n${body.noteContent.slice(0, 7000)}`,
        },
      ],
      jsonSchema:
        '{"mcqs":[{"question":string,"options":[string,string,string,string],"correctIndex":0|1|2|3,"explanation":string}],"shortQuestions":[{"question":string,"sampleAnswer":string,"keyPoints":[string,string,...]}]}',
      zodSchema: PracticeQuestionsSchema,
      temperature: 0.25,
    });

    const parsed = aiRes.parsedJson;
    if (!parsed) {
      throw new AiUnavailableError();
    }

    const questions = [
      ...parsed.mcqs.map((q, i) => ({
        id: `mcq_${Date.now()}_${i}`,
        kind: 'mcq' as const,
        question: q.question,
        options: q.options,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
      })),
      ...parsed.shortQuestions.map((q, i) => ({
        id: `short_${Date.now()}_${i}`,
        kind: 'short' as const,
        question: q.question,
        sampleAnswer: q.sampleAnswer,
        keyPoints: q.keyPoints,
      })),
    ];

    res.json({ questions });
  } catch (err) {
    if (err instanceof AiUnavailableError) {
      res.status(503).json({
        error: 'Assistant is taking a short break, you can still add tasks manually.',
      });
      return;
    }
    console.error('[PracticeGenerate] Server error:', err);
    res.status(503).json({
      error: 'Assistant is taking a short break, you can still add tasks manually.',
    });
  }
});

// -------------------- VITE / STATIC SERVER --------------------

async function startServer() {
  const existingDiskReport = await loadModelReportFromDisk();
  if (isNexusConfigured()) {
    const staleMs = 6 * 60 * 60 * 1000;
    const isStale =
      !existingDiskReport ||
      Object.keys(existingDiskReport.models).length === 0 ||
      Date.now() - new Date(existingDiskReport.lastChecked).getTime() > staleMs;
    if (isStale) {
      void runNexusModelHealthCheck({ writeFile: true });
    }
    // Periodic 6-hour Nexus health refresh in background
    setInterval(() => {
      if (isNexusConfigured()) {
        void runNexusModelHealthCheck({ writeFile: true });
      }
    }, staleMs);
  }

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StudyPilot running on http://localhost:${PORT} (TZ=${process.env.TZ})`);
  });
}

void startServer();
