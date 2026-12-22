import { type TaskRecurrence, isQuietTime } from '../utils/scheduling';
import { groupApi } from '../services/groupApi';
import { isSharedReminder, reminderDate, updateMemberReminder } from '../services/memberState';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  arrayUnion,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BellRing,
  CalendarPlus,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  Film,
  Image as ImageIcon,
  MessageCircle,
  MessageSquareText,
  Mic,
  MoreHorizontal,
  Plus,
  Printer,
  Receipt,
  Send,
  Share2,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Volume2,
  XCircle,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { aiGenerateSmartPlan, aiSpeakText } from '../services/aiTools';
import type { GeneratedSmartPlan } from '../services/aiTools';
import { fetchGoogleContactsList, pushEventToGoogleCalendar } from '../services/googleWorkspace';
import type { GoogleContactItem } from '../services/googleWorkspace';
import {
  CATEGORY_ACCENTS,
  CATEGORY_LABELS,
  CURRENCY_SYMBOLS,
  ROLE_PRESETS,
  VALIDATION_LIMITS,
  WEEKDAY_SHORT,
} from '../types';
import type {
  CurrencyCode,
  EventExpense,
  EventInvite,
  EventLog,
  EventMedia,
  EventParticipant,
  EventTask,
  GroupEvent,
  MemberReminderState,
  InviteRole,
  ParticipantRole,
  RolePermissions,
  UserProfile,
} from '../types';
import {
  buildSmsShareUrl,
  buildUpiPaymentUrl,
  buildWhatsAppShareUrl,
  downloadTextFile,
  generateEventReportCsv,
  generateIcsCalendarContent,
} from '../utils/exports';
import { getRememberedInvitePhone, rememberInvitePhone } from '../utils/invitePhoneCache';
import { formatTime12h, getTodayDateString, showSystemNotification } from '../utils/notifications';
import { CategoryGraphic } from './CategoryGraphic';
import { maskPhone } from './EventModal';
import { usePermissionPrompt } from './PermissionPromptProvider';

interface EventDetailPanelProps {
  event: GroupEvent;
  profile: UserProfile;
  onBack?: () => void;
  onEdit: (event: GroupEvent) => void;
  onDeleted: () => void;
}

type DetailTab = 'tasks' | 'logs' | 'expenses' | 'media' | 'people';

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;
}

