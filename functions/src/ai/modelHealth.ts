import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  discoverNexusModels,
  extractJsonSubstring,
  invokeSingleModel,
  isNexusConfigured,
  setCachedAiReport,
  type AiModelsReport,
  type AiRole,
  type ModelScoreEntry,
} from './nexusClient.js';

const TEST_TIMEOUT_MS = 15_000;
const DEVANAGARI_REGEX = /[\u0900-\u097F]/;

const StructuredTaskSchema = z.object({
  type: z.enum(['assignment', 'quiz', 'course', 'lecture', 'custom']),
  title: z.string().min(2),
  deadline: z.string().min(10),
  timezone: z.string().refine((tz) => tz.toLowerCase().includes('kolkata') || tz.includes('+05:30'), {
    message: 'Expected Asia/Kolkata timezone',
  }),
});

const PracticeMcqSchema = z.object({
  mcqs: z
    .array(
      z.object({
        question: z.string().min(5),
        options: z.array(z.string().min(1)).length(4),
        correctIndex: z.number().int().min(0).max(3),
      }),
    )
    .length(3),
});

const NotesSummarySchema = z.object({
  summary: z.string().min(30),
  keyPoints: z.array(z.string().min(4)).min(3),
});

function buildLongSampleText(): string {
  const baseParagraph =
    'Distributed database systems coordinate state across multiple networked nodes using consensus algorithms such as Raft and Paxos. ' +
    'In a replicated state machine, a leader node appends client commands to a durable write-ahead log and replicates entries to followers. ' +
    'Safety guarantees ensure that once a log entry is committed by a majority quorum, no future leader can overwrite that entry. ' +
    'Two-phase commit coordinates atomic transactions across shards, while snapshot isolation and MVCC reduce read-write contention during analytical queries. ' +
    'Consistent hashing partitions keys across dynamic clusters so adding or removing a node moves only O(K/N) keys while preserving availability under partial network partitions. ';
  // ~80 words per paragraph * 25 = ~2,000 words
  return Array.from({ length: 25 }, (_, i) => `Section ${i + 1}: ${baseParagraph}`).join('\n\n');
}

function getReportFilePath(): string {
  const cwd = process.cwd();
  if (cwd.endsWith(`${path.sep}functions`) || cwd.endsWith('/functions')) {
    return path.resolve(cwd, 'model-report.json');
  }
  return path.resolve(cwd, 'functions', 'model-report.json');
}

export async function writeModelReportFile(report: AiModelsReport): Promise<string> {
  const targetPath = getReportFilePath();
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, `${JSON.stringify(report, null, 2)}\n`, 'utf-8');
  return targetPath;
}

export async function loadModelReportFromDisk(): Promise<AiModelsReport | null> {
  try {
    const raw = await fs.readFile(getReportFilePath(), 'utf-8');
    const parsed = JSON.parse(raw) as AiModelsReport;
    if (parsed && typeof parsed.overallStatus === 'string' && parsed.roleChains) {
      setCachedAiReport(parsed);
      return parsed;
    }
  } catch {
    // Missing or unreadable report on fresh boot
  }
  return null;
}

interface EvaluatedModel {
  entry: ModelScoreEntry;
  chatIntentScore: number;
  notesScore: number;
  practiceScore: number;
}

