import React from 'react';
import {
  Bell,
  Calendar,
  CheckSquare,
  Cloud,
  Image,
  Palette,
  Receipt,
  Share2,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';

interface GuideModalProps {
  onClose: () => void;
}

const USE_CASES = [
  { label: 'Family & Friends', detail: 'Gatherings, birthdays, chores & shared shopping' },
  { label: 'Office Teams', detail: 'Daily standups, client deliverables & task ownership' },
  { label: 'Travel & Trips', detail: 'Itineraries, bookings, packing lists & split bills' },
  { label: 'Daily Medicine', detail: 'Time-based dosage alerts, Taken/Skipped log & caregiver push' },
  { label: 'Insurance Agents', detail: 'Policy numbers, premium amounts, KYC notes & client follow-ups' },
  { label: 'Schools & Classes', detail: 'Assignments, PTA dates, fee reminders & voice notes' },
];

const GUIDE_STEPS = [
  {
    icon: Sparkles,
    title: '1. AI Voice-to-Reminder, Smart Plans & Read-Aloud',
    body: 'Speak or type naturally in English, Hindi, or Hinglish (e.g. "Kal subah 8 baje Papa ki medicine") to auto-fill reminders, generate starter checklists, or listen to your daily briefing read aloud.',
  },
  {
    icon: Calendar,
    title: '2. Quick Templates, Repeating Alerts & Medicine Logs',
    body: 'Start in 1 tap with Medicine, Insurance Policy, Trip, School, Office, or Family templates. Log Taken or Skipped doses—skipped medicine alerts can automatically notify family caregivers.',
  },
  {
    icon: Share2,
    title: '3. Invite Links, Google Contacts & WhatsApp Share',
    body: 'Pick friends or clients from Google Contacts, set Co-Host/Participant/Viewer permissions, and share invites or summaries via WhatsApp or auto-generated links.',
  },
  {
    icon: Receipt,
    title: '4. Split Expenses with 1-Tap UPI Links',
    body: 'Log shared bills in INR, USD, EUR, or GBP, attach a Payee UPI ID, and settle shares directly with UPI deep links alongside live net balance tracking.',
  },
  {
    icon: Cloud,
    title: '5. Google Calendar, Gmail, Drive & .ics/CSV Sync',
    body: 'Sync events 2-way with Google Calendar, send email alerts via Gmail, back up schedules to Google Drive, or export .ics, CSV (Excel), and printable PDF reports.',
  },
  {
    icon: Image,
    title: '6. Shared Media, Calming Themes & Offline Sync',
    body: 'Attach prescriptions, policy PDFs, photos, short videos, or voice notes, switch between Sage Mist, Warm Sand, and Evening Calm themes, and stay synced even offline.',
  },
];

export const GuideModal: React.FC<GuideModalProps> = ({ onClose }) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-3xl bg-white border border-[#DDE5DF] rounded-3xl p-6 sm:p-8 shadow-xl my-8 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#2D6A5E]">Quick Start Guide</p>
            <h2 className="mt-1 text-xl sm:text-2xl font-semibold text-[#1A2421]">
              Group Planner - Shared To Do Reminders
            </h2>
            <p className="mt-1 text-sm text-[#4F625B]">
              Calm daily coordination for families, friends, office teams, travelers, daily medicine care, insurance agents, and schools.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#4F625B] hover:bg-[#EFF4F0]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Who Uses Group Planner */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {USE_CASES.map((uc) => (
            <div key={uc.label} className="rounded-xl bg-[#EFF4F0] border border-[#DDE5DF] px-3.5 py-2.5">
              <p className="text-xs font-semibold text-[#1F4E45]">{uc.label}</p>
              <p className="text-[11px] text-[#4F625B] mt-0.5">{uc.detail}</p>
            </div>
          ))}
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {GUIDE_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.title}
                className="rounded-2xl bg-[#F6F8F6] border border-[#DDE5DF] p-4 space-y-2"
              >
                <div className="w-9 h-9 rounded-xl bg-[#E8F1EC] text-[#2D6A5E] flex items-center justify-center">
                  <Icon className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-[#1A2421]">{step.title}</h3>
                <p className="text-xs text-[#4F625B] leading-relaxed">{step.body}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-6 rounded-2xl bg-[#EFF4F0] border border-[#DDE5DF] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 text-[#2D6A5E]">
              <Palette className="w-4 h-4" />
              <CheckSquare className="w-4 h-4" />
              <Bell className="w-4 h-4" />
              <WifiOff className="w-4 h-4" />
            </div>
            <p className="text-xs text-[#3C4E48]">
              Switch themes anytime from the toolbar or install the app to your home screen for one-tap access.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#2D6A5E] text-xs font-medium text-white hover:bg-[#24574D] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
