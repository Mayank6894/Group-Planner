import { clearWorkspaceAccessToken, connectGoogleWorkspace, getWorkspaceAccessToken } from '../firebase';
import { CATEGORY_LABELS } from '../types';
import type { GroupEvent } from '../types';

export interface GoogleCalendarItem {
  id: string;
  summary: string;
  description?: string;
  startDate: string;
  startTime: string;
  htmlLink?: string;
}

export interface GoogleContactItem {
  resourceName: string;
  name: string;
  phone: string;
  email: string;
}

async function ensureToken(): Promise<string> {
  const existing = getWorkspaceAccessToken();
  if (existing) return existing;
  return connectGoogleWorkspace();
}

async function workspaceFetch(url: string, init: RequestInit = {}): Promise<Response> {
  let token = await ensureToken();
  let res = await fetch(url, {
    ...init,
    headers: {
      ...(init.headers || {}),
      Authorization: `Bearer ${token}`,
    },
  });
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    token = await connectGoogleWorkspace();
    res = await fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`,
      },
    });
  }
  return res;
}

const RRULE_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

function toGoogleCalendarPayload(evt: GroupEvent) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const [hh, mm] = evt.reminderTime.split(':').map(Number);
  const startDt = new Date(`${evt.startDate}T${evt.reminderTime}:00`);
  const endDt = new Date(startDt.getTime() + 30 * 60000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const endDateStr = `${endDt.getFullYear()}-${pad(endDt.getMonth() + 1)}-${pad(endDt.getDate())}`;
  const endTimeStr = `${pad(endDt.getHours())}:${pad(endDt.getMinutes())}:00`;

  const startLocal = `${evt.startDate}T${pad(hh)}:${pad(mm)}:00`;
  const endLocal = `${endDateStr}T${endTimeStr}`;

  const recurrence: string[] = [];
  if (evt.scheduleType === 'daily') {
    recurrence.push('RRULE:FREQ=DAILY');
  } else if (evt.scheduleType === 'monthly') {
      recurrence.push('RRULE:FREQ=MONTHLY;BYMONTHDAY='+evt.startDate.slice(8));
    } else if (evt.scheduleType === 'yearly') {
      recurrence.push('RRULE:FREQ=YEARLY');
    } else if (evt.scheduleType === 'weekly' && evt.repeatDays.length > 0) {
    const byDay = evt.repeatDays.map((d) => RRULE_DAYS[d]).filter(Boolean).join(',');
    if (byDay) recurrence.push(`RRULE:FREQ=WEEKLY;BYDAY=${byDay}`);
  }

  const extraLines = [
    `Category: ${CATEGORY_LABELS[evt.category]}`,
    evt.medicineDosage ? `Dosage: ${evt.medicineDosage}` : '',
    evt.policyNumber ? `Policy #: ${evt.policyNumber}` : '',
    evt.premiumAmount ? `Premium: ${evt.premiumAmount}` : '',
    evt.description || '',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    summary: evt.title,
    description: `${extraLines}\n\nSynced via Group Planner - Shared To Do Reminders`,
    start: { dateTime: startLocal, timeZone: tz },
    end: { dateTime: endLocal, timeZone: tz },
    ...(recurrence.length > 0 ? { recurrence } : {}),
    reminders: {
      useDefault: false,
      overrides: [{ method: 'popup', minutes: evt.notifyBeforeMinutes }],
    },
  };
}

export async function listGoogleCalendarUpcoming(): Promise<GoogleCalendarItem[]> {
  const nowIso = new Date().toISOString();
  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(nowIso)}&maxResults=15&singleEvents=true&orderBy=startTime`;
  const res = await workspaceFetch(url);
  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      summary?: string;
      description?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data.error?.message || 'Unable to load Google Calendar events.');
  }
  return (data.items || []).map((item) => {
    const raw = item.start?.dateTime || item.start?.date || '';
    const d = raw ? new Date(raw) : new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return {
      id: item.id,
      summary: item.summary || 'Untitled Calendar Event',
      description: item.description || '',
      startDate: item.start?.date || `${yyyy}-${mm}-${dd}`,
      startTime: item.start?.dateTime ? `${hh}:${mi}` : '09:00',
      htmlLink: item.htmlLink,
    };
  });
}

export async function pushEventToGoogleCalendar(
  evt: GroupEvent
): Promise<{ googleEventId: string; htmlLink: string }> {
  const payload = toGoogleCalendarPayload(evt);
  const isUpdate = Boolean(evt.googleCalendarEventId);
  const endpoint = isUpdate
    ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(evt.googleCalendarEventId!)}`
    : 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

  const res = await workspaceFetch(endpoint, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { id?: string; htmlLink?: string; error?: { message?: string } };
  if (!res.ok || !data.id) {
    throw new Error(data.error?.message || 'Unable to sync with Google Calendar.');
  }
  return { googleEventId: data.id, htmlLink: data.htmlLink || '' };
}

export async function fetchGoogleContactsList(): Promise<GoogleContactItem[]> {
  const url =
    'https://people.googleapis.com/v1/people/me/connections?personFields=names,phoneNumbers,emailAddresses&pageSize=100&sortOrder=FIRST_NAME_ASCENDING';
  const res = await workspaceFetch(url);
  const data = (await res.json()) as {
    connections?: Array<{
      resourceName: string;
      names?: Array<{ displayName?: string }>;
      phoneNumbers?: Array<{ value?: string }>;
      emailAddresses?: Array<{ value?: string }>;
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data.error?.message || 'Unable to load Google Contacts.');
  }
  return (data.connections || [])
    .map((c) => ({
      resourceName: c.resourceName,
      name: c.names?.[0]?.displayName || '',
      phone: c.phoneNumbers?.[0]?.value || '',
      email: c.emailAddresses?.[0]?.value || '',
    }))
    .filter((c) => Boolean(c.name) && (Boolean(c.phone) || Boolean(c.email)));
}

function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sendGmailAlert(
  toEmail: string,
  subject: string,
  bodyText: string
): Promise<{ messageId: string }> {
  const cleanTo = toEmail.trim();
  if (!cleanTo || !cleanTo.includes('@')) {
    throw new Error('Enter a valid recipient email address.');
  }
  const mimeMessage = [
    `To: ${cleanTo}`,
    `Subject: ${subject}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'MIME-Version: 1.0',
    '',
    bodyText,
  ].join('\r\n');

  const raw = encodeBase64UrlUtf8(mimeMessage);
  const res = await workspaceFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  const data = (await res.json()) as { id?: string; error?: { message?: string } };
  if (!res.ok || !data.id) {
    throw new Error(data.error?.message || 'Unable to send Gmail reminder.');
  }
  return { messageId: data.id };
}

export async function uploadFileToGoogleDrive(
  fileName: string,
  mimeType: string,
  content: Blob | string
): Promise<{ fileId: string; webViewLink: string }> {
  const boundary = `gp_drive_${Date.now()}`;
  const metadata = JSON.stringify({
    name: fileName,
    mimeType,
  });

  const textBody = typeof content === 'string' ? content : await content.text();
  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n` +
    `${textBody}\r\n` +
    `--${boundary}--`;

  const res = await workspaceFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  const data = (await res.json()) as { id?: string; webViewLink?: string; error?: { message?: string } };
  if (!res.ok || !data.id) {
    throw new Error(data.error?.message || 'Unable to save backup to Google Drive.');
  }
  return {
    fileId: data.id,
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}
