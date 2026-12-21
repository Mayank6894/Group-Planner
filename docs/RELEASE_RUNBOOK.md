# Group Planner: Shared To-Do — release gates

Full brand: **Group Planner - Shared To Do Reminders**. Store title: **Group Planner: Shared To-Do** (27 characters). Android application ID proposed in code: `com.mayankstudio.groupplanner`; confirm it is not already registered before creating the first Play listing. Android uses a Trusted Web Activity (TWA) to preserve the existing web app and browser Google sign-in. It needs a verified HTTPS deployment; it is not an offline native rewrite or an iOS binary.

## Build/test locally
- `bun install --frozen-lockfile`
- `bun run test`, `bun run lint`, `bun run lint:rules`, `bun run build`
- Java 21: `bun run test:rules` (Firestore emulator, demo project only)
- `bun run test:e2e` (bundled Chromium on Linux) (Auth/Firestore emulators, fixture accounts only). Set CHROMIUM_PATH for an installed compatible Chromium.
- Android SDK 36 + Gradle 8.13: `GROUP_PLANNER_ORIGIN=https://YOUR-VERIFIED-HOST gradle -p android :app:assembleDebug :app:lintDebug`
- Main-branch Android CI compiles against an intentionally nonfunctional example.invalid host for smoke checks only. For a usable APK, trigger Android build with the real verified HTTPS origin.

## Production setup — not performed by code commits
1. Back up the existing named Firestore DB and media. Review the rules and test with staging data. Deploy only with `firebase deploy --config firebase.production.json --only firestore:rules,firestore:indexes` to the **explicitly selected correct project**. Review Storage rules and IAM separately. Do not point the app at the default Firestore DB.
2. Provision Cloud Run or equivalent HTTPS host (Express server + Vite dist); configure Firebase Admin runtime identity, Twilio, OTP secret, VAPID public key, FCM, Gemini model and API key, private MEDIA_BUCKET, and REMINDER_CRON_SECRET. The app fails closed for production media unless the private bucket is configured.
3. Legacy media files need an audited migration: for each original trusted event-media association, copy object to private `event-media/<filename>` path and backfill `mediaUploads/<filename>` with eventId, uploadedByUid, MIME, kind and size. Unregistered legacy assets are deliberately denied rather than permitting cross-event retrieval. Do not blindly trust arbitrary client metadata. Configure orphan upload cleanup and retention.
4. Configure Cloud Scheduler every minute per DEPLOYMENT_AND_REMINDERS.md. Validate closed-app FCM delivery, duplicate prevention, offline behavior, timezones, notification permissions, quiet hours (suppression rather than delayed delivery), default 15-minute follow-up/30-minute organizer escalation, and delivery at scale. Group approval makes members available for future reminders; removal revokes access to existing group reminders. Test concurrent group membership edits and legacy completion migration.
5. Verify auth/OAuth domains, real OTP deliveries and regional SMS requirements, AI model availability, browser sign-in inside TWA, data export and deletion (including old backups, orphan storage, and shared data attribution).
6. Review the privacy notice/data retention with operator details and accurate provider disclosures; configure APP_OPERATOR_NAME, SUPPORT_EMAIL and PRIVACY_REVIEWED=true only after review. Public /privacy and /account-deletion endpoints must function on the deployed origin. Update terms and privacy inside the app and Play Data safety based on actual deployment. Third-party ad SDK is not enabled; optional curated, category-matched first-party sponsorship requires SPONSORS_JSON and real sponsor agreements. Sensitive health/insurance categories are excluded.
7. Create Google Play listing with the chosen title, review package ID, enable Play App Signing, create upload key securely (never commit). Set GitHub Actions encrypted secrets ANDROID_KEYSTORE_BASE64, ANDROID_STORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD. Set ANDROID_CERT_SHA256 on server using **Play App Signing** fingerprint; include debug/upload certificate only for authorized test builds. Check /.well-known/assetlinks.json on production and Android App Links verification. Trigger Android workflow with HTTPS origin and release=true for signed AAB. Verify actual Android target SDK policy at submission.
8. Prepare screenshots, feature graphic, reviewed icon/description, content rating, privacy/deletion links, Data Safety, ads declaration, app access reviewer instructions, and any personal developer account closed-test requirements. Use 20–25 real testers across both apps, collect opt-in and feedback per app; do not claim production readiness before all blockers are closed.

## Remaining device test matrix
- Sign-in, OTP resend/expiry, multiple accounts, logout, notification permission denial/allow, profile/deletion/export.
- Create/join/approve/reject/remove/leave group, personal/shared reminders, edits, recurring schedules, checklist, monthly short month, calendar, member roles, snooze, completion, seen and escalation.
- Media uploads and authorized downloads, task assignments (including recurrence), expenses/UPI, external contacts/calendar/Drive/Gmail, AI text/voice, share/export, error and offline recovery.
- Android small/large screens, app terminated, background/Doze, reboot, invalid tokens, notification deep links, TalkBack, contrast/keyboard, permissions, no leaks on account switch.
- No active sponsor should appear until curated sponsor configuration is provided. Real ads and revenue are not implied by implementation.