async function evaluateModel(modelId: string): Promise<EvaluatedModel> {
  const latencies: number[] = [];
  let basicReplyOk = false;
  let hinglishOk = false;
  let jsonSuccessCount = 0;
  let supportsTools = false;
  let practiceOk = false;
  let longNotesOk = false;

  // Test a: Basic reply (tiny prompt, 15s timeout)
  try {
    const res = await invokeSingleModel({
      modelId,
      system: 'Reply concisely.',
      messages: [{ role: 'user', content: 'Say "Ready" in two words.' }],
      temperature: 0.1,
      timeoutMs: TEST_TIMEOUT_MS,
    });
    latencies.push(res.latencyMs);
    basicReplyOk = res.text.trim().length > 0;
  } catch {
    basicReplyOk = false;
  }

  // Test b: Hinglish (Roman script, zero Devanagari)
  if (basicReplyOk) {
    try {
      const res = await invokeSingleModel({
        modelId,
        system:
          'You are StudyPilot, an Indian student planner. Reply ONLY in friendly Roman Hinglish (Latin letters only, never Devanagari script).',
        messages: [{ role: 'user', content: 'Kal shaam 5 baje ML quiz hai' }],
        temperature: 0.2,
        timeoutMs: TEST_TIMEOUT_MS,
      });
      latencies.push(res.latencyMs);
      const trimmed = res.text.trim();
      hinglishOk = trimmed.length > 0 && !DEVANAGARI_REGEX.test(trimmed);
    } catch {
      hinglishOk = false;
    }
  }

  // Test c: Structured JSON extraction (3 trials, Zod validated)
  if (basicReplyOk) {
    for (let trial = 0; trial < 3; trial += 1) {
      try {
        const res = await invokeSingleModel({
          modelId,
          system: 'Extract task JSON accurately. Always use timezone "Asia/Kolkata".',
          messages: [
            {
              role: 'user',
              content:
                'Extract task from: "Kal shaam 5 baje ML quiz hai" (assume tomorrow is 2026-12-03). Return JSON {"type":"quiz","title":"...","deadline":"2026-12-03T17:00:00+05:30","timezone":"Asia/Kolkata"}',
            },
          ],
          jsonSchemaDescription:
            '{"type":"assignment"|"quiz"|"course"|"lecture"|"custom","title":string,"deadline":ISO8601 string with +05:30,"timezone":"Asia/Kolkata"}',
          temperature: 0.1,
          timeoutMs: TEST_TIMEOUT_MS,
        });
        latencies.push(res.latencyMs);
        const rawJson = extractJsonSubstring(res.text);
        StructuredTaskSchema.parse(JSON.parse(rawJson));
        jsonSuccessCount += 1;
      } catch {
        // Trial failed
      }
    }
  }

  const jsonSuccessRate = Math.round((jsonSuccessCount / 3) * 100);

  // Test d: Tool calling probe
  if (basicReplyOk) {
    try {
      const res = await invokeSingleModel({
        modelId,
        system: 'When asked to schedule a task, invoke the create_task tool.',
        messages: [{ role: 'user', content: 'Add quiz OS Unit 2 tomorrow 6 PM IST.' }],
        tools: [
          {
            name: 'create_task',
            description: 'Creates a study task with deadline in Asia/Kolkata.',
            parameters: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['assignment', 'quiz', 'course', 'lecture', 'custom'] },
                title: { type: 'string' },
                deadline: { type: 'string' },
              },
              required: ['type', 'title', 'deadline'],
            },
          },
        ],
        useTools: true,
        temperature: 0.1,
        timeoutMs: TEST_TIMEOUT_MS,
      });
      latencies.push(res.latencyMs);
      supportsTools = res.toolCalls.some((tc) => tc.name === 'create_task');
    } catch {
      supportsTools = false;
    }
  }

  // Test e: Practice-set JSON (3 MCQs)
  if (basicReplyOk && jsonSuccessRate >= 67) {
    try {
      const res = await invokeSingleModel({
        modelId,
        system: 'Generate 3 concise MCQs strictly matching the JSON schema.',
        messages: [
          {
            role: 'user',
            content:
              'Paragraph: B+ Trees store all data pointers in leaf nodes linked sequentially, enabling fast range queries and balanced O(log n) lookups. Return 3 MCQs.',
          },
        ],
        jsonSchemaDescription:
          '{"mcqs":[{"question":string,"options":[string,string,string,string],"correctIndex":0|1|2|3}]} (exactly 3 items)',
        temperature: 0.2,
        timeoutMs: TEST_TIMEOUT_MS,
      });
      latencies.push(res.latencyMs);
      const rawJson = extractJsonSubstring(res.text);
      PracticeMcqSchema.parse(JSON.parse(rawJson));
      practiceOk = true;
    } catch {
      practiceOk = false;
    }
  }

  // Test f: Notes quality and ~2,000-word long input
  if (basicReplyOk) {
    try {
      const longText = buildLongSampleText();
      const res = await invokeSingleModel({
        modelId,
        system: 'Summarize the study text into concise summary and bullet keyPoints JSON without truncation.',
        messages: [{ role: 'user', content: longText }],
        jsonSchemaDescription: '{"summary":string,"keyPoints":[string,string,string,...]}',
        temperature: 0.2,
        timeoutMs: TEST_TIMEOUT_MS,
      });
      latencies.push(res.latencyMs);
      const rawJson = extractJsonSubstring(res.text);
      NotesSummarySchema.parse(JSON.parse(rawJson));
      longNotesOk = true;
    } catch {
      longNotesOk = false;
    }
  }

  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length)
      : 15_000;

  // Reject any model failing basic reply or having JSON success rate below 80%
  const passed = basicReplyOk && jsonSuccessRate >= 80;

  // Compute general + role-specific scores (0-100)
  const latencyBonus = Math.max(0, 25 - Math.round(avgLatencyMs / 400));
  const generalScore = passed
    ? Math.min(
        100,
        Math.round(
          (jsonSuccessRate * 0.4) +
            (hinglishOk ? 15 : 0) +
            (supportsTools ? 12 : 0) +
            (practiceOk ? 10 : 0) +
            (longNotesOk ? 13 : 0) +
            Math.min(10, latencyBonus * 0.4),
        ),
      )
    : 0;

  const chatIntentScore = passed
    ? Math.round(
        jsonSuccessRate * 0.45 +
          (hinglishOk ? 20 : 0) +
          (supportsTools ? 15 : 0) +
          latencyBonus * 0.8,
      )
    : 0;

  const notesScore =
    passed && longNotesOk
      ? Math.round((longNotesOk ? 50 : 0) + jsonSuccessRate * 0.3 + (hinglishOk ? 15 : 0) + latencyBonus * 0.2)
      : passed
        ? Math.round(jsonSuccessRate * 0.3 + latencyBonus * 0.2)
        : 0;

  const practiceScore =
    passed && practiceOk
      ? Math.round((practiceOk ? 50 : 0) + jsonSuccessRate * 0.4 + latencyBonus * 0.4)
      : 0;

  return {
    entry: {
      modelId,
      score: generalScore,
      supportsTools,
      basicReplyOk,
      hinglishOk,
      jsonSuccessRate,
      practiceOk,
      longNotesOk,
      avgLatencyMs,
      passed,
    },
    chatIntentScore,
    notesScore,
    practiceScore,
  };
}

