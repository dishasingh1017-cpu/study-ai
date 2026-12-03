import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { runNexusModelHealthCheck } from './ai/modelHealth.js';
import { getCachedAiReport, setCachedAiReport, type AiModelsReport } from './ai/nexusClient.js';
import { inspectYouTubeTarget, type CachedVideoRecord } from './youtube/metadataService.js';

const adminApp = initializeApp();
const db = getFirestore(adminApp);

const DEFAULT_OFFSETS: Record<string, number[]> = {
  assignment: [2880, 1440, 180],
  quiz: [4320, 1440, 60],
  course: [1440, 120],
  lecture: [1440, 60],
  custom: [60],
};

function toISTIso(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}+05:30`;
}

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

/**
 * Runs every 5 minutes (Asia/Kolkata): dispatches due reminders via FCM + in-app notification
 * and flags missed deadlines with an interactive "Reschedule karun?" prompt.
 */
export const scheduledReminderJob = onSchedule(
  { schedule: 'every 5 minutes', timeZone: 'Asia/Kolkata' },
  async () => {
    const nowMs = Date.now();
    const pendingSnap = await db.collection('tasks').where('status', '==', 'pending').get();

    for (const docSnap of pendingSnap.docs) {
      const task = docSnap.data() as {
        userId: string;
        title: string;
        deadline: string;
        status: string;
        reminders?: Array<{ id: string; time: string; sent: boolean; offsetMinutes: number }>;
      };

      const userSnap = await db.doc(`users/${task.userId}`).get();
      const userData = userSnap.data() as { fcmToken?: string; language?: string } | undefined;
      const isHinglish = userData?.language === 'hinglish';

      const deadlineMs = new Date(task.deadline).getTime();
      const reminders = Array.isArray(task.reminders) ? task.reminders : [];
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

          await db.collection('notifications').add({
            userId: task.userId,
            taskId: docSnap.id,
            kind: 'reminder',
            title,
            body,
            read: false,
            createdAt: new Date(),
            updatedAt: new Date(),
          });

          if (userData?.fcmToken) {
            await getMessaging()
              .send({ token: userData.fcmToken, notification: { title, body } })
              .catch(() => undefined);
          }
        }
      }

      if (Number.isFinite(deadlineMs) && deadlineMs < nowMs) {
        const title = isHinglish ? `Deadline nikal gaya: ${task.title}` : `Missed deadline: ${task.title}`;
        const body = isHinglish ? 'Reschedule karun? Free slots me shift kar dete hain.' : 'Want me to reschedule it into upcoming free slots?';

        await docSnap.ref.update({ status: 'missed', reminders, updatedAt: new Date() });
        await db.collection('notifications').add({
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
        if (userData?.fcmToken) {
          await getMessaging()
            .send({ token: userData.fcmToken, notification: { title, body } })
            .catch(() => undefined);
        }
      } else if (changed) {
        await docSnap.ref.update({ reminders, updatedAt: new Date() });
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
    for (const docSnap of pendingSnap.docs) {
      const task = docSnap.data() as { deadline: string };
      if (new Date(task.deadline).getTime() < nowMs) {
        await docSnap.ref.update({ status: 'missed', updatedAt: new Date() });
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
