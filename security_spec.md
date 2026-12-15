# Security Specification & Threat Model (Group Planner - Shared To Do Reminders)

## 1. Data Invariants
1. **PII Isolation**: User profiles (`/users/{userId}`) contain email, mobileNumber, and gender. Only `userId == request.auth.uid` may read or write their profile. Invite documents (`/invites/{inviteCode}`) store only masked mobile digits (`inviteePhoneMasked`), never raw phone numbers or emails.
2. **Master Gate Membership**: Subcollections (`/events/{eventId}/tasks`, `/expenses`, `/media`, `/participants`) derive authorization from the parent `/events/{eventId}` `participantIds` list and the user's `/events/{eventId}/participants/{uid}` role document.
3. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` cannot be modified after creation. `createdAt` on create and `updatedAt` on update must equal `request.time`.
4. **Verified Phone Binding**: Profile writes require the server-issued `phone_verified` and `verified_mobile` claims, and `mobileNumber` must exactly match the verified number. OTP challenges are hashed, expiring, rate-limited and consumed atomically.
5. **Invite-Gated Joining**: A user can only join `/events/{eventId}` by atomically accepting a `pending` invite in `/invites/{inviteCode}` matching `eventId` and receiving the exact `assignedRole` and permissions specified on the invite (preventing self-promotion to `organizer`).
6. **Terminal State Locking**: Once an event reaches `status == 'archived'` or an invite reaches `status == 'accepted'` or `'revoked'`, non-owners/users cannot mutate it further.
7. **Strict Payload Boundaries**: Every string, number, and array size is bounded (`participantIds.size() <= 25`, `repeatDays.size() <= 7`, `splitAmongUids.size() <= 25`) and extra shadow fields are rejected via `keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/users/{uid}` or `/events/{eventId}`.
2. Cross-user PII read: User B attempting `get` on `/users/{userA}`.
3. Unverified email write: `email_verified: false` creating `/events/{eventId}`.
4. Identity spoofing: User B creating `/events/{eventId}` with `ownerId: userA`.
5. Shadow field injection: Creating `/users/{uid}` with extra field `isAdmin: true`.
6. ID poisoning: Creating `/events/{1500-char-id}` or invalid characters in document ID.
7. Self-role escalation: Invitee accepting a `'participant'` invite while writing `role: 'organizer'` to `/events/{eventId}/participants/{uid}`.
8. Uninvited join: User C updating `/events/{eventId}` `participantIds` directly without an atomic pending invite acceptance.
9. Viewer task mutation: A `'viewer'` participant trying to create or delete a task under `/events/{eventId}/tasks/{taskId}`.
10. Expense manipulation: Negative or zero expense `amount: -50` or empty `splitAmongUids`.
11. Timestamp forgery: Creating `/events/{eventId}` with a client-backdated `createdAt`.
12. Query scraping: Attempting `list` on `/users` or `/invites` without matching `inviterId == request.auth.uid`.
13. Phone spoofing: Updating `mobileNumber` without a matching server-issued `verified_mobile` claim.
14. Media disclosure: A non-member requesting an event media URL or an authenticated upload without event membership/permission.
15. Notification abuse: Sending a notification to an arbitrary UID outside the sender's event participant list.
16. Participant stale access: Deleting a participant subdocument without updating the parent participant list.
