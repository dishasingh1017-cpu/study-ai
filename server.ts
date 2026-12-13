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
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Please verify your email address to continue.' });
      return;
    }
    req.firebaseUser = decoded;
    next();
  } catch (err) {
    console.error('[Auth] Failed verifyIdToken:', err);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }
}

// Lightweight per-user sliding-window rate limiter for AI & YouTube endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimitPerUser(maxRequests: number, windowMs = 60_000) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const uid = req.firebaseUser?.uid ?? req.ip ?? 'anon';
    const key = `${req.path}:${uid}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      if (rateBuckets.size > 5000) {
        for (const [k, v] of rateBuckets.entries()) {
          if (now >= v.resetAt) rateBuckets.delete(k);
        }
      }
      next();
      return;
    }
    if (bucket.count >= maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    bucket.count += 1;
    next();
  };
}

app.use('/api', requireCsrfHeader);

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    tz: process.env.TZ || 'Asia/Kolkata',
    aiConfigured: isNexusConfigured(),
  });
});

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

const AssistantPlanBodySchema = z.object({
  message: z.string().trim().min(1, 'Message cannot be empty.').max(4000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().max(4000),
      }),
    )
    .max(30)
    .default([]),
  language: z.enum(['english', 'hinglish', 'both']).default('both'),
  dailyHours: z.coerce.number().finite().min(0.5).max(16).default(3),
  tasks: z.array(z.any()).max(200).default([]),
  availabilityBlocks: z.array(z.any()).max(100).default([]),
  notes: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
      }),
    )
    .max(100)
    .default([]),
  prefetchedYoutube: z
    .object({
      title: z.string(),
      url: z.string(),
      totalMinutes: z.coerce.number().finite().min(1),
    })
    .nullable()
    .optional(),
});

app.post(
  '/api/assistant/plan',
  requireFirebaseAuth,
  rateLimitPerUser(20),
  async (req: AuthedRequest, res: Response) => {
    try {
      const parsedBody = AssistantPlanBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'Invalid request payload.' });
        return;
      }

      const {
        message,
        history,
        language,
        dailyHours,
        tasks,
        availabilityBlocks,
        notes,
        prefetchedYoutube,
      } = parsedBody.data;

      let youtubeContext: { title: string; url: string; totalMinutes: number } | null =
        prefetchedYoutube ?? null;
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
              if (inspected.kind === 'video') {
                discoveredVideo = inspected.info;
              }
            }
          } catch (err) {
            console.error('[AssistantPlan] YouTube inspect failed cleanly:', err);
          }
        }
      }

      const planResult = await runAssistantPlannerTurn({
        message,
        history,
        language,
        dailyHours,
        tasks: tasks as SchedulerTaskInput[],
        availabilityBlocks: availabilityBlocks as SchedulerBlockInput[],
        notes,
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
  },
);

// -------------------- YOUTUBE INSPECTION (CLOUD FUNCTION SERVICE + CACHE + SAFE FALLBACK) --------------------

const YouTubeInspectBodySchema = z.object({
  url: z.string().trim().min(1, 'Please paste a YouTube video or playlist link first.').max(500),
  mode: z.enum(['auto', 'video', 'playlist']).optional(),
  startDate: z.string().max(20).optional(),
  startTime: z.string().max(10).optional(),
  dailyHours: z.coerce.number().finite().min(0.5).max(16).default(3),
  cachedVideos: z.record(z.string(), z.any()).optional(),
});

app.post(
  '/api/youtube/inspect',
  requireFirebaseAuth,
  rateLimitPerUser(30),
  async (req: AuthedRequest, res: Response) => {
    const parsedBody = YouTubeInspectBodySchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'Invalid YouTube request.' });
      return;
    }

    const { url, mode, startDate, startTime, dailyHours, cachedVideos } = parsedBody.data;
    const cachedRecordMap = new Map<string, CachedVideoRecord>(
      Object.entries((cachedVideos ?? {}) as Record<string, CachedVideoRecord>),
    );

    try {
      const result = await inspectYouTubeTarget(url, dailyHours, {
        mode,
        startDate,
        startTime,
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
      const vid = extractYouTubeVideoId(url);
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
  },
);

// -------------------- NOTES GENERATION (CHUNKED YOUTUBE TRANSCRIPT / TEXT) --------------------

const NotesGenerateBodySchema = z.object({
  title: z.string().trim().max(300).optional(),
  videoUrl: z.string().trim().max(500).optional(),
  sourceText: z.string().trim().max(60_000).optional(),
  language: z.enum(['english', 'hinglish']).default('english'),
});

app.post(
  '/api/notes/generate',
  requireFirebaseAuth,
  rateLimitPerUser(10),
  async (req: AuthedRequest, res: Response) => {
    try {
      const parsedBody = NotesGenerateBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'Invalid notes request.' });
        return;
      }

      const { videoUrl, sourceText, language } = parsedBody.data;
      let title = parsedBody.data.title ?? '';
      if (!title && videoUrl) {
        try {
          const inspected = await inspectYouTubeTarget(videoUrl, 3);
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
        videoUrl: videoUrl || undefined,
        sourceText: sourceText || undefined,
        language,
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
          videoUrl: videoUrl || undefined,
          summary: result.summary,
          keyPoints: result.keyPoints,
          formulasAndDefinitions: result.formulasAndDefinitions,
          flashcards: result.flashcards,
          content: result.content,
          language,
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
  },
);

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

const FlashcardsBodySchema = z.object({
  title: z.string().trim().max(300).optional(),
  content: z.string().trim().max(40_000).optional(),
  keyPoints: z.array(z.string().max(1000)).max(50).optional(),
  language: z.enum(['english', 'hinglish']).default('english'),
});

app.post(
  '/api/notes/flashcards',
  requireFirebaseAuth,
  rateLimitPerUser(15),
  async (req: AuthedRequest, res: Response) => {
    try {
      const parsedBody = FlashcardsBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'Invalid flashcards request.' });
        return;
      }

      const body = parsedBody.data;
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
  },
);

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

const PracticeGenerateBodySchema = z.object({
  noteTitle: z.string().trim().min(1, 'Saved note content is required to create a practice set.').max(300),
  noteContent: z.string().trim().min(1, 'Saved note content is required to create a practice set.').max(40_000),
  language: z.enum(['english', 'hinglish']).default('english'),
});

app.post(
  '/api/practice/generate',
  requireFirebaseAuth,
  rateLimitPerUser(15),
  async (req: AuthedRequest, res: Response) => {
    try {
      const parsedBody = PracticeGenerateBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json({ error: parsedBody.error.issues[0]?.message ?? 'Invalid practice request.' });
        return;
      }

      const body = parsedBody.data;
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
  },
);

// -------------------- VITE / STATIC SERVER --------------------

async function startServer() {
  let healthInterval: ReturnType<typeof setInterval> | undefined;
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
    healthInterval = setInterval(() => {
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

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`StudyPilot running on http://localhost:${PORT} (TZ=${process.env.TZ})`);
  });

  const shutdown = (signal: string) => {
    console.log(`[Server] Received ${signal}, shutting down gracefully...`);
    if (healthInterval) clearInterval(healthInterval);
    httpServer.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

void startServer();