export const EventDetailPanel: React.FC<EventDetailPanelProps> = ({
  event,
  profile,
  onBack,
  onEdit,
  onDeleted,
}) => {
  const { ensureNotificationPermission, ensureMicrophonePermission, ensureWorkspacePermission } =
    usePermissionPrompt();
  const [activeTab, setActiveTab] = useState<DetailTab>('tasks');

  const [participants, setParticipants] = useState<EventParticipant[]>([]);
  const [tasks, setTasks] = useState<EventTask[]>([]);
  const triggeredTaskRemindersRef = useRef<Set<string>>(new Set());
  const [logs, setLogs] = useState<EventLog[]>([]);
  const [expenses, setExpenses] = useState<EventExpense[]>([]);
  const [mediaItems, setMediaItems] = useState<EventMedia[]>([]);
  const [memberStates,setMemberStates]=useState<MemberReminderState[]>([]);
  useEffect(()=>{
    if (!isSharedReminder(event)) return;
    void updateMemberReminder(event,profile.uid,'seen').catch(()=>undefined);
    return onSnapshot(collection(db,'events',event.id,'memberStates'),s=>setMemberStates(s.docs.map(d=>d.data() as MemberReminderState)),()=>undefined);
  },[event.id,profile.uid]);
  const [mediaSources, setMediaSources] = useState<Record<string, string>>({});
  const [invites, setInvites] = useState<EventInvite[]>([]);

  // Feedback / Toast
  const [statusNote, setStatusNote] = useState('');
  const [actionError, setActionError] = useState('');

  // TTS & AI Smart Plan
  const [speaking, setSpeaking] = useState(false);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const [smartPlanLoading, setSmartPlanLoading] = useState(false);
  const [smartPlan, setSmartPlan] = useState<GeneratedSmartPlan | null>(null);

  // Google Calendar push & explicit confirmation for update
  const [syncingGcal, setSyncingGcal] = useState(false);
  const [confirmGcalUpdate, setConfirmGcalUpdate] = useState(false);

  // Task creation state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskAssigneeUid, setTaskAssigneeUid] = useState(profile.uid);
  const [taskDueTime, setTaskDueTime] = useState('');
  const [taskRecurrence,setTaskRecurrence]=useState<TaskRecurrence>('none');

  // Activity / Medicine log state
  const [logKind, setLogKind] = useState<'taken' | 'skipped' | 'followup' | 'note'>(
    event.category === 'medicine' ? 'taken' : 'followup'
  );
  const [logNote, setLogNote] = useState('');
  const [savingLog, setSavingLog] = useState(false);

  // Expense creation state
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expCurrency, setExpCurrency] = useState<CurrencyCode>('INR');
  const [expPaidByUid, setExpPaidByUid] = useState(profile.uid);
  const [expPayeeUpi, setExpPayeeUpi] = useState(profile.upiId || '');
  const [expSplitUids, setExpSplitUids] = useState<string[]>([profile.uid]);

  // Media upload & voice note state
  const [mediaCaption, setMediaCaption] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [leavingEvent, setLeavingEvent] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Compact dropdown menus & expandable sub-controls
  const [showSnoozeMenu, setShowSnoozeMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showInvitePerms, setShowInvitePerms] = useState(false);
  const [expandedMemberUid, setExpandedMemberUid] = useState<string | null>(null);
  const actionMenuWrapRef = useRef<HTMLDivElement | null>(null);

  // Invite creation & Google Contacts picker
  const [inviteeName, setInviteeName] = useState('');
  const [inviteeMobile, setInviteeMobile] = useState('');
  const [inviteeRole, setInviteeRole] = useState<InviteRole>('participant');
  const [invitePerms, setInvitePerms] = useState<RolePermissions>({ ...ROLE_PRESETS.participant });
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [googleContacts, setGoogleContacts] = useState<GoogleContactItem[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [showContactsPicker, setShowContactsPicker] = useState(false);

  const todayStr = getTodayDateString();
  const isDoneToday = event.lastCompletedDate === todayStr || event.status === 'completed';
  const catAccent = CATEGORY_ACCENTS[event.category];

  useEffect(() => {
    setSmartPlan(null);
    setConfirmGcalUpdate(false);
    setLogKind(event.category === 'medicine' ? 'taken' : 'followup');
    setShowSnoozeMenu(false);
    setShowExportMenu(false);
    setShowMoreMenu(false);
  }, [event.id, event.category]);

  useEffect(() => {
    if (!showSnoozeMenu && !showExportMenu && !showMoreMenu) return;
    const handleDocClick = (e: MouseEvent) => {
      if (actionMenuWrapRef.current && !actionMenuWrapRef.current.contains(e.target as Node)) {
        setShowSnoozeMenu(false);
        setShowExportMenu(false);
        setShowMoreMenu(false);
      }
    };
    document.addEventListener('mousedown', handleDocClick);
    return () => document.removeEventListener('mousedown', handleDocClick);
  }, [showSnoozeMenu, showExportMenu, showMoreMenu]);

  // Sync subcollections in real time
  useEffect(() => {
    const pQuery = query(collection(db, 'events', event.id, 'participants'), limit(30));
    const unsubP = onSnapshot(
      pQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventParticipant, 'id'>) }));
        setParticipants(list);
        if (list.length > 0) {
          setExpSplitUids(list.map((p) => p.uid));
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `events/${event.id}/participants`)
    );

    const tQuery = query(
      collection(db, 'events', event.id, 'tasks'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsubT = onSnapshot(
      tQuery,
      (snap) => {
        setTasks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventTask, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `events/${event.id}/tasks`)
    );

    const lQuery = query(
      collection(db, 'events', event.id, 'logs'),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const unsubL = onSnapshot(
      lQuery,
      (snap) => {
        setLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventLog, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `events/${event.id}/logs`)
    );

    const eQuery = query(
      collection(db, 'events', event.id, 'expenses'),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const unsubE = onSnapshot(
      eQuery,
      (snap) => {
        setExpenses(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventExpense, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `events/${event.id}/expenses`)
    );

    const mQuery = query(
      collection(db, 'events', event.id, 'media'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const unsubM = onSnapshot(
      mQuery,
      (snap) => {
        setMediaItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventMedia, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `events/${event.id}/media`)
    );

    const iQuery = query(
      collection(db, 'invites'),
      where('inviterId', '==', profile.uid),
      limit(50)
    );
    const unsubI = onSnapshot(
      iQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<EventInvite, 'id'>) }))
          .filter((inv) => inv.eventId === event.id)
          .sort((a, b) => (a.status === 'pending' && b.status !== 'pending' ? -1 : 1));
        setInvites(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'invites')
    );

    return () => {
      unsubP();
      unsubT();
      unsubL();
      unsubE();
      unsubM();
      unsubI();
    };
  }, [event.id, profile.uid]);

  const myMember = useMemo(() => {
    return participants.find((p) => p.uid === profile.uid);
  }, [participants, profile.uid]);

  const isOrganizer = event.ownerId === profile.uid;
  const canEdit = isOrganizer || Boolean(myMember?.canEditEvent);
  const canAssignTasks = isOrganizer || Boolean(myMember?.canAssignTasks);
  const canSplitExpenses = isOrganizer || Boolean(myMember?.canSplitExpenses);
  const canUploadMedia = isOrganizer || Boolean(myMember?.canUploadMedia);
  const isViewer = !isOrganizer && myMember?.role === 'viewer';

  const notifyOtherParticipants = async (
    title: string,
    message: string,
    kind: 'reminder' | 'task' | 'expense' | 'media' | 'nudge' | 'medicine'
  ) => {
    const others = event.participantIds.filter((uid) => uid !== profile.uid);
    if (others.length === 0) return;

    try {
      const batch = writeBatch(db);
      for (const targetUid of others) {
        const notifId = makeId('ntf');
        batch.set(doc(db, 'users', targetUid, 'notifications', notifId), {
          id: notifId,
          eventId: event.id,
          senderUid: profile.uid,
          senderName: profile.fullName,
          title,
          message: message.slice(0, 300),
          kind,
          read: false,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();

      const token = await auth.currentUser?.getIdToken();
      if (token) {
        await fetch('/api/notify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            targetUids: others,
            eventId: event.id,
            title,
            body: message,
            kind,
          }),
        });
      }
    } catch {
      // Offline or transient error; Firestore local cache queues notification writes
    }
  };

  const flashNote = (msg: string) => {
    setActionError('');
    setStatusNote(msg);
    setTimeout(() => setStatusNote(''), 3400);
  };

  const nextCompletedDates = (done: boolean): string[] => {
    const existing = Array.isArray(event.completedDates) ? event.completedDates : [];
    const filtered = existing.filter((d) => d !== todayStr);
    const updated = done ? [...filtered, todayStr] : filtered;
    return updated.slice(-60);
  };

  const handleToggleCompleteToday = async () => {
    if (isViewer) return;
    try {
      if (isSharedReminder(event)) {
        await updateMemberReminder(event,profile.uid,'toggle');
        flashNote('Your reminder status was updated.');return;
      }
      const eventRef = doc(db, 'events', event.id);
      if (event.scheduleType === 'once') {
        const nextStatus = event.status === 'completed' ? 'active' : 'completed';
        await updateDoc(eventRef, {
          status: nextStatus,
          lastCompletedDate: nextStatus === 'completed' ? todayStr : '',
          completedDates: nextCompletedDates(nextStatus === 'completed'),
          snoozedUntil: '',
          updatedAt: serverTimestamp(),
        });
        flashNote(nextStatus === 'completed' ? 'Event marked completed.' : 'Event reopened.');
      } else {
        const nextDate = isDoneToday ? '' : todayStr;
        await updateDoc(eventRef, {
          lastCompletedDate: nextDate,
          completedDates: nextCompletedDates(Boolean(nextDate)),
          snoozedUntil: '',
          updatedAt: serverTimestamp(),
        });
        flashNote(nextDate ? 'Checked off for today! Repeats tomorrow as scheduled.' : 'Today’s checkoff cleared.');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${event.id}`);
    }
  };

  const handleSnooze = async (minutes: number) => {
    if (isViewer) return;
    const until = new Date(Date.now() + minutes * 60000).toISOString();
    try {
      if (isSharedReminder(event)) {await updateMemberReminder(event,profile.uid,'snooze',minutes);flashNote(`Snoozed for you for ${minutes} minutes.`);return;}
      await updateDoc(doc(db, 'events', event.id), {
        snoozedUntil: until,
        updatedAt: serverTimestamp(),
      });
      flashNote(`Snoozed for ${minutes} minutes.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${event.id}`);
    }
  };

  const handleNudgeGroup = async () => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void ensureNotificationPermission(
        'Allow notifications so you also receive group replies and scheduled reminder alerts.'
      );
    }
    await notifyOtherParticipants(
      `Reminder: ${event.title}`,
      `${profile.fullName} sent a gentle nudge for "${event.title}" (${formatTime12h(event.reminderTime)}).`,
      'nudge'
    );
    flashNote('Gentle push nudge sent to all synced participants.');
  };

  const handleDeleteEvent = async () => {
    if (!isOrganizer || !window.confirm('Delete this event and all its tasks, expenses, notes and attachments? This cannot be undone.')) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in again.');
      const response = await fetch(`/api/events/${event.id}/delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Event deletion failed.');
      onDeleted();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Event deletion failed.');
    }
  };

  const handleLeaveEvent = async () => {
    if (isOrganizer || leavingEvent || !window.confirm('Leave this shared event? Your assigned tasks will be reassigned to the organizer.')) return;
    setLeavingEvent(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in again.');
      const response = await fetch(`/api/events/${event.id}/leave`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not leave this event.');
      onDeleted();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not leave this event.');
    } finally {
      setLeavingEvent(false);
    }
  };

  // AI Read Aloud
  const handleReadAloud = async () => {
    if (speaking && ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current = null;
      setSpeaking(false);
      return;
    }
    setActionError('');
    setSpeaking(true);
    try {
      const pendingTasks = tasks.filter((t) => !t.completed).slice(0, 4).map((t) => t.title);
      const script = [
        `${CATEGORY_LABELS[event.category]} reminder: ${event.title}, scheduled at ${formatTime12h(event.reminderTime)}.`,
        event.medicineDosage ? `Dosage: ${event.medicineDosage}.` : '',
        event.policyNumber ? `Policy number ${event.policyNumber}, premium ${event.premiumAmount || 'pending'}.` : '',
        event.description ? event.description : '',
        pendingTasks.length > 0 ? `Pending tasks: ${pendingTasks.join(', ')}.` : '',
      ]
        .filter(Boolean)
        .join(' ');
      const dataUrl = await aiSpeakText(script, 'warm, calm, and clear');
      const audio = new Audio(dataUrl);
      ttsAudioRef.current = audio;
      audio.onended = () => {
        setSpeaking(false);
        ttsAudioRef.current = null;
      };
      audio.onerror = () => {
        setSpeaking(false);
        ttsAudioRef.current = null;
      };
      await audio.play();
    } catch (err) {
      setSpeaking(false);
      setActionError(err instanceof Error ? err.message : 'Unable to play voice summary.');
    }
  };

  // AI Smart Plan
  const handleGenerateSmartPlan = async () => {
    setActionError('');
    setSmartPlanLoading(true);
    try {
      const plan = await aiGenerateSmartPlan(event.title, event.category, event.description);
      setSmartPlan(plan);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to generate smart plan.');
    } finally {
      setSmartPlanLoading(false);
    }
  };

  const handleApplyAiTasks = async () => {
    if (!smartPlan || !canAssignTasks || smartPlan.tasks.length === 0) return;
    try {
      const batch = writeBatch(db);
      for (const t of smartPlan.tasks.slice(0, 6)) {
        const cleanTask = t.trim().slice(0, VALIDATION_LIMITS.MAX_TASK_TITLE);
        if (!cleanTask) continue;
        const tid = makeId('tsk');
        batch.set(doc(db, 'events', event.id, 'tasks', tid), {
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
      await batch.commit();
      flashNote(`Added ${smartPlan.tasks.length} AI tasks to your checklist.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `events/${event.id}/tasks`);
    }
  };

  // Google Calendar push & JIT permission check
  const executeGoogleCalendarSync = async () => {
    setActionError('');
    const allowed = await ensureWorkspacePermission(
      `Allow Google Calendar access to sync "${event.title}" with your primary Google Calendar.`
    );
    if (!allowed) {
      setConfirmGcalUpdate(false);
      return;
    }
    setSyncingGcal(true);
    setConfirmGcalUpdate(false);
    try {
      const res = await pushEventToGoogleCalendar(event);
      await updateDoc(doc(db, 'events', event.id), {
        googleCalendarEventId: res.googleEventId,
        updatedAt: serverTimestamp(),
      });
      flashNote('Synced with your Google Calendar!');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Google Calendar sync failed.');
    } finally {
      setSyncingGcal(false);
    }
  };

  // Tasks handlers
  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAssignTasks) return;
    const cleanTitle = taskTitle.trim().slice(0, VALIDATION_LIMITS.MAX_TASK_TITLE);
    if (!cleanTitle) return;
    if(taskRecurrence!=='none'&&!taskDueTime){setActionError('A recurring task requires a due date and time.');return;}

    const assignee = participants.find((p) => p.uid === taskAssigneeUid);
    const taskId = makeId('tsk');
    try {
      await setDoc(doc(db, 'events', event.id, 'tasks', taskId), {
        title: cleanTitle,
        assigneeUid: assignee?.uid || profile.uid,
        assigneeName: assignee?.displayName || profile.fullName,
        dueTime: taskDueTime ? new Date(taskDueTime).toISOString() : '',
        recurrence:taskRecurrence,
        recurrenceAnchorDay:taskDueTime?new Date(taskDueTime).getUTCDate():1,
        completed: false,
        completedByUid: '',
        createdByUid: profile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTaskTitle('');
      setTaskDueTime('');
      setTaskRecurrence('none');
      await notifyOtherParticipants(
        `New task in ${event.title}`,
        `${profile.fullName} assigned "${cleanTitle}" to ${assignee?.displayName || profile.fullName}.`,
        'task'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `events/${event.id}/tasks/${taskId}`);
    }
  };

  // Task due alerts while this event is open. Background delivery requires the
  // separately configured server scheduler and Web Push/FCM described in the release checklist.
  useEffect(() => {
    const checkDueTasks = () => {
      const now = Date.now();
      if(!profile.notificationsEnabled||isQuietTime(profile,new Date(now)))return;
      for (const task of tasks) {
        if (task.completed || task.assigneeUid !== profile.uid || !task.dueTime) continue;
        const dueAt = Date.parse(task.dueTime);
        if (!Number.isFinite(dueAt) || dueAt > now || now - dueAt >= 5 * 60 * 1000) continue;
        if (triggeredTaskRemindersRef.current.has(task.id+':'+task.dueTime)) continue;
        triggeredTaskRemindersRef.current.add(task.id+':'+task.dueTime);
        void showSystemNotification('Task due', task.title, `task-${task.id}`);
      }
    };
    checkDueTasks();
    const interval = setInterval(checkDueTasks, 15000);
    return () => clearInterval(interval);
  }, [tasks, profile.uid, profile.notificationsEnabled, profile.quietHoursEnabled, profile.quietStart, profile.quietEnd, profile.quietTimeZone]);

  const handleToggleTask = async (task: EventTask) => {
    if (isViewer || task.assigneeUid !== profile.uid) return;
    try {
      if(task.recurrence&&task.recurrence!=='none'){
        await groupApi(`/api/events/${event.id}/tasks/${task.id}/complete`,{dueTime:task.dueTime});
        flashNote('Task completed; next occurrence scheduled.');return;
      }
      await updateDoc(doc(db, 'events', event.id, 'tasks', task.id), {
        completed: !task.completed,
        completedByUid: !task.completed ? profile.uid : '',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${event.id}/tasks/${task.id}`);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!canAssignTasks) return;
    try {
      await deleteDoc(doc(db, 'events', event.id, 'tasks', taskId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `events/${event.id}/tasks/${taskId}`);
    }
  };

  // Activity & Medicine Log handlers
  const handleAddLog = async (
    overrideKind?: 'taken' | 'skipped' | 'followup' | 'note',
    overrideNote?: string
  ) => {
    if (isViewer) return;
    const kind = overrideKind || logKind;
    const note = (overrideNote ?? logNote).trim().slice(0, 240);
    setSavingLog(true);
    setActionError('');
    const logId = makeId('log');
    try {
      await setDoc(doc(db, 'events', event.id, 'logs', logId), {
        kind,
        note,
        loggedDate: todayStr,
        actorUid: profile.uid,
        actorName: profile.fullName,
        createdAt: serverTimestamp(),
      });

      if (kind === 'taken') {
        if (isSharedReminder(event)) await updateMemberReminder(event,profile.uid,'complete');
        else await updateDoc(doc(db, 'events', event.id), {
          lastCompletedDate: todayStr,
          completedDates: nextCompletedDates(true),
          snoozedUntil: '',
          updatedAt: serverTimestamp(),
        });
        flashNote('Logged as Taken for today!');
      } else if (kind === 'skipped') {
        await notifyOtherParticipants(
          `Caregiver Alert: ${event.title} skipped`,
          `${profile.fullName} marked "${event.title}" as Skipped today${note ? ` (${note})` : ''}.`,
          event.category === 'medicine' ? 'medicine' : 'reminder'
        );
        flashNote('Marked as Skipped and caregiver alert sent to synced members.');
      } else {
        flashNote('Activity note logged.');
      }

      if (!overrideNote) setLogNote('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `events/${event.id}/logs/${logId}`);
    } finally {
      setSavingLog(false);
    }
  };

  const handleDeleteLog = async (logId: string) => {
    try {
      await deleteDoc(doc(db, 'events', event.id, 'logs', logId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `events/${event.id}/logs/${logId}`);
    }
  };

  // Expense handlers
  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSplitExpenses) return;
    const cleanTitle = expTitle.trim().slice(0, VALIDATION_LIMITS.MAX_EXPENSE_TITLE);
    const numericAmount = Number(expAmount);
    if (
      !cleanTitle ||
      Number.isNaN(numericAmount) ||
      numericAmount <= 0 ||
      numericAmount > VALIDATION_LIMITS.MAX_EXPENSE_AMOUNT
    ) {
      setActionError('Enter a valid expense description and amount greater than 0.');
      return;
    }
    const splitList = expSplitUids.length > 0 ? expSplitUids.slice(0, 25) : [profile.uid];
    const payer = participants.find((p) => p.uid === expPaidByUid);
    const expId = makeId('exp');

    try {
      await setDoc(doc(db, 'events', event.id, 'expenses', expId), {
        title: cleanTitle,
        amount: Math.round(numericAmount * 100) / 100,
        currency: expCurrency,
        paidByUid: payer?.uid || profile.uid,
        paidByName: payer?.displayName || profile.fullName,
        payeeUpiId: expPayeeUpi.trim().slice(0, 100),
        splitAmongUids: splitList,
        settledUids: splitList.includes(payer?.uid || profile.uid) ? [payer?.uid || profile.uid] : [],
        createdByUid: profile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setExpTitle('');
      setExpAmount('');
      setActionError('');
      await notifyOtherParticipants(
        `Expense split in ${event.title}`,
        `${payer?.displayName || profile.fullName} added ${CURRENCY_SYMBOLS[expCurrency]}${numericAmount.toFixed(2)} for "${cleanTitle}".`,
        'expense'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not add the expense.');
    }
  };

  const handleToggleSettled = async (exp: EventExpense, uid: string) => {
    if (isViewer || uid !== profile.uid) return;
    const already = exp.settledUids.includes(uid);
    if (already) return;
    const nextSettled = arrayUnion(uid);
    try {
      await updateDoc(doc(db, 'events', event.id, 'expenses', exp.id), {
        settledUids: nextSettled,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not mark the expense settled.');
    }
  };

  const handleDeleteExpense = async (expId: string) => {
    try {
      await deleteDoc(doc(db, 'events', event.id, 'expenses', expId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `events/${event.id}/expenses/${expId}`);
    }
  };

  // Compute who owes whom summary per currency (+ optional payee UPI ID)
  const settlementLines = useMemo(() => {
    const balancesByCurrency: Record<string, Map<string, number>> = {};
    const upiByUid = new Map<string, string>();
    for (const exp of expenses) {
      if (exp.payeeUpiId && !upiByUid.has(exp.paidByUid)) {
        upiByUid.set(exp.paidByUid, exp.payeeUpiId);
      }
      const curr = exp.currency;
      if (!balancesByCurrency[curr]) balancesByCurrency[curr] = new Map();
      const map = balancesByCurrency[curr];
      const splitCount = exp.splitAmongUids.length || 1;
      const share = exp.amount / splitCount;

      for (const memberUid of exp.splitAmongUids) {
        if (memberUid === exp.paidByUid) continue;
        if (exp.settledUids.includes(memberUid)) continue;
        const key = `${memberUid}->${exp.paidByUid}`;
        map.set(key, (map.get(key) || 0) + share);
      }
    }

    const lines: Array<{
      key: string;
      fromName: string;
      toName: string;
      toUpiId?: string;
      amount: number;
      currency: CurrencyCode;
    }> = [];
    for (const [curr, map] of Object.entries(balancesByCurrency)) {
      for (const [pair, amount] of map.entries()) {
        if (amount <= 0.01) continue;
        const [fromUid, toUid] = pair.split('->');
        const fromName = participants.find((p) => p.uid === fromUid)?.displayName || 'Participant';
        const toName = participants.find((p) => p.uid === toUid)?.displayName || 'Participant';
        lines.push({
          key: `${curr}:${pair}`,
          fromName,
          toName,
          toUpiId: upiByUid.get(toUid),
          amount,
          currency: curr as CurrencyCode,
        });
      }
    }
    return lines;
  }, [expenses, participants]);

  useEffect(() => {
    let cancelled = false;
    const objectUrls: string[] = [];
    const loadPrivateMedia = async () => {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return;
      const entries = await Promise.all(mediaItems.map(async (item) => {
        try {
          const response = await fetch(item.url, { headers: { Authorization: `Bearer ${token}` } });
          if (!response.ok) return [item.id, ''] as const;
          const objectUrl = URL.createObjectURL(await response.blob());
          objectUrls.push(objectUrl);
          return [item.id, objectUrl] as const;
        } catch {
          return [item.id, ''] as const;
        }
      }));
      if (!cancelled) setMediaSources(Object.fromEntries(entries));
      else objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
    void loadPrivateMedia();
    return () => {
      cancelled = true;
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [mediaItems]);

  // Media upload handlers
  const uploadBlob = async (blob: Blob, fileName: string, mimeType: string) => {
    if (!canUploadMedia) return;
    if (blob.size > VALIDATION_LIMITS.MAX_MEDIA_BYTES) {
      setActionError('Media file must be 16 MB or smaller.');
      return;
    }

    setUploadingMedia(true);
    setActionError('');
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in again before uploading.');

      const resp = await fetch('/api/media/upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'x-mime-type': mimeType,
          'x-event-id': event.id,
          'Content-Type': mimeType,
        },
        body: blob,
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
        setActionError(data.error || 'Could not upload media file.');
        return;
      }

      const mediaId = data.url.split('/').pop()!.split('.')[0];
      await setDoc(doc(db, 'events', event.id, 'media', mediaId), {
        kind: data.kind,
        fileName: fileName.slice(0, 160),
        mimeType: data.mimeType || mimeType,
        url: data.url,
        caption: mediaCaption.trim().slice(0, VALIDATION_LIMITS.MAX_MEDIA_CAPTION),
        sizeBytes: data.sizeBytes || blob.size,
        uploadedByUid: profile.uid,
        uploadedByName: profile.fullName,
        createdAt: serverTimestamp(),
      });

      setMediaCaption('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      flashNote('Media uploaded and shared with all event participants.');
      await notifyOtherParticipants(
        `New ${data.kind} in ${event.title}`,
        `${profile.fullName} attached a ${data.kind} to "${event.title}".`,
        'media'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Media upload failed.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void uploadBlob(file, file.name, file.type);
  };

  const handleStartRecording = async () => {
    if (!canUploadMedia) return;
    setActionError('');
    const stream = await ensureMicrophonePermission(
      'Microphone access lets you record a voice note for everyone in this shared reminder.'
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
        const mime = recorder.mimeType || 'audio/webm';
        const audioBlob = new Blob(audioChunksRef.current, { type: mime });
        void uploadBlob(audioBlob, `voice-note-${Date.now()}.webm`, mime.split(';')[0]);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingAudio(true);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      setActionError('Could not start voice recording. You can still upload an audio file.');
    }
  };

  const handleStopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecordingAudio(false);
  };

  const handleDeleteMedia = async (mediaId: string) => {
    try {
      await groupApi(`/api/events/${event.id}/media/${mediaId}/delete`,{});
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `events/${event.id}/media/${mediaId}`);
    }
  };

  // Invite & Google Contacts Picker
  const handleLoadGoogleContacts = async () => {
    setActionError('');
    const allowed = await ensureWorkspacePermission(
      'Allow Google Contacts access to pick invitees without typing their mobile numbers.'
    );
    if (!allowed) return;
    setLoadingContacts(true);
    try {
      const list = await fetchGoogleContactsList();
      setGoogleContacts(list);
      setShowContactsPicker(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load Google Contacts.');
    } finally {
      setLoadingContacts(false);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const cleanName = inviteeName.trim().slice(0, VALIDATION_LIMITS.MAX_FULL_NAME);
    const cleanMobile = inviteeMobile.trim().slice(0, VALIDATION_LIMITS.MAX_MOBILE);
    if (!cleanName || cleanMobile.replace(/\D/g, '').length < 6) {
      setActionError('Enter your invitee’s name and a valid mobile number.');
      return;
    }

    const code = makeId('inv');
    rememberInvitePhone(code, cleanMobile);
    try {
      await setDoc(doc(db, 'invites', code), {
        eventId: event.id,
        eventTitle: event.title,
        inviterId: profile.uid,
        inviterName: profile.fullName,
        inviteeName: cleanName,
        inviteePhoneMasked: maskPhone(cleanMobile),
        assignedRole: inviteeRole,
        canEditEvent: invitePerms.canEditEvent,
        canAssignTasks: invitePerms.canAssignTasks,
        canSplitExpenses: invitePerms.canSplitExpenses,
        canUploadMedia: invitePerms.canUploadMedia,
        status: 'pending',
        acceptedByUid: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setInviteeName('');
      setInviteeMobile('');
      flashNote(`Invite link created for ${cleanName}. Share via Text (SMS) or WhatsApp below.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `invites/${code}`);
    }
  };

  const handleUpdateParticipantRole = async (p: EventParticipant, nextRole: ParticipantRole) => {
    if (!isOrganizer || p.uid === event.ownerId) return;
    const preset = ROLE_PRESETS[nextRole];
    try {
      await updateDoc(doc(db, 'events', event.id, 'participants', p.uid), {
        role: nextRole,
        canEditEvent: preset.canEditEvent,
        canAssignTasks: preset.canAssignTasks,
        canSplitExpenses: preset.canSplitExpenses,
        canUploadMedia: preset.canUploadMedia,
        updatedAt: serverTimestamp(),
      });
      flashNote(`Updated ${p.displayName}'s role to ${nextRole}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${event.id}/participants/${p.uid}`);
    }
  };

  const handleToggleParticipantPerm = async (
    p: EventParticipant,
    field: 'canEditEvent' | 'canAssignTasks' | 'canSplitExpenses' | 'canUploadMedia'
  ) => {
    if (!isOrganizer || p.uid === event.ownerId) return;
    try {
      await updateDoc(doc(db, 'events', event.id, 'participants', p.uid), {
        [field]: !p[field],
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${event.id}/participants/${p.uid}`);
    }
  };

  const copyInviteUrl = async (code: string) => {
    const url = `${window.location.origin}/?invite=${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2500);
    } catch {
      flashNote(`Share this link: ${url}`);
    }
  };

  const shareInvite = async (inv: EventInvite) => {
    const url = `${window.location.origin}/?invite=${inv.id}`;
    const text = `Hi ${inv.inviteeName}, join my Group Planner - Shared To Do Reminders event "${inv.eventTitle}" so our calendars stay synced: ${url}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: inv.eventTitle, text, url });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await copyInviteUrl(inv.id);
  };

  const scheduleSummary = useMemo(() => {
    const timeStr = formatTime12h(event.reminderTime);
    if (event.scheduleType === 'daily') return `Repeats daily at ${timeStr}`;
    if (event.scheduleType === 'weekly') {
      const days = event.repeatDays.map((d) => WEEKDAY_SHORT[d]).join(', ');
      return `Weekly (${days}) at ${timeStr}`;
    }
    if(event.scheduleType==='monthly')return `Monthly on day ${event.startDate.slice(8)} (last day if shorter) at ${timeStr}`;
    if(event.scheduleType==='yearly')return `Yearly on ${event.startDate.slice(5)} at ${timeStr}`;
    return `${event.startDate} at ${timeStr}`;
  }, [event]);

  const whatsappSummaryText = useMemo(() => {
    const lines = [
      `*${event.title}* (${CATEGORY_LABELS[event.category]})`,
      `Schedule: ${scheduleSummary}`,
      event.medicineDosage ? `Dosage: ${event.medicineDosage}` : '',
      event.policyNumber ? `Policy #: ${event.policyNumber} | Premium: ${event.premiumAmount || 'TBD'}` : '',
      event.description ? `Notes: ${event.description}` : '',
      tasks.length > 0
        ? `Tasks (${tasks.filter((t) => t.completed).length}/${tasks.length} done): ${tasks
            .slice(0, 4)
            .map((t) => `${t.completed ? '✅' : '⬜'} ${t.title}`)
            .join(', ')}`
        : '',
      'Shared via Group Planner - Shared To Do Reminders',
    ];
    return lines.filter(Boolean).join('\n');
  }, [event, scheduleSummary, tasks]);

  return (
    <div className="bg-white border border-[#DDE5DF] rounded-3xl p-5 sm:p-7 space-y-6">
      {/* Header & Consolidated Actions */}
      <div className="space-y-4" ref={actionMenuWrapRef}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-[#CED9D2] text-[#3C4E48] hover:bg-[#EFF4F0]"
                aria-label="Back to reminders list"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <CategoryGraphic category={event.category} size="md" />
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#6B7D76]">
              <span className="font-medium" style={{ color: catAccent.text }}>
                {CATEGORY_LABELS[event.category]}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-nums">{scheduleSummary}</span>
              <span aria-hidden="true">·</span>
              <span>Notify {event.notifyBeforeMinutes === 0 ? 'on time' : `${event.notifyBeforeMinutes}m early`}</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canEdit && (
              <button
                type="button"
                onClick={() => onEdit(event)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CED9D2] text-xs font-medium text-[#3C4E48] hover:bg-[#EFF4F0] cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu((v) => !v);
                  setShowSnoozeMenu(false);
                  setShowExportMenu(false);
                }}
                aria-label="More reminder actions"
                className="inline-flex items-center justify-center min-h-[34px] px-2.5 py-1.5 rounded-lg border border-[#CED9D2] text-xs font-medium text-[#3C4E48] hover:bg-[#EFF4F0] cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {showMoreMenu && (
                <div className="absolute right-0 mt-1.5 w-48 rounded-2xl bg-white border border-[#DDE5DF] shadow-lg p-1.5 z-30 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void handleReadAloud();
                    }}
                    className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-[#2D6A5E]" />
                    <span>{speaking ? 'Stop Reading' : 'Read Aloud'}</span>
                  </button>

                  {event.participantIds.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        void handleNudgeGroup();
                      }}
                      className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                    >
                      <BellRing className="w-3.5 h-3.5 text-[#2D6A5E]" />
                      <span>Nudge Group</span>
                    </button>
                  )}

                  {isOrganizer && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        void handleDeleteEvent();
                      }}
                      className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#9C2F2A] hover:bg-[#FDF2F2] flex items-center gap-2 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Reminder</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div>
          <h2 className="text-xl sm:text-2xl font-semibold text-[#1A2421]">{event.title}</h2>
          {event.description && (
            <p className="mt-1.5 text-sm text-[#4F625B] leading-relaxed">{event.description}</p>
          )}
          {(event.medicineDosage || event.policyNumber || event.premiumAmount || event.clientContact) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#4F625B]">
              {event.medicineDosage && (
                <span className="font-medium text-[#155C55]">Dosage: {event.medicineDosage}</span>
              )}
              {event.policyNumber && (
                <span className="font-mono-nums font-medium text-[#7A4F12]">Policy #{event.policyNumber}</span>
              )}
              {event.premiumAmount && (
                <span className="font-mono-nums font-medium text-[#7A4F12]">Premium: {event.premiumAmount}</span>
              )}
              {event.clientContact && <span>Client: {event.clientContact}</span>}
            </div>
          )}
        </div>

        {/* Clean Consolidated Action Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#EAEFEA]">
          {!isViewer && (
            <button
              type="button"
              onClick={() => void handleToggleCompleteToday()}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                isDoneToday
                  ? 'bg-[#E8F1EC] text-[#1F4E45] border border-[#C3D9CD]'
                  : 'bg-[#2D6A5E] text-white hover:bg-[#24574D]'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {event.scheduleType === 'once'
                  ? isDoneToday
                    ? 'Completed'
                    : 'Mark Complete'
                  : isDoneToday
                  ? 'Done Today'
                  : 'Check Off Today'}
              </span>
            </button>
          )}

          {!isViewer && event.category === 'medicine' && (
            <button
              type="button"
              disabled={savingLog}
              onClick={() => void handleAddLog('skipped', 'Dose skipped')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#F2D9B6] bg-[#FDF6EB] text-xs font-medium text-[#9C5C1A] hover:bg-[#FAF0DF] cursor-pointer whitespace-nowrap"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Log Skipped</span>
            </button>
          )}

          {!isViewer && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowSnoozeMenu((v) => !v);
                  setShowExportMenu(false);
                  setShowMoreMenu(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer whitespace-nowrap"
              >
                <Clock className="w-3.5 h-3.5 text-[#D98A3C]" />
                <span>Snooze</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#6B7D76]" />
              </button>

              {showSnoozeMenu && (
                <div className="absolute left-0 mt-1.5 w-36 rounded-2xl bg-white border border-[#DDE5DF] shadow-lg p-1.5 z-30 space-y-0.5">
                  {[5, 10, 15, 30, 60].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setShowSnoozeMenu(false);
                        void handleSnooze(m);
                      }}
                      className="w-full px-3 py-1.5 rounded-xl text-left text-xs font-mono-nums font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                    >
                      {m === 60 ? '1 hour' : `${m} minutes`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <a
            href={buildWhatsAppShareUrl(whatsappSummaryText)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#C3D9CD] bg-[#E8F1EC] text-xs font-medium text-[#1F4E45] hover:opacity-90 whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>WhatsApp</span>
          </a>

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowExportMenu((v) => !v);
                setShowSnoozeMenu(false);
                setShowMoreMenu(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer whitespace-nowrap"
            >
              <CalendarPlus className="w-3.5 h-3.5 text-[#2D6A5E]" />
              <span>Sync &amp; Export</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#6B7D76]" />
            </button>

            {showExportMenu && (
              <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-52 rounded-2xl bg-white border border-[#DDE5DF] shadow-lg p-1.5 z-30 space-y-0.5">
                {!isViewer && (
                  <button
                    type="button"
                    disabled={syncingGcal}
                    onClick={() => {
                      setShowExportMenu(false);
                      if (event.googleCalendarEventId) {
                        setConfirmGcalUpdate(true);
                      } else {
                        void executeGoogleCalendarSync();
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                  >
                    <CalendarPlus className="w-3.5 h-3.5 text-[#2D6A5E]" />
                    <span>
                      {syncingGcal
                        ? 'Syncing...'
                        : event.googleCalendarEventId
                        ? 'Update Google Calendar'
                        : 'Add to Google Calendar'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    downloadTextFile(
                      `${event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'reminder'}.ics`,
                      generateIcsCalendarContent([event]),
                      'text/calendar;charset=utf-8'
                    );
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#2D6A5E]" />
                  <span>Download .ics Calendar</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    downloadTextFile(
                      `${event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'report'}.csv`,
                      generateEventReportCsv(event, tasks, expenses, logs),
                      'text/csv;charset=utf-8'
                    );
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#2D6A5E]" />
                  <span>Export CSV (Excel)</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowExportMenu(false);
                    window.print();
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-[#2D6A5E]" />
                  <span>Print / Save PDF</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Explicit Confirmation Box before updating an existing Google Calendar event */}
        {confirmGcalUpdate && (
          <div className="rounded-2xl bg-[#FDF6EB] border border-[#EED3A7] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#7B4814]">
              This reminder is already linked to Google Calendar. Confirm updating its time and notes on your primary Google Calendar?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void executeGoogleCalendarSync()}
                className="px-3 py-1.5 rounded-lg bg-[#2D6A5E] text-xs font-medium text-white cursor-pointer"
              >
                Confirm Update
              </button>
              <button
                type="button"
                onClick={() => setConfirmGcalUpdate(false)}
                className="px-3 py-1.5 rounded-lg border border-[#CED9D2] bg-white text-xs text-[#3C4E48] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {event.snoozedUntil && new Date(event.snoozedUntil).getTime() > Date.now() && (
          <p className="text-xs text-[#9C5C1A] bg-[#FDF6EB] border border-[#F2D9B6] rounded-xl px-3.5 py-2 font-mono-nums">
            Snoozed until {new Date(event.snoozedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </p>
        )}

        {statusNote && (
          <p className="text-xs text-[#1F4E45] bg-[#E8F1EC] border border-[#C3D9CD] rounded-xl px-3.5 py-2">
            {statusNote}
          </p>
        )}
        {actionError && (
          <p className="text-xs text-[#9C2F2A] bg-[#FDF2F2] border border-[#F3C5C3] rounded-xl px-3.5 py-2">
            {actionError}
          </p>
        )}
      </div>

      {/* Segmented Sub-Navigation */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EFF4F0] overflow-x-auto">
        {(
          [
            { id: 'tasks', label: event.category === 'shopping' ? `Items (${tasks.length})` : `Tasks (${tasks.length})`, icon: CheckSquare },
            { id: 'logs', label: `Logs (${logs.length})`, icon: Activity },
            { id: 'expenses', label: `Split (${expenses.length})`, icon: Receipt },
            { id: 'media', label: `Media (${mediaItems.length})`, icon: ImageIcon },
            { id: 'people', label: `People (${participants.length})`, icon: Users },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 min-w-max inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white text-[#1A2421] shadow-sm'
                  : 'text-[#4F625B] hover:text-[#1A2421]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: TASKS + AI SMART PLAN */}
      {activeTab === 'tasks' && (
        <div className="space-y-4">
          {/* AI Smart Checklist & Follow-up Message Draft */}
          <div className="rounded-2xl bg-[#EFF4F0] border border-[#DDE5DF] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#1F4E45]">
                <Sparkles className="w-3.5 h-3.5 text-[#2D6A5E]" />
                <span>AI Smart Checklist &amp; Follow-up Message Draft</span>
              </div>
              <button
                type="button"
                disabled={smartPlanLoading}
                onClick={() => void handleGenerateSmartPlan()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3" />
                <span>{smartPlanLoading ? 'Generating...' : smartPlan ? 'Regenerate Plan' : 'Generate AI Plan'}</span>
              </button>
            </div>

            {smartPlan && (
              <div className="rounded-xl bg-white border border-[#DDE5DF] p-3.5 space-y-3">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-[#1A2421]">Suggested Checklist</span>
                    {canAssignTasks && smartPlan.tasks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleApplyAiTasks()}
                        className="px-2.5 py-1 rounded-lg bg-[#E8F1EC] text-[#1F4E45] text-[11px] font-medium hover:opacity-90 cursor-pointer"
                      >
                        + Add all {smartPlan.tasks.length} tasks
                      </button>
                    )}
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-xs text-[#3C4E48]">
                    {smartPlan.tasks.map((t, idx) => (
                      <li key={idx}>{t}</li>
                    ))}
                  </ul>
                </div>

                {smartPlan.followUpDraft && (
                  <div className="pt-2 border-t border-[#EAEFEA] space-y-1.5">
                    <span className="block text-xs font-semibold text-[#1A2421]">Ready-to-Send Follow-up Message</span>
                    <p className="text-xs text-[#4F625B] bg-[#F6F8F6] rounded-lg p-2.5">{smartPlan.followUpDraft}</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(smartPlan.followUpDraft);
                          flashNote('Draft message copied.');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#CED9D2] text-[11px] font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy Draft</span>
                      </button>
                      <a
                        href={buildWhatsAppShareUrl(smartPlan.followUpDraft)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E8F1EC] text-[11px] font-medium text-[#1F4E45]"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>Send via WhatsApp</span>
                      </a>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {canAssignTasks && (
            <form onSubmit={(e) => void handleAddTask(e)} className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.MAX_TASK_TITLE}
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Assign a task (e.g. Pick up prescription, Bring dessert)..."
                className="sm:col-span-5 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
              />
              <select
                aria-label="Assign task to"
                value={taskAssigneeUid}
                onChange={(e) => setTaskAssigneeUid(e.target.value)}
                className="sm:col-span-3 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
              >
                {participants.map((p) => (
                  <option key={p.uid} value={p.uid}>
                    Assign: {p.displayName}
                  </option>
                ))}
              </select>
              <label className="sm:col-span-2 block text-xs text-[#6B7D76]">
                Due date &amp; time
                <input
                  type="datetime-local"
                  maxLength={32}
                  value={taskDueTime}
                  onChange={(e) => setTaskDueTime(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                />
              </label>
              <label className="sm:col-span-3 text-xs">Repeat
                <select value={taskRecurrence} onChange={e=>setTaskRecurrence(e.target.value as TaskRecurrence)} className="w-full rounded-xl border bg-white px-2 py-2">{['none','daily','weekly','monthly','yearly'].map(r=><option key={r} value={r}>{r==='none'?'One-time':r}</option>)}</select>
              </label>
              <button
                type="submit"
                className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2D6A5E] px-3 py-2 text-xs font-medium text-white hover:bg-[#24574D] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{event.category === 'shopping' ? 'Add item' : 'Assign'}</span>
              </button>
            </form>
          )}

          {tasks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CED9D2] p-8 text-center">
              <p className="text-sm font-medium text-[#3C4E48]">No assigned tasks yet</p>
              <p className="mt-1 text-xs text-[#6B7D76]">
                {canAssignTasks
                  ? 'Add checklist tasks above or tap "Generate AI Plan" for smart suggestions.'
                  : 'Tasks assigned by the organizer or co-hosts will appear here.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#EAEFEA] border border-[#DDE5DF] rounded-2xl overflow-hidden">
              {tasks.map((task) => (
                <div key={task.id} className="px-4 py-3 flex items-center justify-between gap-3 bg-white">
                  <button
                    type="button"
                    disabled={isViewer || task.assigneeUid !== profile.uid}
                    onClick={() => void handleToggleTask(task)}
                    className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer disabled:cursor-default"
                  >
                    <span
                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                        task.completed
                          ? 'bg-[#2D6A5E] border-[#2D6A5E] text-white'
                          : 'border-[#B8C7BE] bg-white'
                      }`}
                    >
                      {task.completed && <CheckCircle2 className="w-3.5 h-3.5" />}
                    </span>
                    <div className="min-w-0">
                      <p className={`text-sm font-medium truncate ${task.completed ? 'line-through text-[#8A9B94]' : 'text-[#1A2421]'}`}>
                        {task.title}
                      </p>
                      <p className="text-xs text-[#6B7D76]">
                        Assigned to {task.assigneeName}
                        {task.dueTime ? ` · Due ${new Date(task.dueTime).toLocaleString()}` : ''}{task.recurrence&&task.recurrence!=='none'?` · ${task.recurrence}`:''}
                      </p>
                    </div>
                  </button>
                  {canAssignTasks && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteTask(task.id)}
                      aria-label={`Delete task ${task.title}`}
                      className="p-2 text-[#8A9B94] hover:text-[#9C2F2A]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: MEDICINE / DOMAIN ACTIVITY LOGS */}
      {activeTab === 'logs' && (
        <div className="space-y-4">
          {!isViewer && (
            <div className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 space-y-3">
              {event.category === 'medicine' ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[#1A2421]">
                      Quick Dose Log &amp; Caregiver Alert
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={savingLog}
                        onClick={() => void handleAddLog('taken', logNote || 'Dose taken on schedule')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Mark Taken</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingLog}
                        onClick={() => void handleAddLog('skipped', logNote || 'Dose skipped')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#FDF2F2] border border-[#E7C8C6] text-xs font-medium text-[#9C2F2A] cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Skipped</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={240}
                      value={logNote}
                      onChange={(e) => setLogNote(e.target.value)}
                      placeholder="Optional note (e.g. BP 120/80, after breakfast)..."
                      className="flex-1 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                    />
                    <button
                      type="button"
                      disabled={savingLog || !logNote.trim()}
                      onClick={() => void handleAddLog('note')}
                      className="px-4 py-2 rounded-xl border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      Add Note
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    aria-label="Log entry type"
                    value={logKind === 'taken' || logKind === 'skipped' ? 'followup' : logKind}
                    onChange={(e) => setLogKind(e.target.value as 'followup' | 'note')}
                    className="rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                  >
                    <option value="followup">Follow-up Check-in</option>
                    <option value="note">Progress Note</option>
                  </select>
                  <input
                    type="text"
                    maxLength={240}
                    value={logNote}
                    onChange={(e) => setLogNote(e.target.value)}
                    placeholder="Add a note (e.g. Client confirmed payment for Friday)..."
                    className="flex-1 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                  />
                  <button
                    type="button"
                    disabled={savingLog}
                    onClick={() => void handleAddLog()}
                    className="px-4 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    {savingLog ? 'Saving...' : 'Save Log'}
                  </button>
                </div>
              )}
            </div>
          )}

          {logs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CED9D2] p-8 text-center">
              <p className="text-sm font-medium text-[#3C4E48]">No check-in logs yet</p>
              <p className="mt-1 text-xs text-[#6B7D76]">
                Record medicine doses, client policy follow-ups, homework checks, or group progress notes here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#EAEFEA] border border-[#DDE5DF] rounded-2xl overflow-hidden">
              {logs.map((entry) => (
                <div key={entry.id} className="px-4 py-3 bg-white flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`px-2 py-0.5 rounded-md font-medium capitalize ${
                          entry.kind === 'taken'
                            ? 'bg-[#E8F1EC] text-[#1F4E45]'
                            : entry.kind === 'skipped'
                            ? 'bg-[#FDF2F2] text-[#9C2F2A]'
                            : 'bg-[#EFF4F0] text-[#3C4E48]'
                        }`}
                      >
                        {entry.kind}
                      </span>
                      <span className="font-medium text-[#1A2421]">{entry.actorName}</span>
                      <span className="font-mono-nums text-[#6B7D76]">{entry.loggedDate}</span>
                    </div>
                    {entry.note && <p className="mt-1 text-xs text-[#4F625B]">{entry.note}</p>}
                  </div>
                  {(isOrganizer || entry.actorUid === profile.uid) && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteLog(entry.id)}
                      aria-label="Delete log entry"
                      className="p-1.5 text-[#8A9B94] hover:text-[#9C2F2A]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SPLIT EXPENSES + UPI LINKS */}
      {activeTab === 'expenses' && (
        <div className="space-y-5">
          {canSplitExpenses && (
            <form onSubmit={(e) => void handleAddExpense(e)} className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.MAX_EXPENSE_TITLE}
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder="Expense item (e.g. Pharmacy refill, Dinner)"
                  className="sm:col-span-4 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                />
                <select
                  aria-label="Currency"
                  value={expCurrency}
                  onChange={(e) => setExpCurrency(e.target.value as CurrencyCode)}
                  className="sm:col-span-2 rounded-xl border border-[#CED9D2] bg-white px-2.5 py-2 text-xs text-[#1A2421]"
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  placeholder="Amount"
                  className="sm:col-span-2 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs font-mono-nums text-[#1A2421]"
                />
                <select
                  aria-label="Paid by"
                  value={expPaidByUid}
                  onChange={(e) => setExpPaidByUid(e.target.value)}
                  className="sm:col-span-2 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                >
                  {participants.map((p) => (
                    <option key={p.uid} value={p.uid}>
                      Paid: {p.displayName}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  maxLength={100}
                  value={expPayeeUpi}
                  onChange={(e) => setExpPayeeUpi(e.target.value)}
                  placeholder="UPI ID (optional)"
                  className="sm:col-span-2 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#4F625B]">
                  <span>Split equally among:</span>
                  {participants.map((p) => {
                    const checked = expSplitUids.includes(p.uid);
                    return (
                      <label key={p.uid} className="inline-flex items-center gap-1.5 cursor-pointer bg-white border border-[#CED9D2] px-2.5 py-1 rounded-lg">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setExpSplitUids((prev) =>
                              checked ? prev.filter((id) => id !== p.uid) : [...prev, p.uid]
                            )
                          }
                          className="rounded text-[#2D6A5E]"
                        />
                        <span>{p.displayName}</span>
                      </label>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#2D6A5E] px-4 py-2 text-xs font-medium text-white hover:bg-[#24574D] cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Expense</span>
                </button>
              </div>
            </form>
          )}

          {/* Settlement Balance Summary with 1-Tap UPI Links */}
          {settlementLines.length > 0 && (
            <div className="rounded-2xl bg-[#EFF4F0] border border-[#DDE5DF] p-4">
              <h3 className="text-xs font-semibold text-[#1A2421]">Outstanding Balances</h3>
              <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {settlementLines.map((line) => (
                  <div
                    key={line.key}
                    className="rounded-xl bg-white border border-[#DDE5DF] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-[#3C4E48]">
                      <strong className="text-[#1A2421]">{line.fromName}</strong> owes{' '}
                      <strong className="text-[#1A2421]">{line.toName}</strong>
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-nums font-semibold text-[#2D6A5E]">
                        {CURRENCY_SYMBOLS[line.currency]}
                        {line.amount.toFixed(2)}
                      </span>
                      {line.currency === 'INR' && line.toUpiId && (
                        <a
                          href={buildUpiPaymentUrl({
                            upiId: line.toUpiId,
                            payeeName: line.toName,
                            amount: line.amount,
                            note: event.title,
                          })}
                          className="px-2 py-1 rounded-md bg-[#E8F1EC] text-[#1F4E45] text-[11px] font-medium hover:opacity-90"
                        >
                          Pay via UPI
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {expenses.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CED9D2] p-8 text-center">
              <p className="text-sm font-medium text-[#3C4E48]">No shared expenses logged</p>
              <p className="mt-1 text-xs text-[#6B7D76]">
                Record groceries, trip tickets, or shared bills here and include an optional UPI ID for instant INR settlement links.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {expenses.map((exp) => {
                const sym = CURRENCY_SYMBOLS[exp.currency];
                const perPerson = exp.amount / (exp.splitAmongUids.length || 1);
                return (
                  <div key={exp.id} className="rounded-2xl border border-[#DDE5DF] bg-white p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-[#1A2421]">{exp.title}</p>
                        <p className="text-xs text-[#6B7D76]">
                          Paid by {exp.paidByName} · Split {exp.splitAmongUids.length} ways (
                          <span className="font-mono-nums">
                            {sym}
                            {perPerson.toFixed(2)}
                          </span>{' '}
                          each){exp.payeeUpiId ? ` · UPI: ${exp.payeeUpiId}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-nums text-base font-semibold text-[#1A2421]">
                          {sym}
                          {exp.amount.toFixed(2)}
                        </span>
                        {(isOrganizer || exp.createdByUid === profile.uid) && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteExpense(exp.id)}
                            aria-label={`Delete ${exp.title}`}
                            className="p-1.5 text-[#8A9B94] hover:text-[#9C2F2A]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1 border-t border-[#F0F4F1]">
                      {exp.splitAmongUids
                        .filter((uid) => uid !== exp.paidByUid)
                        .map((uid) => {
                          const pName = participants.find((p) => p.uid === uid)?.displayName || 'Participant';
                          const settled = exp.settledUids.includes(uid);
                          return (
                            <div key={uid} className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isViewer || uid !== profile.uid || settled}
                                onClick={() => void handleToggleSettled(exp, uid)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                                  settled
                                    ? 'bg-[#E8F1EC] border-[#C3D9CD] text-[#1F4E45]'
                                    : 'bg-[#F6F8F6] border-[#CED9D2] text-[#3C4E48] hover:bg-[#EFF4F0]'
                                }`}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>
                                  {pName}: {settled ? 'Settled' : `Mark ${sym}${perPerson.toFixed(2)} paid`}
                                </span>
                              </button>
                              {!settled && exp.currency === 'INR' && exp.payeeUpiId && (
                                <a
                                  href={buildUpiPaymentUrl({
                                    upiId: exp.payeeUpiId,
                                    payeeName: exp.paidByName,
                                    amount: perPerson,
                                    note: exp.title,
                                  })}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#E8F1EC] border border-[#C3D9CD] text-[11px] font-medium text-[#1F4E45]"
                                >
                                  UPI
                                </a>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SHARED MEDIA (PHOTO, SHORT VIDEO, AUDIO) */}
      {activeTab === 'media' && (
        <div className="space-y-5">
          {canUploadMedia && (
            <div className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#1A2421]">
                  Attach photo, short video, or voice note (visible to all participants)
                </p>
                <span className="text-xs text-[#6B7D76]">Max 16 MB per file</span>
              </div>

              <input
                type="text"
                maxLength={VALIDATION_LIMITS.MAX_MEDIA_CAPTION}
                value={mediaCaption}
                onChange={(e) => setMediaCaption(e.target.value)}
                placeholder="Optional caption or context note..."
                className="w-full rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2 text-xs text-[#1A2421]"
              />

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*,audio/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingMedia}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadingMedia ? 'Uploading...' : 'Upload Photo / Video / Audio'}</span>
                </button>

                {!recordingAudio ? (
                  <button
                    type="button"
                    disabled={uploadingMedia}
                    onClick={() => void handleStartRecording()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                  >
                    <Mic className="w-3.5 h-3.5 text-[#2D6A5E]" />
                    <span>Record Voice Note</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStopRecording}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#9C2F2A] text-xs font-medium text-white hover:bg-[#822521] cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop &amp; Attach Recording</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {mediaItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#CED9D2] p-8 text-center">
              <p className="text-sm font-medium text-[#3C4E48]">No photos, videos, or audio notes yet</p>
              <p className="mt-1 text-xs text-[#6B7D76]">
                Share prescription labels, policy documents, venue photos, quick videos, or voice instructions with your group.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {mediaItems.map((item) => (
                <div key={item.id} className="rounded-2xl border border-[#DDE5DF] bg-white overflow-hidden flex flex-col">
                  {item.kind === 'photo' && (
                    <div className="aspect-[4/3] bg-[#EFF4F0] overflow-hidden">
                      <img
                        src={mediaSources[item.id] || undefined}
                        alt={item.caption || item.fileName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  {item.kind === 'video' && (
                    <div className="aspect-[4/3] bg-[#1A2421] flex items-center justify-center">
                      <video src={mediaSources[item.id] || undefined} controls playsInline className="w-full h-full object-contain" />
                    </div>
                  )}
                  {item.kind === 'audio' && (
                    <div className="p-4 bg-[#EFF4F0] flex flex-col gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-[#2D6A5E]">
                        <Mic className="w-4 h-4" />
                        <span>Audio Note</span>
                      </div>
                      <audio src={mediaSources[item.id] || undefined} controls className="w-full" />
                    </div>
                  )}
                  <div className="p-3.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#1A2421] truncate">
                        {item.caption || item.fileName}
                      </p>
                      <p className="text-[11px] text-[#6B7D76] mt-0.5">
                        Shared by {item.uploadedByName} · {(item.sizeBytes / 1024).toFixed(0)} KB
                      </p>
                    </div>
                    {(isOrganizer || item.uploadedByUid === profile.uid) && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteMedia(item.id)}
                        aria-label={`Remove ${item.fileName}`}
                        className="p-1.5 text-[#8A9B94] hover:text-[#9C2F2A]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: PARTICIPANTS & AUTO-INVITES */}
      {activeTab === 'people' && (
        <div className="space-y-6">
          {canEdit && (
            <form onSubmit={(e) => void handleCreateInvite(e)} className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#2D6A5E]" />
                  <h3 className="text-xs font-semibold text-[#1A2421]">
                    Add Participant &amp; Generate Automatic Invite Link
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={loadingContacts}
                  onClick={() => void handleLoadGoogleContacts()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#CED9D2] bg-white text-[11px] font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                >
                  <Users className="w-3 h-3 text-[#2D6A5E]" />
                  <span>{loadingContacts ? 'Loading...' : 'Pick from Google Contacts'}</span>
                </button>
              </div>

              {showContactsPicker && googleContacts.length > 0 && (
                <div className="max-h-36 overflow-y-auto rounded-xl bg-white border border-[#DDE5DF] divide-y divide-[#EAEFEA]">
                  {googleContacts.slice(0, 20).map((c) => (
                    <button
                      key={c.resourceName}
                      type="button"
                      onClick={() => {
                        setInviteeName(c.name);
                        setInviteeMobile(c.phone || '');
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

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  type="text"
                  required
                  value={inviteeName}
                  onChange={(e) => setInviteeName(e.target.value)}
                  placeholder="Friend or family name"
                  className="sm:col-span-4 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
                />
                <input
                  type="tel"
                  required
                  value={inviteeMobile}
                  onChange={(e) => setInviteeMobile(e.target.value)}
                  placeholder="Mobile number (+91 / +1...)"
                  className="sm:col-span-4 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs font-mono-nums text-[#1A2421]"
                />
                <select
                  aria-label="Assign invite role"
                  value={inviteeRole}
                  onChange={(e) => {
                    const role = e.target.value as InviteRole;
                    setInviteeRole(role);
                    setInvitePerms({ ...ROLE_PRESETS[role] });
                  }}
                  className="sm:col-span-2 rounded-xl border border-[#CED9D2] bg-white px-2.5 py-2 text-xs text-[#1A2421]"
                >
                  <option value="cohost">Co-Host</option>
                  <option value="participant">Participant</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button
                  type="submit"
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2D6A5E] px-3 py-2 text-xs font-medium text-white hover:bg-[#24574D] cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Create Link</span>
                </button>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowInvitePerms((v) => !v)}
                  className="text-[11px] font-medium text-[#2D6A5E] hover:underline cursor-pointer"
                >
                  {showInvitePerms ? 'Hide role permissions' : 'Customize role permissions'}
                </button>

                {showInvitePerms && (
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#4F625B]">
                    {(
                      [
                        ['canEditEvent', 'Edit schedule & invite'],
                        ['canAssignTasks', 'Assign tasks'],
                        ['canSplitExpenses', 'Split expenses'],
                        ['canUploadMedia', 'Upload media'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={invitePerms[key]}
                          onChange={() => setInvitePerms((prev) => ({ ...prev, [key]: !prev[key] }))}
                          className="rounded text-[#2D6A5E]"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </form>
          )}

          {/* Active Synced Participants */}
          <div>
            <h3 className="text-xs font-semibold text-[#1A2421] mb-2.5">
              Synced Participants ({participants.length})
            </h3>
            <div className="divide-y divide-[#EAEFEA] border border-[#DDE5DF] rounded-2xl overflow-hidden">
              {participants.map((p) => {
                const permsOpen = expandedMemberUid === p.uid;
                return (
                  <div key={p.uid} className="p-3.5 bg-white space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-[#1A2421]">
                          {p.displayName} {p.uid === profile.uid ? '(You)' : ''}
                        </p>
                        <p className="text-xs text-[#6B7D76] capitalize">Role: {p.role}</p>
                        {isSharedReminder(event)&&(()=>{const state=memberStates.find(m=>m.uid===p.uid);const day=reminderDate(event);return <p className="text-xs text-[#2D6A5E]">{state?.lastCompletedDate===day?'Completed':state?.snoozedUntil&&Date.parse(state.snoozedUntil)>Date.now()?'Snoozed until '+new Date(state.snoozedUntil).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):state?.seenDate===day?'Seen':'Not seen'}</p>})()}
                      </div>
                      {isOrganizer && p.uid !== event.ownerId && (
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Role for ${p.displayName}`}
                            value={p.role}
                            onChange={(e) => void handleUpdateParticipantRole(p, e.target.value as ParticipantRole)}
                            className="rounded-lg border border-[#CED9D2] bg-[#F6F8F6] px-2.5 py-1.5 text-xs text-[#1A2421]"
                          >
                            <option value="cohost">Co-Host</option>
                            <option value="participant">Participant</option>
                            <option value="viewer">Viewer</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => setExpandedMemberUid(permsOpen ? null : p.uid)}
                            className="px-2.5 py-1.5 rounded-lg border border-[#CED9D2] text-[11px] font-medium text-[#4F625B] hover:bg-[#EFF4F0] cursor-pointer"
                          >
                            {permsOpen ? 'Hide' : 'Permissions'}
                          </button>
                        </div>
                      )}
                    </div>

                    {isOrganizer && p.uid !== event.ownerId && permsOpen && (
                      <div className="flex flex-wrap gap-3 text-[11px] text-[#4F625B] pt-1">
                        {(
                          [
                            ['canEditEvent', 'Edit schedule'],
                            ['canAssignTasks', 'Assign tasks'],
                            ['canSplitExpenses', 'Split expenses'],
                            ['canUploadMedia', 'Share media'],
                          ] as const
                        ).map(([field, label]) => (
                          <label key={field} className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={p[field]}
                              onChange={() => void handleToggleParticipantPerm(p, field)}
                              className="rounded text-[#2D6A5E]"
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {!isOrganizer && (
            <div className="rounded-2xl border border-[#E8CFC2] bg-[#FBF5F1] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-[#874323]">Leave this shared group</p>
                <p className="mt-1 text-xs text-[#7C5B4A]">Your access will be removed and your pending tasks will return to the organizer.</p>
              </div>
              <button type="button" disabled={leavingEvent} onClick={() => void handleLeaveEvent()} className="rounded-xl border border-[#D7B6A4] px-3 py-2 text-xs font-semibold text-[#874323] hover:bg-white disabled:opacity-60">
                {leavingEvent ? 'Leaving...' : 'Leave group'}
              </button>
            </div>
          )}

          {/* Generated Invite Links (single authoritative list) */}
          {invites.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-[#1A2421] mb-2.5">
                Invite Links ({invites.length})
              </h3>
              <div className="space-y-2.5">
                {invites.map((inv) => {
                  const link = `${window.location.origin}/?invite=${inv.id}`;
                  const inviteMsg = `Hi ${inv.inviteeName}, join "${inv.eventTitle}" on Group Planner - Shared To Do Reminders: ${link}`;
                  const targetPhone = getRememberedInvitePhone(inv.id);
                  return (
                    <div
                      key={inv.id}
                      className="rounded-2xl border border-[#DDE5DF] bg-[#FAFBFA] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#1A2421]">
                          {inv.inviteeName} ({inv.inviteePhoneMasked}) ·{' '}
                          <span className="capitalize text-[#2D6A5E]">{inv.assignedRole}</span> ·{' '}
                          <span className="capitalize">{inv.status}</span>
                        </p>
                        <p className="mt-0.5 text-[11px] font-mono-nums text-[#6B7D76] truncate">{link}</p>
                      </div>
                      {inv.status === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <a
                            href={buildSmsShareUrl(inviteMsg, targetPhone)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0]"
                          >
                            <MessageSquareText className="w-3.5 h-3.5 text-[#2D6A5E]" />
                            <span>Text (SMS)</span>
                          </a>
                          <a
                            href={buildWhatsAppShareUrl(inviteMsg, targetPhone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => void copyInviteUrl(inv.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>{copiedCode === inv.id ? 'Copied!' : 'Copy'}</span>
                          </button>
                          {typeof navigator.share === 'function' && (
                            <button
                              type="button"
                              onClick={() => void shareInvite(inv)}
                              aria-label="More share options"
                              className="inline-flex items-center justify-center p-1.5 rounded-lg border border-[#CED9D2] bg-white text-[#4F625B] hover:bg-[#EFF4F0] cursor-pointer"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
