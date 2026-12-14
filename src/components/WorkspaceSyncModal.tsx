import React, { useState } from 'react';
import { doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  Calendar,
  CheckCircle2,
  Download,
  HardDrive,
  Mail,
  MessageCircle,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import { connectGoogleWorkspace, db, getWorkspaceAccessToken } from '../firebase';
import {
  fetchGoogleContactsList,
  listGoogleCalendarUpcoming,
  pushEventToGoogleCalendar,
  sendGmailAlert,
  uploadFileToGoogleDrive,
} from '../services/googleWorkspace';
import type { GoogleCalendarItem, GoogleContactItem } from '../services/googleWorkspace';
import { CATEGORY_LABELS } from '../types';
import type { GroupEvent, UserProfile } from '../types';
import { buildWhatsAppShareUrl, downloadTextFile, generateIcsCalendarContent } from '../utils/exports';
import { formatTime12h } from '../utils/notifications';
import { usePermissionPrompt } from './PermissionPromptProvider';

interface WorkspaceSyncModalProps {
  profile: UserProfile;
  events: GroupEvent[];
  onClose: () => void;
  onImportedEvent: (eventId: string) => void;
}

export const WorkspaceSyncModal: React.FC<WorkspaceSyncModalProps> = ({
  profile,
  events,
  onClose,
  onImportedEvent,
}) => {
  const { ensureWorkspacePermission } = usePermissionPrompt();
  const [syncTab, setSyncTab] = useState<'calendar' | 'gmail' | 'backup'>('calendar');
  const [hasToken, setHasToken] = useState(Boolean(getWorkspaceAccessToken()));
  const [connecting, setConnecting] = useState(false);

  const [gcalEvents, setGcalEvents] = useState<GoogleCalendarItem[]>([]);
  const [loadingCal, setLoadingCal] = useState(false);

  const [contacts, setContacts] = useState<GoogleContactItem[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);

  // Gmail alert state + explicit confirmation dialog state
  const [gmailTo, setGmailTo] = useState(profile.email);
  const [gmailEventId, setGmailEventId] = useState(events[0]?.id || '');
  const [gmailConfirmOpen, setGmailConfirmOpen] = useState(false);
  const [sendingGmail, setSendingGmail] = useState(false);

  // Calendar push confirmation state (when updating an existing Google Calendar event)
  const [confirmCalendarEvt, setConfirmCalendarEvt] = useState<GroupEvent | null>(null);
  const [syncingEvtId, setSyncingEvtId] = useState<string | null>(null);

  // Google Drive backup
  const [backingUpDrive, setBackingUpDrive] = useState(false);
  const [driveBackupUrl, setDriveBackupUrl] = useState('');

  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleConnect = async () => {
    setErrorMsg('');
    setConnecting(true);
    try {
      await connectGoogleWorkspace();
      setHasToken(true);
      setStatusMsg('Connected to Google Calendar, Contacts, Gmail, and Google Drive.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to connect Google apps.');
    } finally {
      setConnecting(false);
    }
  };

  const handleLoadGoogleCalendar = async () => {
    setErrorMsg('');
    const allowed = await ensureWorkspacePermission(
      'Allow Google Calendar access so you can import your upcoming events into Group Planner.'
    );
    if (!allowed) return;
    setLoadingCal(true);
    try {
      const items = await listGoogleCalendarUpcoming();
      setHasToken(true);
      setGcalEvents(items);
      setStatusMsg(`Loaded ${items.length} upcoming event(s) from your Google Calendar.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not fetch Google Calendar.');
    } finally {
      setLoadingCal(false);
    }
  };

  const executeSyncToGoogleCalendar = async (evt: GroupEvent) => {
    setErrorMsg('');
    const allowed = await ensureWorkspacePermission(
      `Allow Google Calendar access to sync "${evt.title}" with your Google Calendar.`
    );
    if (!allowed) {
      setConfirmCalendarEvt(null);
      return;
    }
    setSyncingEvtId(evt.id);
    try {
      const { googleEventId } = await pushEventToGoogleCalendar(evt);
      setHasToken(true);
      await updateDoc(doc(db, 'events', evt.id), {
        googleCalendarEventId: googleEventId,
        updatedAt: serverTimestamp(),
      });
      setStatusMsg(`Synced "${evt.title}" to your Google Calendar.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not sync to Google Calendar.');
    } finally {
      setSyncingEvtId(null);
      setConfirmCalendarEvt(null);
    }
  };

  const handleRequestPushCalendar = (evt: GroupEvent) => {
    if (evt.googleCalendarEventId) {
      // Explicit user confirmation required before modifying an existing Calendar event
      setConfirmCalendarEvt(evt);
      return;
    }
    void executeSyncToGoogleCalendar(evt);
  };

  const handleImportFromGoogleCalendar = async (gItem: GoogleCalendarItem) => {
    setErrorMsg('');
    try {
      const evtId = `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const batch = writeBatch(db);
      batch.set(doc(db, 'events', evtId), {
        title: gItem.summary.slice(0, 120),
        description: (gItem.description || '').slice(0, 1000),
        category: 'family',
        ownerId: profile.uid,
        ownerName: profile.fullName,
        participantIds: [profile.uid],
        startDate: gItem.startDate,
        reminderTime: gItem.startTime,
        scheduleType: 'once',
        repeatDays: [],
        notifyBeforeMinutes: 15,
        snoozeDefaultMinutes: 10,
        soundEnabled: true,
        status: 'active',
        snoozedUntil: '',
        lastCompletedDate: '',
        googleCalendarEventId: gItem.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'events', evtId, 'participants', profile.uid), {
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
      await batch.commit();
      setStatusMsg(`Imported "${gItem.summary}" into Group Planner.`);
      onImportedEvent(evtId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to import Google Calendar event.');
    }
  };

  const handleLoadContacts = async () => {
    setErrorMsg('');
    const allowed = await ensureWorkspacePermission(
      'Allow read-only Google Contacts access so you can preview and pick friends or clients.'
    );
    if (!allowed) return;
    setLoadingContacts(true);
    try {
      const list = await fetchGoogleContactsList();
      setHasToken(true);
      setContacts(list);
      setStatusMsg(`Loaded ${list.length} Google Contact(s).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load Google Contacts.');
    } finally {
      setLoadingContacts(false);
    }
  };

  const selectedGmailEvent = events.find((e) => e.id === gmailEventId) || events[0];
  const gmailSubject = selectedGmailEvent
    ? `Reminder: ${selectedGmailEvent.title} (${selectedGmailEvent.startDate})`
    : 'Group Planner Reminder Summary';
  const gmailBody = selectedGmailEvent
    ? `Hi,\n\nHere is a reminder from Group Planner - Shared To Do Reminders:\n\n` +
      `Title: ${selectedGmailEvent.title}\n` +
      `Category: ${CATEGORY_LABELS[selectedGmailEvent.category]}\n` +
      `Schedule: ${selectedGmailEvent.startDate} at ${formatTime12h(selectedGmailEvent.reminderTime)} (${selectedGmailEvent.scheduleType})\n` +
      (selectedGmailEvent.medicineDosage ? `Dosage: ${selectedGmailEvent.medicineDosage}\n` : '') +
      (selectedGmailEvent.policyNumber ? `Policy #: ${selectedGmailEvent.policyNumber}\n` : '') +
      (selectedGmailEvent.description ? `\nNotes:\n${selectedGmailEvent.description}\n` : '') +
      `\nSent by ${profile.fullName}`
    : `Hello from Group Planner - Shared To Do Reminders! You currently have ${events.length} synced reminder(s).`;

  const handleConfirmSendGmail = async () => {
    setErrorMsg('');
    const allowed = await ensureWorkspacePermission(
      'Allow Gmail send access to deliver this reminder email on your behalf.'
    );
    if (!allowed) return;
    setSendingGmail(true);
    try {
      await sendGmailAlert(gmailTo, gmailSubject, gmailBody);
      setHasToken(true);
      setGmailConfirmOpen(false);
      setStatusMsg(`Email reminder sent via Gmail to ${gmailTo}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send Gmail reminder.');
    } finally {
      setSendingGmail(false);
    }
  };

  const handleBackupToDrive = async () => {
    setErrorMsg('');
    const allowed = await ensureWorkspacePermission(
      'Allow Google Drive file access to save your Group Planner schedule backup.'
    );
    if (!allowed) return;
    setBackingUpDrive(true);
    try {
      const payload = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          owner: profile.fullName,
          reminders: events.map((e) => ({
            title: e.title,
            category: CATEGORY_LABELS[e.category],
            startDate: e.startDate,
            reminderTime: e.reminderTime,
            scheduleType: e.scheduleType,
            description: e.description,
            medicineDosage: e.medicineDosage || '',
            policyNumber: e.policyNumber || '',
            premiumAmount: e.premiumAmount || '',
          })),
        },
        null,
        2
      );
      const { webViewLink } = await uploadFileToGoogleDrive(
        `group-planner-backup-${new Date().toISOString().slice(0, 10)}.json`,
        'application/json',
        payload
      );
      setHasToken(true);
      setDriveBackupUrl(webViewLink);
      setStatusMsg('Backup saved to your Google Drive.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save backup to Google Drive.');
    } finally {
      setBackingUpDrive(false);
    }
  };

  const whatsappScheduleText =
    events.length === 0
      ? `Check out Group Planner - Shared To Do Reminders: ${window.location.origin}`
      : `Group Planner Schedule (${events.length} reminders):\n` +
        events
          .slice(0, 8)
          .map((e) => `• ${e.title} (${formatTime12h(e.reminderTime)}, ${e.scheduleType})`)
          .join('\n') +
        `\n\nOpen: ${window.location.origin}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-3xl bg-white border border-[#DDE5DF] rounded-3xl p-6 sm:p-8 shadow-xl my-6 max-h-[92vh] overflow-y-auto space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#2D6A5E]">Daily App Connections</p>
            <h2 className="text-xl font-semibold text-[#1A2421]">
              Sync with Google Apps, WhatsApp, Apple/Outlook Calendar &amp; Drive
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close app sync modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#4F625B] hover:bg-[#EFF4F0] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Google Workspace Connection Banner */}
        <div className="rounded-2xl bg-[#EFF4F0] border border-[#DDE5DF] p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-[#1A2421]">
              Google Workspace Access {hasToken ? '(Ready)' : '(Click to grant access)'}
            </p>
            <p className="text-[11px] text-[#4F625B]">
              Connect Calendar, Contacts, Gmail, and Drive so you can sync reminders, pick contacts, and back up files.
            </p>
          </div>
          <button
            type="button"
            disabled={connecting}
            onClick={() => void handleConnect()}
            className="px-4 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {connecting ? 'Connecting...' : hasToken ? 'Refresh Google Connection' : 'Connect Google Apps'}
          </button>
        </div>

        {statusMsg && (
          <p className="text-xs text-[#1F4E45] bg-[#E8F1EC] border border-[#C3D9CD] rounded-xl px-3.5 py-2.5 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </p>
        )}
        {errorMsg && (
          <p className="text-xs text-[#9C2F2A] bg-[#FDF2F2] border border-[#F3C5C3] rounded-xl px-3.5 py-2.5">
            {errorMsg}
          </p>
        )}

        {/* Clean 3-Tab Switcher */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#EFF4F0]">
          {(
            [
              { id: 'calendar', label: 'Google Calendar' },
              { id: 'gmail', label: 'Gmail Alerts' },
              { id: 'backup', label: 'Drive & Exports' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSyncTab(t.id)}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                syncTab === t.id
                  ? 'bg-white text-[#1A2421] shadow-sm'
                  : 'text-[#4F625B] hover:text-[#1A2421]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* 1. Google Calendar 2-Way Sync */}
        {syncTab === 'calendar' && (
          <div className="rounded-2xl border border-[#DDE5DF] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#2D6A5E]" />
                <h3 className="text-sm font-semibold text-[#1A2421]">Google Calendar (2-Way Sync)</h3>
              </div>
              <button
                type="button"
                disabled={loadingCal}
                onClick={() => void handleLoadGoogleCalendar()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingCal ? 'animate-spin' : ''}`} />
                <span>Load Google Calendar</span>
              </button>
            </div>

            {events.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#6B7D76]">Push Group Planner reminders to Google Calendar:</p>
                <div className="max-h-48 overflow-y-auto divide-y divide-[#EAEFEA] border border-[#DDE5DF] rounded-xl">
                  {events.slice(0, 10).map((evt) => (
                    <div key={evt.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[#1A2421] truncate">{evt.title}</p>
                        <p className="text-[11px] text-[#6B7D76] font-mono-nums">
                          {evt.startDate} · {formatTime12h(evt.reminderTime)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={syncingEvtId === evt.id}
                        onClick={() => handleRequestPushCalendar(evt)}
                        className="px-3 py-1 rounded-lg bg-[#EFF4F0] text-[#1F4E45] font-medium hover:bg-[#E1EAE4] cursor-pointer shrink-0"
                      >
                        {syncingEvtId === evt.id
                          ? 'Syncing...'
                          : evt.googleCalendarEventId
                          ? 'Update Calendar'
                          : 'Add to Google Cal'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {gcalEvents.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#6B7D76]">Import upcoming Google Calendar events into Group Planner:</p>
                <div className="max-h-40 overflow-y-auto divide-y divide-[#EAEFEA] border border-[#DDE5DF] rounded-xl">
                  {gcalEvents.map((g) => (
                    <div key={g.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-[#1A2421] truncate">{g.summary}</p>
                        <p className="text-[11px] text-[#6B7D76] font-mono-nums">
                          {g.startDate} · {formatTime12h(g.startTime)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleImportFromGoogleCalendar(g)}
                        className="px-3 py-1 rounded-lg bg-[#2D6A5E] text-white font-medium hover:bg-[#24574D] cursor-pointer shrink-0"
                      >
                        Import
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 2. Gmail Reminder Alert */}
        {syncTab === 'gmail' && (
          <div className="rounded-2xl border border-[#DDE5DF] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#2D6A5E]" />
              <h3 className="text-sm font-semibold text-[#1A2421]">Send Email Reminder via Gmail</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <select
                aria-label="Choose reminder to email"
                value={gmailEventId}
                onChange={(e) => setGmailEventId(e.target.value)}
                className="sm:col-span-5 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
              >
                {events.length === 0 ? (
                  <option value="">General schedule summary</option>
                ) : (
                  events.map((evt) => (
                    <option key={evt.id} value={evt.id}>
                      {evt.title}
                    </option>
                  ))
                )}
              </select>
              <input
                type="email"
                value={gmailTo}
                onChange={(e) => setGmailTo(e.target.value)}
                placeholder="Recipient email address"
                className="sm:col-span-4 rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-xs text-[#1A2421]"
              />
              <button
                type="button"
                onClick={() => setGmailConfirmOpen(true)}
                className="sm:col-span-3 px-4 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] cursor-pointer"
              >
                Review &amp; Send
              </button>
            </div>
          </div>
        )}

        {/* 3. Google Contacts + Google Drive Backup + WhatsApp + .ICS */}
        {syncTab === 'backup' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#DDE5DF] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#2D6A5E]" />
                  <h3 className="text-sm font-semibold text-[#1A2421]">Google Contacts</h3>
                </div>
                <button
                  type="button"
                  disabled={loadingContacts}
                  onClick={() => void handleLoadContacts()}
                  className="px-2.5 py-1 rounded-lg border border-[#CED9D2] text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                >
                  {loadingContacts ? 'Loading...' : 'Preview'}
                </button>
              </div>
              <p className="text-[11px] text-[#6B7D76]">
                Pick contacts directly when inviting people inside New Reminder or the People tab.
              </p>
              {contacts.length > 0 && (
                <div className="max-h-28 overflow-y-auto divide-y divide-[#EAEFEA] border border-[#DDE5DF] rounded-xl text-xs">
                  {contacts.slice(0, 15).map((c) => (
                    <div key={c.resourceName} className="px-2.5 py-1.5 flex justify-between gap-2">
                      <span className="font-medium truncate">{c.name}</span>
                      <span className="font-mono-nums text-[#6B7D76] truncate">{c.phone || c.email}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#DDE5DF] p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[#2D6A5E]" />
                <h3 className="text-sm font-semibold text-[#1A2421]">Backups &amp; Exports</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={backingUpDrive}
                  onClick={() => void handleBackupToDrive()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                >
                  <HardDrive className="w-3.5 h-3.5 text-[#2D6A5E]" />
                  <span>{backingUpDrive ? 'Saving...' : 'Save to Google Drive'}</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      'group-planner-schedule.ics',
                      generateIcsCalendarContent(events),
                      'text/calendar;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#CED9D2] bg-white text-xs font-medium text-[#1A2421] hover:bg-[#EFF4F0] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#2D6A5E]" />
                  <span>All Events (.ics)</span>
                </button>

                <a
                  href={buildWhatsAppShareUrl(whatsappScheduleText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D]"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp Summary</span>
                </a>
              </div>
              {driveBackupUrl && (
                <a
                  href={driveBackupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs font-medium text-[#2D6A5E] underline"
                >
                  Open backup in Google Drive
                </a>
              )}
            </div>
          </div>
        )}

        {/* Explicit Confirmation Modal for Sending Gmail */}
        {gmailConfirmOpen && (
          <div className="rounded-2xl bg-[#FDF6EB] border border-[#EED3A7] p-4 space-y-3">
            <p className="text-xs font-semibold text-[#7B4814]">Confirm sending email via Gmail</p>
            <p className="text-xs text-[#4F625B]">
              To: <strong className="text-[#1A2421]">{gmailTo}</strong> · Subject:{' '}
              <strong className="text-[#1A2421]">{gmailSubject}</strong>
            </p>
            <pre className="text-[11px] bg-white border border-[#EED3A7] rounded-xl p-3 whitespace-pre-wrap text-[#1A2421] max-h-32 overflow-y-auto">
              {gmailBody}
            </pre>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setGmailConfirmOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-[#CED9D2] bg-white text-xs text-[#3C4E48] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sendingGmail}
                onClick={() => void handleConfirmSendGmail()}
                className="px-4 py-1.5 rounded-lg bg-[#2D6A5E] text-xs font-medium text-white cursor-pointer disabled:opacity-60"
              >
                {sendingGmail ? 'Sending...' : 'Confirm & Send Email'}
              </button>
            </div>
          </div>
        )}

        {/* Explicit Confirmation Modal for Modifying an Existing Google Calendar Event */}
        {confirmCalendarEvt && (
          <div className="rounded-2xl bg-[#FDF6EB] border border-[#EED3A7] p-4 space-y-3">
            <p className="text-xs font-semibold text-[#7B4814]">
              Update existing Google Calendar event?
            </p>
            <p className="text-xs text-[#4F625B]">
              This will update &quot;{confirmCalendarEvt.title}&quot; ({confirmCalendarEvt.startDate} at{' '}
              {formatTime12h(confirmCalendarEvt.reminderTime)}) in your primary Google Calendar.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCalendarEvt(null)}
                className="px-3 py-1.5 rounded-lg border border-[#CED9D2] bg-white text-xs text-[#3C4E48] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeSyncToGoogleCalendar(confirmCalendarEvt)}
                className="px-4 py-1.5 rounded-lg bg-[#2D6A5E] text-xs font-medium text-white cursor-pointer"
              >
                Confirm Update
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
