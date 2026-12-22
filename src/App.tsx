import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bell,
  BellRing,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cloud,
  Copy,
  Flame,
  HelpCircle,
  Link2,
  ListTodo,
  LogOut,
  MessageCircle,
  MessageSquareText,
  Palette,
  Plus,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { AIAssistantDrawer } from './components/AIAssistantDrawer';
import { CalendarView } from './components/CalendarView';
import { CategoryGraphic } from './components/CategoryGraphic';
import { EventDetailPanel } from './components/EventDetailPanel';
import { EventModal } from './components/EventModal';
import { isQuietTime } from './utils/scheduling';
import { isSharedReminder, personalReminder, updateMemberReminder } from './services/memberState';
import { SponsorCard } from './components/SponsorCard';
import { GroupsView } from './components/GroupsView';
import { GuideModal } from './components/GuideModal';
import { InviteJoinBanner } from './components/InviteJoinBanner';
import { OnboardingFlow } from './components/OnboardingFlow';
import { usePermissionPrompt } from './components/PermissionPromptProvider';
import { PWAInstallButton } from './components/PWAInstallButton';
import { QuickTemplates } from './components/QuickTemplates';
import type { ReminderTemplate } from './components/QuickTemplates';
import { WorkspaceSyncModal } from './components/WorkspaceSyncModal';
import { auth, db, handleFirestoreError, OperationType, signOutWorkspace, signInWithGoogle } from './firebase';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import type { ParsedAiReminder } from './services/aiTools';
import { CATEGORY_ACCENTS, CATEGORY_LABELS } from './types';
import type { CreatedInviteLink, EventCategory, GroupEvent, ThemeMode, UserNotification, UserProfile, SharedGroup, MemberReminderState } from './types';
import { buildSmsShareUrl, buildWhatsAppShareUrl } from './utils/exports';
import { listenForForegroundPush, registerPushNotifications, unregisterPushNotifications } from './services/pushNotifications';
import {
  formatTime12h,
  getNextTriggerTime,
  getTodayDateString,
  isEventScheduledForDate,
  playGentleChime,
  showSystemNotification,
} from './utils/notifications';

type MainView = 'reminders' | 'calendar' | 'alerts' | 'groups';

const THEME_OPTIONS: Array<{ id: ThemeMode; label: string }> = [
  { id: 'sage', label: 'Sage' },
  { id: 'sand', label: 'Sand' },
  { id: 'evening', label: 'Dark' },
];