/**
 * Discovers chat models via Nexus AI GET /models (or NEXUS_MODELS fallback),
 * evaluates all 7 health benchmarks, builds per-role fallback chains,
 * updates the in-memory nexusClient cache and functions/model-report.json,
 * and optionally persists to Firestore if an Admin Firestore instance is passed.
 */
export async function runNexusModelHealthCheck(options?: {
  saveToFirestore?: (report: AiModelsReport) => Promise<void>;
  writeFile?: boolean;
}): Promise<AiModelsReport> {
  const nowIso = new Date().toISOString();

  if (!isNexusConfigured()) {
    const emptyReport: AiModelsReport = {
      overallStatus: 'Unavailable',
      activeModel: '',
      roleChains: { chat_intent: [], notes: [], practice: [] },
      models: {},
      lastChecked: nowIso,
      discoverySource: 'none',
      discoveryMessage:
        'NEXUS_API_BASE_URL or NEXUS_API_KEY is missing in .env. Manual tasks and calendar still work.',
      authError: false,
    };
    setCachedAiReport(emptyReport);
    if (options?.writeFile !== false) {
      await writeModelReportFile(emptyReport).catch(() => undefined);
    }
    if (options?.saveToFirestore) {
      await options.saveToFirestore(emptyReport).catch(() => undefined);
    }
    return emptyReport;
  }

  const discovery = await discoverNexusModels(12_000);
  const CONCURRENCY = 3;
  const evaluated: EvaluatedModel[] = new Array(discovery.models.length);
  let nextIdx = 0;

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, discovery.models.length) }, async () => {
      while (nextIdx < discovery.models.length) {
        const idx = nextIdx;
        nextIdx += 1;
        evaluated[idx] = await evaluateModel(discovery.models[idx]);
      }
    }),
  );

  const modelsRecord: Record<string, ModelScoreEntry> = {};
  for (const item of evaluated) {
    modelsRecord[item.entry.modelId] = item.entry;
  }

  const passing = evaluated.filter((e) => e.entry.passed);

  const chatIntentChain = [...passing]
    .sort((a, b) => b.chatIntentScore - a.chatIntentScore)
    .map((e) => e.entry.modelId);

  const notesChain = [...passing]
    .filter((e) => e.entry.longNotesOk || passing.length > 0)
    .sort((a, b) => b.notesScore - a.notesScore)
    .map((e) => e.entry.modelId);

  const practiceChain = [...passing]
    .filter((e) => e.entry.practiceOk || passing.length > 0)
    .sort((a, b) => b.practiceScore - a.practiceScore)
    .map((e) => e.entry.modelId);

  const roleChains: Record<AiRole, string[]> = {
    chat_intent: chatIntentChain,
    notes: notesChain,
    practice: practiceChain,
  };

  const activeModel = chatIntentChain[0] ?? notesChain[0] ?? practiceChain[0] ?? '';
  const activeLatency = activeModel ? modelsRecord[activeModel]?.avgLatencyMs ?? 0 : 0;

  let overallStatus: AiModelsReport['overallStatus'] = 'Unavailable';
  if (activeModel) {
    overallStatus = activeLatency > 6000 ? 'Slow' : 'Healthy';
  }

  const report: AiModelsReport = {
    overallStatus,
    activeModel,
    roleChains,
    models: modelsRecord,
    lastChecked: nowIso,
    discoverySource: discovery.source,
    discoveryMessage: discovery.message,
    authError: discovery.authError,
  };

  setCachedAiReport(report);

  if (options?.writeFile !== false) {
    await writeModelReportFile(report).catch((err) => {
      console.error('[ModelHealth] Failed to write model-report.json:', err);
    });
  }

  if (options?.saveToFirestore) {
    await options.saveToFirestore(report).catch((err) => {
      console.error('[ModelHealth] Failed to persist config/aiModels to Firestore:', err);
    });
  }

  return report;
}

