import fs from 'node:fs';
import path from 'node:path';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { runNexusModelHealthCheck } from './ai/modelHealth.js';
import { getCachedAiReport, setCachedAiReport, type AiModelsReport } from './ai/nexusClient.js';
import { toISTIso } from './utils/time.js';
import { inspectYouTubeTarget, type CachedVideoRecord } from './youtube/metadataService.js';

function resolveDatabaseId(): string | undefined {
  const envDbId = process.env.FIRESTORE_DATABASE_ID?.trim();
  if (envDbId && envDbId !== '(default)') return envDbId;

  for (const candidate of [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', 'firebase-applet-config.json'),
  ]) {
    if (fs.existsSync(candidate)) {
      try {
        const cfg = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as {
          firestoreDatabaseId?: string;
        };
        if (cfg.firestoreDatabaseId && cfg.firestoreDatabaseId !== '(default)') {
          return cfg.firestoreDatabaseId;
        }
      } catch {
        // Ignore malformed config and fall back to default database
      }
    }
  }
  return undefined;
}

const adminApp = initializeApp();
const databaseId = resolveDatabaseId();
const db = databaseId ? getFirestore(adminApp, databaseId) : getFirestore(adminApp);

const DEFAULT_OFFSETS: Record<string, number[]> = {
  assignment: [2880, 1440, 180],
  quiz: [4320, 1440, 60],
  course: [1440, 120],
  lecture: [1440, 60],
  custom: [60],
};

async function persistReportToFirestore(report: AiModelsReport): Promise<void> {
  await db.doc('config/aiModels').set(report, { merge: true });
}

/**
 * Triggered when a new task is created in Firestore; ensures deterministic reminders exist.
 */
export const onTaskCreateReminders = onDocumentCreated('tasks/{taskId}', async (event) => {
  const snap = event.data;
  if (!snap) return;
  const task = snap.data() as {
    userId?: string;
    type?: string;
    title?: string;
    deadline?: string;
    reminders?: Array<{ id: string; time: string; sent: boolean; offsetMinutes: number }>;
  };

  if (!task.deadline || (Array.isArray(task.reminders) && task.reminders.length > 0)) {
    return;
  }

  let offsets = DEFAULT_OFFSETS[task.type ?? 'custom'] ?? [60];
  if (task.userId) {
    const userDoc = await db.doc(`users/${task.userId}`).get();
    const userOffsets = userDoc.data()?.reminderOffsets?.[task.type ?? 'custom'];
    if (Array.isArray(userOffsets) && userOffsets.length > 0) {
      offsets = userOffsets;
    }
  }

  const deadlineMs = new Date(task.deadline).getTime();
  if (!Number.isFinite(deadlineMs)) return;

  const reminders = offsets
    .map((offsetMinutes, i) => ({
      id: `rem_${i + 1}`,
      time: toISTIso(new Date(deadlineMs - offsetMinutes * 60_000)),
      sent: false,
      offsetMinutes,
    }))
    .filter((r) => new Date(r.time).getTime() > Date.now() - 5 * 60_000);

  await snap.ref.update({ reminders });
});

type CachedUserPrefs = { fcmToken?: string; language?: string } | undefined;

async function getUserPrefsCached(
  cache: Map<string, CachedUserPrefs>,
  userId: string,
): Promise<CachedUserPrefs> {
  if (cache.has(userId)) return cache.get(userId);
  const userSnap = await db.doc(`users/${userId}`).get();
  const data = userSnap.data() as CachedUserPrefs;
  cache.set(userId, data);
  return data;
}

/**
 * Runs every 5 minutes (Asia/Kolkata): dispatches due reminders via FCM + in-app notification
 * and flags missed deadlines with an interactive "Reschedule karun?" prompt.
 */
