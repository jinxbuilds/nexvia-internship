# FS-03 — Test results

Two kinds of evidence, kept apart: **re-run on 2026-11-28** (automated suites run again for this document) and **recorded in the log** (scripted production checks and manual tests, with the date they were run). Status labels follow [DEVELOPMENT_LOG.md](../DEVELOPMENT_LOG.md).

## Automated suites (re-run 2026-11-28, local)

| Package | Command | Result |
|---|---|---|
| server | `npm test` (Vitest + Supertest, real Postgres `fs03_test` and Redis, FFmpeg for the transcode test) | **177 passed, 0 failed**, 23 files |
| client | `npm test` (Vitest + React Testing Library + MSW) | **91 passed, 0 failed**, 14 files |
| server | `npm run typecheck`, `npm run build` | clean |
| client | `npm run typecheck`, `npm run build` | clean |

Environment: Windows 11, Docker Desktop (Postgres 16, Redis 7), Node.js 26. The same suites run in GitHub Actions on every pull request and push (see the README's CI/CD section).

### Server, per file

| File | Tests | Passed |
|---|---|---|
| `admin-courses.test.ts` | 5 | 5 |
| `auth.test.ts` | 8 | 8 |
| `catalog.test.ts` | 9 | 9 |
| `certificates.test.ts` | 16 | 16 |
| `grading.test.ts` | 9 | 9 |
| `instructor-courses.test.ts` | 13 | 13 |
| `job-starter.test.ts` | 7 | 7 |
| `lesson-access.test.ts` | 7 | 7 |
| `live.test.ts` | 13 | 13 |
| `orphans.test.ts` | 3 | 3 |
| `payments.test.ts` | 21 | 21 |
| `payouts.test.ts` | 5 | 5 |
| `progress.test.ts` | 4 | 4 |
| `quiz-leak.test.ts` | 3 | 3 |
| `revenue.test.ts` | 5 | 5 |
| `review.test.ts` | 5 | 5 |
| `transcode-failure.test.ts` | 3 | 3 |
| `transcode-ffmpeg.test.ts` | 4 | 4 |
| `transcode-queue.test.ts` | 5 | 5 |
| `transcode-state.test.ts` | 3 | 3 |
| `transcode-stuck.test.ts` | 4 | 4 |
| `video-s3.test.ts` | 12 | 12 |
| `video.test.ts` | 13 | 13 |
| **Total (23 files)** | **177** | **177** |

### Client, per file

| File | Tests | Passed |
|---|---|---|
| `admin.test.tsx` | 3 | 3 |
| `apiUrl.test.ts` | 3 | 3 |
| `auth.test.tsx` | 8 | 8 |
| `certificates.test.tsx` | 6 | 6 |
| `enroll.test.tsx` | 6 | 6 |
| `hlsPlayer.test.tsx` | 7 | 7 |
| `hlsSigning.test.ts` | 8 | 8 |
| `live.test.tsx` | 16 | 16 |
| `payments.test.tsx` | 6 | 6 |
| `quiz.test.tsx` | 4 | 4 |
| `revenue.test.tsx` | 4 | 4 |
| `videoProcessing.test.tsx` | 5 | 5 |
| `videoResume.test.tsx` | 10 | 10 |
| `videoUpload.test.tsx` | 5 | 5 |
| **Total (14 files)** | **91** | **91** |

### What the key suites prove

- `quiz-leak`: scans every student-facing response and finds no `isCorrect` or other answer field (checked to fail when `isCorrect` is deliberately added to the student query). `grading` covers scoring for single, multiple and true/false questions.
- `lesson-access`: only an enrolled student, the course's instructor or an admin reaches lesson content; others get 403 `NOT_ENROLLED` or 404.
- `instructor-courses` and `review`: another instructor's course, section or lesson returns 404; content is locked while in review; concurrent admin decisions cannot both succeed.
- `payments`: payment signature valid, invalid, tampered, replayed by another account or for another course; webhook signature missing, wrong or on an altered body; idempotency by event id and across `payment.captured` and `order.paid`; the confirmation and webhook racing; events from FS-04 on the shared Razorpay account (tagged `fs04`, untagged, subscriptions, unknown orders) acknowledged and ignored; amount mismatch; fee split for every amount from 100 to 5000.
- `certificates`: not issued at 99 %, issued once at 100 % even with concurrent calls, PDF stored, S3 key and 300-second presigned URL, owner-only download, public verification exposes only name, course, instructor and date.
- `payouts`: only admins manage payouts (instructors read their own, students get 403); one payout per PAID payment, created once when an order settles; PENDING ↔ HELD → PAID with a required reference, and PAID is final (409); the instructor's earned, pending, on hold and paid out equal the admin totals. The ledger records payouts made outside the app; no money moves.
- `admin-courses`: admin-only; lists every status and searches by title; edits a published course and writes an audit entry, while past payments keep their amounts; deletes a course without enrollments or payments, archives one that has them (hidden from the catalog, enrolled students keep access).
- `live`: state transitions and 409s, a failed room deletion keeps the session LIVE, token grants decoded from the signed JWT for instructor and student, 403 for non-enrolled students, other instructors and admins.
- `transcode-*`, `video*`, `job-starter`: upload validation and Range responses, S3 key layout and signed URLs, queue and FFmpeg output (HLS 360p and 720p), failure and retry, stuck-job recovery, starting the Container Apps job.

## Production checks (recorded in the log)

Scripted checks call the deployed app through the Vercel URL using throwaway `@example.test` accounts and courses. Nothing here was re-run for this document.

| Date | What | Result |
|---|---|---|
| 2026-11-21 | First deployment: catalog, auth and cookie flags, rate-limit key, free and paid enrollment, lesson access, quiz without answers, progress, admin review, 10 MB upload and Range streaming | 25/25 passed |
| 2026-11-23 | S3 + CloudFront: presigned upload straight to S3, signed playback, tampered and unsigned URLs refused, expiry; a browser `<video>` played and seeked | 13/13 scripted checks passed, plus browser check |
| 2026-11-24 | BullMQ + FFmpeg HLS transcoding and signed HLS delivery | Completed and tested (hls.js quality switching verified via signed playlists and segments, **not checked visually in a browser in production**) |
| 2026-11-27 | Payments, revenue dashboard, certificates | 39/39 passed, plus one real test-mode Razorpay purchase in a browser whose two webhook events were answered 200 |
| 2026-11-27 | Live classes: scheduling, tokens, grants, refusals, ending through the real LiveKit room deletion | 38/38 passed (the first run failed 33/38 because of a wrong LiveKit key; fixed and re-run, see the log) |
| 2026-11-27 | Live classes, manual two-window test in production: video, chat both ways, join/leave notices, end for everyone | worked |
| 2026-11-28 | Admin controls (`scripts/prod-admin-check.mjs`, run by the user): admin price edit shown in the catalog and reverted; one payout marked PAID, a second action refused (409); instructor and admin figures agree | 13/13 passed |
| 2026-11-27 | CI/CD: pull-request run and the `main` run after merge; deployed image tag equals the merge commit; `/api/health` 200 | Completed and tested |

CI run links: [pull request run](https://github.com/jinxbuilds/nexvia-internship/actions/runs/45957390729), [`main` run, attempt 2](https://github.com/jinxbuilds/nexvia-internship/actions/runs/45958005067) (attempt 1 tested and pushed the image, then failed at Azure login; fixed and re-run, see the README).

## Not tested

- The Razorpay Checkout window is mocked in the client tests; the scripted production check computes the signature itself. One real test-mode purchase was done by hand in the browser. Failed-payment and closed-window paths were not exercised in a browser.
- The live-class room component is replaced by a stand-in in the client tests (jsdom has no WebRTC); real connections were verified by hand in two browser windows.
- Quality switching of HLS playback was not checked visually in production (see above); Safari playback is implemented but not tested on a real device.
- No load or latency tests; the only performance figures are the local image-size, cold-start and transcoding numbers in the README.
