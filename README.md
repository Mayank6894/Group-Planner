# Group Planner - Shared To Do Reminders

A shared reminder and task planner for families, friends, trips and teams.

## Official app name
**Group Planner - Shared To Do Reminders**

## Development
1. Install Bun and run `bun install --frozen-lockfile`.
2. Configure Firebase web settings in `firebase-applet-config.json`.
3. Configure `GEMINI_API_KEY` for AI features.
4. Configure Firebase Admin runtime credentials for ID-token verification and Firestore access.
5. Configure Twilio `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER` for real SMS verification.
6. Run `bun run dev`.

## Checks
- `bun run test` runs automated reminder utility tests.
- `bun run lint` runs TypeScript checking.
- `bun run build` creates the production web/PWA build.

## Release documentation
- [Privacy Policy draft](docs/PRIVACY_POLICY_DRAFT.md) — fill all operator/contact placeholders and verify production data flows before publishing.
- [Terms of Use draft](docs/TERMS_OF_USE_DRAFT.md) — legal review and operator details required.
- [Five-phase / Play Store release checklist](docs/PLAY_STORE_RELEASE_CHECKLIST.md) — current verified work and remaining release gates.

## Production readiness
The current reminder checker runs only while the app is open. Closed-app reminders require a deployed scheduler, FCM/Web Push, service-worker push handling and production credentials. Uploads currently use local disk storage; use private Cloud Storage for ephemeral or horizontally scaled hosting. Deploy Firestore rules and run emulator authorization tests. Add account deletion/data export, privacy policy, terms, Data safety declarations, screenshots, store listing, signing and closed testing before Play Store submission.
