import { z } from 'zod';
import { callAI } from '../ai/nexusClient.js';

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'music.youtube.com',
]);

export function extractValidatedVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!ALLOWED_YT_HOSTS.has(parsed.hostname.toLowerCase())) return null;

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

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractBracketedJsonArray(html: string, keyMarker: string): string | null {
  const keyIdx = html.indexOf(keyMarker);
  if (keyIdx === -1) return null;
  const start = html.indexOf('[', keyIdx + keyMarker.length - 1);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return html.slice(start, i + 1);
      }
    }
  }
  return null;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8_000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches YouTube captions/transcript server-side without relying on AI to read URLs.
 * Returns null if no captions track exists so UI can prompt the student to paste notes/transcript.
 */
export async function fetchYouTubeTranscript(videoUrl: string): Promise<{
  videoId: string | null;
  transcript: string | null;
}> {
  const videoId = extractValidatedVideoId(videoUrl);
  if (!videoId) {
    return { videoId: null, transcript: null };
  }

  try {
    const watchResp = await fetchWithTimeout(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StudyPilot/1.0)',
        'Accept-Language': 'en-IN,en-US,en;q=0.9,hi;q=0.8',
      },
    });
    if (!watchResp.ok) {
      return { videoId, transcript: null };
    }
    const html = await watchResp.text();

    const captionJson = extractBracketedJsonArray(html, '"captionTracks":');
    if (!captionJson) {
      return { videoId, transcript: null };
    }

    const tracks = JSON.parse(captionJson) as Array<{
      baseUrl?: string;
      languageCode?: string;
      kind?: string;
    }>;
    if (!Array.isArray(tracks) || tracks.length === 0) {
      return { videoId, transcript: null };
    }

    const preferred =
      tracks.find((t) => t.languageCode === 'en-IN') ??
      tracks.find((t) => t.languageCode?.startsWith('en')) ??
      tracks.find((t) => t.languageCode?.startsWith('hi')) ??
      tracks[0];

    if (!preferred?.baseUrl) {
      return { videoId, transcript: null };
    }

    // Validate caption URL is strictly YouTube timedtext host
    const captionUrl = new URL(preferred.baseUrl);
    if (!captionUrl.hostname.endsWith('.youtube.com') && captionUrl.hostname !== 'www.youtube.com') {
      return { videoId, transcript: null };
    }

    const capResp = await fetchWithTimeout(captionUrl.toString());
    if (!capResp.ok) {
      return { videoId, transcript: null };
    }
    const xml = await capResp.text();

    const segments: string[] = [];
    for (const m of xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)) {
      const cleaned = decodeHtmlEntities(m[1] ?? '');
      if (cleaned) segments.push(cleaned);
    }

    const fullText = segments.join(' ').trim();
    return {
      videoId,
      transcript: fullText.length > 40 ? fullText : null,
    };
  } catch {
    return { videoId, transcript: null };
  }
}

export function splitTextIntoChunks(text: string, maxChars = 4200): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < clean.length) {
    let end = Math.min(clean.length, cursor + maxChars);
    if (end < clean.length) {
      const lastPeriod = clean.lastIndexOf('.', end);
      if (lastPeriod > cursor + maxChars * 0.5) {
        end = lastPeriod + 1;
      }
    }
    chunks.push(clean.slice(cursor, end).trim());
    cursor = end;
  }
  return chunks.filter(Boolean);
}

const ChunkSummarySchema = z.object({
  sectionTitle: z.string().min(1),
  bullets: z.array(z.string().min(3)).min(2),
  formulasOrTerms: z.array(z.string()).default([]),
});

const FinalNotesSchema = z.object({
  summary: z.string().min(20),
  keyPoints: z.array(z.string().min(4)).min(3),
  formulasAndDefinitions: z.array(z.string()).default([]),
  content: z.string().min(30),
  flashcards: z
    .array(
      z.object({
        front: z.string().min(4),
        back: z.string().min(4),
        highlightLine: z.string().min(4),
        tag: z.string().default('Concept'),
      }),
    )
    .default([]),
});

export type GeneratedNotesBundle = z.infer<typeof FinalNotesSchema> & {
  modelUsed: string;
  usedTranscript: boolean;
};

