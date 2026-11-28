# FS-03 — 10-minute presentation outline

Learning management system with live classes. Timings add up to 10:00. Every claim is backed by the [README](../README.md), [test results](test-results.md) or the [development log](../DEVELOPMENT_LOG.md).

## 1. Problem (1:00)

- Instructors need to publish courses with video, quizzes and live sessions; students need to find, buy, watch, be assessed and get proof of completion; the platform needs review control and revenue visibility.
- The hard parts are **video** (large uploads, adaptive streaming, access control), **trustworthy assessment** (answers must never reach the browser), **payments that apply exactly once**, and **real-time classes**.
- Brief scope: courses and lessons, review workflow, video pipeline, quizzes, progress, payments, certificates, live classes, revenue dashboard, tests, CI/CD.

## 2. Design (3:00)

- **Stack:** Node.js, Express 5, Prisma 7 on Postgres, BullMQ on Redis, FFmpeg, S3 + CloudFront, LiveKit, Razorpay, React + Vite.
- **Architecture slide:** the Mermaid diagram from the README.
- **Video pipeline:** browser uploads straight to S3 with a presigned URL (the API never carries the bytes) → confirm step checks size and magic bytes → BullMQ job → FFmpeg produces HLS 360p and 720p → CloudFront serves it with signed URLs → hls.js plays it with a quality menu and resume.
- **Cost-aware transcoding:** a Container Apps Job (2 vCPU / 4 GiB) billed only while a video is processed; the API starts it through a managed identity that can start that one job and nothing else.
- **Access rules:** instructors only touch their own courses (404 otherwise); lesson access requires enrollment; quiz answers never leave the server (a test scans every student response); LiveKit tokens are issued per role (instructor publishes, student only chats).
- **Payments:** Razorpay order tagged `app = "fs03"`; the signature check and the webhook both settle the order with one conditional update, so it applies once however they race.

## 3. Demo (2:00)

Use the live site with the seeded accounts (credentials come from the submission notes).

1. Catalog → a course page (outline, no lesson content) → enroll in a free course → the player with resume.
2. Take a quiz: only score and pass/fail come back.
3. Instructor view: the course builder (drag to reorder), the video status, the revenue dashboard.
4. Admin view: the review queue; Admin > Courses (edit a price; archive instead of delete once a course has sales); Admin > Payouts (mark a payout paid with a reference; it is a record of payouts made outside the app, no money moves) and the instructor's earnings page showing the same figures.
5. Live class: instructor and student in two windows, video and chat (show the join notice).
6. Public certificate verification page.

## 4. Challenges (2:00)

- **Stripe was not available** (onboarding in India is invite-only): Razorpay in test mode. The test account is shared with FS-04, so every event is tagged and untagged ones are acknowledged and ignored (with a test).
- **Event-driven scaling failed:** the KEDA Redis trigger could not reach the internal Redis, so the API now starts the transcode job itself, with start-up and hourly reconciliation to recover lost work and a stuck-job sweep.
- **Region policy:** the AWS account only allowed services in Sydney, so S3 is in ap-southeast-2 while the API is in Singapore (CloudFront and IAM are global).
- **Live classes:** the first production check failed (33/38) because the LiveKit key and secret belonged to a different project; found by the check, fixed, re-run to 38/38. Manual testing then showed instructors could not see who was in the class, which led to the attendee list.
- **Money had to add up on both sides.** Admin and instructor dashboards now read the same `Payment` and `Payout` rows (earned = pending + on hold + paid out, tested). Building the admin editor exposed a real bug: editing only a course title reset its price to free, because the update schema re-applied the create defaults; fixed with a regression test.
- **Honesty about what was not verified:** HLS quality switching in production was checked through signed playlists, not visually in a browser; chat history is not stored.

## 5. Results (1:30)

- **177 server tests and 91 client tests passing** (23 + 14 files), including payments (21), certificates (16), live (13) and the quiz-leak scan.
- Production checks through the live URL: 25/25 (first deployment), 13/13 (S3 + CloudFront), 39/39 (payments, revenue, certificates), 38/38 (live classes), 13/13 (admin controls); a real test-mode purchase and a two-window live class by hand.
- Transcoding: about 24 s of FFmpeg time per minute of video in production; an upload becomes playable in about 48 s with no manual step.
- CI/CD live: tests with real Postgres, Redis and FFmpeg; a merge to `main` builds the image, pushes it to ghcr and deploys the API and the transcode job using OIDC with a role limited to three resources.

## 6. Next steps (0:30)

- Persist live-class chat; lesson moves between sections; free preview lessons; course thumbnails.
- Start a failed transcode job sooner than hourly; split the worker's environment schema.
- Check HLS switching visually in production and test Safari on a real device.
- Route-level code splitting; account deletion.

## Questions to be ready for

- How do you stop students from sharing video links? (CloudFront URLs are signed, short-lived and scoped per asset folder; the API issues them only to entitled users.)
- What happens if the transcoder dies mid-job? (The job is retried by BullMQ; a stuck job is removed and re-queued by reconciliation, or marked FAILED after three attempts, and an instructor can retry.)
- Why no Stripe? (Not available to the account in India; Razorpay is the same flow in test mode.)
