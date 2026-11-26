# FS DriveLab Firestore Security Specification (Sign-In-Free Demo Mode)

## 1. Data Invariants
1. **Zero PII**: No `users` collection, emails, or personal identifiers are stored anywhere in Firestore. All documents in `/runs` contain strictly simulation telemetry, track/car configs, and weather conditions.
2. **Append-Only Contributions**: Contributors can create new run documents (`/runs/{runId}`) and attach immutable subcollection data (`/runs/{runId}/definition/main` and `/runs/{runId}/chunks/{chunkId}`) without signing in. Client-side `delete` is completely denied so visitors cannot wipe or tamper with contributed runs.
3. **Immutable Telemetry & One-Time Tag Enrichment**: Once created, core telemetry fields (`ticks`, `totalTime`, `conditions`, `events`, `createdAt`, etc.) and binary chunks are immutable. Only untagged runs (`!existing().geminiTagged`) can receive a one-time `update` adding Gemini tags (`tags`, `geminiTagged`, `summaryNote`, `updatedAt`).
4. **Subcollection Master Gate & Atomicity**: Documents under `/runs/{runId}/definition/{defId}` and `/runs/{runId}/chunks/{chunkId}` require a valid parent run document (`existsAfter` on `create`, `exists` on `get`), and `list` evaluates `resource.data.runId == runId` without `get()` lookups.
5. **Strict Schema & Bounds**: Every string, list, map, and binary `Bytes` chunk has strict `.size()` and type bounds, valid IDs (`^[a-zA-Z0-9_\-]+$`, <= 128 chars), and server timestamps (`request.time`).

## 2. Adversarial Payloads (All Must Return PERMISSION_DENIED)
1. **Ghost / Shadow Field Injection**: Create `/runs/run_abc` with an extra field `isAdmin: true`.
2. **ID Poisoning**: Create `/runs/bad..id$123` or a 500-character document ID.
3. **Denial-of-Wallet Oversized String**: Create `/runs/run_abc` with `summaryNote` > 1000 chars or `trackName` > 128 chars.
4. **Unbounded Array Attack**: Create `/runs/run_abc` with `tags` array length > 100 or `events` array length > 500.
5. **Client-Forged Timestamp**: Create `/runs/run_abc` with `createdAt` set to a past client `Timestamp` instead of `serverTimestamp()`.
6. **Public Delete Attack**: Attempt `deleteDoc` on `/runs/run_abc`, `/definition/main`, or `/chunks/inputs_0`.
7. **Result / Telemetry Tampering**: Update `/runs/run_abc` changing `totalTime`, `valid`, `coneHits`, or `createdAt`.
8. **Re-Tagging Tampered Run**: Update `/runs/run_abc` when `existing().geminiTagged == true`.
9. **Oversized Binary Chunk**: Create `/runs/run_abc/chunks/inputs_0` with `payload` > 600 KB.
10. **Orphaned Subcollection Write**: Create `/runs/nonexistent/chunks/inputs_0` without an accompanying parent `/runs/nonexistent`.
11. **Invalid Discipline / Status Enum**: Create `/runs/run_abc` with `status: "hacked"` or `trackDiscipline: "other"`.
12. **PII / Arbitrary Collection Write**: Attempt to write `/users/u1` or `/secrets/s1` (blocked by global catch-all deny).
