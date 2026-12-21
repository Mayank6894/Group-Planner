import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import { getDueEventOccurrence, isTaskDueInWindow, isQuietTime, nextRecurringTaskDue } from './src/utils/scheduling';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';

dotenv.config();

const geminiApiKey = process.env.GEMINI_API_KEY || '';
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

const ttsAi = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseAppletConfig;
  } catch {
    return {};
  }
}

const localTest = process.env.NODE_ENV !== 'production' && process.env.GROUP_PLANNER_TEST_EMULATOR === 'true' && !!process.env.FIRESTORE_EMULATOR_HOST && !!process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firebaseConfig = localTest ? {projectId:'demo-group-planner',firestoreDatabaseId:'(default)'} : loadFirebaseConfig();
const isValidProject =
  typeof firebaseConfig.projectId === 'string' &&
  firebaseConfig.projectId.length > 0 &&
  firebaseConfig.projectId !== 'remixed-project-id';

const adminApp = isValidProject
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseConfig.projectId })
  : null;
const adminDb = adminApp ? getFirestore(adminApp, firebaseConfig.firestoreDatabaseId || '(default)') : null;

interface AuthenticatedRequest extends Request {
  authUid?: string;
  authEmail?: string;
  authTime?: number;
}

async function verifyBearerToken(token: string): Promise<{ uid: string; email: string; authTime: number } | null> {
  if (!adminApp || !token) return null;
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token, true);
    return {
      uid: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : '',
      authTime: Number(decoded.auth_time || 0),
    };
  } catch {
    return null;
  }
}

async function requireFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Missing Authorization Bearer token' });
    return;
  }
  const verified = await verifyBearerToken(match[1]);
  if (!verified) {
    res.status(401).json({ error: 'Invalid or expired authentication token' });
    return;
  }
  req.authUid = verified.uid;
  req.authEmail = verified.email;
  req.authTime = verified.authTime;
  next();
}

const aiRateBuckets = new Map<string, { startedAt: number; count: number }>();
function rateLimitAi(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const uid = req.authUid;
  if (!uid) { res.status(401).json({ error: 'Authentication required.' }); return; }
  const now = Date.now();
  const bucket = aiRateBuckets.get(uid);
  if (!bucket || now - bucket.startedAt >= 600000) {
    aiRateBuckets.set(uid, { startedAt: now, count: 1 });
    next();
    return;
  }
  if (bucket.count >= 20) {
    res.status(429).json({ error: 'AI usage limit reached. Please wait a few minutes and try again.' });
    return;
  }
  bucket.count += 1;
  if (aiRateBuckets.size > 10000) {
    for (const [key, value] of aiRateBuckets) {
      if (now - value.startedAt >= 600000) aiRateBuckets.delete(key);
    }
  }
  next();
}

// OTP challenge stored in Firestore with TTL and rate limiting
interface OtpRecord {
  codeHash: string;
  mobileNumber: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
  sentCount: number;
}


function hashOtp(uid: string, mobile: string, code: string, pepper: string): string {
  return crypto.createHmac('sha256', pepper).update(`${uid}:${mobile}:${code}`).digest('hex');
}

// Media upload directory
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const mediaBucket = process.env.MEDIA_BUCKET && adminApp ? getStorage(adminApp).bucket(process.env.MEDIA_BUCKET) : null;
async function deleteMediaObject(filename:string,eventId:string) {
  if (!adminDb || !/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(filename))return;
  const ref=adminDb.collection('mediaUploads').doc(filename);
  const rec=(await ref.get()).data();
  // Never delete a file based only on a client-written URL.
  if(!rec||rec.eventId!==eventId)return;
  if(mediaBucket)await mediaBucket.file('event-media/'+filename).delete({ignoreNotFound:true});
  const local=path.resolve(UPLOAD_DIR,filename);if(local.startsWith(UPLOAD_DIR+path.sep)&&fs.existsSync(local))fs.unlinkSync(local);
  await ref.delete();
}


const ALLOWED_MIME_MAP: Record<string, { ext: string; kind: 'photo' | 'video' | 'audio' }> = {
  'image/jpeg': { ext: 'jpg', kind: 'photo' },
  'image/jpg': { ext: 'jpg', kind: 'photo' },
  'image/png': { ext: 'png', kind: 'photo' },
  'image/webp': { ext: 'webp', kind: 'photo' },
  'image/gif': { ext: 'gif', kind: 'photo' },
  'video/mp4': { ext: 'mp4', kind: 'video' },
  'video/webm': { ext: 'webm', kind: 'video' },
  'video/quicktime': { ext: 'mov', kind: 'video' },
  'audio/mpeg': { ext: 'mp3', kind: 'audio' },
  'audio/mp3': { ext: 'mp3', kind: 'audio' },
  'audio/mp4': { ext: 'm4a', kind: 'audio' },
  'audio/webm': { ext: 'webm', kind: 'audio' },
  'audio/ogg': { ext: 'ogg', kind: 'audio' },
  'audio/wav': { ext: 'wav', kind: 'audio' },
};

