# Play Store Release Checklist — Group Planner - Shared To Do Reminders

This checklist tracks release work; a checked item should be marked complete only after evidence is available.

## Phase 1 — Security and stability
- [x] Remove OTP preview from client responses; deliver OTP through configured Twilio integration.
- [x] Store OTP challenge hashes and expiry in Firestore; enforce resend and verification-attempt limits.
- [x] Validate event membership before relaying notifications and serving private media.
- [x] Apply per-user rate limiting to all AI endpoints.
- [x] Authenticate voice transcription requests before parsing the audio body.
- [x] Restrict task completion to the assigned member and expense settlement to the member settling their own share.
- [ ] Configure and test Firebase Admin credentials, Twilio credentials and production secrets.
- [ ] Deploy Firestore rules and run emulator-based authorization tests, including regression tests for existing users and event owners.
- [ ] Move uploads from local disk to private durable object storage before using ephemeral or multi-instance hosting.
- [x] Add server-side participant leave and recursive event deletion, including cleanup of local media files and invite/dispatch records.
- [ ] Test leave/deletion flows against production storage and validate cleanup after partial failures.

## Phase 2 — Reminder reliability
- [x] Improve client-side catch-up window after temporary tab suspension.
- [x] Add timezone-aware event occurrence calculation and a protected server-side dispatcher endpoint for recurring reminders and task due times.
- [ ] Deploy a Cloud Scheduler job to call the dispatcher every minute and verify delivery in production.
- [x] Add FCM token registration, foreground handling and a background messaging service worker.
- [ ] Configure VAPID credentials, Firebase Cloud Messaging and production service-worker delivery.
- [x] Add Firestore-backed delivery deduplication, snooze handling, event timezone policy and user notification preferences.
- [ ] Test delivery with the app closed, device offline, browser suspended and across timezones.
- **Important:** Background delivery code is present, but closed-app reminders are not production-ready until VAPID, FCM, Cloud Scheduler and hosting secrets are configured and end-to-end tested.

## Phase 3 — UI/UX
- [x] Align the onboarding title with the official app name.
- [ ] Complete mobile/tablet/desktop accessibility and usability review.
- [ ] Test keyboard navigation, screen readers, contrast, loading, empty, error and offline states.
- [ ] Validate all screens on real Android devices and common screen sizes.

## Phase 4 — Product features
- [x] Add birthday/anniversary annual reminders and a Shopping List event category using shared tasks.
- [x] Add structured task due date/time input and in-app alerts while the event detail screen remains open.
- [x] Add server-dispatched background due-time notifications for one-time tasks.
- [x] Add recurring task support and unit-test next occurrence calculations.
- [x] Store event timezone and support yearly birthday/anniversary recurrence.
- [x] Paginate the server scheduler and group member removal; client list pagination and scale testing remain.
- [ ] Test invitations, role changes, expense splits, media and Google Workspace flows end-to-end.

## Phase 5 — Store and production release
- [ ] Complete and publish the Privacy Policy at a stable public HTTPS URL.
- [ ] Complete Terms of Use and operator/support details.
- [x] Implement a recent-auth account deletion endpoint and Settings action for profiles, owned events, shared membership, invites, notifications and local media.
- [x] Implement personal data export.
- [ ] Test account deletion against production storage/backups.
- [ ] Complete Google Play Data safety form and app content declarations.
- [ ] Verify app signing, package ID, target SDK, permissions and release build.
- [ ] Prepare icon, feature graphic, screenshots, short/full descriptions and localized listing.
- [x] Add automated unit tests for reminder date, recurrence and time validation utilities.
- [x] Add integration, Firestore rules emulator and browser end-to-end tests.
- [ ] Run closed testing and resolve all critical/high issues before production rollout.
- [ ] Confirm production monitoring, backups, incident response and support process.

## Release gate

Do not submit to production until all unchecked security, privacy, notification, account-deletion, policy and store requirements have been resolved and verified.
