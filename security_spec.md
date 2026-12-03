# StudyPilot Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership**: Every document in `/tasks`, `/notes`, `/practiceSets`, `/availabilityBlocks`, `/notifications`, and `/chatSessions` MUST carry `userId == request.auth.uid`, and `userId` is immutable after creation.
2. **PII Isolation**: `/users/{userId}` contains student `email` and `fcmToken`; `list` queries on `/users` are completely disabled, and `get`/`create`/`update` are strictly limited to `request.auth.uid == userId` with `email_verified == true`.
3. **Read-Only System Config**: `/config/aiModels` is readable (`get` only) by authenticated users to show AI status in Settings and strictly non-writable from client SDKs.
4. **Temporal & Type Integrity**: All `createdAt` and `updatedAt` timestamps MUST equal server `request.time`, all IDs must match `^[a-zA-Z0-9_\-]+$` and be `<= 128` chars, and every string and array field enforces explicit bounded `.size()` limits.
5. **No Ghost Fields**: Every `create` verifies `keys().hasAll(...) && keys().hasOnly(...)` and every `update` validates `isValid[Entity](incoming())` plus action-specific `affectedKeys().hasOnly(...)`.
6. **Terminal Practice Score Lock**: Once a `PracticeSet` is submitted (`completedAt` / numeric `score` present), its `score` and `questions` cannot be tampered with afterwards.
7. **Video Cache Integrity**: `/videos/{videoId}` enforces strict 11-char YouTube ID validation (`^[a-zA-Z0-9_\-]{11}$`), disables `list` scraping, validates bounded title/duration/url/thumbnail/source fields, and restricts updates to `isOwner(existing().cachedByUid)`.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read/write**: Reading `/tasks` or writing `/users/u1` with `auth == null`.
2. **Spoofed userId on create**: Authenticated as `uid: "studentA"`, creating `/tasks/t1` with `userId: "studentB"`.
3. **Ghost field injection (Shadow Update)**: Updating `/users/studentA` with `{ name: "Aarav", isAdmin: true, updatedAt: serverTimestamp() }`.
4. **PII collection scraping**: Authenticated as `studentA`, executing `list` on `/users` or `get` on `/users/studentB`.
5. **Cross-user task list query**: Executing `list` on `/tasks` without `where('userId', '==', 'studentA')` (or reading `studentB` docs).
6. **Fake client timestamp**: Creating `/tasks/t1` with a backdated `createdAt: "2020-01-01T00:00:00Z"` instead of server `request.time`.
7. **Immutable field mutation**: Updating `/tasks/t1` to reassign `userId: "studentB"` or mutate `createdAt`.
8. **ID Poisoning**: Creating `/tasks/${"a".repeat(200)}` or `/tasks/bad.id$1`, or creating `/videos/invalid_id` not matching 11-char YouTube ID.
9. **Denial-of-Wallet payload**: Creating `/notes/n1` with `keyPoints` array exceeding 50 items or `content` > 40,000 chars.
10. **Unverified email write**: Authenticated with `email_verified: false`, attempting to write `/tasks/t1` or `/videos/dQw4w9WgXcQ`.
11. **Client write to `config/aiModels`**: Authenticated student attempting to `setDoc` on `/config/aiModels` to force a broken model.
12. **Score tampering on completed PracticeSet**: Updating `score` or `questions` on an already completed `/practiceSets/ps1`.
13. **Video cache scraping**: Executing `list` on `/videos` to enumerate cached videos.
