# Security regression test plan — Group Planner

Run these checks against a Firebase Emulator Suite project before production deployment. Do not use real customer data.

## Authentication and profile

- Unauthenticated users cannot read or write profiles, events, tasks, expenses, media metadata or notifications.
- A signed-in user without verified email and the server-issued `phone_verified` claim cannot create a profile or access verified-user writes.
- A user cannot set `otpVerified: true` without the server-issued phone claim, and the profile mobile number must exactly match the verified-mobile claim.
- Legacy users without the phone claim are routed through re-verification; their original profile creation time, UPI ID and preferred theme are preserved.
- Switching between Google accounts clears the in-memory Google Workspace access token from the previous account.
- OTP send responses never include the OTP; invalid, expired, replayed and over-attempt codes are rejected.
- OTP resend throttling is enforced across server restarts because challenge state is stored in Firestore.

## Event membership and roles

- A non-member cannot read event details or any event subcollection.
- A viewer cannot edit schedules, assign tasks, upload media or add expense splits.
- A participant cannot change another member's role or permissions.
- A participant leaving through the server endpoint is removed from both `participantIds` and the participant subcollection.
- Direct self-deletion of a participant document is denied.
- Only the organizer can archive or recursively delete an event.

## Tasks and expenses

- Only an authorized task assigner can create, edit or delete tasks.
- Only the assigned member can mark their task complete or reopen it.
- Only authorized expense managers can change expense details.
- A participant can mark only their own split as settled; they cannot settle another member's share.

## Notifications and media

- The notification relay rejects non-member senders and any recipient who is not a member of the specified event.
- Push tokens can only be registered or removed through an authenticated server endpoint.
- Media upload requires an authenticated event member with upload permission and a valid event ID.
- Media downloads require authentication and membership in the event owning the media.
- Media responses use private no-store caching; service-worker runtime caching must not cache private media.
- Unauthenticated oversized audio/media requests are rejected before body parsing.

## Account deletion

- A recent authentication event is required.
- Owned events and their subcollections are recursively deleted.
- Shared events remove the account from participant lists; assigned tasks and expense splits are reassigned/updated.
- Uploaded media, invites, push tokens, notifications, private profile and public profile are removed.
- Firebase Authentication account deletion occurs only after data cleanup succeeds.
- Verify partial-failure recovery and backups/retention obligations before production.

## Reminder delivery

- Scheduler calls without the cron secret are rejected.
- Event dispatch respects IANA timezone, recurrence, notify-before offset, snooze and completion state.
- Repeated scheduler calls do not send duplicate notifications for the same occurrence.
- Task notifications go only to the current assignee.
- Invalid or expired FCM tokens are removed after provider rejection.

## Automated regression suite
Run `bun run lint:rules` and `bun run test:rules` (Java 21). The suite currently covers atomic create/join, forbidden role and owner changes, invalid schedules, oversized data, private profiles and server-only collections. This is a prototype rules review, not a production security certification. Deploy to the configured **named** database only after staging verification.

## Release QA update (22 Dec 2026)
- Test owner/guest expense creation and settlement against real emulator rules.
- Reject foreign payer/split IDs, profile email spoofing and media metadata mismatches.
- WebSocket ID tokens travel in an authentication frame, not a logged query string; unauthenticated connections time out and sessions expire.
- Group removal uses bounded transactions and is regression-tested above the former 150-event limit. Open tasks are reassigned; historical completed work and expense obligations are not silently recalculated.
- Production container build includes a bundled Node server; the smoke test checks public routes and fail-closed privacy, signing and API behavior.
- Production collection-group indexes/TTL and private storage migration still require deployment and live verification.
