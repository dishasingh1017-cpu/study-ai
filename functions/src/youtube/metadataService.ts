import type { ScheduledSlot } from '../../../src/types.js';

const IST_OFFSET_MINUTES = 330; // Asia/Kolkata (+05:30)

function toISTIso(date: Date | string | number): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return toISTIso(new Date());
  const ist = new Date(d.getTime() + IST_OFFSET_MINUTES * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}+05:30`;
}

function getDateKeyIST(date: Date = new Date()): string {
  return toISTIso(date).slice(0, 10);
}

function fromDateAndTimeIST(dateYMD: string, timeHM: string): string {
  const cleanTime = timeHM.length === 5 ? `${timeHM}:00` : timeHM;
  return `${dateYMD}T${cleanTime}+05:30`;
}

function addMinutesIST(isoOrDate: Date | string, minutes: number): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  return toISTIso(new Date(d.getTime() + minutes * 60_000));
}

export interface YouTubeVideoInfo {
  videoId: string;
  url: string;
  title: string;
  channelTitle: string;
  durationMinutes: number;
  thumbnailUrl: string;
  source: 'youtube_data_api_v3' | 'oembed_fallback' | 'manual' | 'cache';
}

export interface YouTubePlaylistVideoItem {
  videoId: string;
  url: string;
  title: string;
  durationMinutes: number;
  index: number;
}

export interface YouTubePlaylistInfo {
  playlistId: string;
  url: string;
  title: string;
  channelTitle: string;
  videoCount: number;
  totalDurationMinutes: number;
  thumbnailUrl: string;
  videos: YouTubePlaylistVideoItem[];
  source: 'youtube_data_api_v3' | 'playlist_fallback' | 'cache';
}

export interface InspectedYouTubeResult {
  kind: 'video' | 'playlist';
  hasBothVideoAndPlaylist: boolean;
  cacheHit: boolean;
  manualEntryRequired: boolean;
  friendlyMessage?: string;
  info: YouTubeVideoInfo;
  playlist?: YouTubePlaylistInfo;
  suggestedSlots: ScheduledSlot[];
}

export interface CachedVideoRecord {
  videoId: string;
  url: string;
  title: string;
  channelTitle: string;
  durationMinutes: number;
  thumbnailUrl: string;
  source: 'youtube_data_api_v3' | 'oembed_fallback' | 'manual';
}

export interface VideoCacheAdapter {
  getVideo?: (videoId: string) => Promise<CachedVideoRecord | null>;
  getVideosBatch?: (videoIds: string[]) => Promise<Map<string, CachedVideoRecord>>;
  setVideo?: (record: CachedVideoRecord) => Promise<void>;
}

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'music.youtube.com',
]);

const FRIENDLY_MANUAL_MESSAGE =
  "YouTube couldn't auto-fetch this lecture's duration right now. Enter the title and duration below to build your schedule anyway.";

const PRIMARY_QUOTA_COOLDOWN_MS = 30 * 60 * 1000;
let primaryQuotaExhaustedUntilMs = 0;

function getYouTubeApiKeys(): Array<{ key: string; label: 'primary' | 'backup' }> {
  const primary = process.env.YOUTUBE_API_KEY?.trim();
  const backup = process.env.YOUTUBE_API_KEY_BACKUP?.trim();
  const now = Date.now();

  const keys: Array<{ key: string; label: 'primary' | 'backup' }> = [];
  if (primary && now >= primaryQuotaExhaustedUntilMs) {
    keys.push({ key: primary, label: 'primary' });
  }
  if (backup && backup !== primary) {
    keys.push({ key: backup, label: 'backup' });
  }
  // If primary was in cooldown and no backup exists, allow trying primary again after cooldown or as last resort
  if (keys.length === 0 && primary) {
    keys.push({ key: primary, label: 'primary' });
  }
  return keys;
}

type YouTubeApiFetchResult<T> =
  | { ok: true; data: T }
  | { ok: false; errorKind: 'no_key' | 'quota' | 'bad_request' | 'network' | 'unavailable'; status?: number };

function isQuotaError(status: number, reason: string, message: string): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  const combined = `${reason} ${message}`.toLowerCase();
  return (
    combined.includes('quotaexceeded') ||
    combined.includes('quota') ||
    combined.includes('dailylimitexceeded') ||
    combined.includes('ratelimitexceeded') ||
    combined.includes('userratelimitexceeded')
  );
}

/**
 * Performs a YouTube Data API v3 GET request using YOUTUBE_API_KEY,
 * automatically switching to YOUTUBE_API_KEY_BACKUP if primary hits quota.
 * All errors are logged server-side and never exposed to callers.
 */
async function fetchYouTubeDataApiJson<T>(
  endpointPath: 'videos' | 'playlists' | 'playlistItems',
  queryParams: Record<string, string>,
  contextId: string,
): Promise<YouTubeApiFetchResult<T>> {
  const keys = getYouTubeApiKeys();
  if (keys.length === 0) {
    return { ok: false, errorKind: 'no_key' };
  }

  let lastFailure: YouTubeApiFetchResult<T> = { ok: false, errorKind: 'unavailable' };

  for (let i = 0; i < keys.length; i += 1) {
    const { key, label } = keys[i];
    const url = new URL(`https://www.googleapis.com/youtube/v3/${endpointPath}`);
    for (const [k, v] of Object.entries(queryParams)) {
      url.searchParams.set(k, v);
    }
    url.searchParams.set('key', key);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const resp = await fetch(url.toString(), {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (resp.ok) {
        const data = (await resp.json()) as T;
        return { ok: true, data };
      }

      let reason = '';
      let apiMsg = '';
      try {
        const errJson = (await resp.json()) as {
          error?: { message?: string; errors?: Array<{ reason?: string }> };
        };
        reason = errJson.error?.errors?.[0]?.reason ?? '';
        apiMsg = errJson.error?.message ?? '';
      } catch {
        // Ignore unparseable error body
      }

      const quotaHit = isQuotaError(resp.status, reason, apiMsg);
      console.error('[YouTubeAPI] API error response', {
        endpoint: endpointPath,
        contextId,
        keySlot: label,
        status: resp.status,
        reason: reason || 'unknown',
        quotaHit,
      });

      if (quotaHit && label === 'primary') {
        primaryQuotaExhaustedUntilMs = Date.now() + PRIMARY_QUOTA_COOLDOWN_MS;
        if (i + 1 < keys.length) {
          console.warn('[YouTubeAPI] Primary key exceeded quota; switching to YOUTUBE_API_KEY_BACKUP.');
          lastFailure = { ok: false, errorKind: 'quota', status: resp.status };
          continue;
        }
      }

      if (resp.status === 403 && i + 1 < keys.length) {
        console.warn('[YouTubeAPI] Retrying request with YOUTUBE_API_KEY_BACKUP after 403.');
        lastFailure = { ok: false, errorKind: 'quota', status: resp.status };
        continue;
      }

      if (quotaHit || resp.status === 403) {
        return { ok: false, errorKind: 'quota', status: resp.status };
      }
      if (resp.status === 400) {
        return { ok: false, errorKind: 'bad_request', status: resp.status };
      }
      return { ok: false, errorKind: 'unavailable', status: resp.status };
    } catch (err) {
      console.error('[YouTubeAPI] Network/timeout failure', {
        endpoint: endpointPath,
        contextId,
        keySlot: label,
        message: err instanceof Error ? err.message : String(err),
      });
      lastFailure = { ok: false, errorKind: 'network' };
    } finally {
      clearTimeout(timer);
    }
  }

  return lastFailure;
}

function validateYouTubeUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!ALLOWED_YT_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const parsed = validateYouTubeUrl(rawUrl);
  if (!parsed) return null;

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

  if (candidate && /^[a-zA-Z0-9_-]{11}$/.test(candidate)) {
    return candidate;
  }
  return null;
}

export function extractYouTubePlaylistId(rawUrl: string): string | null {
  const parsed = validateYouTubeUrl(rawUrl);
  if (!parsed) return null;

  const listParam = parsed.searchParams.get('list')?.trim();
  if (!listParam) return null;

  if (/^[a-zA-Z0-9_-]{10,64}$/.test(listParam)) {
    return listParam;
  }
  return null;
}

export function parseIso8601DurationMinutes(isoDuration: string): number {
  const match = isoDuration.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 45;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  const total = hours * 60 + minutes + Math.ceil(seconds / 60);
  return Math.max(5, total);
}

function parseClockDurationToMinutes(text: string): number {
  const parts = text
    .trim()
    .split(':')
    .map((p) => Number(p.replace(/[^\d]/g, '')));
  if (parts.some((n) => Number.isNaN(n))) return 30;
  if (parts.length === 3) {
    return Math.max(5, parts[0] * 60 + parts[1] + Math.ceil(parts[2] / 60));
  }
  if (parts.length === 2) {
    return Math.max(5, parts[0] + Math.ceil(parts[1] / 60));
  }
  return 30;
}

