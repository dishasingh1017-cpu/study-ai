/**
 * Security Rule Verification Harness for StudyPilot Firestore Rules.
 * Verifies the "Dirty Dozen" adversarial payloads defined in security_spec.md
 * against the compiled ruleset (usable with @firebase/rules-unit-testing in CI/emulator).
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  authUid: string | null;
  emailVerified?: boolean;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read on tasks',
    collectionPath: 'tasks/t1',
    operation: 'get',
    authUid: null,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Spoofed userId on task create',
    collectionPath: 'tasks/t_spoof',
    operation: 'create',
    authUid: 'studentA',
    emailVerified: true,
    payload: {
      userId: 'studentB',
      type: 'assignment',
      title: 'Spoofed',
      deadline: '2026-12-05T18:00:00+05:30',
      scheduledSlots: [],
      status: 'pending',
      remainingMinutes: 45,
      reminders: [],
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Ghost field injection on user profile update',
    collectionPath: 'users/studentA',
    operation: 'update',
    authUid: 'studentA',
    emailVerified: true,
    payload: { isAdmin: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'PII scraping via users list or cross-user get',
    collectionPath: 'users/studentB',
    operation: 'get',
    authUid: 'studentA',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Cross-user task list without owner filter',
    collectionPath: 'tasks',
    operation: 'list',
    authUid: 'studentA',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Fake client createdAt timestamp on create',
    collectionPath: 'tasks/t_faketime',
    operation: 'create',
    authUid: 'studentA',
    emailVerified: true,
    payload: {
      userId: 'studentA',
      type: 'quiz',
      title: 'Backdated',
      deadline: '2026-12-05T18:00:00+05:30',
      scheduledSlots: [],
      status: 'pending',
      remainingMinutes: 30,
      reminders: [],
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Immutable userId mutation on update',
    collectionPath: 'tasks/t_own',
    operation: 'update',
    authUid: 'studentA',
    emailVerified: true,
    payload: { userId: 'studentB' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Document ID poisoning (>128 chars)',
    collectionPath: `tasks/${'a'.repeat(180)}`,
    operation: 'create',
    authUid: 'studentA',
    emailVerified: true,
    payload: { userId: 'studentA' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Oversized array payload (Denial of Wallet)',
    collectionPath: 'notes/n_huge',
    operation: 'create',
    authUid: 'studentA',
    emailVerified: true,
    payload: {
      userId: 'studentA',
      keyPoints: Array.from({ length: 120 }, (_, i) => `Point ${i}`),
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Unverified email write attempt',
    collectionPath: 'tasks/t_unverified',
    operation: 'create',
    authUid: 'studentUnverified',
    emailVerified: false,
    payload: { userId: 'studentUnverified', title: 'Test' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Client write to system config/aiModels',
    collectionPath: 'config/aiModels',
    operation: 'update',
    authUid: 'studentA',
    emailVerified: true,
    payload: { activeModel: 'broken-model' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Score tampering on completed PracticeSet',
    collectionPath: 'practiceSets/ps_done',
    operation: 'update',
    authUid: 'studentA',
    emailVerified: true,
    payload: { score: 100 },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Video cache collection list scraping',
    collectionPath: 'videos',
    operation: 'list',
    authUid: 'studentA',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
  },
];
