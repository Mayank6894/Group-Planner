import React from 'react';
import type { EventCategory, ScheduleType } from '../types';
import { CategoryGraphic } from './CategoryGraphic';

export interface ReminderTemplate {
  id: string;
  label: string;
  subtitle: string;
  title: string;
  description: string;
  category: EventCategory;
  reminderTime: string;
  scheduleType: ScheduleType;
  repeatDays: number[];
  notifyBeforeMinutes: 0 | 5 | 15 | 30 | 60;
  medicineDosage?: string;
  policyNumber?: string;
  premiumAmount?: string;
  suggestedTasks: string[];
}

export const REMINDER_TEMPLATES: ReminderTemplate[] = [
  {
    id: 'tpl_medicine',
    label: 'Daily Medicine',
    subtitle: 'Fixed time + caregiver alert',
    title: 'Morning Medicine & Water',
    description: 'Take prescribed dose after breakfast and log Taken/Skipped so family stays informed.',
    category: 'medicine',
    reminderTime: '08:30',
    scheduleType: 'daily',
    repeatDays: [],
    notifyBeforeMinutes: 5,
    medicineDosage: '1 tablet after meal',
    suggestedTasks: ['Check tablet strip stock', 'Drink a full glass of water', 'Log dose taken'],
  },
  {
    id: 'tpl_insurance',
    label: 'Policy Renewal',
    subtitle: 'Client follow-up & premium',
    title: 'Client Policy Renewal Follow-up',
    description: 'Review renewal quote, verify KYC documents, and send WhatsApp/Gmail payment link.',
    category: 'insurance',
    reminderTime: '10:30',
    scheduleType: 'once',
    repeatDays: [],
    notifyBeforeMinutes: 60,
    policyNumber: 'POL-2026-001',
    premiumAmount: 'INR 12,500',
    suggestedTasks: ['Verify updated KYC & nominee', 'Share renewal quote with client', 'Confirm receipt upload'],
  },
  {
    id: 'tpl_trip',
    label: 'Travel & Trip',
    subtitle: 'Itinerary, packing & splits',
    title: 'Group Weekend Trip',
    description: 'Coordinate departure time, hotel check-in, packing checklist, and shared trip expenses.',
    category: 'trip',
    reminderTime: '07:00',
    scheduleType: 'once',
    repeatDays: [],
    notifyBeforeMinutes: 60,
    suggestedTasks: ['Confirm hotel & train/flight tickets', 'Pack chargers & ID cards', 'Split fuel & meal costs'],
  },
  {
    id: 'tpl_school',
    label: 'School & Class',
    subtitle: 'Homework, PTM & project',
    title: 'School Assignment & Diary Check',
    description: 'Daily homework review, uniform/bag check, and upcoming parent-teacher notes.',
    category: 'school',
    reminderTime: '17:30',
    scheduleType: 'weekly',
    repeatDays: [1, 2, 3, 4, 5],
    notifyBeforeMinutes: 15,
    suggestedTasks: ['Check signed school diary', 'Pack books for next day', 'Complete pending worksheet'],
  },
  {
    id: 'tpl_office',
    label: 'Office Standup',
    subtitle: 'Team sync & deliverables',
    title: 'Team Daily Task Sync',
    description: 'Share top 3 priorities, review client deliverables, and unblock assigned owners.',
    category: 'office',
    reminderTime: '10:00',
    scheduleType: 'weekly',
    repeatDays: [1, 2, 3, 4, 5],
    notifyBeforeMinutes: 15,
    suggestedTasks: ['Post daily status update', 'Review open client tickets', 'Confirm next deadline'],
  },
  {
    id: 'tpl_birthday',
    label: 'Birthday & Anniversary',
    subtitle: 'Annual date + shared preparation',
    title: 'Birthday or Anniversary',
    description: 'Plan the celebration, invite family and friends, and keep the date recurring every year.',
    category: 'birthday',
    reminderTime: '09:00',
    scheduleType: 'yearly',
    repeatDays: [],
    notifyBeforeMinutes: 60,
    suggestedTasks: ['Confirm the date and celebration plan', 'Arrange cake or a thoughtful gift', 'Invite family and friends'],
  },
  {
    id: 'tpl_shopping',
    label: 'Shared Shopping List',
    subtitle: 'Assign items and tick them off',
    title: 'Shared Shopping List',
    description: 'Create a shared shopping checklist, assign each item to a group member, and mark items as purchased.',
    category: 'shopping',
    reminderTime: '10:00',
    scheduleType: 'once',
    repeatDays: [],
    notifyBeforeMinutes: 15,
    suggestedTasks: ['Add items to buy', 'Assign who will pick up each item', 'Check off items after purchase'],
  },
  {
    id: 'tpl_family',
    label: 'Family Event',
    subtitle: 'Dinner, groceries & guests',
    title: 'Sunday Family Dinner',
    description: 'Coordinate dishes, grocery pickups, and shared arrival timings.',
    category: 'family',
    reminderTime: '19:00',
    scheduleType: 'once',
    repeatDays: [],
    notifyBeforeMinutes: 30,
    suggestedTasks: ['Confirm guest headcount', 'Pick up groceries & dessert', 'Share location pin'],
  },
];

interface QuickTemplatesProps {
  onSelectTemplate: (template: ReminderTemplate) => void;
  compact?: boolean;
}

export const QuickTemplates: React.FC<QuickTemplatesProps> = ({ onSelectTemplate, compact = false }) => {
  return (
    <div className={`grid gap-2.5 ${compact ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-6'}`}>
      {REMINDER_TEMPLATES.map((tpl) => (
        <button
          key={tpl.id}
          type="button"
          onClick={() => onSelectTemplate(tpl)}
          className="rounded-2xl bg-white border border-[#DDE5DF] p-3 text-left hover:border-[#2D6A5E] transition-colors flex items-center gap-2.5 cursor-pointer"
        >
          <CategoryGraphic category={tpl.category} size="sm" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#1A2421] truncate">{tpl.label}</p>
            <p className="text-[11px] text-[#6B7D76] truncate">{tpl.subtitle}</p>
          </div>
        </button>
      ))}
    </div>
  );
};