/**
 * Generates final structured notes from either YouTube transcript or pasted student sourceText.
 * Splits long transcripts into chunks, summarizes each chunk via Nexus AI ('notes' role),
 * and merges chunk summaries into cohesive notes + flashcards.
 */
export async function generateChunkedStudyNotes(params: {
  title: string;
  videoUrl?: string;
  sourceText?: string;
  language: 'english' | 'hinglish';
}): Promise<
  | { needsTranscript: true; message: string }
  | ({ needsTranscript: false } & GeneratedNotesBundle)
> {
  let effectiveText = (params.sourceText ?? '').trim();
  let usedTranscript = false;

  if (!effectiveText && params.videoUrl) {
    const fetched = await fetchYouTubeTranscript(params.videoUrl);
    if (fetched.transcript) {
      effectiveText = fetched.transcript;
      usedTranscript = true;
    } else {
      return {
        needsTranscript: true,
        message:
          'No captions/transcript were found for this video. Please paste your lecture notes or transcript below to generate notes.',
      };
    }
  }

  if (!effectiveText) {
    return {
      needsTranscript: true,
      message: 'Please paste lecture notes, syllabus topics, or a transcript to generate study notes.',
    };
  }

  const langInstruction =
    params.language === 'hinglish'
      ? 'Write explanations in clear, simple Roman Hinglish (no Devanagari), keeping ALL technical terms, formulas, and keywords in English.'
      : 'Write in crisp, student-friendly academic English.';

  const chunks = splitTextIntoChunks(effectiveText, 4200).slice(0, 8);
  const chunkSummaries: Array<z.infer<typeof ChunkSummarySchema>> = [];
  let lastModelUsed = '';

  if (chunks.length > 1) {
    const CONCURRENCY = 3;
    const orderedResults: Array<z.infer<typeof ChunkSummarySchema> | undefined> = new Array(
      chunks.length,
    );
    let nextIdx = 0;

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, async () => {
        while (nextIdx < chunks.length) {
          const idx = nextIdx;
          nextIdx += 1;
          const res = await callAI<z.infer<typeof ChunkSummarySchema>>({
            role: 'notes',
            system: `Summarize part ${idx + 1}/${chunks.length} of lecture "${params.title}". ${langInstruction}`,
            messages: [{ role: 'user', content: chunks[idx] }],
            jsonSchema:
              '{"sectionTitle":string,"bullets":[string,string,...],"formulasOrTerms":[string,...]}',
            zodSchema: ChunkSummarySchema,
            temperature: 0.2,
          });
          lastModelUsed = res.modelUsed;
          if (res.parsedJson) {
            orderedResults[idx] = res.parsedJson;
          }
        }
      }),
    );

    for (const item of orderedResults) {
      if (item) chunkSummaries.push(item);
    }
  }

  const mergeInput =
    chunkSummaries.length > 0
      ? chunkSummaries
          .map(
            (c) =>
              `### ${c.sectionTitle}\n${c.bullets.map((b) => `- ${b}`).join('\n')}\nTerms: ${c.formulasOrTerms.join(', ')}`,
          )
          .join('\n\n')
      : chunks[0];

  const finalRes = await callAI<z.infer<typeof FinalNotesSchema>>({
    role: 'notes',
    system: `Create clean, point-wise study notes + 5 quick-recall flashcards for "${params.title}". ${langInstruction}
Include clear ### Section headings in markdown "content" with bullet points.`,
    messages: [{ role: 'user', content: mergeInput }],
    jsonSchema:
      '{"summary":string,"keyPoints":[string,...],"formulasAndDefinitions":[string,...],"content":markdown string with ### headings and bullet points,"flashcards":[{"front":string,"back":string,"highlightLine":string,"tag":string}]}',
    zodSchema: FinalNotesSchema,
    temperature: 0.25,
  });

  const parsed = finalRes.parsedJson;
  if (!parsed) {
    throw new Error('Failed to parse generated study notes.');
  }

  return {
    needsTranscript: false,
    ...parsed,
    modelUsed: finalRes.modelUsed || lastModelUsed,
    usedTranscript,
  };
}