export function formatModelReportTable(report: AiModelsReport): string {
  const lines: string[] = [];
  lines.push('');
  lines.push('=== StudyPilot Nexus AI Model Health Report ===');
  lines.push(`Checked (UTC): ${report.lastChecked}`);
  lines.push(`Discovery    : ${report.discoverySource}`);
  lines.push(`Status       : ${report.overallStatus}`);
  lines.push(`Active Model : ${report.activeModel || '(none)'}`);
  if (report.discoveryMessage) {
    lines.push(`Note         : ${report.discoveryMessage}`);
  }
  lines.push('');

  const entries = Object.values(report.models);
  if (entries.length === 0) {
    lines.push(
      report.discoveryMessage ??
        'No models evaluated. Configure NEXUS_API_BASE_URL and NEXUS_API_KEY in .env.',
    );
  } else {
    lines.push(
      'Model'.padEnd(26) +
        'Pass'.padEnd(6) +
        'Score'.padEnd(7) +
        'Basic'.padEnd(7) +
        'JSON%'.padEnd(7) +
        'Tools'.padEnd(7) +
        'Hinglish'.padEnd(10) +
        'MCQ'.padEnd(6) +
        'Notes'.padEnd(7) +
        'Latency',
    );
    lines.push('-'.repeat(96));
    for (const m of entries) {
      lines.push(
        m.modelId.slice(0, 24).padEnd(26) +
          (m.passed ? 'YES' : 'NO').padEnd(6) +
          String(m.score).padEnd(7) +
          (m.basicReplyOk ? 'PASS' : 'FAIL').padEnd(7) +
          `${m.jsonSuccessRate}%`.padEnd(7) +
          (m.supportsTools ? 'YES' : 'NO').padEnd(7) +
          (m.hinglishOk ? 'PASS' : 'FAIL').padEnd(10) +
          (m.practiceOk ? 'PASS' : 'FAIL').padEnd(6) +
          (m.longNotesOk ? 'PASS' : 'FAIL').padEnd(7) +
          `${m.avgLatencyMs}ms`,
      );
    }
  }

  lines.push('');
  lines.push('Role Fallback Chains:');
  lines.push(`  chat_intent : ${report.roleChains.chat_intent.join(' -> ') || '(none)'}`);
  lines.push(`  notes       : ${report.roleChains.notes.join(' -> ') || '(none)'}`);
  lines.push(`  practice    : ${report.roleChains.practice.join(' -> ') || '(none)'}`);
  lines.push('');
  return lines.join('\n');
}
