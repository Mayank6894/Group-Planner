import { CATEGORY_LABELS, CURRENCY_SYMBOLS } from '../types';
import type { EventExpense, EventLog, EventTask, GroupEvent } from '../types';
import { formatTime12h } from './notifications';

export function buildWhatsAppShareUrl(message: string, phoneNumber?: string): string {
  const digits = (phoneNumber || '').replace(/\D/g, '');
  if (digits.length >= 8) {
    return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
  }
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function buildSmsShareUrl(message: string, phoneNumber?: string): string {
  const cleanPhone = (phoneNumber || '').replace(/[^\d+]/g, '');
  return `sms:${cleanPhone}?body=${encodeURIComponent(message)}`;
}

export function buildUpiPaymentUrl(params: {
  upiId: string;
  payeeName: string;
  amount: number;
  note: string;
}): string {
  const q = new URLSearchParams({
    pa: params.upiId.trim(),
    pn: params.payeeName.trim().slice(0, 50),
    am: params.amount.toFixed(2),
    cu: 'INR',
    tn: params.note.trim().slice(0, 60),
  });
  return `upi://pay?${q.toString()}`;
}

function escapeIcsText(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

const ICS_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;

export function generateIcsCalendarContent(events: GroupEvent[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Group Planner//Shared To Do Reminders//EN',
    'CALSCALE:GREGORIAN',
  ];

  for (const evt of events) {
    const dateCompact = evt.startDate.replace(/-/g, '');
    const timeCompact = evt.reminderTime.replace(':', '') + '00';
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${evt.id}@groupplanner.app`);
    lines.push(`DTSTART:${dateCompact}T${timeCompact}`);
    lines.push(`SUMMARY:${escapeIcsText(evt.title)}`);
    lines.push(
      `DESCRIPTION:${escapeIcsText(
        `${CATEGORY_LABELS[evt.category]}${evt.description ? ' - ' + evt.description : ''}`
      )}`
    );
    if (evt.scheduleType === 'daily') {
      lines.push('RRULE:FREQ=DAILY');
    } else if (evt.scheduleType === 'monthly') {
      lines.push('RRULE:FREQ=MONTHLY;BYMONTHDAY='+evt.startDate.slice(8));
    } else if (evt.scheduleType === 'yearly') {
      lines.push('RRULE:FREQ=YEARLY');
    } else if (evt.scheduleType === 'weekly' && evt.repeatDays.length > 0) {
      const days = evt.repeatDays.map((d) => ICS_DAYS[d]).filter(Boolean).join(',');
      if (days) lines.push(`RRULE:FREQ=WEEKLY;BYDAY=${days}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvCell(val: string | number | boolean): string {
  const str = String(val ?? '');
  return `"${str.replace(/"/g, '""')}"`;
}

export function generateEventReportCsv(
  event: GroupEvent,
  tasks: EventTask[],
  expenses: EventExpense[],
  logs: EventLog[]
): string {
  const rows: string[] = [];
  rows.push(['Section', 'Title / Item', 'Details / Assignee / Payer', 'Amount / Status', 'Date / Time'].map(csvCell).join(','));
  rows.push(
    [
      'Reminder',
      event.title,
      `${CATEGORY_LABELS[event.category]} · ${event.description}`,
      event.status,
      `${event.startDate} ${formatTime12h(event.reminderTime)}`,
    ]
      .map(csvCell)
      .join(',')
  );
  if (event.policyNumber || event.premiumAmount || event.medicineDosage) {
    rows.push(
      [
        'Domain Info',
        event.policyNumber ? `Policy #${event.policyNumber}` : event.medicineDosage || 'Details',
        event.clientContact || '',
        event.premiumAmount || '',
        event.scheduleType,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  for (const t of tasks) {
    rows.push(
      ['Task', t.title, t.assigneeName, t.completed ? 'Completed' : 'Pending', t.dueTime || '']
        .map(csvCell)
        .join(',')
    );
  }
  for (const exp of expenses) {
    rows.push(
      [
        'Expense',
        exp.title,
        `Paid by ${exp.paidByName} (Split ${exp.splitAmongUids.length} ways)`,
        `${CURRENCY_SYMBOLS[exp.currency]}${exp.amount.toFixed(2)}`,
        `${exp.settledUids.length}/${exp.splitAmongUids.length} settled`,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  for (const l of logs) {
    rows.push(['Activity Log', l.kind, l.note || '-', l.actorName, l.loggedDate].map(csvCell).join(','));
  }
  return rows.join('\r\n');
}
