# Production deployment notes — Group Planner

## Required secrets and configuration

Configure these values in the production hosting secret manager. Do not commit real values.

- `GEMINI_API_KEY`: server-side Gemini key.
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`: SMS OTP delivery.
- `OTP_HASH_SECRET`: long random secret used to HMAC OTP challenges.
- `VITE_FIREBASE_VAPID_KEY`: Firebase Cloud Messaging Web Push public VAPID key. It is a public browser key, but must match the Firebase project.
- `REMINDER_CRON_SECRET`: long random secret used only by Cloud Scheduler.
- Firebase Admin runtime identity must have the least-privilege permissions needed for Authentication, Firestore and Firebase Cloud Messaging.

Generate server secrets with a secure random generator, for example `openssl rand -hex 32`. Keep the cron secret separate from the OTP hash secret.

## Firebase Cloud Messaging

1. Open Firebase Console → Project Settings → Cloud Messaging.
2. Configure Web Push certificates and copy the public VAPID key.
3. Set `VITE_FIREBASE_VAPID_KEY` in the build environment and rebuild the web app.
4. Confirm the deployed service worker at `/sw.js` imports `/firebase-messaging-sw.js`.
5. Sign in using HTTPS, grant browser notification permission, and enable Push Alerts in app Settings.
6. Confirm a token is registered under `users/{uid}/pushTokens` by the server.

## Scheduled reminder dispatcher

The server exposes `POST /api/internal/dispatch-reminders`. It is protected by `Authorization: Bearer $REMINDER_CRON_SECRET` and should be called once per minute.

Example Cloud Scheduler command (run in a trusted deployment shell after setting the variables):

```bash
gcloud scheduler jobs create http group-planner-reminder-dispatch \
  --location="$REGION" \
  --schedule="* * * * *" \
  --time-zone="Etc/UTC" \
  --uri="$APP_URL/api/internal/dispatch-reminders" \
  --http-method=POST \
  --headers="Authorization=Bearer $REMINDER_CRON_SECRET,Content-Type=application/json"
```

Use a dedicated Cloud Scheduler service account and restrict who can view or edit the job because its header contains a secret. Rotate the secret if it is exposed. The endpoint uses a five-minute catch-up window and Firestore dispatch records to avoid duplicate notifications. Review server logs and FCM delivery metrics after enabling it.

## Important release checks

- The app's existing local-disk media storage is not durable across ephemeral or multi-instance hosting. Migrate media to a private durable Cloud Storage bucket before production scaling.
- Deploy the latest `firestore.rules` and run the security test plan before allowing production traffic.
- Existing events created before timezone support may have no `timeZone` field. Edit those events to save the current IANA timezone, or run a reviewed migration before relying on background delivery.
- The scheduled dispatcher currently scans up to 500 active events and up to 200 tasks per event per invocation. Add pagination/queueing before exceeding these limits.
- Test reminders with the app closed, browser suspended, device offline, multiple timezones, and DST transitions.