async function tryFetchOembedTitle(canonicalUrl: string): Promise<{ title?: string; channelTitle?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
    const resp = await fetch(oembedUrl, { signal: controller.signal });
    if (!resp.ok) return {};
    const data = (await resp.json()) as { title?: string; author_name?: string };
    return {
      title: data.title?.trim() || undefined,
      channelTitle: data.author_name?.trim() || undefined,
    };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchYouTubeMetadata(
  rawUrl: string,
  cache?: VideoCacheAdapter,
): Promise<{
  info: YouTubeVideoInfo;
  cacheHit: boolean;
  manualEntryRequired: boolean;
  friendlyMessage?: string;
}> {
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) {
    throw new Error('Please enter a valid YouTube link (youtube.com or youtu.be).');
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

  // 1. Check Firestore cache before calling YouTube API
  try {
    const cached = await cache?.getVideo?.(videoId);
    if (cached && cached.durationMinutes > 0) {
      return {
        info: {
          ...cached,
          source: 'cache',
        },
        cacheHit: true,
        manualEntryRequired: false,
      };
    }
  } catch (err) {
    console.error('[YouTubeCache] Cache read failed for video:', videoId, err);
  }

  // 2. Call YouTube Data API v3 with automatic primary -> backup key rotation
  const apiRes = await fetchYouTubeDataApiJson<{
    items?: Array<{
      snippet?: {
        title?: string;
        channelTitle?: string;
        thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
      };
      contentDetails?: { duration?: string };
    }>;
  }>('videos', { part: 'snippet,contentDetails', id: videoId }, videoId);

  if (apiRes.ok) {
    const item = apiRes.data.items?.[0];
    if (item) {
      const durationMinutes = item.contentDetails?.duration
        ? parseIso8601DurationMinutes(item.contentDetails.duration)
        : 45;
      const info: YouTubeVideoInfo = {
        videoId,
        url: canonicalUrl,
        title: (item.snippet?.title ?? `YouTube Lecture (${videoId})`).slice(0, 200),
        channelTitle: (item.snippet?.channelTitle ?? 'YouTube').slice(0, 120),
        durationMinutes,
        thumbnailUrl:
          item.snippet?.thumbnails?.high?.url ??
          item.snippet?.thumbnails?.medium?.url ??
          `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        source: 'youtube_data_api_v3',
      };

      await cache?.setVideo?.({
        videoId: info.videoId,
        url: info.url,
        title: info.title,
        channelTitle: info.channelTitle,
        durationMinutes: info.durationMinutes,
        thumbnailUrl: info.thumbnailUrl,
        source: 'youtube_data_api_v3',
      }).catch((err) => console.error('[YouTubeCache] Cache write failed:', videoId, err));

      return { info, cacheHit: false, manualEntryRequired: false };
    }
  }

  // 3. On 403 quotaExceeded, 400, network error, or missing key: never leak raw error.
  // Prefill title safely via lightweight oEmbed if reachable; otherwise prompt student to enter duration manually.
  const oembed = await tryFetchOembedTitle(canonicalUrl);
  let extractedDuration: number | null = null;

  if (!apiRes.ok && apiRes.errorKind === 'no_key') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const watchResp = await fetch(canonicalUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; StudyPilot/1.0)',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: controller.signal,
      });
      if (watchResp.ok) {
        const html = await watchResp.text();
        const approxMatch = html.match(/"approxDurationMs":"(\d+)"/) ?? html.match(/"lengthSeconds":"(\d+)"/);
        if (approxMatch?.[1]) {
          const val = Number(approxMatch[1]);
          const seconds = approxMatch[0].includes('approxDurationMs') ? Math.round(val / 1000) : val;
          if (seconds > 0) {
            extractedDuration = Math.max(5, Math.ceil(seconds / 60));
          }
        }
      }
    } catch (err) {
      console.error('[YouTubeFallback] Watch page fetch failed:', videoId, err);
    } finally {
      clearTimeout(timer);
    }
  }

  if (extractedDuration !== null) {
    const info: YouTubeVideoInfo = {
      videoId,
      url: canonicalUrl,
      title: (oembed.title ?? `YouTube Lecture (${videoId})`).slice(0, 200),
      channelTitle: (oembed.channelTitle ?? 'YouTube').slice(0, 120),
      durationMinutes: extractedDuration,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      source: 'oembed_fallback',
    };

    await cache?.setVideo?.({
      videoId: info.videoId,
      url: info.url,
      title: info.title,
      channelTitle: info.channelTitle,
      durationMinutes: info.durationMinutes,
      thumbnailUrl: info.thumbnailUrl,
      source: 'oembed_fallback',
    }).catch(() => undefined);

    return { info, cacheHit: false, manualEntryRequired: false };
  }

  return {
    info: {
      videoId,
      url: canonicalUrl,
      title: (oembed.title ?? `YouTube Lecture (${videoId})`).slice(0, 200),
      channelTitle: (oembed.channelTitle ?? 'YouTube').slice(0, 120),
      durationMinutes: 45,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      source: 'manual',
    },
    cacheHit: false,
    manualEntryRequired: true,
    friendlyMessage: FRIENDLY_MANUAL_MESSAGE,
  };
}

function extractPlaylistItemsFromHtml(html: string): {
  title?: string;
  channelTitle?: string;
  videos: YouTubePlaylistVideoItem[];
} {
  const videos: YouTubePlaylistVideoItem[] = [];
  let title: string | undefined;
  let channelTitle: string | undefined;

  const marker = 'var ytInitialData = ';
  const startIdx = html.indexOf(marker);
  if (startIdx !== -1) {
    const jsonStart = startIdx + marker.length;
    const endIdx = html.indexOf(';</script>', jsonStart);
    if (endIdx !== -1) {
      try {
        const rawJson = html.slice(jsonStart, endIdx);
        const data = JSON.parse(rawJson) as Record<string, unknown>;

        const metadata = (data.metadata as { playlistMetadataRenderer?: { title?: string } } | undefined)
          ?.playlistMetadataRenderer;
        if (metadata?.title) title = metadata.title;

        const sidebar = (
          data.sidebar as {
            playlistSidebarRenderer?: {
              items?: Array<{
                playlistSidebarSecondaryInfoRenderer?: {
                  videoOwner?: { videoOwnerRenderer?: { title?: { runs?: Array<{ text?: string }> } } };
                };
              }>;
            };
          } | undefined
        )?.playlistSidebarRenderer?.items;
        if (Array.isArray(sidebar)) {
          for (const item of sidebar) {
            const ownerName =
              item.playlistSidebarSecondaryInfoRenderer?.videoOwner?.videoOwnerRenderer?.title?.runs?.[0]?.text;
            if (ownerName) {
              channelTitle = ownerName;
              break;
            }
          }
        }

        const seenIds = new Set<string>();
        const stack: unknown[] = [data];
        while (stack.length > 0 && videos.length < 100) {
          const node = stack.pop();
          if (!node || typeof node !== 'object') continue;
          if (Array.isArray(node)) {
            for (let i = node.length - 1; i >= 0; i -= 1) {
              stack.push(node[i]);
            }
            continue;
          }
          const rec = node as Record<string, unknown>;
          if (rec.playlistVideoRenderer && typeof rec.playlistVideoRenderer === 'object') {
            const pvr = rec.playlistVideoRenderer as {
              videoId?: string;
              title?: { runs?: Array<{ text?: string }>; simpleText?: string };
              lengthSeconds?: string;
              lengthText?: { simpleText?: string };
            };
            if (pvr.videoId && !seenIds.has(pvr.videoId) && /^[a-zA-Z0-9_-]{11}$/.test(pvr.videoId)) {
              seenIds.add(pvr.videoId);
              const vTitle =
                pvr.title?.runs?.map((r) => r.text ?? '').join('') ||
                pvr.title?.simpleText ||
                `Lecture ${videos.length + 1}`;
              let durMins = 30;
              if (pvr.lengthSeconds && /^\d+$/.test(pvr.lengthSeconds)) {
                durMins = Math.max(5, Math.ceil(Number(pvr.lengthSeconds) / 60));
              } else if (pvr.lengthText?.simpleText) {
                durMins = parseClockDurationToMinutes(pvr.lengthText.simpleText);
              }
              videos.push({
                videoId: pvr.videoId,
                url: `https://www.youtube.com/watch?v=${pvr.videoId}`,
                title: vTitle,
                durationMinutes: durMins,
                index: videos.length + 1,
              });
            }
          } else {
            for (const val of Object.values(rec)) {
              if (val && typeof val === 'object') stack.push(val);
            }
          }
        }
      } catch {
        // Fall through
      }
    }
  }

  if (!title) {
    const ogTitle = html.match(/<meta property="og:title" content="([^"]+)"/i);
    if (ogTitle?.[1]) title = ogTitle[1];
  }

  return { title, channelTitle, videos };
}

