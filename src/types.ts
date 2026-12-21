import type { Timestamp } from 'firebase/firestore';

export const VALIDATION_LIMITS = {
  MAX_FULL_NAME: 80,
  MAX_EMAIL: 160,
  MIN_MOBILE: 6,
  MAX_MOBILE: 24,
  MAX_EVENT_TITLE: 120,
  MAX_EVENT_DESC: 1000,
  MAX_PARTICIPANTS: 25,
  MAX_TASK_TITLE: 140,
  MAX_EXPENSE_TITLE: 120,
  MAX_EXPENSE_AMOUNT: 1000000,
  MAX_MEDIA_CAPTION: 240,
  MAX_MEDIA_BYTES: 16 * 1024 * 1024,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  TIME_PATTERN: /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/,
} as const;

export type GenderOption = 'female' | 'male' | 'non-binary' | 'prefer-not-to-say';
export type ThemeMode = 'sage' | 'sand' | 'evening';
export type EventCategory =
  | 'family'
  | 'office'
  | 'trip'
  | 'medicine'
  | 'insurance'
  | 'school'
  | 'daily'
  | 'bills'
  | 'errands'
  | 'shopping'
  | 'birthday';
export type ScheduleType = 'once' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export const GROUP_CATEGORIES = ['Family','Friends','Travel','Office Team','Study Group','Wedding Planning','Shopping Group','Custom Group'] as const;
export type GroupCategory = typeof GROUP_CATEGORIES[number];
export interface SharedGroup { id:string; name:string; category:GroupCategory; ownerId:string; memberIds:string[]; memberNames:Record<string,string>; inviteCode:string; }
export type ParticipantRole = 'organizer' | 'cohost' | 'participant' | 'viewer';
export type InviteRole = 'cohost' | 'participant' | 'viewer';
export type CurrencyCode = 'USD' | 'INR' | 'EUR' | 'GBP';

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  gender: GenderOption;
  otpVerified: boolean;
  notificationsEnabled: boolean;
  quietHoursEnabled?:boolean;
  quietStart?:string;
  quietEnd?:string;
  quietTimeZone?:string;
  preferredTheme?: ThemeMode;
  upiId?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface GroupEvent {
  id: string;
  groupId?: string;
  title: string;
  description: string;
  category: EventCategory;
  ownerId: string;
  ownerName: string;
  participantIds: string[];
  startDate: string; // YYYY-MM-DD
  timeZone?: string; // IANA timezone used for server-side scheduling
  reminderTime: string; // HH:mm
  scheduleType: ScheduleType;
  repeatDays: number[]; // 0 = Sun .. 6 = Sat
  notifyBeforeMinutes: 0 | 5 | 15 | 30 | 60;
  snoozeDefaultMinutes: 5 | 10 | 15 | 30 | 60;
  soundEnabled: boolean;
  status: 'active' | 'completed' | 'archived';
  snoozedUntil: string; // ISO string or ''
  lastCompletedDate: string; // YYYY-MM-DD or ''
  completedDates?: string[]; // Recent YYYY-MM-DD completions for streak & progress
  medicineDosage?: string;
  policyNumber?: string;
  premiumAmount?: string;
  clientContact?: string;
  googleCalendarEventId?: string;
  googleDriveFileUrl?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MemberReminderState { uid:string; lastCompletedDate:string; completedDates:string[]; snoozedUntil:string; seenDate:string; updatedAt?:Timestamp; }

export interface EventParticipant {
  id: string;
  uid: string;
  displayName: string;
  role: ParticipantRole;
  inviteCode: string;
  canEditEvent: boolean;
  canAssignTasks: boolean;
  canSplitExpenses: boolean;
  canUploadMedia: boolean;
  joinedAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EventTask {
  id: string;
  title: string;
  assigneeUid: string;
  assigneeName: string;
  dueTime: string;
  recurrence?: import("./utils/scheduling").TaskRecurrence;
  recurrenceAnchorDay?:number;
  lastCompletedAt?:Timestamp;
  completed: boolean;
  completedByUid: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EventExpense {
  id: string;
  title: string;
  amount: number;
  currency: CurrencyCode;
  paidByUid: string;
  paidByName: string;
  payeeUpiId?: string;
  splitAmongUids: string[];
  settledUids: string[];
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EventMedia {
  id: string;
  kind: 'photo' | 'video' | 'audio';
  fileName: string;
  mimeType: string;
  url: string;
  caption: string;
  sizeBytes: number;
  uploadedByUid: string;
  uploadedByName: string;
  createdAt?: Timestamp;
}

export interface EventLog {
  id: string;
  kind: 'taken' | 'skipped' | 'followup' | 'note';
  note: string;
  loggedDate: string;
  actorUid: string;
  actorName: string;
  createdAt?: Timestamp;
}

export interface EventInvite {
  id: string;
  eventId: string;
  eventTitle: string;
  inviterId: string;
  inviterName: string;
  inviteeName: string;
  inviteePhoneMasked: string;
  assignedRole: InviteRole;
  canEditEvent: boolean;
  canAssignTasks: boolean;
  canSplitExpenses: boolean;
  canUploadMedia: boolean;
  status: 'pending' | 'accepted' | 'revoked';
  acceptedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CreatedInviteLink {
  code: string;
  inviteeName: string;
  mobile: string;
  eventTitle: string;
  role: InviteRole;
}

export interface UserNotification {
  id: string;
  eventId: string;
  senderUid: string;
  senderName: string;
  title: string;
  message: string;
  kind: 'reminder' | 'invite' | 'task' | 'expense' | 'media' | 'nudge' | 'medicine';
  read: boolean;
  createdAt?: Timestamp;
}

export interface RolePermissions {
  canEditEvent: boolean;
  canAssignTasks: boolean;
  canSplitExpenses: boolean;
  canUploadMedia: boolean;
}

export const ROLE_PRESETS: Record<ParticipantRole, RolePermissions> = {
  organizer: { canEditEvent: true, canAssignTasks: true, canSplitExpenses: true, canUploadMedia: true },
  cohost: { canEditEvent: true, canAssignTasks: true, canSplitExpenses: true, canUploadMedia: true },
  participant: { canEditEvent: false, canAssignTasks: false, canSplitExpenses: true, canUploadMedia: true },
  viewer: { canEditEvent: false, canAssignTasks: false, canSplitExpenses: false, canUploadMedia: false },
};

export const CATEGORY_LABELS: Record<EventCategory, string> = {
  family: 'Family & Friends',
  office: 'Office Tasks',
  trip: 'Travel & Trips',
  medicine: 'Daily Medicine',
  insurance: 'Insurance & Policies',
  school: 'School & Classes',
  daily: 'Daily Routine',
  bills: 'Shared Bills',
  errands: 'Errands',
  shopping: 'Shopping List',
  birthday: 'Birthday & Anniversary',
};

export const CATEGORY_ACCENTS: Record<
  EventCategory,
  { dot: string; softBg: string; text: string; border: string }
> = {
  family: { dot: '#2D6A5E', softBg: '#E8F1EC', text: '#1F4E45', border: '#C3D9CD' },
  office: { dot: '#355C8A', softBg: '#EAF1F8', text: '#244266', border: '#C5D5E8' },
  trip: { dot: '#B6633B', softBg: '#F9EFEA', text: '#874323', border: '#E8CFC2' },
  medicine: { dot: '#1D7C72', softBg: '#E6F4F2', text: '#155C55', border: '#BBE0DC' },
  insurance: { dot: '#A66F21', softBg: '#FAF3E4', text: '#7A4F12', border: '#E8D5AE' },
  school: { dot: '#5B5696', softBg: '#EFEEF8', text: '#423E73', border: '#D1CEE8' },
  daily: { dot: '#3E7A56', softBg: '#EAF3ED', text: '#28573B', border: '#C5DFCE' },
  bills: { dot: '#9A5161', softBg: '#F8ECEF', text: '#723845', border: '#E4C7CE' },
  errands: { dot: '#617042', softBg: '#F0F3EA', text: '#45522D', border: '#CFD9BD' },
  shopping: { dot: '#A65D2E', softBg: '#F9EFE8', text: '#7C431F', border: '#E8CDBB' },
  birthday: { dot: '#8C568A', softBg: '#F6EDF5', text: '#653E63', border: '#E2C9E0' },
};

export const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  USD: '$',
  INR: '₹',
  EUR: '€',
  GBP: '£',
};

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
