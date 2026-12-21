import React, { useRef, useState } from 'react';
import { doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Film,
  Image as ImageIcon,
  Mic,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { aiParseReminder, aiTranscribeAudio } from '../services/aiTools';
import type { ParsedAiReminder } from '../services/aiTools';
import { fetchGoogleContactsList } from '../services/googleWorkspace';
import type { GoogleContactItem } from '../services/googleWorkspace';
import {
  CATEGORY_ACCENTS,
  CATEGORY_LABELS,
  ROLE_PRESETS,
  VALIDATION_LIMITS,
  WEEKDAY_SHORT,
} from '../types';
import type {
  CreatedInviteLink,
  EventCategory,
  GroupEvent,
  InviteRole,
  RolePermissions,
  ScheduleType,
  SharedGroup,
  UserProfile,
} from '../types';
import { rememberInvitePhone } from '../utils/invitePhoneCache';
import { getTodayDateString } from '../utils/notifications';
import { usePermissionPrompt } from './PermissionPromptProvider';
import { QuickTemplates } from './QuickTemplates';
import type { ReminderTemplate } from './QuickTemplates';

interface DraftInviteRow {
  tempId: string;
  name: string;
  mobile: string;
  role: InviteRole;
  permissions: RolePermissions;
}

interface QueuedMediaFile {
  tempId: string;
  file: Blob;
  fileName: string;
  mimeType: string;
  kind: 'photo' | 'video' | 'audio';
  previewUrl: string;
  caption: string;
}

interface EventModalProps {
  profile: UserProfile;
  initialGroup?: SharedGroup | null;
  existingEvent?: GroupEvent | null;
  initialTemplate?: ReminderTemplate | null;
  initialAiDraft?: ParsedAiReminder | null;
  onClose: () => void;
  onSaved: (eventId: string, createdInvites: CreatedInviteLink[]) => void;
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
}

export function maskPhone(phone: string): string {
  const clean = phone.replace(/\s+/g, '');
  if (clean.length <= 4) return clean;
  return `***${clean.slice(-4)}`;
}

function detectMediaKind(mime: string): 'photo' | 'video' | 'audio' {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'photo';
}

export const EventModal: React.FC<EventModalProps> = ({
  profile,
  initialGroup,
  existingEvent,
  initialTemplate,
  initialAiDraft,
  onClose,
  onSaved,
}) => {
  const { ensureMicrophonePermission, ensureWorkspacePermission } = usePermissionPrompt();
  const isEditing = Boolean(existingEvent);

  const initialCat = (
    existingEvent?.category ||
    initialTemplate?.category ||
    initialAiDraft?.category ||
    'family'
  ) as EventCategory;

  const [createMode, setCreateMode] = useState<'custom' | 'templates' | 'ai'>('custom');
  const [showMediaSection, setShowMediaSection] = useState(false);
  const [showInviteSection, setShowInviteSection] = useState(false);
  const [showCustomPerms, setShowCustomPerms] = useState(false);

  const [title, setTitle] = useState(
    existingEvent?.title || initialTemplate?.title || initialAiDraft?.title || ''
  );
  const [description, setDescription] = useState(
    existingEvent?.description || initialTemplate?.description || initialAiDraft?.description || ''
  );
  const [category, setCategory] = useState<EventCategory>(initialCat);
  const [startDate, setStartDate] = useState(
    existingEvent?.startDate || initialAiDraft?.startDate || getTodayDateString()
  );
  const [reminderTime, setReminderTime] = useState(
    existingEvent?.reminderTime || initialTemplate?.reminderTime || initialAiDraft?.reminderTime || '08:00'
  );
  const [scheduleType, setScheduleType] = useState<ScheduleType>(
    existingEvent?.scheduleType || initialTemplate?.scheduleType || initialAiDraft?.scheduleType || 'once'
  );
  const [repeatDays, setRepeatDays] = useState<number[]>(
    existingEvent?.repeatDays || initialTemplate?.repeatDays || initialAiDraft?.repeatDays || [1, 3, 5]
  );
  const [notifyBeforeMinutes, setNotifyBeforeMinutes] = useState<0 | 5 | 15 | 30 | 60>(
    existingEvent?.notifyBeforeMinutes ?? initialTemplate?.notifyBeforeMinutes ?? 15
  );
  const [snoozeDefaultMinutes, setSnoozeDefaultMinutes] = useState<5 | 10 | 15 | 30 | 60>(
    existingEvent?.snoozeDefaultMinutes ?? 10
  );
  const [soundEnabled, setSoundEnabled] = useState(existingEvent?.soundEnabled ?? true);

  // Domain-specific optional fields
  const [medicineDosage, setMedicineDosage] = useState(
    existingEvent?.medicineDosage || initialTemplate?.medicineDosage || initialAiDraft?.medicineDosage || ''
  );
  const [policyNumber, setPolicyNumber] = useState(
    existingEvent?.policyNumber || initialTemplate?.policyNumber || initialAiDraft?.policyNumber || ''
  );
  const [premiumAmount, setPremiumAmount] = useState(
    existingEvent?.premiumAmount || initialTemplate?.premiumAmount || initialAiDraft?.premiumAmount || ''
  );
  const [clientContact, setClientContact] = useState(existingEvent?.clientContact || '');

  // Pre-filled starter tasks (from template or AI)
  const [starterTasks, setStarterTasks] = useState<string[]>(
    initialTemplate?.suggestedTasks || initialAiDraft?.suggestedTasks || []
  );

  // AI Magic Fill inside Modal
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [recordingAiVoice, setRecordingAiVoice] = useState(false);
  const aiRecorderRef = useRef<MediaRecorder | null>(null);
  const aiChunksRef = useRef<Blob[]>([]);

  // Google Contacts picker inside Invite Participants
  const [googleContacts, setGoogleContacts] = useState<GoogleContactItem[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [showContactsPicker, setShowContactsPicker] = useState(false);

  // Customizable role & permissions for invited participants
  const [draftInvites, setDraftInvites] = useState<DraftInviteRow[]>([]);
  const [invName, setInvName] = useState('');
  const [invMobile, setInvMobile] = useState('');
  const [invRole, setInvRole] = useState<InviteRole>('participant');
  const [invPerms, setInvPerms] = useState<RolePermissions>({ ...ROLE_PRESETS.participant });

  // Attached media files (photos, short videos, audio)
  const [queuedMedia, setQueuedMedia] = useState<QueuedMediaFile[]>([]);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const applyTemplate = (tpl: ReminderTemplate) => {
    setTitle(tpl.title);
    setDescription(tpl.description);
    setCategory(tpl.category);
    setReminderTime(tpl.reminderTime);
    setScheduleType(tpl.scheduleType);
    setRepeatDays(tpl.repeatDays);
    setNotifyBeforeMinutes(tpl.notifyBeforeMinutes);
    setMedicineDosage(tpl.medicineDosage || '');
    setPolicyNumber(tpl.policyNumber || '');
    setPremiumAmount(tpl.premiumAmount || '');
    setStarterTasks(tpl.suggestedTasks);
    setCreateMode('custom');
  };

  const applyAiParsed = (parsed: ParsedAiReminder) => {
    if (parsed.title) setTitle(parsed.title);
    if (parsed.description) setDescription(parsed.description);
    if (parsed.category && parsed.category in CATEGORY_LABELS) {
      setCategory(parsed.category);
    }
    if (parsed.startDate && VALIDATION_LIMITS.DATE_PATTERN.test(parsed.startDate)) {
      setStartDate(parsed.startDate);
    }
    if (parsed.reminderTime && VALIDATION_LIMITS.TIME_PATTERN.test(parsed.reminderTime)) {
      setReminderTime(parsed.reminderTime);
    }
    if (parsed.scheduleType === 'once' || parsed.scheduleType === 'daily' || parsed.scheduleType === 'weekly' || parsed.scheduleType === 'yearly' || parsed.scheduleType === 'monthly') {
      setScheduleType(parsed.scheduleType);
    }
    if (Array.isArray(parsed.repeatDays)) {
      setRepeatDays(parsed.repeatDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
    }
    if (parsed.medicineDosage) setMedicineDosage(parsed.medicineDosage);
    if (parsed.policyNumber) setPolicyNumber(parsed.policyNumber);
    if (parsed.premiumAmount) setPremiumAmount(parsed.premiumAmount);
    if (Array.isArray(parsed.suggestedTasks)) {
      setStarterTasks(parsed.suggestedTasks.slice(0, 6));
    }
    setCreateMode('custom');
  };

  const handleAiFillText = async (overrideText?: string) => {
    const q = (overrideText ?? aiPrompt).trim();
    if (!q) return;
    setError('');
    setAiLoading(true);
    try {
      const parsed = await aiParseReminder(q, getTodayDateString());
      applyAiParsed(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse reminder with AI.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleToggleAiVoice = async () => {
    setError('');
    if (recordingAiVoice) {
      if (aiRecorderRef.current && aiRecorderRef.current.state !== 'inactive') {
        aiRecorderRef.current.stop();
      }
      setRecordingAiVoice(false);
      return;
    }
    const stream = await ensureMicrophonePermission(
      'Microphone access lets you speak your reminder in English, Hindi, or Hinglish to auto-fill these fields.'
    );
    if (!stream) return;

    try {
      const rec = new MediaRecorder(stream);
      aiChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) aiChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = (rec.mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(aiChunksRef.current, { type: mime });
        setAiLoading(true);
        try {
          const transcript = await aiTranscribeAudio(blob);
          setAiPrompt(transcript);
          if (transcript.trim()) {
            const parsed = await aiParseReminder(transcript, getTodayDateString());
            applyAiParsed(parsed);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Voice recognition failed.');
        } finally {
          setAiLoading(false);
        }
      };
      aiRecorderRef.current = rec;
      rec.start();
      setRecordingAiVoice(true);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      setError('Could not start microphone recording.');
    }
  };

  const handleLoadGoogleContacts = async () => {
    setError('');
    const allowed = await ensureWorkspacePermission(
      'Allow Google Contacts access so you can select friends, family, or clients without typing their numbers.'
    );
    if (!allowed) return;
    setLoadingContacts(true);
    try {
      const list = await fetchGoogleContactsList();
      setGoogleContacts(list);
      setShowContactsPicker(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch Google Contacts.');
    } finally {
      setLoadingContacts(false);
    }
  };

  const toggleWeekday = (dayIdx: number) => {
    setRepeatDays((prev) =>
      prev.includes(dayIdx) ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx].sort()
    );
  };

  const handleAddDraftInvite = () => {
    const name = invName.trim().slice(0, VALIDATION_LIMITS.MAX_FULL_NAME);
    const mobile = invMobile.trim().slice(0, VALIDATION_LIMITS.MAX_MOBILE);
    if (!name || mobile.replace(/\D/g, '').length < 6) {
      setError('Enter both a friend/family name and a valid mobile number to add an invite.');
      return;
    }
    setError('');
    setDraftInvites((prev) => [
      ...prev,
      {
        tempId: makeId('dinv'),
        name,
        mobile,
        role: invRole,
        permissions: { ...invPerms },
      },
    ]);
    setInvName('');
    setInvMobile('');
    setInvRole('participant');
    setInvPerms({ ...ROLE_PRESETS.participant });
  };

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const oversized = files.find((f) => f.size > VALIDATION_LIMITS.MAX_MEDIA_BYTES);
    if (oversized) {
      setError(`"${oversized.name}" exceeds the 16 MB limit.`);
      return;
    }
    setError('');
    const next: QueuedMediaFile[] = files.map((file) => ({
      tempId: makeId('qmed'),
      file,
      fileName: file.name,
      mimeType: file.type || 'image/jpeg',
      kind: detectMediaKind(file.type),
      previewUrl: URL.createObjectURL(file),
      caption: '',
    }));
    setQueuedMedia((prev) => [...prev, ...next]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleStartVoiceNote = async () => {
    setError('');
    const stream = await ensureMicrophonePermission(
      'Microphone access lets you record a shared voice instruction for everyone in this reminder.'
    );
    if (!stream) return;

    try {
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = (recorder.mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(audioChunksRef.current, { type: mime });
        setQueuedMedia((prev) => [
          ...prev,
          {
            tempId: makeId('qmed'),
            file: blob,
            fileName: `voice-note-${Date.now()}.webm`,
            mimeType: mime,
            kind: 'audio',
            previewUrl: URL.createObjectURL(blob),
            caption: 'Voice instruction',
          },
        ]);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingAudio(true);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      setError('Could not start voice recording. You can attach an audio file from your device instead.');
    }
  };

  const handleStopVoiceNote = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecordingAudio(false);
  };

  const uploadQueuedMediaForEvent = async (eventId: string) => {
    if (queuedMedia.length === 0) return;
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error('Authentication expired. Please sign in again.');

    const uploadedRecords: Array<{
      kind: 'photo' | 'video' | 'audio';
      fileName: string;
      mimeType: string;
      url: string;
      caption: string;
      sizeBytes: number;
    }> = [];

    for (const item of queuedMedia) {
      const resp = await fetch('/api/media/upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'x-mime-type': item.mimeType,
          'x-event-id': eventId,
          'Content-Type': item.mimeType,
        },
        body: item.file,
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        url?: string;
        kind?: 'photo' | 'video' | 'audio';
        mimeType?: string;
        sizeBytes?: number;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.url || !data.kind) {
        throw new Error(data.error || `Failed to upload ${item.fileName}`);
      }
      uploadedRecords.push({
        kind: data.kind,
        fileName: item.fileName.slice(0, 160),
        mimeType: data.mimeType || item.mimeType,
        url: data.url,
        caption: item.caption.trim().slice(0, VALIDATION_LIMITS.MAX_MEDIA_CAPTION),
        sizeBytes: data.sizeBytes || item.file.size,
      });
    }

    const mediaBatch = writeBatch(db);
    for (const rec of uploadedRecords) {
      const mediaId = makeId('med');
      mediaBatch.set(doc(db, 'events', eventId, 'media', mediaId), {
        ...rec,
        uploadedByUid: profile.uid,
        uploadedByName: profile.fullName,
        createdAt: serverTimestamp(),
      });
    }
    await mediaBatch.commit();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim().slice(0, VALIDATION_LIMITS.MAX_EVENT_TITLE);
    const cleanDesc = description.trim().slice(0, VALIDATION_LIMITS.MAX_EVENT_DESC);

    if (!cleanTitle) {
      setError('Please enter a reminder or event title.');
      return;
    }
    if (scheduleType === 'weekly' && repeatDays.length === 0) {
      setError('Select at least one weekday for a weekly reminder.');
      return;
    }

    setSaving(true);
    setError('');

    try {
      const domainFields = {
        medicineDosage: medicineDosage.trim().slice(0, 120),
        policyNumber: policyNumber.trim().slice(0, 80),
        premiumAmount: premiumAmount.trim().slice(0, 40),
        clientContact: clientContact.trim().slice(0, 80),
      };

      if (isEditing && existingEvent) {
        const eventRef = doc(db, 'events', existingEvent.id);
        await updateDoc(eventRef, {
          title: cleanTitle,
          description: cleanDesc,
          category,
          startDate,
          reminderTime,
          scheduleType,
          repeatDays: scheduleType === 'weekly' ? repeatDays : [],
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          notifyBeforeMinutes,
          snoozeDefaultMinutes,
          soundEnabled,
          ...domainFields,
          updatedAt: serverTimestamp(),
        });
        await uploadQueuedMediaForEvent(existingEvent.id);
        onSaved(existingEvent.id, []);
        return;
      }

      const eventId = makeId('evt');
      const batch = writeBatch(db);
      const eventRef = doc(db, 'events', eventId);
      const organizerParticipantRef = doc(db, 'events', eventId, 'participants', profile.uid);

      batch.set(eventRef, {
        title: cleanTitle,
        description: cleanDesc,
        category,
        ownerId: profile.uid,
        ownerName: profile.fullName,
        participantIds: initialGroup?.memberIds ?? [profile.uid],
        ...(initialGroup ? {groupId:initialGroup.id} : {}),
        startDate,
        reminderTime,
        scheduleType,
        repeatDays: scheduleType === 'weekly' ? repeatDays : [],
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        notifyBeforeMinutes,
        snoozeDefaultMinutes,
        soundEnabled,
        status: 'active',
        snoozedUntil: '',
        lastCompletedDate: '',
        completedDates: [],
        ...domainFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(organizerParticipantRef, {
        uid: profile.uid,
        displayName: profile.fullName,
        role: 'organizer',
        inviteCode: '',
        canEditEvent: true,
        canAssignTasks: true,
        canSplitExpenses: true,
        canUploadMedia: true,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (initialGroup) {
        for (const uid of initialGroup.memberIds) {
          if (uid === profile.uid) continue;
          batch.set(doc(db, 'events',eventId,'participants',uid), {
            uid,displayName:initialGroup.memberNames[uid] || 'Member',role:'participant',inviteCode:'',
            canEditEvent:false,canAssignTasks:false,canSplitExpenses:true,canUploadMedia:true,joinedAt:serverTimestamp(),updatedAt:serverTimestamp(),
          });
        }
      }
      const createdInvites: CreatedInviteLink[] = [];
      for (const row of initialGroup ? [] : draftInvites) {
        const code = makeId('inv');
        rememberInvitePhone(code, row.mobile);
        createdInvites.push({
          code,
          inviteeName: row.name,
          mobile: row.mobile,
          eventTitle: cleanTitle,
          role: row.role,
        });
        batch.set(doc(db, 'invites', code), {
          eventId,
          eventTitle: cleanTitle,
          inviterId: profile.uid,
          inviterName: profile.fullName,
          inviteeName: row.name,
          inviteePhoneMasked: maskPhone(row.mobile),
          assignedRole: row.role,
          canEditEvent: row.permissions.canEditEvent,
          canAssignTasks: row.permissions.canAssignTasks,
          canSplitExpenses: row.permissions.canSplitExpenses,
          canUploadMedia: row.permissions.canUploadMedia,
          status: 'pending',
          acceptedByUid: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();

      if (starterTasks.length > 0) {
        const tasksBatch = writeBatch(db);
        let hasTasks = false;
        for (const taskText of starterTasks.slice(0, 8)) {
          const cleanTask = taskText.trim().slice(0, VALIDATION_LIMITS.MAX_TASK_TITLE);
          if (!cleanTask) continue;
          hasTasks = true;
          const taskId = makeId('tsk');
          tasksBatch.set(doc(db, 'events', eventId, 'tasks', taskId), {
            title: cleanTask,
            assigneeUid: profile.uid,
            assigneeName: profile.fullName,
            dueTime: '',
            completed: false,
            completedByUid: '',
            createdByUid: profile.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (hasTasks) {
          await tasksBatch.commit();
        }
      }

      await uploadQueuedMediaForEvent(eventId);
      onSaved(eventId, createdInvites);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('{')) {
        handleFirestoreError(err, OperationType.WRITE, 'events');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to save reminder.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white border border-[#DDE5DF] rounded-3xl p-6 sm:p-8 shadow-xl my-6 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#2D6A5E]">
              {isEditing ? 'Update Shared Reminder' : 'New Group Event or Task'}
            </p>
            <h2 className="mt-1 text-xl font-semibold text-[#1A2421]">
              {isEditing ? 'Edit schedule, alert & media' : 'Create a shared event or reminder'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#4F625B] hover:bg-[#EFF4F0] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-5">
          {initialGroup && <p className="rounded-xl bg-[#EFF4F0] p-3 text-sm text-[#1F4E45]">Shared with <strong>{initialGroup.name}</strong> · {initialGroup.memberIds.length} approved members</p>}
          {/* Unified Start Mode Switcher (replaces stacked AI + Templates + Event/Task boxes) */}
          {!isEditing && (
            <div className="space-y-3">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EFF4F0]">
                {(
                  [
                    { id: 'custom', label: 'Fill Details' },
                    { id: 'templates', label: 'Quick Templates' },
                    { id: 'ai', label: 'AI Voice / Text' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setCreateMode(mode.id)}
                    className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      createMode === mode.id
                        ? 'bg-white text-[#1A2421] shadow-sm'
                        : 'text-[#4F625B] hover:text-[#1A2421]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {createMode === 'templates' && (
                <div className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-3.5 space-y-2.5">
                  <p className="text-xs text-[#4F625B]">
                    Tap a template to pre-fill title, schedule, and starter checklist:
                  </p>
                  <QuickTemplates compact onSelectTemplate={applyTemplate} />
                </div>
              )}

              {createMode === 'ai' && (
                <div className="rounded-2xl bg-[#EFF4F0] border border-[#DDE5DF] p-3.5 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#1F4E45]">
                    <Sparkles className="w-3.5 h-3.5 text-[#2D6A5E]" />
                    <span>Describe or Speak (English / Hindi / Hinglish)</span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder='e.g. "Kal subah 8 baje Papa ki BP medicine" or "Friday 5 PM office review"'
                      className="flex-1 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={aiLoading}
                        onClick={() => void handleToggleAiVoice()}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap ${
                          recordingAiVoice
                            ? 'bg-[#9C2F2A] text-white'
                            : 'bg-white border border-[#CED9D2] text-[#1A2421]'
                        }`}
                      >
                        {recordingAiVoice ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-[#2D6A5E]" />}
                        <span>{recordingAiVoice ? 'Stop' : 'Speak'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={aiLoading || !aiPrompt.trim()}
                        onClick={() => void handleAiFillText()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                        <span>{aiLoading ? 'Filling...' : 'Auto-Fill'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Category selector */}
          <div>
            <span className="block text-xs font-medium text-[#3C4E48] mb-2">Category</span>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(CATEGORY_LABELS) as EventCategory[]).map((cat) => {
                const accent = CATEGORY_ACCENTS[cat];
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => { setCategory(cat); if (cat === 'birthday') setScheduleType('yearly'); }}
                    style={
                      active
                        ? { backgroundColor: accent.dot, color: '#FFFFFF', borderColor: accent.dot }
                        : { backgroundColor: accent.softBg, color: accent.text, borderColor: accent.border }
                    }
                    className="px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {CATEGORY_LABELS[cat]}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="evt-title" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
              Reminder or Event Title
            </label>
            <input
              id="evt-title"
              type="text"
              required
              maxLength={VALIDATION_LIMITS.MAX_EVENT_TITLE}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                category === 'office'
                  ? 'e.g. Q4 client deck review & sprint handover'
                  : category === 'trip'
                  ? 'e.g. Weekend mountain trip — hotel & transport'
                  : category === 'insurance'
                  ? 'e.g. Term policy #4821 renewal & client follow-up'
                  : category === 'school'
                  ? 'e.g. Class 6 science project & PTA parent meeting'
                  : category === 'medicine'
                  ? "e.g. Mom's morning blood pressure medicine (1 tablet)"
                  : 'e.g. Sunday family dinner at Grandma’s'
              }
              className="w-full rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2.5 text-sm text-[#1A2421] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/30 focus:border-[#2D6A5E]"
            />
          </div>

          {/* Domain-specific quick details */}
          {category === 'medicine' && (
            <div>
              <label htmlFor="evt-dosage" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                Dosage &amp; Meal Instruction (Optional)
              </label>
              <input
                id="evt-dosage"
                type="text"
                maxLength={120}
                value={medicineDosage}
                onChange={(e) => setMedicineDosage(e.target.value)}
                placeholder="e.g. 1 tablet after breakfast · Refill every 30 days"
                className="w-full rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2 text-xs text-[#1A2421]"
              />
            </div>
          )}

          {category === 'insurance' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="evt-pol" className="block text-xs font-medium text-[#3C4E48] mb-1">
                  Policy Number
                </label>
                <input
                  id="evt-pol"
                  type="text"
                  maxLength={80}
                  value={policyNumber}
                  onChange={(e) => setPolicyNumber(e.target.value)}
                  placeholder="e.g. LIC-982341"
                  className="w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs font-mono-nums text-[#1A2421]"
                />
              </div>
              <div>
                <label htmlFor="evt-prem" className="block text-xs font-medium text-[#3C4E48] mb-1">
                  Premium Amount
                </label>
                <input
                  id="evt-prem"
                  type="text"
                  maxLength={40}
                  value={premiumAmount}
                  onChange={(e) => setPremiumAmount(e.target.value)}
                  placeholder="e.g. ₹14,500"
                  className="w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs font-mono-nums text-[#1A2421]"
                />
              </div>
              <div>
                <label htmlFor="evt-client" className="block text-xs font-medium text-[#3C4E48] mb-1">
                  Client Name / Phone
                </label>
                <input
                  id="evt-client"
                  type="text"
                  maxLength={80}
                  value={clientContact}
                  onChange={(e) => setClientContact(e.target.value)}
                  placeholder="e.g. Rajesh +91 98..."
                  className="w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="evt-desc" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
              Notes or Instructions
            </label>
            <textarea
              id="evt-desc"
              rows={2}
              maxLength={VALIDATION_LIMITS.MAX_EVENT_DESC}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                category === 'insurance'
                  ? 'Policy details, required KYC docs, or client notes...'
                  : category === 'school'
                  ? 'Subject, teacher instructions, room number, or submission rules...'
                  : category === 'office'
                  ? 'Meeting link, deliverables, or owner responsibilities...'
                  : 'Optional dosage details, itinerary address, or items to bring...'
              }
              className="w-full rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2.5 text-sm text-[#1A2421] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/30 focus:border-[#2D6A5E]"
            />
          </div>

          {!isEditing && starterTasks.length > 0 && (
            <div className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1A2421]">
                  Starter Checklist ({starterTasks.length} tasks will be added)
                </span>
                <button
                  type="button"
                  onClick={() => setStarterTasks([])}
                  className="text-[11px] text-[#6B7D76] hover:text-[#9C2F2A]"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {starterTasks.map((t, i) => (
                  <span
                    key={`${t}-${i}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-white border border-[#DDE5DF] px-2.5 py-1 text-[11px] text-[#3C4E48]"
                  >
                    <span>{t}</span>
                    <button
                      type="button"
                      onClick={() => setStarterTasks((prev) => prev.filter((_, idx) => idx !== i))}
                      aria-label={`Remove task ${t}`}
                      className="text-[#8A9B94] hover:text-[#9C2F2A]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Date, Time & Repeat */}
          <div className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="evt-date" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                  Start Date
                </label>
                <input
                  id="evt-date"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-sm font-mono-nums text-[#1A2421]"
                />
              </div>

              <div>
                <label htmlFor="evt-time" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                  Reminder Clock Time
                </label>
                <input
                  id="evt-time"
                  type="time"
                  required
                  value={reminderTime}
                  onChange={(e) => setReminderTime(e.target.value)}
                  className="w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-sm font-mono-nums text-[#1A2421]"
                />
              </div>

              <div>
                <label htmlFor="evt-repeat" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                  Repeat Schedule
                </label>
                <select
                  id="evt-repeat"
                  value={scheduleType}
                  onChange={(e) => setScheduleType(e.target.value as ScheduleType)}
                  className="w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-sm text-[#1A2421]"
                >
                  <option value="once">One-time reminder</option>
                  <option value="daily">Daily at this time</option>
                  <option value="weekly">Weekly on selected days</option>
                  <option value="monthly">Every month (same day)</option>
                  <option value="yearly">Every year (birthdays & anniversaries)</option>
                </select>
              </div>
            </div>

            {scheduleType === 'weekly' && (
              <div>
                <span className="block text-xs font-medium text-[#3C4E48] mb-2">Repeat on days</span>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_SHORT.map((label, idx) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => toggleWeekday(idx)}
                      className={`min-w-[44px] py-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        repeatDays.includes(idx)
                          ? 'bg-[#2D6A5E] text-white'
                          : 'bg-white border border-[#CED9D2] text-[#4F625B]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label htmlFor="evt-lead" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                  Custom Notification Alert
                </label>
                <select
                  id="evt-lead"
                  value={notifyBeforeMinutes}
                  onChange={(e) => setNotifyBeforeMinutes(Number(e.target.value) as 0 | 5 | 15 | 30 | 60)}
                  className="w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-sm text-[#1A2421]"
                >
                  <option value={0}>At exact reminder time</option>
                  <option value={5}>5 minutes before</option>
                  <option value={15}>15 minutes before</option>
                  <option value={30}>30 minutes before</option>
                  <option value={60}>1 hour before</option>
                </select>
              </div>

              <div>
                <label htmlFor="evt-snooze" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                  Default Snooze Interval
                </label>
                <select
                  id="evt-snooze"
                  value={snoozeDefaultMinutes}
                  onChange={(e) => setSnoozeDefaultMinutes(Number(e.target.value) as 5 | 10 | 15 | 30 | 60)}
                  className="w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-sm text-[#1A2421]"
                >
                  <option value={5}>5 minutes</option>
                  <option value={10}>10 minutes</option>
                  <option value={15}>15 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={60}>1 hour</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[#3C4E48] cursor-pointer">
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(e) => setSoundEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-[#CED9D2] text-[#2D6A5E]"
              />
              <Bell className="w-3.5 h-3.5 text-[#2D6A5E]" />
              <span>Play a gentle chime when this reminder fires</span>
            </label>
          </div>

          {/* Collapsible Optional Extras: Media & Invites */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowMediaSection((v) => !v)}
                className="inline-flex items-center gap-2 rounded-xl border border-[#CED9D2] bg-[#F6F8F6] px-3.5 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#2D6A5E]" />
                <span>
                  Attach Photo / Video / Audio{queuedMedia.length > 0 ? ` (${queuedMedia.length})` : ''}
                </span>
                {showMediaSection ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {!isEditing && (
                <button
                  type="button"
                  onClick={() => setShowInviteSection((v) => !v)}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#CED9D2] bg-[#F6F8F6] px-3.5 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5 text-[#2D6A5E]" />
                  <span>
                    Invite People{draftInvites.length > 0 ? ` (${draftInvites.length})` : ''}
                  </span>
                  {showInviteSection ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>

            {showMediaSection && (
              <div className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1A2421]">
                    Shared Photos, Videos, or Voice Notes
                  </span>
                  <span className="text-xs text-[#6B7D76]">Visible to all participants</span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*,video/*,audio/*"
                    onChange={handleFilesSelected}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#2D6A5E]" />
                    <span>Upload File</span>
                  </button>

                  {!recordingAudio ? (
                    <button
                      type="button"
                      onClick={() => void handleStartVoiceNote()}
                      className="inline-flex items-center gap-2 rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                    >
                      <Mic className="w-3.5 h-3.5 text-[#2D6A5E]" />
                      <span>Record Voice Note</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStopVoiceNote}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#9C2F2A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#822521] cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Stop Recording</span>
                    </button>
                  )}
                </div>

                {queuedMedia.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {queuedMedia.map((item) => (
                      <div
                        key={item.tempId}
                        className="rounded-xl bg-white border border-[#DDE5DF] p-2.5 flex items-center gap-3"
                      >
                        {item.kind === 'photo' ? (
                          <img
                            src={item.previewUrl}
                            alt={item.fileName}
                            className="w-12 h-12 rounded-lg object-cover shrink-0 border border-[#EAEFEA]"
                          />
                        ) : item.kind === 'video' ? (
                          <div className="w-12 h-12 rounded-lg bg-[#EFF4F0] flex items-center justify-center text-[#2D6A5E] shrink-0">
                            <Film className="w-5 h-5" />
                          </div>
                        ) : (
                          <div className="w-12 h-12 rounded-lg bg-[#EFF4F0] flex items-center justify-center text-[#2D6A5E] shrink-0">
                            <Mic className="w-5 h-5" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0 space-y-1">
                          <p className="text-xs font-medium text-[#1A2421] truncate">{item.fileName}</p>
                          <input
                            type="text"
                            maxLength={VALIDATION_LIMITS.MAX_MEDIA_CAPTION}
                            value={item.caption}
                            onChange={(e) =>
                              setQueuedMedia((prev) =>
                                prev.map((m) => (m.tempId === item.tempId ? { ...m, caption: e.target.value } : m))
                              )
                            }
                            placeholder="Add caption (optional)..."
                            className="w-full rounded-lg border border-[#EAEFEA] px-2.5 py-1 text-[11px] text-[#1A2421]"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            URL.revokeObjectURL(item.previewUrl);
                            setQueuedMedia((prev) => prev.filter((m) => m.tempId !== item.tempId));
                          }}
                          aria-label={`Remove ${item.fileName}`}
                          className="p-1.5 text-[#6B7D76] hover:text-[#9C2F2A]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {!isEditing && !initialGroup && showInviteSection && (
              <div className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1A2421]">
                    Invite People (SMS / WhatsApp link generated on save)
                  </span>
                  <button
                    type="button"
                    disabled={loadingContacts}
                    onClick={() => void handleLoadGoogleContacts()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#CED9D2] bg-white text-[11px] font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                  >
                    <Users className="w-3 h-3 text-[#2D6A5E]" />
                    <span>{loadingContacts ? 'Loading...' : 'Google Contacts'}</span>
                  </button>
                </div>

                {showContactsPicker && googleContacts.length > 0 && (
                  <div className="max-h-32 overflow-y-auto rounded-xl bg-white border border-[#DDE5DF] divide-y divide-[#EAEFEA]">
                    {googleContacts.slice(0, 20).map((c) => (
                      <button
                        key={c.resourceName}
                        type="button"
                        onClick={() => {
                          setInvName(c.name);
                          setInvMobile(c.phone || '');
                          setShowContactsPicker(false);
                        }}
                        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-xs hover:bg-[#EFF4F0] cursor-pointer"
                      >
                        <span className="font-medium text-[#1A2421] truncate">{c.name}</span>
                        <span className="font-mono-nums text-[#6B7D76] truncate">{c.phone || c.email}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={invName}
                    onChange={(e) => setInvName(e.target.value)}
                    placeholder="Friend or family name"
                    className="sm:col-span-4 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                  />
                  <input
                    type="tel"
                    value={invMobile}
                    onChange={(e) => setInvMobile(e.target.value)}
                    placeholder="Mobile number"
                    className="sm:col-span-4 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs font-mono-nums text-[#1A2421]"
                  />
                  <select
                    aria-label="Participant role"
                    value={invRole}
                    onChange={(e) => {
                      const role = e.target.value as InviteRole;
                      setInvRole(role);
                      setInvPerms({ ...ROLE_PRESETS[role] });
                    }}
                    className="sm:col-span-2 rounded-xl border border-[#CED9D2] bg-white px-2.5 py-2 text-xs text-[#1A2421]"
                  >
                    <option value="cohost">Co-Host</option>
                    <option value="participant">Participant</option>
                    <option value="viewer">Viewer</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddDraftInvite}
                    className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-xl bg-white border border-[#CED9D2] px-3 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowCustomPerms((v) => !v)}
                    className="text-[11px] font-medium text-[#2D6A5E] hover:underline cursor-pointer"
                  >
                    {showCustomPerms ? 'Hide role permissions' : 'Customize role permissions'}
                  </button>

                  {showCustomPerms && (
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#4F625B]">
                      {(
                        [
                          ['canEditEvent', 'Edit schedule'],
                          ['canAssignTasks', 'Assign tasks'],
                          ['canSplitExpenses', 'Split expenses'],
                          ['canUploadMedia', 'Share media'],
                        ] as const
                      ).map(([key, label]) => (
                        <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={invPerms[key]}
                            onChange={() => setInvPerms((prev) => ({ ...prev, [key]: !prev[key] }))}
                            className="rounded text-[#2D6A5E]"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                {draftInvites.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {draftInvites.map((row) => (
                      <div
                        key={row.tempId}
                        className="flex items-center justify-between gap-3 rounded-xl bg-white border border-[#DDE5DF] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-[#1A2421]">{row.name}</span>
                          <span className="mx-1.5 text-[#8A9B94]">·</span>
                          <span className="font-mono-nums text-[#4F625B]">{row.mobile}</span>
                          <span className="mx-1.5 text-[#8A9B94]">·</span>
                          <span className="text-[#2D6A5E] capitalize">{row.role}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDraftInvites((prev) => prev.filter((r) => r.tempId !== row.tempId))}
                          aria-label={`Remove ${row.name}`}
                          className="text-[#6B7D76] hover:text-[#9C2F2A] p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <p className="text-xs text-[#9C2F2A] bg-[#FDF2F2] border border-[#F3C5C3] rounded-xl px-3.5 py-2.5">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[#CED9D2] bg-white text-sm font-medium text-[#3C4E48] hover:bg-[#EFF4F0] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-[#2D6A5E] text-sm font-medium text-white hover:bg-[#24574D] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'Saving & Uploading...' : isEditing ? 'Save Changes' : 'Create & Sync Reminder'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