export async function fetchYouTubePlaylistMetadata(
  rawUrl: string,
  cache?: VideoCacheAdapter,
): Promise<{
  playlist: YouTubePlaylistInfo;
  manualEntryRequired: boolean;
  friendlyMessage?: string;
}> {
  const playlistId = extractYouTubePlaylistId(rawUrl);
  if (!playlistId) {
    throw new Error('Please enter a valid YouTube playlist link.');
  }

  const canonicalUrl = `https://www.youtube.com/playlist?list=${playlistId}`;
  const keys = getYouTubeApiKeys();
  let apiHadFailure = false;

  if (keys.length > 0) {
    let playlistTitle = `YouTube Playlist (${playlistId})`;
    let channelTitle = 'YouTube';
    let thumbnailUrl = '';

    const plRes = await fetchYouTubeDataApiJson<{
      items?: Array<{
        snippet?: {
          title?: string;
          channelTitle?: string;
          thumbnails?: { high?: { url?: string }; medium?: { url?: string } };
        };
      }>;
    }>('playlists', { part: 'snippet', id: playlistId }, playlistId);

    if (plRes.ok) {
      const plItem = plRes.data.items?.[0];
      if (plItem?.snippet) {
        playlistTitle = plItem.snippet.title ?? playlistTitle;
        channelTitle = plItem.snippet.channelTitle ?? channelTitle;
        thumbnailUrl =
          plItem.snippet.thumbnails?.high?.url ?? plItem.snippet.thumbnails?.medium?.url ?? '';
      }
    } else {
      apiHadFailure = true;
    }

    const rawItems: Array<{ videoId: string; title: string }> = [];
    let pageToken: string | undefined;

    if (!apiHadFailure) {
      for (let page = 0; page < 2; page += 1) {
        const params: Record<string, string> = {
          part: 'snippet,contentDetails',
          maxResults: '50',
          playlistId,
        };
        if (pageToken) params.pageToken = pageToken;

        const itemsRes = await fetchYouTubeDataApiJson<{
          nextPageToken?: string;
          items?: Array<{
            snippet?: { title?: string; resourceId?: { videoId?: string } };
            contentDetails?: { videoId?: string };
          }>;
        }>('playlistItems', params, playlistId);

        if (!itemsRes.ok) {
          apiHadFailure = true;
          break;
        }

        for (const it of itemsRes.data.items ?? []) {
          const vid = it.contentDetails?.videoId ?? it.snippet?.resourceId?.videoId;
          const vTitle = it.snippet?.title ?? '';
          if (vid && vTitle !== 'Private video' && vTitle !== 'Deleted video') {
            rawItems.push({ videoId: vid, title: vTitle || `Lecture ${rawItems.length + 1}` });
          }
        }
        pageToken = itemsRes.data.nextPageToken;
        if (!pageToken) break;
      }
    }

    if (rawItems.length > 0) {
      const durationMap = new Map<string, number>();

      // Check Firestore video cache first before calling YouTube API for batch durations
      if (cache?.getVideosBatch) {
        try {
          const cachedMap = await cache.getVideosBatch(rawItems.map((r) => r.videoId));
          for (const [vid, rec] of cachedMap.entries()) {
            durationMap.set(vid, rec.durationMinutes);
          }
        } catch (err) {
          console.error('[YouTubeCache] Batch cache read failed:', err);
        }
      }

      const missingIds = rawItems.map((r) => r.videoId).filter((vid) => !durationMap.has(vid));
      for (let i = 0; i < missingIds.length; i += 50) {
        const batchIds = missingIds.slice(i, i + 50).join(',');
        const vidRes = await fetchYouTubeDataApiJson<{
          items?: Array<{ id?: string; contentDetails?: { duration?: string } }>;
        }>('videos', { part: 'contentDetails', id: batchIds }, playlistId);

        if (!vidRes.ok) {
          apiHadFailure = true;
          break;
        }

        for (const v of vidRes.data.items ?? []) {
          if (v.id && v.contentDetails?.duration) {
            const mins = parseIso8601DurationMinutes(v.contentDetails.duration);
            durationMap.set(v.id, mins);
            const matchedTitle = rawItems.find((r) => r.videoId === v.id)?.title ?? `YouTube Lecture (${v.id})`;
            await cache?.setVideo?.({
              videoId: v.id,
              url: `https://www.youtube.com/watch?v=${v.id}`,
              title: matchedTitle.slice(0, 200),
              channelTitle: channelTitle.slice(0, 120),
              durationMinutes: mins,
              thumbnailUrl: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
              source: 'youtube_data_api_v3',
            }).catch(() => undefined);
          }
        }
      }

      const videos: YouTubePlaylistVideoItem[] = rawItems.map((it, idx) => ({
        videoId: it.videoId,
        url: `https://www.youtube.com/watch?v=${it.videoId}`,
        title: it.title,
        durationMinutes: durationMap.get(it.videoId) ?? 30,
        index: idx + 1,
      }));

      return {
        playlist: {
          playlistId,
          url: canonicalUrl,
          title: playlistTitle,
          channelTitle,
          videoCount: videos.length,
          totalDurationMinutes: videos.reduce((acc, v) => acc + v.durationMinutes, 0),
          thumbnailUrl: thumbnailUrl || `https://i.ytimg.com/vi/${videos[0].videoId}/hqdefault.jpg`,
          videos,
          source: 'youtube_data_api_v3',
        },
        manualEntryRequired: apiHadFailure,
        friendlyMessage: apiHadFailure ? FRIENDLY_MANUAL_MESSAGE : undefined,
      };
    }
  }

  // Public playlist page + Atom feed fallback
  let playlistTitle = `YouTube Playlist (${playlistId})`;
  let channelTitle = 'YouTube';
  let videos: YouTubePlaylistVideoItem[] = [];

  try {
    const resp = await fetch(canonicalUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StudyPilot/1.0)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (resp.ok) {
      const html = await resp.text();
      const extracted = extractPlaylistItemsFromHtml(html);
      if (extracted.title) playlistTitle = extracted.title;
      if (extracted.channelTitle) channelTitle = extracted.channelTitle;
      videos = extracted.videos;
    }
  } catch (err) {
    console.error('[YouTubeFallback] Playlist HTML fetch failed:', playlistId, err);
  }

  if (videos.length === 0) {
    try {
      const feedUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`;
      const feedResp = await fetch(feedUrl);
      if (feedResp.ok) {
        const xml = await feedResp.text();
        const feedTitleMatch = xml.match(/<title>([^<]+)<\/title>/);
        if (feedTitleMatch?.[1]) playlistTitle = feedTitleMatch[1];
        const authorMatch = xml.match(/<author>\s*<name>([^<]+)<\/name>/);
        if (authorMatch?.[1]) channelTitle = authorMatch[1];

        const entryMatches = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g);
        for (const m of entryMatches) {
          const entry = m[1];
          const vid = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1];
          const vTitle = entry.match(/<title>([^<]+)<\/title>/)?.[1];
          if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
            videos.push({
              videoId: vid,
              url: `https://www.youtube.com/watch?v=${vid}`,
              title: vTitle ?? `Lecture ${videos.length + 1}`,
              durationMinutes: 30,
              index: videos.length + 1,
            });
          }
        }
      }
    } catch (err) {
      console.error('[YouTubeFallback] Playlist RSS feed failed:', playlistId, err);
    }
  }

  if (videos.length === 0) {
    return {
      playlist: {
        playlistId,
        url: canonicalUrl,
        title: playlistTitle,
        channelTitle,
        videoCount: 0,
        totalDurationMinutes: 0,
        thumbnailUrl: '',
        videos: [],
        source: 'playlist_fallback',
      },
      manualEntryRequired: true,
      friendlyMessage:
        "YouTube couldn't load this playlist automatically right now. Enter the lecture title and duration below to schedule it manually.",
    };
  }

  return {
    playlist: {
      playlistId,
      url: canonicalUrl,
      title: playlistTitle,
      channelTitle,
      videoCount: videos.length,
      totalDurationMinutes: videos.reduce((acc, v) => acc + v.durationMinutes, 0),
      thumbnailUrl: `https://i.ytimg.com/vi/${videos[0].videoId}/hqdefault.jpg`,
      videos,
      source: 'playlist_fallback',
    },
    manualEntryRequired: apiHadFailure,
    friendlyMessage: apiHadFailure ? FRIENDLY_MANUAL_MESSAGE : undefined,
  };
}