export const scheduledReminderJob = onSchedule(
  { schedule: 'every 5 minutes', timeZone: 'Asia/Kolkata' },
  async () => {
    const nowMs = Date.now();
    const pendingSnap = await db.collection('tasks').where('status', '==', 'pending').get();
    const userCache = new Map<string, CachedUserPrefs>();

    for (const docSnap of pendingSnap.docs) {
      const task = docSnap.data() as {
        userId: string;
        title: string;
        deadline: string;
        status: string;
        reminders?: Array<{ id: string; time: string; sent: boolean; offsetMinutes: number }>;
      };

      const userData = await getUserPrefsCached(userCache, task.userId);
      const isHinglish = userData?.language === 'hinglish';

      const deadlineMs = new Date(task.deadline).getTime();
      const reminders = Array.isArray(task.reminders) ? task.reminders : [];
      const fcmQueue: Array<{ title: string; body: string }> = [];
      const batch = db.batch();
      let changed = false;

      for (const rem of reminders) {
        const remMs = new Date(rem.time).getTime();
        if (!rem.sent && Number.isFinite(remMs) && remMs <= nowMs) {
          rem.sent = true;
          changed = true;

          const title = isHinglish ? `Yaad dilana: ${task.title}` : `Upcoming deadline: ${task.title}`;
          const body = isHinglish
            ? `${rem.offsetMinutes} min baaki hain. Taiyaar raho!`
            : `Due in ${rem.offsetMinutes} minutes (IST).`;

          const notifRef = db.collection('notifications').doc();
          batch.set(notifRef, {
            userId: task.userId,
            taskId: docSnap.id,
            kind: 'reminder',
            title,
            body,
            read: false,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
          fcmQueue.push({ title, body });
        }
      }

      const isMissed = Number.isFinite(deadlineMs) && deadlineMs < nowMs;
      if (isMissed) {
        const title = isHinglish ? `Deadline nikal gaya: ${task.title}` : `Missed deadline: ${task.title}`;
        const body = isHinglish
          ? 'Reschedule karun? Free slots me shift kar dete hain.'
          : 'Want me to reschedule it into upcoming free slots?';

        batch.update(docSnap.ref, { status: 'missed', reminders, updatedAt: new Date() });
        const notifRef = db.collection('notifications').doc();
        batch.set(notifRef, {
          userId: task.userId,
          taskId: docSnap.id,
          kind: 'missed',
          title,
          body,
          actionLabel: isHinglish ? 'Reschedule karun?' : 'Reschedule with AI',
          read: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        fcmQueue.push({ title, body });
        await batch.commit();
      } else if (changed) {
        batch.update(docSnap.ref, { reminders, updatedAt: new Date() });
        await batch.commit();
      }

      if (userData?.fcmToken && fcmQueue.length > 0) {
        const token = userData.fcmToken;
        await Promise.all(
          fcmQueue.map((msg) =>
            getMessaging()
              .send({ token, notification: msg })
              .catch(() => undefined),
          ),
        );
      }
    }
  },
);

/**
 * Nightly Asia/Kolkata sweep at 23:55 IST to catch any overdue pending tasks and mark missed.
 */
export const nightlyMissedTasksJob = onSchedule(
  { schedule: '55 23 * * *', timeZone: 'Asia/Kolkata' },
  async () => {
    const nowMs = Date.now();
    const pendingSnap = await db.collection('tasks').where('status', '==', 'pending').get();
    const userCache = new Map<string, CachedUserPrefs>();

    for (const docSnap of pendingSnap.docs) {
      const task = docSnap.data() as { userId: string; title: string; deadline: string };
      const deadlineMs = new Date(task.deadline).getTime();
      if (Number.isFinite(deadlineMs) && deadlineMs < nowMs) {
        const userData = await getUserPrefsCached(userCache, task.userId);
        const isHinglish = userData?.language === 'hinglish';
        const title = isHinglish ? `Deadline nikal gaya: ${task.title}` : `Missed deadline: ${task.title}`;
        const body = isHinglish
          ? 'Reschedule karun? Free slots me shift kar dete hain.'
          : 'Want me to reschedule it into upcoming free slots?';

        const batch = db.batch();
        batch.update(docSnap.ref, { status: 'missed', updatedAt: new Date() });
        batch.set(db.collection('notifications').doc(), {
          userId: task.userId,
          taskId: docSnap.id,
          kind: 'missed',
          title,
          body,
          actionLabel: isHinglish ? 'Reschedule karun?' : 'Reschedule with AI',
          read: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        await batch.commit();

        if (userData?.fcmToken) {
          await getMessaging()
            .send({ token: userData.fcmToken, notification: { title, body } })
            .catch(() => undefined);
        }
      }
    }
  },
);

/**
 * Runs every 6 hours to benchmark Nexus AI models and store healthy chains in config/aiModels.
 */
export const scheduledModelHealthCheck = onSchedule(
  { schedule: 'every 6 hours', timeZone: 'Asia/Kolkata' },
  async () => {
    const existing = await db.doc('config/aiModels').get();
    if (existing.exists && !getCachedAiReport()) {
      setCachedAiReport(existing.data() as AiModelsReport);
    }
    await runNexusModelHealthCheck({
      writeFile: false,
      saveToFirestore: persistReportToFirestore,
    });
  },
);

/**
 * Admin-only callable function to trigger an on-demand Nexus AI model health check.
 */
export const checkModelsAdmin = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  const isAdmin = request.auth.token.admin === true;
  if (!isAdmin) {
    throw new HttpsError('permission-denied', 'Admin privileges required.');
  }
  return runNexusModelHealthCheck({
    writeFile: false,
    saveToFirestore: persistReportToFirestore,
  });
});

/**
 * Authenticated callable function to inspect YouTube video/playlist metadata
 * while checking & updating Firestore videos/{videoId} cache and rotating backup keys on quota.
 */
export const inspectYouTube = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  const data = (request.data ?? {}) as {
    url?: string;
    mode?: 'auto' | 'video' | 'playlist';
    startDate?: string;
    startTime?: string;
    dailyHours?: number;
  };
  if (!data.url?.trim()) {
    throw new HttpsError('invalid-argument', 'YouTube URL is required.');
  }

  const uid = request.auth.uid;
  const dailyHours = Math.max(0.5, Math.min(16, Number(data.dailyHours ?? 3)));

  return inspectYouTubeTarget(data.url, dailyHours, {
    mode: data.mode,
    startDate: data.startDate,
    startTime: data.startTime,
    cache: {
      async getVideo(videoId) {
        const snap = await db.doc(`videos/${videoId}`).get();
        return snap.exists ? (snap.data() as CachedVideoRecord) : null;
      },
      async getVideosBatch(videoIds) {
        const map = new Map<string, CachedVideoRecord>();
        if (videoIds.length === 0) return map;
        const refs = videoIds.map((id) => db.doc(`videos/${id}`));
        const snaps = await db.getAll(...refs);
        for (const s of snaps) {
          if (s.exists) {
            const rec = s.data() as CachedVideoRecord;
            map.set(s.id, rec);
          }
        }
        return map;
      },
      async setVideo(record) {
        const now = new Date();
        const ref = db.doc(`videos/${record.videoId}`);
        const existing = await ref.get();
        await ref.set(
          {
            ...record,
            cachedByUid: existing.exists ? (existing.data()?.cachedByUid ?? uid) : uid,
            createdAt: existing.exists ? (existing.data()?.createdAt ?? now) : now,
            updatedAt: now,
          },
          { merge: true },
        );
      },
    },
  });
});
