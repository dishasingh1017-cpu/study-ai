import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkDueRemindersAndMissedTasksClient,
  markAllNotificationsReadDoc,
  subscribeAvailabilityBlocks,
  subscribeNotes,
  subscribeNotifications,
  subscribePracticeSets,
  subscribeTasks,
} from '../services/firestoreService';
import type { AppNotification, AvailabilityBlock, Note, PracticeSet, Task } from '../types';
import { useAuth } from '../context/AuthContext';

export function useStudyData() {
  const { user, firebaseUser } = useAuth();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [practiceSets, setPracticeSets] = useState<PracticeSet[]>([]);
  const [availabilityBlocks, setAvailabilityBlocks] = useState<AvailabilityBlock[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seenNotifIds = useRef<Set<string>>(new Set());
  const latestTasksRef = useRef<Task[]>([]);

  useEffect(() => {
    latestTasksRef.current = tasks;
  }, [tasks]);

  useEffect(() => {
    if (!user || !firebaseUser?.emailVerified) {
      setTasks([]);
      setNotes([]);
      setPracticeSets([]);
      setAvailabilityBlocks([]);
      setNotifications([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    let tasksLoaded = false;

    const handleSubError = (err: Error) => {
      setError(err.message);
      setLoading(false);
    };

    const unsubTasks = subscribeTasks(
      user.uid,
      (list) => {
        setTasks(list);
        tasksLoaded = true;
        setLoading(false);
      },
      handleSubError,
    );
    const unsubNotes = subscribeNotes(user.uid, setNotes, handleSubError);
    const unsubPractice = subscribePracticeSets(user.uid, setPracticeSets, handleSubError);
    const unsubBlocks = subscribeAvailabilityBlocks(user.uid, setAvailabilityBlocks, handleSubError);
    const unsubNotifs = subscribeNotifications(
      user.uid,
      (list) => {
        setNotifications(list);
        if (
          user.notificationsEnabled &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          window.Notification.permission === 'granted'
        ) {
          for (const n of list) {
            if (!n.read && !seenNotifIds.current.has(n.id)) {
              seenNotifIds.current.add(n.id);
              try {
                new window.Notification(n.title, { body: n.body });
              } catch {
                // Ignore Notification errors in restricted frames
              }
            }
          }
        } else {
          for (const n of list) seenNotifIds.current.add(n.id);
        }
      },
      handleSubError,
    );

    const timer = window.setInterval(() => {
      if (tasksLoaded) {
        void checkDueRemindersAndMissedTasksClient(user, latestTasksRef.current).catch(() => {});
      }
    }, 60_000);

    return () => {
      unsubTasks();
      unsubNotes();
      unsubPractice();
      unsubBlocks();
      unsubNotifs();
      window.clearInterval(timer);
    };
  }, [user, firebaseUser?.emailVerified]);

  const refreshAll = useCallback(async () => {
    // Firestore snapshots update live; trigger a reminder sweep when manual refresh is invoked
    if (user && firebaseUser?.emailVerified) {
      await checkDueRemindersAndMissedTasksClient(user, latestTasksRef.current).catch(() => {});
    }
  }, [user, firebaseUser?.emailVerified]);

  const markAllNotificationsRead = async () => {
    await markAllNotificationsReadDoc(notifications);
  };

  return {
    tasks,
    notes,
    practiceSets,
    availabilityBlocks,
    notifications,
    loading,
    error,
    refreshAll,
    markAllNotificationsRead,
  };
}