export function buildLectureSessions(
  title: string,
  totalMinutes: number,
  dailyHours: number,
  startDateYMD?: string,
  startTimeHM = '18:00',
): ScheduledSlot[] {
  const maxDailyMins = Math.max(30, Math.min(240, Math.round(dailyHours * 60)));
  const sessionCap = Math.min(maxDailyMins, 90);
  const slots: ScheduledSlot[] = [];

  const baseDate = startDateYMD ?? getDateKeyIST(new Date());
  let remaining = Math.max(15, totalMinutes);
  let dayOffset = 0;

  while (remaining > 0) {
    const chunk = remaining <= sessionCap + 15 ? remaining : sessionCap;
    const dayDate = new Date(`${baseDate}T00:00:00+05:30`);
    dayDate.setUTCDate(dayDate.getUTCDate() + dayOffset);
    const ymd = getDateKeyIST(dayDate);

    const start = fromDateAndTimeIST(ymd, startTimeHM);
    const end = addMinutesIST(start, chunk);
    slots.push({
      id: `slot_${dayOffset + 1}_${Math.random().toString(36).slice(2, 7)}`,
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

export function buildPlaylistSessions(
  videos: YouTubePlaylistVideoItem[],
  dailyHours: number,
  startDateYMD?: string,
  startTimeHM = '18:00',
): ScheduledSlot[] {
  const dailyBudget = Math.max(30, Math.min(360, Math.round(dailyHours * 60)));
  const baseDate = startDateYMD ?? getDateKeyIST(new Date());
  const slots: ScheduledSlot[] = [];

  let dayOffset = 0;
  let usedToday = 0;
  let currentCursorIso = fromDateAndTimeIST(baseDate, startTimeHM);

  const advanceToNextDay = () => {
    dayOffset += 1;
    usedToday = 0;
    const dayDate = new Date(`${baseDate}T00:00:00+05:30`);
    dayDate.setUTCDate(dayDate.getUTCDate() + dayOffset);
    const nextYmd = getDateKeyIST(dayDate);
    currentCursorIso = fromDateAndTimeIST(nextYmd, startTimeHM);
  };

  for (const video of videos) {
    let remaining = Math.max(15, video.durationMinutes);
    let part = 1;
    const willSplit = remaining > dailyBudget;

    while (remaining > 0) {
      const available = dailyBudget - usedToday;
      if (available < 15) {
        advanceToNextDay();
      }

      const room = dailyBudget - usedToday;
      const chunk = remaining <= room ? remaining : room;
      const endIso = addMinutesIST(currentCursorIso, chunk);

      const suffix = willSplit || part > 1 ? ` (Part ${part})` : '';
      slots.push({
        id: `plslot_${slots.length + 1}_${Math.random().toString(36).slice(2, 7)}`,
        start: currentCursorIso,
        end: endIso,
        label: `${video.index}. ${video.title}${suffix}`,
        completed: false,
      });

      remaining -= chunk;
      usedToday += chunk;
      part += 1;

      if (remaining > 0) {
        advanceToNextDay();
      } else if (dailyBudget - usedToday >= 25) {
        usedToday += 10;
        currentCursorIso = addMinutesIST(endIso, 10);
      } else {
        advanceToNextDay();
      }
    }
  }

  return slots;
}

export async function inspectYouTubeTarget(
  rawUrl: string,
  dailyHours: number,
  options?: {
    mode?: 'auto' | 'video' | 'playlist';
    startDate?: string;
    startTime?: string;
    cache?: VideoCacheAdapter;
  },
): Promise<InspectedYouTubeResult> {
  const videoId = extractYouTubeVideoId(rawUrl);
  const playlistId = extractYouTubePlaylistId(rawUrl);
  const hasBoth = Boolean(videoId && playlistId);
  const mode = options?.mode ?? 'auto';
  const startTime = options?.startTime || '18:00';

  const isRadioMix = Boolean(playlistId && playlistId.startsWith('RD'));
  const shouldFetchPlaylist =
    mode === 'playlist' || (mode === 'auto' && Boolean(playlistId) && (!videoId || !isRadioMix));

  if (shouldFetchPlaylist && playlistId) {
    const plResult = await fetchYouTubePlaylistMetadata(rawUrl, options?.cache);
    if (plResult.playlist.videos.length === 0) {
      return {
        kind: 'video',
        hasBothVideoAndPlaylist: hasBoth,
        cacheHit: false,
        manualEntryRequired: true,
        friendlyMessage: plResult.friendlyMessage ?? FRIENDLY_MANUAL_MESSAGE,
        info: {
          videoId: videoId ?? plResult.playlist.playlistId,
          url: rawUrl.trim(),
          title: plResult.playlist.title,
          channelTitle: plResult.playlist.channelTitle,
          durationMinutes: 45,
          thumbnailUrl: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '',
          source: 'manual',
        },
        suggestedSlots: [],
      };
    }

    const suggestedSlots = buildPlaylistSessions(
      plResult.playlist.videos,
      dailyHours,
      options?.startDate,
      startTime,
    );
    return {
      kind: 'playlist',
      hasBothVideoAndPlaylist: hasBoth,
      cacheHit: false,
      manualEntryRequired: plResult.manualEntryRequired,
      friendlyMessage: plResult.friendlyMessage,
      info: {
        videoId: plResult.playlist.videos[0]?.videoId ?? plResult.playlist.playlistId,
        url: plResult.playlist.url,
        title: plResult.playlist.title,
        channelTitle: plResult.playlist.channelTitle,
        durationMinutes: plResult.playlist.totalDurationMinutes,
        thumbnailUrl: plResult.playlist.thumbnailUrl,
        source:
          plResult.playlist.source === 'youtube_data_api_v3'
            ? 'youtube_data_api_v3'
            : 'oembed_fallback',
      },
      playlist: plResult.playlist,
      suggestedSlots,
    };
  }

  const videoResult = await fetchYouTubeMetadata(rawUrl, options?.cache);
  const suggestedSlots = buildLectureSessions(
    videoResult.info.title,
    videoResult.info.durationMinutes,
    dailyHours,
    options?.startDate,
    startTime,
  );

  return {
    kind: 'video',
    hasBothVideoAndPlaylist: hasBoth,
    cacheHit: videoResult.cacheHit,
    manualEntryRequired: videoResult.manualEntryRequired,
    friendlyMessage: videoResult.friendlyMessage,
    info: videoResult.info,
    suggestedSlots,
  };
}

export interface YouTubeProbeResult {
  ok: boolean;
  statusLabel: 'OK' | 'Quota exceeded' | 'Invalid key or request' | 'Not configured' | 'Network error';
  message: string;
}

/**
 * Performs ONE tiny YouTube Data API v3 videos.list request (part=id, 1 quota unit).
 * Caches nothing to Firestore and never leaks keys or raw API error payloads.
 */
export async function probeYouTubeApiTiny(): Promise<YouTubeProbeResult> {
  const keys = getYouTubeApiKeys();
  if (keys.length === 0) {
    return {
      ok: false,
      statusLabel: 'Not configured',
      message: 'YOUTUBE_API_KEY is missing in environment variables.',
    };
  }

  const res = await fetchYouTubeDataApiJson<{ items?: Array<{ id?: string }> }>(
    'videos',
    { part: 'id', id: 'dQw4w9WgXcQ' },
    'setup_probe',
  );

  if (res.ok) {
    return {
      ok: true,
      statusLabel: 'OK',
      message: 'YouTube Data API v3 responded normally (1 quota unit check, nothing cached).',
    };
  }

  if (res.errorKind === 'quota') {
    return {
      ok: false,
      statusLabel: 'Quota exceeded',
      message: 'YouTube API quota exceeded on configured key(s). Manual duration entry will be used.',
    };
  }
  if (res.errorKind === 'bad_request' || res.errorKind === 'unavailable') {
    return {
      ok: false,
      statusLabel: 'Invalid key or request',
      message: 'YouTube API rejected the request (invalid API key or API not enabled in Cloud Console).',
    };
  }
  if (res.errorKind === 'no_key') {
    return {
      ok: false,
      statusLabel: 'Not configured',
      message: 'YOUTUBE_API_KEY is missing in environment variables.',
    };
  }
  return {
    ok: false,
    statusLabel: 'Network error',
    message: 'Could not reach YouTube API over the network.',
  };
}