export default function App() {
  const isOnline = useOnlineStatus();
  const { ensureNotificationPermission } = usePermissionPrompt();

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [phoneClaimNumber, setPhoneClaimNumber] = useState<string | null>(null);
  const authUidRef = useRef<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const phoneClaimVerified = Boolean(profile?.otpVerified && profile.mobileNumber && phoneClaimNumber === profile.mobileNumber);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('gp_theme');
    return saved === 'sand' || saved === 'evening' ? saved : 'sage';
  });

  const [rawEvents, setEvents] = useState<GroupEvent[]>([]);
  const [memberStates,setMemberStates]=useState<Record<string,MemberReminderState>>({});
  const events=useMemo(()=>rawEvents.map(e=>personalReminder(e,memberStates[e.id])),[rawEvents,memberStates]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);

  const [activeView, setActiveView] = useState<MainView>(() => new URLSearchParams(location.search).has('groupInvite') ? 'groups' : 'reminders');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(()=>new URLSearchParams(location.search).get('event'));
  const [categoryFilter, setCategoryFilter] = useState<'all' | EventCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [showEventModal, setShowEventModal] = useState(false);
  const [initialGroup,setInitialGroup] = useState<SharedGroup | null>(null);
  const [editingEvent, setEditingEvent] = useState<GroupEvent | null>(null);
  const [initialTemplate, setInitialTemplate] = useState<ReminderTemplate | null>(null);
  const [initialAiDraft, setInitialAiDraft] = useState<ParsedAiReminder | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [pushReady,setPushReady]=useState(false);
  const [accountDeleted,setAccountDeleted]=useState(false);
  const [showQuietSettings,setShowQuietSettings]=useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  // Invite URL parameter & manual invite entry
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('invite');
  });
  const [showJoinPrompt, setShowJoinPrompt] = useState(false);
  const [manualInviteInput, setManualInviteInput] = useState('');

  // Newly created invite links popup
  const [createdInvites, setCreatedInvites] = useState<CreatedInviteLink[]>([]);
  const [copiedInvite, setCopiedInvite] = useState<string | null>(null);

  // Active due reminder alert banner
  const [activeAlertEvent, setActiveAlertEvent] = useState<GroupEvent | null>(null);
  const triggeredSlotKeysRef = useRef<Set<string>>(new Set());

  // Browser notification permission status
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );

  // Apply theme attribute to root HTML element
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('gp_theme', theme);
  }, [theme]);

  // Close account/settings menu on outside click
  useEffect(() => {
    if (!showAccountMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setShowAccountMenu(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showAccountMenu]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      const nextUid = user?.uid || null;
      if (authUidRef.current !== nextUid) {
        authUidRef.current = nextUid;
        setProfile(null);
        setProfileLoading(Boolean(user));
        setPhoneClaimNumber(null);
        setEvents([]);
        setMemberStates({});
        setNotifications([]);
        setSelectedEventId(new URLSearchParams(location.search).get('event'));
        setEditingEvent(null);
                setInitialGroup(null);
        setActiveAlertEvent(null);
        setShowEventModal(false);
      }
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        void user.getIdTokenResult().then((tokenResult) => {
          if (auth.currentUser?.uid === user.uid) {
            setPhoneClaimNumber(typeof tokenResult.claims.verified_mobile === 'string' ? tokenResult.claims.verified_mobile : null);
          }
        }).catch(() => setPhoneClaimNumber(null));
      } else {
        setProfileLoading(false);
      }
    });
    return unsub;
  }, []);

  // User Profile listener
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    setProfileLoading(true);
    const userRef = doc(db, 'users', firebaseUser.uid);
    const unsub = onSnapshot(
      userRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setProfile(data);
          if (data.preferredTheme === 'sage' || data.preferredTheme === 'sand' || data.preferredTheme === 'evening') {
            setTheme(data.preferredTheme);
          }
        } else {
          setProfile(null);
        }
        setProfileLoading(false);
      },
      (err) => {
        setProfileLoading(false);
        handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
      }
    );
    return unsub;
  }, [authReady, firebaseUser]);

  // Synced Events listener
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile?.otpVerified || !phoneClaimVerified) {
      setEventsLoading(false);
      return;
    }
    setEventsLoading(true);
    const q = query(
      collection(db, 'events'),
      where('participantIds', 'array-contains', firebaseUser.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<GroupEvent, 'id'>) }))
          .sort((a, b) => String(a.reminderTime || '').localeCompare(String(b.reminderTime || '')));
        setEvents(list);
        setEventsLoading(false);
      },
      (err) => {
        setEventsLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'events');
      }
    );
    return unsub;
  }, [authReady, firebaseUser, profile?.otpVerified, phoneClaimVerified]);

  useEffect(()=>{
    if(!firebaseUser || !phoneClaimVerified)return;
    const stops=rawEvents.filter(isSharedReminder).map(evt=>onSnapshot(doc(db,'events',evt.id,'memberStates',firebaseUser.uid),snap=>{
      if(snap.exists())setMemberStates(prev=>({...prev,[evt.id]:snap.data() as MemberReminderState}));
    },()=>undefined));
    return()=>stops.forEach(stop=>stop());
  },[rawEvents,firebaseUser?.uid,phoneClaimVerified]);

  // User Notifications listener
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile?.otpVerified || !phoneClaimVerified) return;
    const nQuery = query(
      collection(db, 'users', firebaseUser.uid, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const unsub = onSnapshot(
      nQuery,
      (snap) => {
        setNotifications(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserNotification, 'id'>) })));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `users/${firebaseUser.uid}/notifications`)
    );
    return unsub;
  }, [authReady, firebaseUser, profile?.otpVerified, phoneClaimVerified]);

  // WebSocket live push connection
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile?.otpVerified || !phoneClaimVerified || !profile.notificationsEnabled || pushReady) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (closed) return;
      try {
        const token = await firebaseUser.getIdToken();
        if (closed) return;
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        ws = new WebSocket(`${proto}//${window.location.host}/ws`);
        ws.onopen = () => { if (!closed) ws?.send(JSON.stringify({ type: 'auth', token })); };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data as string) as {
              type?: string;
              title?: string;
              body?: string;
              eventId?: string;
              dispatchId?: string;
            };
            if (!closed && msg.type === 'push_notification' && msg.title && !isQuietTime(profile, new Date())) {
              playGentleChime();
              void showSystemNotification(msg.title, msg.body || '', `push-${msg.dispatchId || Date.now()}`);
            }
          } catch {
            // ignore
          }
        };
        ws.onclose = () => {
          if (!closed) {
            reconnectTimer = setTimeout(() => void connect(), 5000);
          }
        };
      } catch {
        // Offline or token fetch issue
      }
    };

    void connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [authReady, firebaseUser, profile?.otpVerified, phoneClaimVerified, profile?.notificationsEnabled, profile?.quietHoursEnabled, profile?.quietStart, profile?.quietEnd, profile?.quietTimeZone, pushReady]);

  // Register FCM push delivery when the user has opted in and browser permission is granted.
  useEffect(() => {
    if (!firebaseUser || !profile?.otpVerified || !phoneClaimVerified) return;
    let active = true;
    let stopForegroundListener: () => void = () => {};
    if (profile.notificationsEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      void registerPushNotifications().then(token=>{if(active)setPushReady(Boolean(token));}).catch((error) => {
        console.warn('Push notification registration unavailable:', error);
      });
      void listenForForegroundPush((title, body) => {
        void showSystemNotification(title, body, `foreground-${Date.now()}`);
      }).then((stop) => {
        if (active) stopForegroundListener = stop;
        else stop();
      }).catch(() => undefined);
    } else if (!profile.notificationsEnabled) {
      setPushReady(false);
      void unregisterPushNotifications().catch(() => undefined);
    }
    return () => {
      active = false;
      stopForegroundListener();
    };
  }, [firebaseUser, profile?.otpVerified, profile?.notificationsEnabled, phoneClaimVerified]);

  // Time-based reminder scheduler
  useEffect(() => {
    if (!profile?.otpVerified || !phoneClaimVerified || !profile.notificationsEnabled || events.length === 0) return;

    const checkDueReminders = () => {
      const now = new Date();
      if(isQuietTime(profile,now))return;
      const todayStr = getTodayDateString();

      for (const evt of events) {
        const trigger = getNextTriggerTime(evt, now);
        if (!trigger) continue;
        const diffMs = now.getTime() - trigger.getTime();
        if (diffMs >= 0 && diffMs < 5 * 60 * 1000) {
          const slotKey = `${evt.id}:${todayStr}:${trigger.getHours()}:${trigger.getMinutes()}`;
          if (!triggeredSlotKeysRef.current.has(slotKey)) {
            triggeredSlotKeysRef.current.add(slotKey);
            setActiveAlertEvent(evt);
            if (evt.soundEnabled) playGentleChime();
            if(!pushReady) void showSystemNotification(
              evt.title,
              `${CATEGORY_LABELS[evt.category]} · Scheduled for ${formatTime12h(evt.reminderTime)}`,
              slotKey
            );
          }
        }
      }
    };

    checkDueReminders();
    const interval = setInterval(checkDueReminders, 15000);
    return () => clearInterval(interval);
  }, [events, profile, phoneClaimVerified,pushReady]);

  const filteredEvents = useMemo(() => {
    return events.filter((evt) => {
      if (categoryFilter !== 'all' && evt.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          evt.title.toLowerCase().includes(q) ||
          evt.description.toLowerCase().includes(q) ||
          CATEGORY_LABELS[evt.category].toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [events, categoryFilter, searchQuery]);

  const selectedEvent = useMemo(() => {
    return events.find((e) => e.id === selectedEventId) || null;
  }, [events, selectedEventId]);

  const unreadAlertsCount = useMemo(() => {
    return notifications.filter((n) => !n.read).length;
  }, [notifications]);

  // Weekly Progress & Streak metrics
  const progressStats = useMemo(() => {
    const todayStr = getTodayDateString();
    const todayScheduled = events.filter((e) => isEventScheduledForDate(e, todayStr));
    const doneToday = todayScheduled.filter(
      (e) => e.lastCompletedDate === todayStr || e.status === 'completed'
    ).length;

    const completedSet = new Set<string>();
    for (const e of events) {
      if (e.lastCompletedDate) completedSet.add(e.lastCompletedDate);
      if (Array.isArray(e.completedDates)) {
        for (const d of e.completedDates) completedSet.add(d);
      }
    }

    let streak = 0;
    const now = new Date();
    for (let i = 0; i < 30; i += 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      if (completedSet.has(ds)) {
        streak += 1;
      } else if (i > 0) {
        break;
      }
    }

    const last7: Array<{ dateStr: string; label: string; active: boolean }> = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      last7.push({
        dateStr: ds,
        label: d.toLocaleDateString(undefined, { weekday: 'narrow' }),
        active: completedSet.has(ds),
      });
    }

    return {
      doneToday,
      todayTotal: todayScheduled.length,
      streak,
      last7,
    };
  }, [events]);

  const handleDeleteAccount = async () => {
    if (!window.confirm('Permanently delete your Group Planner account, your owned events and attachments, and remove you from shared groups? This cannot be undone.')) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in again.');
      const response = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Account deletion failed.');
      await signOutWorkspace();
      setAccountDeleted(true);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Account deletion failed.');
    }
  };

  const handleTogglePushNotifications = async () => {
    if (!profile) return;
    const nextEnabled = !profile.notificationsEnabled;
    if (nextEnabled) {
      const granted = await ensureNotificationPermission(
        'Enable push alerts for scheduled reminders, task due times and group updates.'
      );
      if (!granted) return;
      setNotifPerm('granted');
    }
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        notificationsEnabled: nextEnabled,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Could not update notification preferences.');
    }
  };

  const handleChangeTheme = async (nextTheme: ThemeMode) => {
    setTheme(nextTheme);
    if (profile) {
      try {
        await updateDoc(doc(db, 'users', profile.uid), {
          preferredTheme: nextTheme,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Offline or transient update; localStorage keeps preference
      }
    }
  };

  const handleToggleTodayDone = async (evt: GroupEvent) => {
    const todayStr = getTodayDateString();
    const isDone = evt.lastCompletedDate === todayStr || evt.status === 'completed';
    const existingDates = Array.isArray(evt.completedDates) ? evt.completedDates : [];
    const filteredDates = existingDates.filter((d) => d !== todayStr);
    const nextDates = !isDone ? [...filteredDates, todayStr].slice(-60) : filteredDates.slice(-60);

    try {
      if (isSharedReminder(evt) && profile) {
        await updateMemberReminder(evt,profile.uid,'toggle');
        setActiveAlertEvent(null);
        return;
      }
      if (evt.scheduleType === 'once') {
        const nextStatus = evt.status === 'completed' ? 'active' : 'completed';
        await updateDoc(doc(db, 'events', evt.id), {
          status: nextStatus,
          lastCompletedDate: nextStatus === 'completed' ? todayStr : '',
          completedDates: nextStatus === 'completed' ? [...filteredDates, todayStr].slice(-60) : filteredDates.slice(-60),
          snoozedUntil: '',
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(doc(db, 'events', evt.id), {
          lastCompletedDate: isDone ? '' : todayStr,
          completedDates: nextDates,
          snoozedUntil: '',
          updatedAt: serverTimestamp(),
        });
      }
      if (activeAlertEvent?.id === evt.id) {
        setActiveAlertEvent(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${evt.id}`);
    }
  };

  const handleQuickSnooze = async (evt: GroupEvent, minutes: number) => {
    try {
      if (profile && isSharedReminder(evt)) {
        await updateMemberReminder(evt,profile.uid,'snooze',minutes);
        setActiveAlertEvent(null);
        return;
      }
      await updateDoc(doc(db, 'events', evt.id), {
        snoozedUntil: new Date(Date.now() + minutes * 60000).toISOString(),
        updatedAt: serverTimestamp(),
      });
      setActiveAlertEvent(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${evt.id}`);
    }
  };

  const handleMarkAlertRead = async (notifId: string) => {
    if (!firebaseUser) return;
    try {
      await updateDoc(doc(db, 'users', firebaseUser.uid, 'notifications', notifId), {
        read: true,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${firebaseUser.uid}/notifications/${notifId}`);
    }
  };

  const handleExtractInviteCode = () => {
    const trimmed = manualInviteInput.trim();
    if (!trimmed) return;
    let code = trimmed;
    try {
      if (trimmed.includes('invite=')) {
        const u = new URL(trimmed);
        code = u.searchParams.get('invite') || trimmed;
      }
    } catch {
      // plain code
    }
    setPendingInviteCode(code);
    setShowJoinPrompt(false);
    setManualInviteInput('');
  };

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen bg-[#F6F8F6] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <p className="font-display text-xl font-bold text-[#1A2421]">Group Planner - Shared To Do Reminders</p>
          <p className="text-xs text-[#6B7D76]">Syncing your reminders...</p>
        </div>
      </div>
    );
  }

  if (new URLSearchParams(location.search).get('deleteAccount')==='1') {
    return <main className="max-w-lg mx-auto p-6 space-y-4"><h1 className="text-2xl font-bold">Delete your Group Planner account</h1>
      {accountDeleted?<p role="status">Your account deletion completed.</p>:<><p>Sign in with the account you want to delete. This permanently deletes your profile, owned reminders and associated data, and removes you from shared groups.</p>{firebaseUser?<button className="bg-red-700 text-white rounded-xl px-4 py-2" onClick={()=>void handleDeleteAccount()}>Delete account and data</button>:<button className="bg-[#2D6A5E] text-white rounded-xl px-4 py-2" onClick={()=>void signInWithGoogle().catch(e=>window.alert(e.message))}>Sign in to delete account</button>}</>}<a className="underline text-sm" href="/">Return to Group Planner</a></main>;
  }
  if (!firebaseUser || !profile || !profile.otpVerified || !phoneClaimVerified) {
    return (
      <OnboardingFlow
        firebaseUser={firebaseUser}
        existingProfile={profile}
        pendingInviteCode={pendingInviteCode}
        onCompleted={async () => {
          const refreshed = await firebaseUser?.getIdTokenResult(true);
          setPhoneClaimNumber(typeof refreshed?.claims.verified_mobile === 'string' ? refreshed.claims.verified_mobile : null);
        }}
      />
    );
  }

  const todayStr = getTodayDateString();

  return (
    <div className="min-h-screen bg-[#F6F8F6] text-[#1A2421] pb-20 md:pb-10">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#DDE5DF]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveView('reminders')}
            className="font-display text-base sm:text-lg font-bold tracking-tight text-[#1A2421] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="hidden xl:inline">Group Planner - Shared To Do Reminders</span>
            <span className="xl:hidden">Group Planner</span>
          </button>

          {/* Zone 2: Core View Navigation */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveView('reminders')}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer ${
                activeView === 'reminders'
                  ? 'text-[#2D6A5E] underline underline-offset-8 decoration-2'
                  : 'text-[#4F625B] hover:text-[#1A2421]'
              }`}
            >
              Reminders
            </button>
            <button
              type="button"
              onClick={() => setActiveView('calendar')}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer ${
                activeView === 'calendar'
                  ? 'text-[#2D6A5E] underline underline-offset-8 decoration-2'
                  : 'text-[#4F625B] hover:text-[#1A2421]'
              }`}
            >
              Calendar
            </button>
            <button
              type="button"
              onClick={() => setActiveView('alerts')}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer ${
                activeView === 'alerts'
                  ? 'text-[#2D6A5E] underline underline-offset-8 decoration-2'
                  : 'text-[#4F625B] hover:text-[#1A2421]'
              }`}
            >
              Alerts{unreadAlertsCount > 0 ? ` (${unreadAlertsCount})` : ''}
            </button>
            <button type="button" onClick={()=>setActiveView('groups')} className={`whitespace-nowrap py-1 ${activeView==='groups'?'text-[#2D6A5E] underline underline-offset-8 decoration-2':'text-[#4F625B]'}`}>Groups</button>
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                setEditingEvent(null);
                setInitialGroup(null);
                setInitialTemplate(null);
                setInitialAiDraft(null);
                setShowEventModal(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#2D6A5E] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#24574D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>New Reminder</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6">
        {/* Consolidated Workspace Toolbar */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[#E1E9E3]">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold text-[#1A2421]">
              Hello, {profile.fullName.split(' ')[0]}
            </h1>
            <p className="text-xs text-[#6B7D76] mt-0.5">
              {events.length} shared {events.length === 1 ? 'reminder' : 'reminders'} · {profile.mobileNumber} · Synced
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAiDrawer(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2D6A5E] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#24574D] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Assistant</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSyncModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#C9D7CE] bg-white px-3.5 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Cloud className="w-3.5 h-3.5 text-[#2D6A5E]" />
              <span>App Sync</span>
            </button>

            {/* Unified Settings & Account Menu */}
            <div className="relative" ref={accountMenuRef}>
              <button
                type="button"
                onClick={() => setShowAccountMenu((v) => !v)}
                aria-expanded={showAccountMenu}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#C9D7CE] bg-white px-3.5 py-2 text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#2D6A5E]" />
                <span>Settings</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#6B7D76]" />
              </button>

              {showAccountMenu && (
                <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-white border border-[#DDE5DF] shadow-lg p-3 space-y-2.5 z-40">
                  <div className="px-2 py-1 border-b border-[#EAEFEA]">
                    <p className="text-xs font-semibold text-[#1A2421] truncate">{profile.fullName}</p>
                    <p className="text-[11px] text-[#6B7D76] truncate">{profile.email}</p>
                  </div>

                  {/* Theme Switcher */}
                  <div className="px-2 space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#6B7D76]">
                      <Palette className="w-3.5 h-3.5" />
                      <span>Theme</span>
                    </span>
                    <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#F6F8F6] border border-[#DDE5DF] p-1">
                      {THEME_OPTIONS.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => void handleChangeTheme(t.id)}
                          className={`py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                            theme === t.id
                              ? 'bg-[#2D6A5E] text-white'
                              : 'text-[#4F625B] hover:text-[#1A2421]'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-1 border-t border-[#EAEFEA] space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAccountMenu(false);
                        setShowJoinPrompt((v) => !v);
                      }}
                      className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5 text-[#2D6A5E]" />
                      <span>Join with Invite Code</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowAccountMenu(false);
                        void handleTogglePushNotifications();
                      }}
                      className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                    >
                      <BellRing className="w-3.5 h-3.5 text-[#D98A3C]" />
                      <span>{profile.notificationsEnabled ? 'Pause Push Alerts' : 'Enable Push Alerts'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowAccountMenu(false);
                        setShowGuide(true);
                      }}
                      className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] flex items-center gap-2 cursor-pointer"
                    >
                      <HelpCircle className="w-3.5 h-3.5 text-[#2D6A5E]" />
                      <span>Quick Guide</span>
                    </button>

                    <PWAInstallButton variant="menu" />

                    <button type="button" className="w-full text-left px-3 py-2 text-sm" onClick={()=>{setShowQuietSettings(true);setShowAccountMenu(false);}}>Quiet hours</button>
                    <a href="/privacy" className="block px-3 py-2 text-sm">Privacy policy</a>
                    <button type="button" className="w-full text-left px-3 py-2 text-sm" onClick={async()=>{try{const token=await auth.currentUser?.getIdToken();const response=await fetch('/api/account/export',{headers:{Authorization:'Bearer '+token}});if(!response.ok)throw new Error('Unable to export data.');const url=URL.createObjectURL(await response.blob());const a=document.createElement('a');a.href=url;a.download='group-planner-data.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){window.alert('Could not export your data.');}}}>Export my data</button>
                    <button
                      type="button"
                      onClick={() => void signOutWorkspace()}
                      className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#9C2F2A] hover:bg-[#FDF2F2] flex items-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign out</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAccount()}
                      className="w-full px-2.5 py-2 rounded-xl text-left text-xs font-medium text-[#9C2F2A] hover:bg-[#FDF2F2] flex items-center gap-2 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Delete account and data</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Manual Join Invite Input */}
        {showJoinPrompt && (
          <div className="mb-6 rounded-2xl bg-white border border-[#DDE5DF] p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <input
              type="text"
              value={manualInviteInput}
              onChange={(e) => setManualInviteInput(e.target.value)}
              placeholder="Paste invite link or invite code sent by a friend..."
              className="flex-1 rounded-xl border border-[#CED9D2] px-3.5 py-2 text-xs text-[#1A2421]"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExtractInviteCode}
                className="px-4 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] cursor-pointer whitespace-nowrap"
              >
                Look Up Invite
              </button>
              <button
                type="button"
                onClick={() => setShowJoinPrompt(false)}
                className="px-3 py-2 rounded-xl border border-[#CED9D2] text-xs text-[#4F625B] hover:bg-[#EFF4F0]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Active Invite Acceptance Banner */}
        <InviteJoinBanner
          inviteCode={pendingInviteCode}
          profile={profile}
          onJoined={(eventId) => {
            setPendingInviteCode(null);
            window.history.replaceState({}, '', window.location.pathname);
            setSelectedEventId(eventId);
            setActiveView('reminders');
          }}
          onDismiss={() => {
            setPendingInviteCode(null);
            window.history.replaceState({}, '', window.location.pathname);
          }}
        />

        {/* Newly Generated Invite Links Banner (with Text SMS & WhatsApp) */}
        {createdInvites.length > 0 && (
          <div className="mb-6 rounded-2xl bg-[#E8F1EC] border border-[#C3D9CD] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold text-[#1F4E45]">
                Your reminder is live! Send invite links via Text Message (SMS) or WhatsApp:
              </p>
              <button
                type="button"
                onClick={() => setCreatedInvites([])}
                className="text-xs text-[#3C5B52] hover:text-[#1A2421] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <div className="space-y-2">
              {createdInvites.map((inv) => {
                const url = `${window.location.origin}/?invite=${inv.code}`;
                const msg = `Hi ${inv.inviteeName}, join "${inv.eventTitle}" on Group Planner - Shared To Do Reminders so our schedules stay synced: ${url}`;
                return (
                  <div
                    key={inv.code}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white rounded-xl border border-[#C3D9CD] px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1A2421]">
                        {inv.inviteeName} ({inv.mobile}) ·{' '}
                        <span className="capitalize text-[#2D6A5E]">{inv.role}</span>
                      </p>
                      <p className="text-[11px] font-mono-nums text-[#4F625B] truncate max-w-md">{url}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={buildSmsShareUrl(msg, inv.mobile)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0]"
                      >
                        <MessageSquareText className="w-3.5 h-3.5 text-[#2D6A5E]" />
                        <span>Text (SMS)</span>
                      </a>
                      <a
                        href={buildWhatsAppShareUrl(msg, inv.mobile)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D]"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(url);
                          setCopiedInvite(inv.code);
                          setTimeout(() => setCopiedInvite(null), 2000);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CED9D2] text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedInvite === inv.code ? 'Copied!' : 'Copy'}</span>
                      </button>
                      {typeof navigator.share === 'function' && (
                        <button
                          type="button"
                          onClick={() => void navigator.share({ title: `Join "${inv.eventTitle}"`, text: msg, url })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#CED9D2] text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                        >
                          <Share2 className="w-3 h-3" />
                          <span>More</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Active Live Due Reminder Banner */}
        {activeAlertEvent && (
          <div className="mb-6 rounded-2xl bg-[#FDF6EB] border border-[#EED3A7] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-white border border-[#EED3A7] flex items-center justify-center text-[#D98A3C] shrink-0">
                <BellRing className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-[#9C5C1A]">
                  Reminder Due · {formatTime12h(activeAlertEvent.reminderTime)}
                </p>
                <p className="text-sm font-semibold text-[#1A2421]">{activeAlertEvent.title}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleToggleTodayDone(activeAlertEvent)}
                className="px-3.5 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] cursor-pointer"
              >
                Mark Done
              </button>
              <button
                type="button"
                onClick={() => void handleQuickSnooze(activeAlertEvent, activeAlertEvent.snoozeDefaultMinutes || 10)}
                className="px-3.5 py-2 rounded-xl bg-white border border-[#E0BE86] text-xs font-medium text-[#7B4814] hover:bg-[#FAF0DF] cursor-pointer"
              >
                Snooze {activeAlertEvent.snoozeDefaultMinutes || 10}m
              </button>
              <button
                type="button"
                onClick={() => setActiveAlertEvent(null)}
                aria-label="Dismiss reminder alert"
                className="p-2 text-[#7B4814]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {activeView === 'groups' && <GroupsView profile={profile} onNewReminder={group=>{setEditingEvent(null);setInitialTemplate(null);setInitialAiDraft(null);setInitialGroup(group);setShowEventModal(true);}}/>}

        {/* MAIN VIEW 1: REMINDERS & DETAIL SPLIT */}
        {activeView === 'reminders' && (
          <div className="space-y-5">
            <SponsorCard category={categoryFilter}/>
            {/* Compact Daily Progress & Routine Streak Strip */}
            {events.length > 0 && (
              <div className="rounded-2xl bg-white border border-[#DDE5DF] px-4 py-3 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-5">
                  <div>
                    <p className="text-[11px] font-medium text-[#6B7D76]">Today’s Checkoffs</p>
                    <p className="text-base font-semibold font-mono-nums text-[#1A2421]">
                      {progressStats.doneToday} / {progressStats.todayTotal}
                    </p>
                  </div>
                  <div className="h-7 w-px bg-[#EAEFEA]" />
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-[#FDF6EB] text-[#B6633B] flex items-center justify-center">
                      <Flame className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[11px] font-medium text-[#6B7D76]">Routine Streak</p>
                      <p className="text-sm font-semibold font-mono-nums text-[#1A2421]">
                        {progressStats.streak} {progressStats.streak === 1 ? 'day' : 'days'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="hidden sm:flex items-center gap-1.5" aria-label="Last 7 days activity">
                  {progressStats.last7.map((day) => (
                    <span
                      key={day.dateStr}
                      className={`w-6 h-6 rounded-md border flex items-center justify-center text-[10px] font-medium ${
                        day.active
                          ? 'bg-[#2D6A5E] border-[#2D6A5E] text-white'
                          : 'bg-[#F6F8F6] border-[#DDE5DF] text-[#6B7D76]'
                      }`}
                    >
                      {day.label}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Search & Category Filters */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
                <button
                  type="button"
                  onClick={() => setCategoryFilter('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === 'all'
                      ? 'bg-[#2D6A5E] text-white'
                      : 'bg-white border border-[#DDE5DF] text-[#4F625B] hover:text-[#1A2421]'
                  }`}
                >
                  All
                </button>
                {(Object.keys(CATEGORY_LABELS) as EventCategory[]).map((cat) => {
                  const accent = CATEGORY_ACCENTS[cat];
                  const active = categoryFilter === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#2D6A5E] text-white'
                          : 'bg-white border border-[#DDE5DF] text-[#4F625B] hover:text-[#1A2421]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: active ? '#FFFFFF' : accent.dot }}
                      />
                      <span>{CATEGORY_LABELS[cat]}</span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full md:w-64">
                <Search className="w-4 h-4 text-[#8A9B94] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search reminders..."
                  className="w-full rounded-xl border border-[#DDE5DF] bg-white pl-9 pr-3.5 py-2 text-xs text-[#1A2421] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/30 focus:border-[#2D6A5E]"
                />
              </div>
            </div>

            {eventsLoading ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-24 rounded-2xl bg-white border border-[#DDE5DF] animate-pulse" />
                  ))}
                </div>
                <div className="lg:col-span-7 h-96 rounded-3xl bg-white border border-[#DDE5DF] animate-pulse" />
              </div>
            ) : filteredEvents.length === 0 ? (
              <div className="space-y-5">
                <div className="bg-white border border-[#DDE5DF] rounded-3xl p-6 sm:p-10 grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
                  <div className="md:col-span-5 rounded-2xl overflow-hidden border border-[#DDE5DF] bg-[#EFF4F0] aspect-[4/3]">
                    <img
                      src="/src/assets/images/empty_events_sage_1797149838057.jpg"
                      alt="Calm ceramic vase, linen note cards, and wooden hourglass"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="md:col-span-7 space-y-3">
                    <p className="text-xs font-medium text-[#2D6A5E]">Ready when you are</p>
                    <h2 className="text-2xl font-semibold text-[#1A2421]">
                      {events.length === 0
                        ? 'Create your first group reminder'
                        : 'No reminders match your filter'}
                    </h2>
                    <p className="text-sm text-[#4F625B] leading-relaxed">
                      {events.length === 0
                        ? 'Plan family gatherings, office tasks, travel trips, daily medicine schedules, insurance policy renewals, or school assignments—or speak naturally to our AI Assistant.'
                        : 'Try clearing your search or switching back to "All" categories.'}
                    </p>
                    <div className="pt-2 flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingEvent(null);
                setInitialGroup(null);
                          setInitialTemplate(null);
                          setInitialAiDraft(null);
                          setShowEventModal(true);
                        }}
                        className="inline-flex items-center gap-2 rounded-xl bg-[#2D6A5E] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#24574D] cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Create First Reminder</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowAiDrawer(true)}
                        className="inline-flex items-center gap-2 rounded-xl border border-[#CED9D2] bg-white px-4 py-2.5 text-sm font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4 text-[#2D6A5E]" />
                        <span>Create with AI Voice</span>
                      </button>
                    </div>
                  </div>
                </div>

                {events.length === 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold text-[#3C4E48]">
                      Start with a 1-Tap Template
                    </p>
                    <QuickTemplates
                      onSelectTemplate={(tpl) => {
                        setEditingEvent(null);
                setInitialGroup(null);
                        setInitialAiDraft(null);
                        setInitialTemplate(tpl);
                        setShowEventModal(true);
                      }}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Reminder List */}
                <div className={`lg:col-span-5 space-y-3 ${selectedEvent ? 'hidden lg:block' : 'block'}`}>
                  {filteredEvents.map((evt) => {
                    const isSelected = selectedEvent?.id === evt.id;
                    const isDone = evt.lastCompletedDate === todayStr || evt.status === 'completed';
                    const catAccent = CATEGORY_ACCENTS[evt.category];

                    return (
                      <div
                        key={evt.id}
                        className={`rounded-2xl border p-4 transition-colors ${
                          isSelected
                            ? 'bg-[#E8F1EC]/70 border-[#2D6A5E]'
                            : 'bg-white border-[#DDE5DF] hover:border-[#B5C6BC]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 flex-1 min-w-0">
                            <CategoryGraphic category={evt.category} size="md" />
                            <button
                              type="button"
                              onClick={() => setSelectedEventId(evt.id)}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#6B7D76]">
                                <span className="font-medium" style={{ color: catAccent.text }}>
                                  {CATEGORY_LABELS[evt.category]}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-mono-nums">
                                  <Clock className="w-3 h-3" />
                                  {formatTime12h(evt.reminderTime)}
                                </span>
                                {evt.scheduleType !== 'once' && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="capitalize">{evt.scheduleType}</span>
                                  </>
                                )}
                              </div>

                              <h3
                                className={`mt-1 text-base font-semibold truncate ${
                                  isDone ? 'line-through text-[#8A9B94]' : 'text-[#1A2421]'
                                }`}
                              >
                                {evt.title}
                              </h3>

                              {(evt.medicineDosage || evt.policyNumber) && (
                                <p className="mt-0.5 text-[11px] text-[#4F625B] truncate">
                                  {evt.medicineDosage || `Policy #${evt.policyNumber}${evt.premiumAmount ? ' · ' + evt.premiumAmount : ''}`}
                                </p>
                              )}

                              <div className="mt-1.5 flex items-center gap-3 text-xs text-[#6B7D76]">
                                <span className="inline-flex items-center gap-1">
                                  <Users className="w-3.5 h-3.5" />
                                  <span className="font-mono-nums">{evt.participantIds.length}</span> synced
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-nums">{evt.startDate}</span>
                              </div>
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleToggleTodayDone(evt)}
                            title={isDone ? 'Completed' : 'Mark done'}
                            className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border transition-colors cursor-pointer shrink-0 ${
                              isDone
                                ? 'bg-[#2D6A5E] border-[#2D6A5E] text-white'
                                : 'bg-[#F6F8F6] border-[#CED9D2] text-[#4F625B] hover:bg-[#EFF4F0]'
                            }`}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Detail Workspace */}
                <div className={`lg:col-span-7 ${selectedEvent ? 'block' : 'hidden lg:block'}`}>
                  {selectedEvent ? (
                    <EventDetailPanel
                      event={selectedEvent}
                      profile={profile}
                      onBack={() => setSelectedEventId(null)}
                      onEdit={(evt) => {
                        setEditingEvent(evt);
                        setInitialTemplate(null);
                        setInitialAiDraft(null);
                        setShowEventModal(true);
                      }}
                      onDeleted={() => setSelectedEventId(null)}
                    />
                  ) : (
                    <div className="bg-white border border-[#DDE5DF] rounded-3xl p-10 text-center space-y-3">
                      <p className="text-base font-semibold text-[#1A2421]">Select a reminder to manage details</p>
                      <p className="text-xs text-[#6B7D76] max-w-md mx-auto">
                        Click any reminder on the left to assign tasks, generate AI checklists, log medicine doses, split expenses with UPI, sync to Google Calendar, or share on WhatsApp.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* MAIN VIEW 2: SHARED CALENDAR */}
        {activeView === 'calendar' && (
          <CalendarView
            events={events}
            onSelectEvent={(evtId) => {
              setSelectedEventId(evtId);
              setActiveView('reminders');
            }}
            onToggleTodayDone={(evt) => void handleToggleTodayDone(evt)}
          />
        )}

        {/* MAIN VIEW 3: ALERTS & PUSH FEED */}
        {activeView === 'alerts' && (
          <div className="max-w-3xl bg-white border border-[#DDE5DF] rounded-3xl p-5 sm:p-7 space-y-4">
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#EAEFEA]">
              <div>
                <h2 className="text-lg font-semibold text-[#1A2421]">Group Alerts &amp; Activity</h2>
                <p className="text-xs text-[#6B7D76]">
                  Real-time invites, task updates, medicine alerts, shared expenses, and nudges
                </p>
              </div>
              <span className="font-mono-nums text-xs text-[#4F625B]">{notifications.length} total</span>
            </div>

            {notifications.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-sm font-medium text-[#3C4E48]">You are all caught up</p>
                <p className="mt-1 text-xs text-[#6B7D76]">
                  When participants join your events, split costs, skip medicine, or send a nudge, alerts appear here instantly.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#EAEFEA]">
                {notifications.map((n) => (
                  <div key={n.id} className="py-3.5 flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-medium text-[#2D6A5E]">
                        {n.senderName} · {n.kind} {!n.read ? '· Unread' : ''}
                      </p>
                      <p className="text-sm font-semibold text-[#1A2421] mt-0.5">{n.title}</p>
                      <p className="text-xs text-[#4F625B] mt-0.5">{n.message}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEventId(n.eventId);
                          setActiveView('reminders');
                          if (!n.read) void handleMarkAlertRead(n.id);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[#CED9D2] text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                      >
                        Open
                      </button>
                      {!n.read && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAlertRead(n.id)}
                          className="px-2.5 py-1.5 rounded-lg text-xs text-[#4F625B] hover:text-[#1A2421] cursor-pointer"
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mobile Bottom Thumb Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#DDE5DF] grid grid-cols-5 h-16 pb-safe">
        <button
          type="button"
          onClick={() => setActiveView('reminders')}
          className={`flex flex-col items-center justify-center gap-1 ${
            activeView === 'reminders' ? 'text-[#2D6A5E] font-semibold' : 'text-[#6B7D76]'
          }`}
        >
          <ListTodo className="w-5 h-5" />
          <span className="text-[10px]">Reminders</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveView('calendar')}
          className={`flex flex-col items-center justify-center gap-1 ${
            activeView === 'calendar' ? 'text-[#2D6A5E] font-semibold' : 'text-[#6B7D76]'
          }`}
        >
          <CalendarIcon className="w-5 h-5" />
          <span className="text-[10px]">Calendar</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveView('alerts')}
          className={`flex flex-col items-center justify-center gap-1 ${
            activeView === 'alerts' ? 'text-[#2D6A5E] font-semibold' : 'text-[#6B7D76]'
          }`}
        >
          <Bell className="w-5 h-5" />
          <span className="text-[10px]">
            Alerts{unreadAlertsCount > 0 ? ` (${unreadAlertsCount})` : ''}
          </span>
        </button>
        <button type="button" onClick={()=>setActiveView('groups')} className={`flex flex-col items-center justify-center gap-1 ${activeView==='groups'?'text-[#2D6A5E] font-semibold':'text-[#6B7D76]'}`}>
          <Users className="w-5 h-5"/><span className="text-[10px]">Groups</span>
        </button>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="flex flex-col items-center justify-center gap-1 text-[#6B7D76]"
        >
          <HelpCircle className="w-5 h-5" />
          <span className="text-[10px]">Guide</span>
        </button>
      </nav>

      {/* Offline Connectivity Banner */}
      {!isOnline && (
        <div className="fixed bottom-20 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-[#9C5C1A] px-3.5 py-2 text-xs font-medium text-white shadow-lg">
          <WifiOff className="w-4 h-4" />
          <span>Offline Mode — Cached reminders and media remain available and sync automatically.</span>
        </div>
      )}

      {/* Modals */}
      {showQuietSettings&&<div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"><form className="bg-white rounded-2xl p-5 space-y-4 w-full max-w-sm" onSubmit={async e=>{e.preventDefault();const form=new FormData(e.currentTarget);try{await updateDoc(doc(db,'users',profile.uid),{quietHoursEnabled:form.get('enabled')==='on',quietStart:String(form.get('start')),quietEnd:String(form.get('end')),quietTimeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,updatedAt:serverTimestamp()});setShowQuietSettings(false);}catch(error){window.alert('Could not save quiet hours. Please retry.');}}}><h2 className="font-bold text-lg">Quiet hours</h2><label className="flex gap-2"><input type="checkbox" name="enabled" defaultChecked={profile.quietHoursEnabled}/>Mute alerts during quiet hours</label><label className="block">From <input required type="time" name="start" defaultValue={profile.quietStart||'22:00'}/></label><label className="block">Until <input required type="time" name="end" defaultValue={profile.quietEnd||'07:00'}/></label><p className="text-xs">Quiet hours suppress alerts; reminders stay in your calendar.</p><div className="flex gap-2"><button className="rounded-xl bg-[#2D6A5E] text-white px-4 py-2">Save</button><button type="button" onClick={()=>setShowQuietSettings(false)}>Cancel</button></div></form></div>}

      {showEventModal && (
        <EventModal
          profile={profile}
          existingEvent={editingEvent}
          initialGroup={initialGroup}
          initialTemplate={initialTemplate}
          initialAiDraft={initialAiDraft}
          onClose={() => {
            setShowEventModal(false);
            setEditingEvent(null);
                setInitialGroup(null);
            setInitialTemplate(null);
            setInitialAiDraft(null);
          }}
          onSaved={(evtId, newInvites) => {
            setShowEventModal(false);
            setEditingEvent(null);
                setInitialGroup(null);
            setInitialTemplate(null);
            setInitialAiDraft(null);
            setSelectedEventId(evtId);
            setActiveView('reminders');
            if (newInvites.length > 0) {
              setCreatedInvites(newInvites);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
            if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
              void ensureNotificationPermission(
                'Enable push alerts so Group Planner can notify you when your reminder or daily schedule arrives.'
              ).then((granted) => {
                if (granted) setNotifPerm('granted');
              });
            }
          }}
        />
      )}

      {showAiDrawer && (
        <AIAssistantDrawer
          profile={profile}
          events={events}
          onClose={() => setShowAiDrawer(false)}
          onCreateFromAi={(parsed) => {
            setShowAiDrawer(false);
            setEditingEvent(null);
                setInitialGroup(null);
            setInitialTemplate(null);
            setInitialAiDraft(parsed);
            setShowEventModal(true);
          }}
        />
      )}

      {showSyncModal && (
        <WorkspaceSyncModal
          profile={profile}
          events={events}
          onClose={() => setShowSyncModal(false)}
          onImportedEvent={(evtId) => {
            setSelectedEventId(evtId);
            setActiveView('reminders');
          }}
        />
      )}

      {showGuide && <GuideModal onClose={() => setShowGuide(false)} />}
    </div>
  );
}