const EXT_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
};

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', 'http://localhost');
      if (reqUrl.pathname === '/ws') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
        return;
      }
      const protocol = request.headers['sec-websocket-protocol'];
      if (protocol === 'vite-hmr' || protocol === 'vite-ping') {
        return;
      }
    } catch {
      // malformed URL
    }
    socket.destroy();
  });

  // Send push notifications only to users who opted in and still own a valid FCM token.
  async function sendPushToUsers(uids: string[], title: string, body: string, eventId: string, dispatchId: string): Promise<number> {
    if (!adminDb || !adminApp) return 0;
    const tokenRecords: Array<{ uid: string; id: string; token: string }> = [];
    for (const uid of [...new Set(uids)].slice(0, 25)) {
      const userSnap = await adminDb.collection('users').doc(uid).get();
      if (!userSnap.exists || userSnap.data()?.notificationsEnabled !== true || isQuietTime(userSnap.data()!,new Date())) continue;
      const tokenSnap = await adminDb.collection('users').doc(uid).collection('pushTokens').get();
      for (const tokenDoc of tokenSnap.docs) {
        const token = tokenDoc.data().token;
        const owner = (await adminDb.collection('pushTokenOwners').doc(tokenDoc.id).get()).data();
        if (owner?.uid !== uid) continue;
        if (typeof token === 'string' && token.length > 30) tokenRecords.push({ uid, id: tokenDoc.id, token });
      }
    }
    let delivered = 0;
    const messaging = getMessaging(adminApp);
    for (let i = 0; i < tokenRecords.length; i += 500) {
      const chunk = tokenRecords.slice(i, i + 500);
      const result = await messaging.sendEachForMulticast({
        tokens: chunk.map((record) => record.token),
        data: { eventId, dispatchId, url: '/?event='+encodeURIComponent(eventId), title, body },
        webpush: { headers: { Urgency:'high', TTL:'3600' } },
      });
      delivered += result.successCount;
      const invalid = result.responses.flatMap((response, index) =>
        !response.success && ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(response.error?.code || '')
          ? [chunk[index]]
          : []
      );
      await Promise.all(invalid.map((record) =>
        adminDb!.collection('users').doc(record.uid).collection('pushTokens').doc(record.id).delete()
      ));
    }
    return delivered;
  }

  async function claimDispatch(dispatchId: string, data: Record<string, unknown>): Promise<boolean> {
    if (!adminDb) return false;
    const ref = adminDb.collection('notificationDispatches').doc(dispatchId);
    return adminDb.runTransaction(async (tx) => {
      const existing = await tx.get(ref);
      const record=existing.data();
      if(record?.status==='sent'||(record?.status==='sending'&&Date.now()-Number(record.createdAt||0)<120000))return false;
      tx.set(ref,{...data,status:'sending',createdAt:Date.now(),expiresAt:new Date(Date.now()+90*24*60*60*1000)});
      return true;
    });
  }

  // Connected WebSocket clients per UID
  const clientsByUid = new Map<string, Set<WebSocket>>();

  function registerSocket(uid: string, ws: WebSocket) {
    let set = clientsByUid.get(uid);
    if (!set) {
      set = new Set();
      clientsByUid.set(uid, set);
    }
    set.add(ws);
  }

  function unregisterSocket(uid: string | null, ws: WebSocket) {
    if (!uid) return;
    const set = clientsByUid.get(uid);
    if (set) {
      set.delete(ws);
      if (set.size === 0) clientsByUid.delete(uid);
    }
  }

  wss.on('connection', async (ws, req) => {
    let authedUid: string | null = null;
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      const token = reqUrl.searchParams.get('token') || '';
      if (token) {
        const verified = await verifyBearerToken(token);
        if (verified) {
          authedUid = verified.uid;
          registerSocket(authedUid, ws);
          ws.send(JSON.stringify({ type: 'connected', uid: authedUid }));
        }
      }
    } catch {
      // wait for auth message
    }

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const verified = await verifyBearerToken(msg.token);
          if (verified) {
            if (authedUid && authedUid !== verified.uid) {
              unregisterSocket(authedUid, ws);
            }
            authedUid = verified.uid;
            registerSocket(authedUid, ws);
            ws.send(JSON.stringify({ type: 'connected', uid: authedUid }));
          }
        } else if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      unregisterSocket(authedUid, ws);
    });
  });

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'group-planner-server', ts: Date.now() });
  });

  // Store listing web resources. Never expose secrets or invent a support address.
  const htmlEscape=(v:string)=>v.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const legalPage=(title:string,body:string)=>`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} | Group Planner</title><style>body{font:16px system-ui;max-width:720px;margin:3rem auto;padding:0 1.2rem;line-height:1.6;color:#1a2421}a{color:#2d6a5e}</style></head><body><h1>${title}</h1>${body}<p><a href="/">Open Group Planner</a></p></body></html>`;
  app.get('/account-deletion',(_req,res)=>res.type('html').send(legalPage('Account deletion','<p>You can request deletion of your Group Planner account and associated data without installing the Android app. Sign in to your account in your browser and confirm permanent deletion. You may need to sign in again for security.</p><p><a href="/?deleteAccount=1">Continue to account deletion</a></p>')));
  app.get('/privacy',(_req,res)=>{
    const contact=process.env.SUPPORT_EMAIL||'';
    const operator=process.env.APP_OPERATOR_NAME||'';
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)||!operator||process.env.PRIVACY_REVIEWED!=='true'){
      res.status(503).type('html').send(legalPage('Privacy policy','<p>The production privacy notice is not yet published. This application is still in testing.</p>'));return;
    }
    res.type('html').send(legalPage('Privacy policy',`<p>Group Planner - Shared To Do Reminders is operated by ${htmlEscape(operator)}. Contact: <a href="mailto:${htmlEscape(contact)}">${htmlEscape(contact)}</a>.</p><h2>Data used by the app</h2><p>We process account name, email, verified phone, reminder and task details, group membership, shared notes, expense data and optional media to provide the requested services. Optional Google Workspace permissions are used only for selected integrations. Firebase provides authentication, database and notifications; Twilio provides SMS verification; optional AI requests are processed by Gemini. Shared event details are visible to authorized members. Approved contextual sponsor links are optional and do not require sharing reminder contents with sponsors.</p><h2>Retention and deletion</h2><p>Active account data is kept to provide the service. You can request deletion from account settings or <a href="/account-deletion">this web page</a>. Limited security or backup records may be retained where necessary, as described in the operator's reviewed retention process. Contact the operator to ask about access, correction or deletion.</p>`));
  });
  app.get('/.well-known/assetlinks.json',(_req,res)=>{
    const fingerprints=(process.env.ANDROID_CERT_SHA256||'').split(',').map(x=>x.trim().toUpperCase()).filter(x=>/^([A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(x));
    if(!fingerprints.length){res.status(503).json({error:'Android signing fingerprints not configured'});return;}
    res.json([{relation:['delegate_permission/common.handle_all_urls'],target:{namespace:'android_app',package_name:'com.mayankstudio.groupplanner',sha256_cert_fingerprints:fingerprints}}]);
  });
  app.get('/api/sponsors',(_req,res)=>{
    try{
      const items=JSON.parse(process.env.SPONSORS_JSON||'[]');
      if(!Array.isArray(items)){res.json([]);return;}
      res.json(items.filter(x=>x&&['family','office','trip','school','daily','bills','errands','shopping','birthday'].includes(x.category)&&typeof x.title==='string'&&typeof x.description==='string'&&typeof x.url==='string'&&/^https:\/\//.test(x.url)).slice(0,20).map(x=>({category:x.category,title:x.title.slice(0,70),description:x.description.slice(0,140),url:x.url.slice(0,2048)})));
    }catch{res.json([]);}
  });
  app.get('/api/account/export',requireFirebaseAuth,async(req:AuthenticatedRequest,res)=>{
    try{
      if(!adminDb){res.status(503).json({error:'Database unavailable'});return;}
      const uid=req.authUid!;
      const [profile,events,groups]=await Promise.all([adminDb.collection('users').doc(uid).get(),adminDb.collection('events').where('participantIds','array-contains',uid).get(),adminDb.collection('groups').where('memberIds','array-contains',uid).get()]);
      const reminders=await Promise.all(events.docs.map(async d=>({id:d.id,title:d.data().title,description:d.data().ownerId===uid?d.data().description:undefined,category:d.data().category,startDate:d.data().startDate,reminderTime:d.data().reminderTime,memberState:(await d.ref.collection('memberStates').doc(uid).get()).data(),myTasks:(await d.ref.collection('tasks').where('assigneeUid','==',uid).get()).docs.map(t=>({id:t.id,...t.data()}))})));
      res.setHeader('Cache-Control','private,no-store');res.setHeader('Content-Disposition','attachment; filename="group-planner-data.json"');
      res.json({exportedAt:new Date().toISOString(),profile:profile.data(),reminders,groups:groups.docs.map(g=>({id:g.id,name:g.data().name,category:g.data().category,role:g.data().ownerId===uid?'organizer':'member'}))});
    }catch(e){console.error('Export failed',e);res.status(503).json({error:'Could not export account data.'});}
  });

  // Phone OTP is delivered by Twilio. Codes are hashed and persisted in Firestore.
  app.post('/api/otp/send', express.json({ limit: '16kb' }), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUid!;
    const rawMobile = typeof req.body?.mobileNumber === 'string' ? req.body.mobileNumber.trim() : '';
    const mobile = rawMobile.replace(/[\s\-()]/g, '');
    if (!/^\+[1-9][0-9]{6,14}$/.test(mobile)) {
      res.status(400).json({ error: 'Please enter a valid international mobile number.' }); return;
    }
    const sid = process.env.TWILIO_ACCOUNT_SID || '';
    const secret = process.env.TWILIO_AUTH_TOKEN || '';
    const from = process.env.TWILIO_FROM_NUMBER || '';
    if (!adminDb || !sid || !secret || !from) {
      res.status(503).json({ error: 'SMS verification is not configured. Please contact the app administrator.' }); return;
    }
    try {
      const ref = adminDb.collection('otpChallenges').doc(uid);
      const now = Date.now();
      const code = String(crypto.randomInt(100000, 1000000));
      const codeHash = hashOtp(uid, mobile, code, process.env.OTP_HASH_SECRET || secret);
      const phoneRef = adminDb.collection('otpPhoneLimits').doc(crypto.createHmac('sha256', process.env.OTP_HASH_SECRET || secret).update(mobile).digest('hex'));
      const permitted = await adminDb.runTransaction(async (tx) => {
        const old = (await tx.get(ref)).data();
        const phone = (await tx.get(phoneRef)).data();
        const recent = (record: FirebaseFirestore.DocumentData | undefined) => record && now - Number(record.windowStartedAt || 0) < 600000;
        if ((old && now - Number(old.lastSentAt || 0) < 30000) ||
            (phone && now - Number(phone.lastSentAt || 0) < 30000) ||
            (recent(old) && Number(old?.sentCount || 0) >= 5) ||
            (recent(phone) && Number(phone?.sentCount || 0) >= 5)) return false;
        tx.set(ref, { mobileNumber: mobile, codeHash, expiresAt: now + 300000, attempts: 0, lastSentAt: now,
          windowStartedAt: recent(old) ? old?.windowStartedAt : now, sentCount: recent(old) ? Number(old?.sentCount || 0) + 1 : 1 });
        tx.set(phoneRef, { lastSentAt: now, windowStartedAt: recent(phone) ? phone?.windowStartedAt : now,
          sentCount: recent(phone) ? Number(phone?.sentCount || 0) + 1 : 1, expiresAt: new Date(now + 600000) });
        return true;
      });
      if (!permitted) { res.status(429).json({ error: 'Please wait before requesting another code.' }); return; }
      const form = new URLSearchParams({ To: mobile, From: from, Body: `Your Group Planner verification code is ${code}. It expires in 5 minutes. Do not share it.` });
      const sms = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${sid}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      });
      if (!sms.ok) {
        console.error('Twilio OTP send failed:', sms.status);
        res.status(502).json({ error: 'SMS provider could not send the code. Please try again.' }); return;
      }
      res.json({ ok: true, expiresInSeconds: 300, mobileNumber: mobile });
    } catch (error) {
      console.error('OTP send error:', error);
      res.status(503).json({ error: 'Unable to send OTP right now.' });
    }
  });

  app.post('/api/otp/verify', express.json({ limit: '16kb' }), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.authUid!;
    const mobile = (typeof req.body?.mobileNumber === 'string' ? req.body.mobileNumber.trim() : '').replace(/\s/g, '').replace(/[()]/g, '').replace(/-/g, '');
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!/^[0-9]{6}$/.test(code)) { res.status(400).json({ error: 'Enter the 6-digit OTP code.' }); return; }
    const otpPepper = process.env.OTP_HASH_SECRET || process.env.TWILIO_AUTH_TOKEN || '';
    if (!adminDb || !adminApp || !otpPepper) { res.status(503).json({ error: 'Phone verification service is unavailable.' }); return; }
    try {
      const ref = adminDb.collection('otpChallenges').doc(uid);
      const verification = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { error: 'No active OTP found. Request a new code.', status: 400 };
        const record = snap.data()!;
        if (record.consumed === true || Date.now() > Number(record.expiresAt || 0)) {
          return { error: 'OTP expired. Request a new code.', status: 400 };
        }
        if (record.mobileNumber !== mobile) return { error: 'Mobile number does not match the requested code.', status: 400 };
        const attempts = Number(record.attempts || 0);
        if (attempts >= 5) {
          return { error: 'Too many failed attempts. Request a new OTP.', status: 429 };
        }
        const candidate = Buffer.from(hashOtp(uid, mobile, code, otpPepper), 'hex');
        const expected = Buffer.from(String(record.codeHash || ''), 'hex');
        if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) {
          tx.update(ref, { attempts: attempts + 1 });
          return { error: 'Incorrect OTP code. Please try again.', status: 400 };
        }
        tx.update(ref, { consumed: true, codeHash: '' });
        return { verified: true as const };
      });
      if (!('verified' in verification)) {
        res.status(verification.status || 400).json({ error: verification.error || 'OTP verification failed.' });
        return;
      }
      const auth = getAuth(adminApp);
      const user = await auth.getUser(uid);
      await auth.setCustomUserClaims(uid, { ...(user.customClaims || {}), phone_verified: true, verified_mobile: mobile });
      res.json({ verified: true, verifiedAt: new Date().toISOString(), refreshToken: true });
    } catch (error) {
      console.error('OTP verify error:', error);
      res.status(503).json({ error: 'Unable to verify OTP right now.' });
    }
  });

  // Real-time push notification relay over WebSockets
  app.post('/api/notify', express.json({ limit: '32kb' }), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId : '';
    const requestedTargets: unknown[] = Array.isArray(req.body?.targetUids) ? req.body.targetUids : [];
    if (!adminDb || !/^[a-zA-Z0-9_-]{1,128}$/.test(eventId) || requestedTargets.length > 25) {
      res.status(400).json({ error: 'Invalid event or recipient list.' }); return;
    }
    try {
      const eventSnap = await adminDb.collection('events').doc(eventId).get();
      const event = eventSnap.data();
      const memberIds: string[] = Array.isArray(event?.participantIds) ? event!.participantIds.filter((id: unknown): id is string => typeof id === 'string') : [];
      if (!eventSnap.exists || !memberIds.includes(req.authUid!)) {
        res.status(403).json({ error: 'You are not a participant in this event.' }); return;
      }
      const targetUids = [...new Set(requestedTargets.filter((uid): uid is string =>
        typeof uid === 'string' && uid !== req.authUid && memberIds.includes(uid)
      ))];
      if (targetUids.length !== requestedTargets.length) {
        res.status(403).json({ error: 'One or more recipients are not members of this event.' }); return;
      }
      const title = typeof req.body?.title === 'string' ? req.body.title.slice(0, 120) : 'Group Planner Reminder';
      const body = typeof req.body?.body === 'string' ? req.body.body.slice(0, 300) : '';
      const kind = typeof req.body?.kind === 'string' ? req.body.kind.slice(0, 32) : 'reminder';
      const payload = JSON.stringify({ type: 'push_notification', eventId, title, body, kind, senderUid: req.authUid, timestamp: Date.now() });
      let delivered = 0;
      for (const targetUid of targetUids) {
        const sockets = clientsByUid.get(targetUid);
        if (!sockets) continue;
        for (const client of sockets) if (client.readyState === WebSocket.OPEN) { client.send(payload); delivered += 1; }
      }
      const pushCount=await sendPushToUsers(targetUids,'Group Planner update','You have new shared activity.',eventId,crypto.randomUUID());
      res.json({ ok: true, delivered:delivered+pushCount });
    } catch (error) {
      console.error('Notification relay failed:', error);
      res.status(503).json({ error: 'Notification service is temporarily unavailable.' });
    }
  });

  // Shared Media Upload (Photo, Short Video, Audio)
  app.post(
    '/api/media/upload',
    requireFirebaseAuth,
    express.raw({ type: '*/*', limit: '16mb' }),
    async (req: AuthenticatedRequest, res) => {
      const eventId = String(req.headers['x-event-id'] || '');
      if (!adminDb || !/^[a-zA-Z0-9_-]{1,128}$/.test(eventId)) { res.status(400).json({ error: 'A valid event ID is required.' }); return; }
      const eventSnap = await adminDb.collection('events').doc(eventId).get();
      const event = eventSnap.data();
      const participant = await adminDb.collection('events').doc(eventId).collection('participants').doc(req.authUid!).get();
      if (!eventSnap.exists || !Array.isArray(event?.participantIds) || !event!.participantIds.includes(req.authUid) || (event?.ownerId !== req.authUid && (participant.data()?.role==='viewer'||participant.data()?.canUploadMedia !== true))) {
        res.status(403).json({ error: 'You do not have permission to upload media to this event.' }); return;
      }
      const rawMimeHeader = String(req.headers['x-mime-type'] || req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const mediaSpec = ALLOWED_MIME_MAP[rawMimeHeader];
      if (!mediaSpec) {
        res.status(400).json({
          error: 'Unsupported media format. Please upload a photo (JPG/PNG/WebP/GIF), short video (MP4/WebM/MOV), or audio clip (MP3/M4A/WebM/OGG/WAV).',
        });
        return;
      }

      const buf = req.body;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        res.status(400).json({ error: 'Uploaded file is empty.' });
        return;
      }
      if (buf.length > 16 * 1024 * 1024) {
        res.status(413).json({ error: 'File exceeds 16 MB limit.' });
        return;
      }

      const safeFileName = `${crypto.randomUUID()}.${mediaSpec.ext}`;
      const resolvedPath = path.resolve(UPLOAD_DIR, safeFileName);
      if (!resolvedPath.startsWith(UPLOAD_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid target file path.' });
        return;
      }

      try {
        if(mediaBucket) await mediaBucket.file('event-media/'+safeFileName).save(buf,{resumable:false,contentType:rawMimeHeader,metadata:{cacheControl:'private,no-store'}});
        else if(process.env.NODE_ENV==='production'){res.status(503).json({error:'Private media storage is not configured.'});return;}
        else fs.writeFileSync(resolvedPath,buf);
        await adminDb.collection('mediaUploads').doc(safeFileName).set({eventId,uploadedByUid:req.authUid,kind:mediaSpec.kind,mimeType:rawMimeHeader,sizeBytes:buf.length,createdAt:new Date()});
      }catch(error){console.error('Media storage failed',error);res.status(503).json({error:'Could not save private media.'});return;}
      res.json({
        ok: true,
        url: `/api/media/${safeFileName}`,
        kind: mediaSpec.kind,
        mimeType: rawMimeHeader,
        sizeBytes: buf.length,
      });
    },
  );

  // Serve Shared Media with Range Support (for video/audio scrubbing)
  app.get('/api/media/:filename', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(filename)) {
      res.status(400).json({ error: 'Invalid media identifier.' });
      return;
    }
    const resolvedPath = path.resolve(UPLOAD_DIR, filename);
    if (!resolvedPath.startsWith(UPLOAD_DIR + path.sep) || !adminDb) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }

    try {
      const record=(await adminDb.collection('mediaUploads').doc(filename).get()).data();
      if(!record||typeof record.eventId!=='string'){res.status(404).json({error:'Media record unavailable. Legacy assets require migration.'});return;}
      const eventSnap=await adminDb.collection('events').doc(record.eventId).get();
      const members=eventSnap.data()?.participantIds;
      if(!eventSnap.exists||!Array.isArray(members)||!members.includes(req.authUid)){res.status(403).json({error:'You do not have access to this media.'});return;}
    } catch (error) {
      console.error('Media authorization failed:', error);
      res.status(503).json({ error: 'Media access is temporarily unavailable.' }); return;
    }
    const ext = path.extname(filename).slice(1).toLowerCase();
    const contentType = EXT_MIME_MAP[ext] || 'application/octet-stream';
    const cloudFile=mediaBucket?.file('event-media/'+filename);
    let total:number;
    try{
      if(cloudFile)total=Number((await cloudFile.getMetadata())[0].size);
      else if(fs.existsSync(resolvedPath))total=fs.statSync(resolvedPath).size;
      else {res.status(404).json({error:'Media file not found.'});return;}
    }catch{res.status(404).json({error:'Media file not found.'});return;}
    const stream=(range?:{start:number;end:number})=>{
      const reader=cloudFile?cloudFile.createReadStream(range||{}):fs.createReadStream(resolvedPath,range);
      reader.on('error',()=>{if(!res.headersSent)res.status(503).end();else res.destroy();});
      reader.pipe(res);
    };
    const range = req.headers.range;

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Authorization');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start >= total || end >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('Content-Type', contentType);
      stream({start,end});
      return;
    }

    res.setHeader('Content-Length', String(total));
    res.setHeader('Content-Type', contentType);
    stream();
  });

  app.post('/api/events/:eventId/media/:mediaId/delete',requireFirebaseAuth,async(req:AuthenticatedRequest,res)=>{
    try{
      const eventId=String(req.params.eventId),mediaId=String(req.params.mediaId);
      if(!adminDb||![eventId,mediaId].every(id=>/^[a-zA-Z0-9_-]{1,128}$/.test(id))){res.status(400).json({error:'Invalid media ID.'});return;}
      const event=adminDb.collection('events').doc(eventId),ref=event.collection('media').doc(mediaId);
      const [e,m]=await Promise.all([event.get(),ref.get()]);
      const d=e.data(),item=m.data();
      if(!d||!item||!d.participantIds.includes(req.authUid)||(d.ownerId!==req.authUid&&item.uploadedByUid!==req.authUid)){res.status(403).json({error:'Not authorized to delete media.'});return;}
      await deleteMediaObject(String(item.url).split('/').pop()||'',eventId);await ref.delete();
      res.json({ok:true});
    }catch(e){console.error('Media deletion failed',e);res.status(503).json({error:'Could not delete media.'});}
  });

  // Account deletion requires a recent sign-in and removes owned/shared data before deleting Auth.
  app.post('/api/account/delete', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    if (!adminDb || !adminApp) { res.status(503).json({ error: 'Account deletion service is unavailable.' }); return; }
    if (!req.authTime || Date.now() / 1000 - req.authTime > 300) {
      res.status(401).json({ error: 'For security, sign out and sign in again before deleting your account.' }); return;
    }
    const uid = req.authUid!;
    try {
      const ownedEvents = await adminDb.collection('events').where('ownerId', '==', uid).get();
      for (const eventDoc of ownedEvents.docs) {
        const media = await eventDoc.ref.collection('media').get();
        for (const item of media.docs) {
          const filename = String(item.data().url || '').split('/').pop() || '';
          if (/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(filename)) {
            await deleteMediaObject(filename,eventDoc.id);
          }
        }
        const invites = await adminDb.collection('invites').where('eventId', '==', eventDoc.id).get();
        await Promise.all(invites.docs.map((item) => item.ref.delete()));
        await adminDb.recursiveDelete(eventDoc.ref);
      }

      const joinedEvents = await adminDb.collection('events').where('participantIds', 'array-contains', uid).get();
      for (const eventDoc of joinedEvents.docs) {
        const event = eventDoc.data();
        if (event.ownerId === uid) continue;
        const members = Array.isArray(event.participantIds) ? event.participantIds.filter((member: string) => member !== uid) : [];
        await eventDoc.ref.update({ participantIds: members, updatedAt: new Date() });
        await eventDoc.ref.collection('participants').doc(uid).delete();
        await eventDoc.ref.collection('memberStates').doc(uid).delete();
        const tasks = await eventDoc.ref.collection('tasks').where('assigneeUid', '==', uid).get();
        await Promise.all(tasks.docs.map((task) => task.ref.update({
          assigneeUid: String(event.ownerId || ''),
          assigneeName: String(event.ownerName || 'Organizer'),
          updatedAt: new Date(),
        })));
        const expenses = await eventDoc.ref.collection('expenses').get();
        await Promise.all(expenses.docs.map((expense) => {
          const data = expense.data();
          const split = Array.isArray(data.splitAmongUids) ? data.splitAmongUids.filter((member: string) => member !== uid) : [];
          const settled = Array.isArray(data.settledUids) ? data.settledUids.filter((member: string) => member !== uid) : [];
          return expense.ref.update({ splitAmongUids: split.length ? split : [String(event.ownerId || '')], settledUids: settled, updatedAt: new Date() });
        }));
      }

      const uploadedMedia = await adminDb.collectionGroup('media').where('uploadedByUid', '==', uid).get();
      for (const item of uploadedMedia.docs) {
        const filename = String(item.data().url || '').split('/').pop() || '';
        if (/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(filename)) {
          await deleteMediaObject(filename,item.ref.parent.parent?.id||'');
        }
        await item.ref.delete();
      }

      const invites = await adminDb.collection('invites').where('inviterId', '==', uid).get();
      await Promise.all(invites.docs.map((item) => item.ref.delete()));
      const acceptedInvites = await adminDb.collection('invites').where('acceptedByUid', '==', uid).get();
      await Promise.all(acceptedInvites.docs.map((item) => item.ref.delete()));
      const logs=await adminDb.collectionGroup('logs').where('actorUid','==',uid).get();
      await Promise.all(logs.docs.map(item=>item.ref.delete()));
      const dispatches=await adminDb.collection('notificationDispatches').where('uid','==',uid).get();
      await Promise.all(dispatches.docs.map(item=>item.ref.delete()));
      const sentNotifications = await adminDb.collectionGroup('notifications').where('senderUid', '==', uid).get();
      await Promise.all(sentNotifications.docs.map((item) => item.ref.delete()));

      const groups=await adminDb.collection('groups').where('memberIds','array-contains',uid).get();
      for(const group of groups.docs){
        const data=group.data();
        if(data.ownerId===uid) await adminDb.recursiveDelete(group.ref);
        else {const names={...data.memberNames};delete names[uid];await group.ref.update({memberIds:data.memberIds.filter((id:string)=>id!==uid),memberNames:names,updatedAt:new Date()});await group.ref.collection('requests').doc(uid).delete();}
      }
      const pending=await adminDb.collectionGroup('requests').where('uid','==',uid).get();
      await Promise.all(pending.docs.map(d=>d.ref.delete()));
      const uploads=await adminDb.collection('mediaUploads').where('uploadedByUid','==',uid).get();
      for(const record of uploads.docs)await deleteMediaObject(record.id,record.data().eventId);
      const tokens=await adminDb.collection('pushTokenOwners').where('uid','==',uid).get();
      await Promise.all(tokens.docs.map(d=>d.ref.delete()));
      await adminDb.collection('otpChallenges').doc(uid).delete();
      await adminDb.recursiveDelete(adminDb.collection('users').doc(uid));
      await adminDb.collection('userPublic').doc(uid).delete().catch(() => undefined);
      await getAuth(adminApp).deleteUser(uid);
      res.json({ ok: true });
    } catch (error) {
      console.error('Account deletion failed:', error);
      res.status(503).json({ error: 'Account data could not be fully deleted. Please contact support before retrying.' });
    }
  });

  // Keep event membership and participant records in sync when a member leaves.
  app.post('/api/events/:eventId/leave', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const eventId = String(req.params.eventId || '');
    if (!adminDb || !/^[a-zA-Z0-9_-]{1,128}$/.test(eventId)) { res.status(400).json({ error: 'Invalid event ID.' }); return; }
    try {
      const eventRef = adminDb.collection('events').doc(eventId);
      const result = await adminDb.runTransaction(async (tx) => {
        const eventSnap = await tx.get(eventRef);
        if (!eventSnap.exists) return 'missing';
        const event = eventSnap.data()!;
        if (event.ownerId === req.authUid) return 'owner';
        const members: string[] = Array.isArray(event.participantIds) ? event.participantIds : [];
        if (!members.includes(req.authUid!)) return 'not-member';
        tx.update(eventRef, { participantIds: members.filter((uid) => uid !== req.authUid), updatedAt: new Date() });
        tx.delete(eventRef.collection('participants').doc(req.authUid!));
        return 'left';
      });
      if (result === 'missing') { res.status(404).json({ error: 'Event not found.' }); return; }
      if (result === 'owner') { res.status(400).json({ error: 'The organizer cannot leave their own event. Delete the event or transfer ownership first.' }); return; }
      if (result === 'not-member') { res.status(403).json({ error: 'You are not a member of this event.' }); return; }

      const taskSnap = await eventRef.collection('tasks').where('assigneeUid', '==', req.authUid).get();
      const eventData = (await eventRef.get()).data();
      await Promise.all(taskSnap.docs.map((task) => task.ref.update({
        assigneeUid: String(eventData?.ownerId || ''),
        assigneeName: String(eventData?.ownerName || 'Organizer'),
        updatedAt: new Date(),
      })));
      const expenseSnap = await eventRef.collection('expenses').get();
      await Promise.all(expenseSnap.docs.map((expenseDoc) => {
        const expense = expenseDoc.data();
        const split = Array.isArray(expense.splitAmongUids) ? expense.splitAmongUids.filter((uid: string) => uid !== req.authUid) : [];
        const settled = Array.isArray(expense.settledUids) ? expense.settledUids.filter((uid: string) => uid !== req.authUid) : [];
        return expenseDoc.ref.update({
          splitAmongUids: split.length ? split : [String(eventData?.ownerId || '')],
          settledUids: settled,
          updatedAt: new Date(),
        });
      }));
      res.json({ ok: true });
    } catch (error) {
      console.error('Leave event failed:', error);
      res.status(503).json({ error: 'Could not leave this event right now.' });
    }
  });

  // Recursively remove an event and its subcollections; deleting a parent alone leaves orphaned data.
  app.post('/api/events/:eventId/delete', requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const eventId = String(req.params.eventId || '');
    if (!adminDb || !/^[a-zA-Z0-9_-]{1,128}$/.test(eventId)) { res.status(400).json({ error: 'Invalid event ID.' }); return; }
    try {
      const eventRef = adminDb.collection('events').doc(eventId);
      const eventSnap = await eventRef.get();
      if (!eventSnap.exists) { res.status(404).json({ error: 'Event not found.' }); return; }
      if (eventSnap.data()?.ownerId !== req.authUid) { res.status(403).json({ error: 'Only the organizer can delete this event.' }); return; }
      const mediaSnap = await eventRef.collection('media').get();
      for (const media of mediaSnap.docs) {
        const url = String(media.data().url || '');
        const filename = url.split('/').pop() || '';
        if (/^[a-zA-Z0-9_-]+[.][a-zA-Z0-9]+$/.test(filename)) {
          await deleteMediaObject(filename,eventId);
        }
      }
      const inviteSnap = await adminDb.collection('invites').where('eventId', '==', eventId).get();
      await Promise.all(inviteSnap.docs.map((invite) => invite.ref.delete()));
      const dispatchSnap = await adminDb.collection('notificationDispatches').where('eventId', '==', eventId).get();
      await Promise.all(dispatchSnap.docs.map((dispatch) => dispatch.ref.delete()));
      await adminDb.recursiveDelete(eventRef);
      res.json({ ok: true });
    } catch (error) {
      console.error('Event recursive deletion failed:', error);
      res.status(503).json({ error: 'Could not completely delete this event. Please try again.' });
    }
  });

  // Register and revoke browser push tokens. Tokens are stored server-side only.
  app.post('/api/push/register', express.json({ limit: '8kb' }), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!adminDb || token.length < 30 || token.length > 4096) {
      res.status(400).json({ error: 'Invalid push token.' }); return;
    }
    try {
      const tokenId = crypto.createHash('sha256').update(token).digest('hex');
      const tokenCollection = adminDb.collection('users').doc(req.authUid!).collection('pushTokens');
      const tokenRef = tokenCollection.doc(tokenId);
      const ownerRef = adminDb.collection('pushTokenOwners').doc(tokenId);
      const registered = await adminDb.runTransaction(async (tx) => {
        const ownerSnap = await tx.get(ownerRef);
        const existingToken = await tx.get(tokenRef);
        const registeredTokens = await tx.get(tokenCollection.limit(10));
        if (!existingToken.exists && registeredTokens.size >= 10) return false;
        const previousUid = ownerSnap.data()?.uid;
        if (typeof previousUid === 'string' && previousUid !== req.authUid) {
          tx.delete(adminDb!.collection('users').doc(previousUid).collection('pushTokens').doc(tokenId));
        }
        tx.set(ownerRef, { uid: req.authUid, updatedAt: new Date() });
        tx.set(tokenRef, { token, updatedAt: Date.now(), userAgent: String(req.headers['user-agent'] || '').slice(0, 300) });
        return true;
      });
      if (!registered) { res.status(429).json({ error: 'Maximum registered devices reached.' }); return; }
      res.json({ ok: true });
    } catch (error) {
      console.error('Push token registration failed:', error);
      res.status(503).json({ error: 'Could not enable push notifications.' });
    }
  });

  app.post('/api/push/unregister', express.json({ limit: '8kb' }), requireFirebaseAuth, async (req: AuthenticatedRequest, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!adminDb || token.length < 30 || token.length > 4096) {
      res.status(400).json({ error: 'Invalid push token.' }); return;
    }
    try {
      const tokenId = crypto.createHash('sha256').update(token).digest('hex');
      const ownerRef = adminDb.collection('pushTokenOwners').doc(tokenId);
      await adminDb.runTransaction(async tx => {
        const owner = await tx.get(ownerRef);
        if (owner.data()?.uid === req.authUid) tx.delete(ownerRef);
        tx.delete(adminDb!.collection('users').doc(req.authUid!).collection('pushTokens').doc(tokenId));
      });
      res.json({ ok: true });
    } catch (error) {
      console.error('Push token removal failed:', error);
      res.status(503).json({ error: 'Could not update push notification settings.' });
    }
  });

  // Permanent groups: all membership changes are server-authorized. Event membership
  // is a snapshot when a group reminder is created; removal revokes existing access.
  const GROUP_CATEGORIES = ['Family','Friends','Travel','Office Team','Study Group','Wedding Planning','Shopping Group','Custom Group'];
  async function verifiedProfile(uid: string) {
    if (!adminDb || !adminApp) throw new Error('Database unavailable');
    const [user, profile] = await Promise.all([getAuth(adminApp).getUser(uid),adminDb.collection('users').doc(uid).get()]);
    const data = profile.data();
    if (!user.emailVerified || !user.customClaims?.phone_verified || user.customClaims?.verified_mobile !== data?.mobileNumber || !data?.otpVerified) return null;
    return data;
  }
  app.post('/api/groups', express.json({limit:'8kb'}), requireFirebaseAuth, async (req:AuthenticatedRequest,res) => {
    try {
      const uid=req.authUid!, profile=await verifiedProfile(uid);
      const name=typeof req.body?.name==='string'?req.body.name.trim():'';
      const category=req.body?.category;
      if(!profile){res.status(403).json({error:'Verify your account first.'});return;}
      if(!name||name.length>80||!GROUP_CATEGORIES.includes(category)){res.status(400).json({error:'Enter a valid group name and category.'});return;}
      const ref=adminDb!.collection('groups').doc();
      await ref.set({name,category,ownerId:uid,memberIds:[uid],memberNames:{[uid]:String(profile.fullName).slice(0,80)},inviteCode:crypto.randomBytes(24).toString('hex'),createdAt:new Date(),updatedAt:new Date()});
      res.json({id:ref.id});
    }catch(e){console.error('Group creation failed',e);res.status(503).json({error:'Could not create group.'});}
  });
  app.post('/api/groups/join', express.json({limit:'8kb'}), requireFirebaseAuth, async(req:AuthenticatedRequest,res)=>{
    try{
      const uid=req.authUid!,profile=await verifiedProfile(uid);
      const code=typeof req.body?.inviteCode==='string'?req.body.inviteCode.trim():'';
      if(!profile){res.status(403).json({error:'Verify your account first.'});return;}
      if(!/^[a-f0-9]{48}$/.test(code)){res.status(400).json({error:'Invalid group invitation code.'});return;}
      const snap=await adminDb!.collection('groups').where('inviteCode','==',code).limit(1).get();
      if(snap.empty){res.status(404).json({error:'Invitation not found.'});return;}
      const group=snap.docs[0].ref;
      const outcome=await adminDb!.runTransaction(async tx=>{
        const current=(await tx.get(group)).data();
        const request=group.collection('requests').doc(uid);
        const existing=(await tx.get(request)).data();
        if(!current||current.inviteCode!==code)return 'missing';
        if(current.memberIds.includes(uid))return 'member';
        if(existing?.status==='pending')return 'pending';
        if(existing?.status==='rejected'&&Date.now()-Number(existing.updatedAt?.toMillis?.()||0)<86400000)return 'rejected';
        tx.set(request,{uid,name:String(profile.fullName).slice(0,80),status:'pending',createdAt:new Date(),updatedAt:new Date()});
        return 'pending';
      });
      if(outcome==='missing'){res.status(404).json({error:'Invitation expired.'});return;}
      if(outcome==='member'){res.status(409).json({error:'You are already a member.'});return;}
      if(outcome==='rejected'){res.status(429).json({error:'Please wait before requesting again.'});return;}
      res.json({ok:true});
    }catch(e){console.error('Group join failed',e);res.status(503).json({error:'Could not request membership.'});}
  });
  app.post('/api/groups/:groupId/moderate', express.json({limit:'8kb'}), requireFirebaseAuth, async(req:AuthenticatedRequest,res)=>{
    try{
      const groupId=String(req.params.groupId), uid=String(req.body?.uid||'');
      if(!/^[a-zA-Z0-9_-]{1,128}$/.test(groupId)||!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)||typeof req.body?.approve!=='boolean'||!await verifiedProfile(req.authUid!)){res.status(400).json({error:'Invalid membership request.'});return;}
      const group=adminDb!.collection('groups').doc(groupId), request=group.collection('requests').doc(uid);
      const result=await adminDb!.runTransaction(async tx=>{
        const data=(await tx.get(group)).data(), pending=(await tx.get(request)).data();
        if(!data||data.ownerId!==req.authUid)return 'forbidden';
        if(!pending||pending.status!=='pending')return 'missing';
        if(req.body.approve){
          if(data.memberIds.length>=25)return 'full';
          tx.update(group,{memberIds:[...new Set([...data.memberIds,uid])],memberNames:{...data.memberNames,[uid]:pending.name},updatedAt:new Date()});
        }
        tx.update(request,{status:req.body.approve?'approved':'rejected',updatedAt:new Date()});return 'ok';
      });
      if(result!=='ok'){res.status(result==='forbidden'?403:409).json({error:result==='full'?'Maximum 25 members reached.':'Request is unavailable.'});return;}
      res.json({ok:true});
    }catch(e){console.error('Group moderation failed',e);res.status(503).json({error:'Could not update membership.'});}
  });
  app.post('/api/groups/:groupId/remove', express.json({limit:'8kb'}),requireFirebaseAuth,async(req:AuthenticatedRequest,res)=>{
    try{
      const groupId=String(req.params.groupId),uid=String(req.body?.uid||'');
      if(!/^[a-zA-Z0-9_-]{1,128}$/.test(groupId)||!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)||!await verifiedProfile(req.authUid!)){res.status(400).json({error:'Invalid membership request.'});return;}
      const ref=adminDb!.collection('groups').doc(groupId);
      const result=await adminDb!.runTransaction(async tx=>{
        const group=(await tx.get(ref)).data();
        if(!group||uid===group.ownerId||!group.memberIds.includes(uid)||(req.authUid!==group.ownerId&&req.authUid!==uid))return 'forbidden';
        const events=await tx.get(adminDb!.collection('events').where('groupId','==',groupId).limit(150));
        if(events.size===150)return 'too-many';
        const names={...group.memberNames};delete names[uid];
        tx.update(ref,{memberIds:group.memberIds.filter((id:string)=>id!==uid),memberNames:names,updatedAt:new Date()});
        tx.delete(ref.collection('requests').doc(uid));
        for(const event of events.docs){
          const data=event.data();if(!data.participantIds.includes(uid))continue;
          tx.update(event.ref,{participantIds:data.participantIds.filter((id:string)=>id!==uid),updatedAt:new Date()});
          tx.delete(event.ref.collection('participants').doc(uid));tx.delete(event.ref.collection('memberStates').doc(uid));
        }
        return 'ok';
      });
      if(result!=='ok'){res.status(result==='forbidden'?403:409).json({error:result==='too-many'?'Group has too many reminders for this operation; contact support.':'Unable to remove this member.'});return;}
      res.json({ok:true});
    }catch(e){console.error('Group member removal failed',e);res.status(503).json({error:'Could not remove member.'});}
  });

  app.post('/api/events/:eventId/tasks/:taskId/complete', express.json({limit:'4kb'}),requireFirebaseAuth,async(req:AuthenticatedRequest,res)=>{
    try{
      const eventId=String(req.params.eventId),taskId=String(req.params.taskId),uid=req.authUid!;
      if(!adminDb||!await verifiedProfile(uid)||![eventId,taskId].every(id=>/^[a-zA-Z0-9_-]{1,128}$/.test(id))){res.status(403).json({error:'Invalid request.'});return;}
      const event=adminDb.collection('events').doc(eventId),task=event.collection('tasks').doc(taskId);
      const result=await adminDb.runTransaction(async tx=>{
        const e=(await tx.get(event)).data(),t=(await tx.get(task)).data(),p=(await tx.get(event.collection('participants').doc(uid))).data();
        if(!e||!t||!e.participantIds.includes(uid)||t.assigneeUid!==uid||p?.role==='viewer'||t.dueTime!==req.body?.dueTime)return false;
        const next=nextRecurringTaskDue(t.dueTime,t.recurrence,t.recurrenceAnchorDay||new Date(t.dueTime).getUTCDate());
        if(!next)return false;
        tx.update(task,{dueTime:next,completed:false,completedByUid:'',lastCompletedAt:new Date(),updatedAt:new Date()});return true;
      });
      if(!result){res.status(409).json({error:'Task changed or cannot be completed.'});return;}
      res.json({ok:true});
    }catch(e){console.error('Task recurrence failed',e);res.status(503).json({error:'Could not schedule next task.'});}
  });

  // Cloud Scheduler should call this endpoint once per minute using REMINDER_CRON_SECRET.
  app.post('/api/internal/dispatch-reminders', express.json({ limit: '4kb' }), async (req, res) => {
    const expected = process.env.REMINDER_CRON_SECRET || '';
    const supplied = String(req.headers.authorization || '').replace(/^Bearer /i, '');
    if (!expected || supplied.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
      res.status(401).json({ error: 'Unauthorized scheduler request.' }); return;
    }
    if (!adminDb || !adminApp) { res.status(503).json({ error: 'Reminder scheduler is not configured.' }); return; }
    const now = new Date();
    let scannedEvents = 0;
    let dispatches = 0;
    let delivered = 0;
    try {
      let cursor:FirebaseFirestore.QueryDocumentSnapshot | undefined;
      while(true){
        let query=adminDb.collection('events').where('status','==','active').orderBy(FieldPath.documentId()).limit(100);
        if(cursor)query=query.startAfter(cursor);
        const eventSnap=await query.get();
        if(eventSnap.empty)break;
        for (const eventDoc of eventSnap.docs) {
          scannedEvents++;
          const event=eventDoc.data(),eventId=eventDoc.id;
          const members:string[]=Array.isArray(event.participantIds)?event.participantIds.filter((id:unknown)=>typeof id==='string'):[];
          const shared=!!event.groupId||members.length>1;
          const stateSnap=shared?await eventDoc.ref.collection('memberStates').get():null;
          const states=new Map(stateSnap?.docs.map(d=>[d.id,d.data()])||[]);
          const deliver=async(uid:string,key:string,title:string,body:string)=>{
            const dispatchId=crypto.createHash('sha256').update(`${eventId}:${uid}:${key}`).digest('hex').slice(0,40);
            if(!await claimDispatch(dispatchId,{eventId,uid,kind:key}))return;
            try{
              const count=await sendPushToUsers([uid],title,body,eventId,dispatchId);
              delivered+=count;dispatches++;
              await adminDb!.collection('notificationDispatches').doc(dispatchId).update({status:'sent',delivered:count,sentAt:Date.now()});
            }catch(error){await adminDb!.collection('notificationDispatches').doc(dispatchId).delete();console.error('Dispatch failed',error);}
          };
          for(const uid of members){
            const member=states.get(uid);
            const personal={...event,lastCompletedDate:shared?(member?.lastCompletedDate||''):event.lastCompletedDate,snoozedUntil:shared?(member?.snoozedUntil||''):event.snoozedUntil} as Parameters<typeof getDueEventOccurrence>[0];
            const snoozeAt=Date.parse(personal.snoozedUntil||'');
            const snoozePending=Number.isFinite(snoozeAt)&&snoozeAt>now.getTime();
            const snoozedDue=Number.isFinite(snoozeAt)&&snoozeAt<=now.getTime()&&snoozeAt>now.getTime()-5*60000;
            const occurrence=snoozePending?null:snoozedDue?`snooze-${personal.snoozedUntil}`:getDueEventOccurrence(personal,now);
            if(occurrence)await deliver(uid,'event:'+occurrence,'Group Planner reminder','You have a reminder. Open Group Planner to view it.');
            if(shared&&!snoozePending&&!snoozedDue){
              const followup=getDueEventOccurrence(personal,now,15);
              if(followup && member?.lastCompletedDate!==followup)await deliver(uid,'followup:'+followup,'Reminder follow-up','You have an unfinished shared reminder.');
              const escalation=getDueEventOccurrence(personal,now,30);
              if(escalation&&uid!==event.ownerId&&member?.lastCompletedDate!==escalation)await deliver(event.ownerId,'escalation:'+uid+':'+escalation,'Group reminder follow-up','A member has not completed a shared reminder.');
            }
          }
          let taskCursor:FirebaseFirestore.QueryDocumentSnapshot|undefined;
          while(true){
            let tq=eventDoc.ref.collection('tasks').orderBy(FieldPath.documentId()).limit(200);
            if(taskCursor)tq=tq.startAfter(taskCursor);
            const tasks=await tq.get();if(tasks.empty)break;
            for(const taskDoc of tasks.docs){
              const task=taskDoc.data();
              if(isTaskDueInWindow(task as Parameters<typeof isTaskDueInWindow>[0],now)&&typeof task.assigneeUid==='string'&&members.includes(task.assigneeUid)){
                await deliver(task.assigneeUid,`task:${taskDoc.id}:${task.dueTime}`,'Task due','A shared task is due. Open Group Planner.');
              }
            }
            taskCursor=tasks.docs.at(-1);if(tasks.size<200)break;
          }
        }
        cursor=eventSnap.docs.at(-1);if(eventSnap.size<100)break;
      }
      res.json({ ok: true, scannedEvents, dispatches, delivered });
    } catch (error) {
      console.error('Reminder dispatch failed:', error);
      res.status(503).json({ error: 'Reminder dispatch failed. Check server logs.' });
    }
  });

  // ============================================================================
  // Gemini AI Endpoints (Authenticated Server-Side Only)
  // ============================================================================

  // 1. Parse Natural Language / Hinglish / Voice transcript into structured Reminder
  app.post('/api/ai/parse-reminder', express.json({ limit: '24kb' }), requireFirebaseAuth, rateLimitAi, async (req: AuthenticatedRequest, res) => {
    if (!ai) {
      res.status(503).json({ error: 'Gemini AI key is not configured yet. Please check Settings > Secrets.' });
      return;
    }
    const promptText = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 800) : '';
    const todayDate = typeof req.body?.todayDate === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(req.body.todayDate)
      ? req.body.todayDate
      : new Date().toISOString().slice(0, 10);

    if (!promptText) {
      res.status(400).json({ error: 'Please enter or speak a reminder description.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_TEXT_MODEL || 'gemini-4-hydrogen',
        contents: `Today's date is ${todayDate}. Parse this user request (which may be in English, Hindi, or Hinglish) into a structured reminder for Group Planner:\n"${promptText}"`,
        config: {
          systemInstruction:
            'Extract reminder fields cleanly. Choose the closest category from: family, office, trip, medicine, insurance, school, daily, bills, errands, shopping, birthday. Use 24-hour HH:mm for reminderTime (default "09:00" if unspecified) and YYYY-MM-DD for startDate (resolve "today", "tomorrow", "kal", weekday names relative to todayDate). For birthdays and anniversaries use scheduleType "yearly". Include 2-5 concise actionable suggestedTasks when appropriate. Leave medicineDosage, policyNumber, premiumAmount empty strings unless relevant.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              category: { type: Type.STRING },
              startDate: { type: Type.STRING },
              reminderTime: { type: Type.STRING },
              scheduleType: { type: Type.STRING },
              repeatDays: { type: Type.ARRAY, items: { type: Type.INTEGER } },
              medicineDosage: { type: Type.STRING },
              policyNumber: { type: Type.STRING },
              premiumAmount: { type: Type.STRING },
              suggestedTasks: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
          },
        },
      });
      const parsed = JSON.parse((response.text || '{}').trim());
      res.json({ ok: true, reminder: parsed });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to parse reminder with AI.';
      res.status(502).json({ error: message });
    }
  });

  // 2. Transcribe Voice Note to Text (gemini-3.5-transcribe)
  app.post(
    '/api/ai/transcribe',
    requireFirebaseAuth,
    express.raw({ type: '*/*', limit: '10mb' }),
    rateLimitAi,
    async (req: AuthenticatedRequest, res) => {
      if (!ai) {
        res.status(503).json({ error: 'Gemini AI key is not configured yet. Please check Settings > Secrets.' });
        return;
      }
      const rawMime = String(req.headers['x-mime-type'] || req.headers['content-type'] || 'audio/webm')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!rawMime.startsWith('audio/')) {
        res.status(400).json({ error: 'Please send a valid audio recording.' });
        return;
      }
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        res.status(400).json({ error: 'Audio recording is empty.' });
        return;
      }

      try {
        const response = await ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: rawMime,
                  data: buf.toString('base64'),
                },
              },
              {
                text: 'Transcribe this spoken reminder accurately in English or Hindi/Hinglish. Return only the clean spoken text without extra commentary.',
              },
            ],
          },
        });
        res.json({ ok: true, transcript: (response.text || '').trim() });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Voice transcription failed.';
        res.status(502).json({ error: message });
      }
    },
  );

  // 3. Text-to-Speech Read-Aloud Briefing (gemini-3.8-flash-lite-tts via v1beta)
  app.post('/api/ai/tts', express.json({ limit: '16kb' }), requireFirebaseAuth, rateLimitAi, async (req: AuthenticatedRequest, res) => {
    if (!ttsAi) {
      res.status(503).json({ error: 'Gemini AI key is not configured yet. Please check Settings > Secrets.' });
      return;
    }
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 1200) : '';
    const style = typeof req.body?.style === 'string' ? req.body.style.trim().slice(0, 120) : 'Warm, calm, clear assistant voice';
    if (!text) {
      res.status(400).json({ error: 'Text is required for read-aloud.' });
      return;
    }

    try {
      const response = await ttsAi.models.generateContent({
        model: process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text,
                speechMetadata: {
                  style,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });
      const audioBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!audioBase64) {
        res.status(502).json({ error: 'No audio returned from speech model.' });
        return;
      }
      res.json({ ok: true, audioBase64, mimeType: 'audio/wav' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Speech synthesis failed.';
      res.status(502).json({ error: message });
    }
  });

  // 4. Smart Checklist, Itinerary, Policy Follow-Up & Message Draft Generator
  app.post('/api/ai/generate-plan', express.json({ limit: '24kb' }), requireFirebaseAuth, rateLimitAi, async (req: AuthenticatedRequest, res) => {
    if (!ai) {
      res.status(503).json({ error: 'Gemini AI key is not configured yet. Please check Settings > Secrets.' });
      return;
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    const category = typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 40) : 'family';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 600) : '';
    if (!title) {
      res.status(400).json({ error: 'Reminder title is required.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_TEXT_MODEL || 'gemini-4-hydrogen',
        contents: `Category: ${category}\nTitle: ${title}\nNotes: ${description || 'None'}\nGenerate 4 to 6 practical checklist tasks tailored to this domain (e.g. medicine refills/precautions, insurance KYC/follow-up, trip packing/bookings, school prep, office deliverables, or family prep), plus 1 short polite shareable message draft for WhatsApp/Email and 2 helpful tips.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              tasks: { type: Type.ARRAY, items: { type: Type.STRING } },
              followUpDraft: { type: Type.STRING },
              tips: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
          },
        },
      });
      const plan = JSON.parse((response.text || '{}').trim());
      res.json({ ok: true, plan });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate smart plan.';
      res.status(502).json({ error: message });
    }
  });

  // 5. Group Planner AI Assistant & Daily Digest
  app.post('/api/ai/assistant', express.json({ limit: '48kb' }), requireFirebaseAuth, rateLimitAi, async (req: AuthenticatedRequest, res) => {
    if (!ai) {
      res.status(503).json({ error: 'Gemini AI key is not configured yet. Please check Settings > Secrets.' });
      return;
    }
    const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 1000) : '';
    const contextSummary = typeof req.body?.contextSummary === 'string' ? req.body.contextSummary.trim().slice(0, 6000) : '';
    if (!question) {
      res.status(400).json({ error: 'Please ask a question.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_TEXT_MODEL || 'gemini-4-hydrogen',
        contents: `User's current Group Planner schedule & context:\n${contextSummary || 'No reminders yet.'}\n\nUser question: ${question}`,
        config: {
          systemInstruction:
            'You are the built-in assistant for Group Planner - Shared To Do Reminders. Help with family events, office tasks, travel trips, daily medicine schedules, insurance policy follow-ups, and school reminders. Reply concisely, warmly, and practically in the user’s language (English, Hindi, or Hinglish). Never invent reminders that are not in the provided context.',
        },
      });
      res.json({ ok: true, answer: (response.text || '').trim() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Assistant request failed.';
      res.status(502).json({ error: message });
    }
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: {
          server,
        },
        allowedHosts: true,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`Group Planner server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Group Planner server:', err);
  process.exit(1);
});
