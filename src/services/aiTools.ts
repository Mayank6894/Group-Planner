import { auth } from '../firebase';
import type { EventCategory, ScheduleType } from '../types';

export interface ParsedAiReminder {
  title?: string;
  description?: string;
  category?: EventCategory;
  startDate?: string;
  reminderTime?: string;
  scheduleType?: ScheduleType;
  repeatDays?: number[];
  medicineDosage?: string;
  policyNumber?: string;
  premiumAmount?: string;
  suggestedTasks?: string[];
}

export interface GeneratedSmartPlan {
  tasks: string[];
  followUpDraft: string;
  tips: string[];
}

async function getBearer(): Promise<string> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Please sign in first.');
  return token;
}

export async function aiParseReminder(prompt: string, todayDate: string): Promise<ParsedAiReminder> {
  const token = await getBearer();
  const res = await fetch('/api/ai/parse-reminder', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ prompt, todayDate }),
  });
  const data = (await res.json()) as { ok?: boolean; reminder?: ParsedAiReminder; error?: string };
  if (!res.ok || !data.ok || !data.reminder) {
    throw new Error(data.error || 'Could not understand the reminder.');
  }
  return data.reminder;
}

export async function aiTranscribeAudio(audioBlob: Blob): Promise<string> {
  const token = await getBearer();
  const mime = (audioBlob.type || 'audio/webm').split(';')[0];
  const res = await fetch('/api/ai/transcribe', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'x-mime-type': mime,
      'Content-Type': mime,
    },
    body: audioBlob,
  });
  const data = (await res.json()) as { ok?: boolean; transcript?: string; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Audio transcription failed.');
  }
  return data.transcript || '';
}

export async function aiSpeakText(text: string, style?: string): Promise<string> {
  const token = await getBearer();
  const res = await fetch('/api/ai/tts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ text, style }),
  });
  const data = (await res.json()) as { ok?: boolean; audioBase64?: string; mimeType?: string; error?: string };
  if (!res.ok || !data.ok || !data.audioBase64) {
    throw new Error(data.error || 'Voice briefing failed.');
  }
  return `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
}

export async function aiGenerateSmartPlan(
  title: string,
  category: EventCategory,
  description: string
): Promise<GeneratedSmartPlan> {
  const token = await getBearer();
  const res = await fetch('/api/ai/generate-plan', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ title, category, description }),
  });
  const data = (await res.json()) as { ok?: boolean; plan?: GeneratedSmartPlan; error?: string };
  if (!res.ok || !data.ok || !data.plan) {
    throw new Error(data.error || 'Could not generate checklist.');
  }
  return data.plan;
}

export async function aiAskAssistant(question: string, contextSummary: string): Promise<string> {
  const token = await getBearer();
  const res = await fetch('/api/ai/assistant', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ question, contextSummary }),
  });
  const data = (await res.json()) as { ok?: boolean; answer?: string; error?: string };
  if (!res.ok || !data.ok || !data.answer) {
    throw new Error(data.error || 'Assistant could not answer right now.');
  }
  return data.answer;
}
