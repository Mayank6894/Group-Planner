import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Repeat,
  Users,
} from 'lucide-react';
import { CATEGORY_ACCENTS, CATEGORY_LABELS } from '../types';
import type { GroupEvent } from '../types';
import { downloadTextFile, generateIcsCalendarContent } from '../utils/exports';
import { formatTime12h, getTodayDateString, isEventScheduledForDate } from '../utils/notifications';
import { CategoryGraphic } from './CategoryGraphic';

interface CalendarViewProps {
  events: GroupEvent[];
  onSelectEvent: (eventId: string) => void;
  onToggleTodayDone: (event: GroupEvent) => void;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const CAL_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const CalendarView: React.FC<CalendarViewProps> = ({
  events,
  onSelectEvent,
  onToggleTodayDone,
}) => {
  const todayStr = getTodayDateString();
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [cursorMonth, setCursorMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const year = cursorMonth.getFullYear();
  const month = cursorMonth.getMonth();

  const daysGrid = useMemo(() => {
    const firstDayIdx = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateStr: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < firstDayIdx; i += 1) {
      cells.push({ dateStr: null, dayNum: null });
    }
    for (let d = 1; d <= totalDays; d += 1) {
      const ds = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ dateStr: ds, dayNum: d });
    }
    return cells;
  }, [year, month]);

  const selectedDayEvents = useMemo(() => {
    return events
      .filter((evt) => isEventScheduledForDate(evt, selectedDate))
      .sort((a, b) => a.reminderTime.localeCompare(b.reminderTime));
  }, [events, selectedDate]);

  const handleExportAllIcs = () => {
    const ics = generateIcsCalendarContent(events);
    downloadTextFile('group-planner-calendar.ics', ics, 'text/calendar;charset=utf-8');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Month Calendar Grid */}
      <div className="lg:col-span-7 bg-white border border-[#DDE5DF] rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="text-lg font-semibold text-[#1A2421]">
              {MONTH_NAMES[month]} {year}
            </h2>
            <p className="text-xs text-[#6B7D76]">Shared group calendar synced across all participants</p>
          </div>
          <div className="flex items-center gap-1.5">
            {events.length > 0 && (
              <button
                type="button"
                onClick={handleExportAllIcs}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#CED9D2] text-xs font-medium text-[#3C4E48] hover:bg-[#EFF4F0] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#2D6A5E]" />
                <span>.ics</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setCursorMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                setSelectedDate(todayStr);
              }}
              className="px-3 py-1.5 rounded-lg border border-[#CED9D2] text-xs font-medium text-[#3C4E48] hover:bg-[#EFF4F0] cursor-pointer"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setCursorMonth(new Date(year, month - 1, 1))}
              aria-label="Previous month"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-[#CED9D2] text-[#3C4E48] hover:bg-[#EFF4F0] cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setCursorMonth(new Date(year, month + 1, 1))}
              aria-label="Next month"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-[#CED9D2] text-[#3C4E48] hover:bg-[#EFF4F0] cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-[#6B7D76] mb-2">
          {CAL_DAYS.map((d) => (
            <div key={d} className="py-1.5">
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {daysGrid.map((cell, idx) => {
            if (!cell.dateStr || !cell.dayNum) {
              return <div key={`empty-${idx}`} className="h-16 sm:h-20 rounded-xl bg-[#FAFBFA]" />;
            }
            const dayEvents = events.filter((evt) => isEventScheduledForDate(evt, cell.dateStr!));
            const isSelected = cell.dateStr === selectedDate;
            const isToday = cell.dateStr === todayStr;

            return (
              <button
                key={cell.dateStr}
                type="button"
                onClick={() => setSelectedDate(cell.dateStr!)}
                className={`h-16 sm:h-20 rounded-xl p-1.5 flex flex-col items-start justify-between text-left transition-colors cursor-pointer border ${
                  isSelected
                    ? 'bg-[#E8F1EC] border-[#2D6A5E]'
                    : isToday
                    ? 'bg-[#F6F8F6] border-[#A7C2B4]'
                    : 'bg-white border-[#EAEFEA] hover:bg-[#F6F8F6]'
                }`}
              >
                <div className="w-full flex items-center justify-between gap-1">
                  <span
                    className={`font-mono-nums text-xs font-semibold px-1.5 py-0.5 rounded-md ${
                      isToday ? 'bg-[#2D6A5E] text-white' : 'text-[#1A2421]'
                    }`}
                  >
                    {cell.dayNum}
                  </span>
                  {dayEvents.length > 0 && (
                    <div className="flex items-center gap-0.5">
                      {dayEvents.slice(0, 3).map((de) => (
                        <span
                          key={de.id}
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: CATEGORY_ACCENTS[de.category].dot }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {dayEvents.length > 0 && (
                  <div className="w-full space-y-0.5 overflow-hidden">
                    <p
                      className="text-[10px] leading-tight font-medium truncate"
                      style={{ color: CATEGORY_ACCENTS[dayEvents[0].category].text }}
                    >
                      {dayEvents[0].title}
                    </p>
                    {dayEvents.length > 1 && (
                      <p className="text-[10px] font-mono-nums text-[#6B7D76]">
                        +{dayEvents.length - 1} more
                      </p>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Agenda */}
      <div className="lg:col-span-5 bg-white border border-[#DDE5DF] rounded-2xl p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#EAEFEA]">
          <div className="flex items-center gap-2.5">
            <CalendarIcon className="w-4 h-4 text-[#2D6A5E]" />
            <div>
              <h3 className="text-base font-semibold text-[#1A2421] font-mono-nums">{selectedDate}</h3>
              <p className="text-xs text-[#6B7D76]">
                {selectedDate === todayStr ? 'Today’s schedule' : 'Day agenda'} · {selectedDayEvents.length} reminders
              </p>
            </div>
          </div>
        </div>

        {selectedDayEvents.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium text-[#3C4E48]">Nothing scheduled for this day</p>
            <p className="mt-1 text-xs text-[#6B7D76]">
              Pick another date or create a one-time or daily reminder from the top bar.
            </p>
          </div>
        ) : (
          <div className="mt-4 divide-y divide-[#EAEFEA]">
            {selectedDayEvents.map((evt) => {
              const isDoneToday = evt.lastCompletedDate === selectedDate || evt.status === 'completed';
              const accent = CATEGORY_ACCENTS[evt.category];
              return (
                <div key={evt.id} className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <CategoryGraphic category={evt.category} size="sm" />
                    <button
                      type="button"
                      onClick={() => onSelectEvent(evt.id)}
                      className="flex-1 min-w-0 text-left group cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B7D76]">
                        <span className="inline-flex items-center gap-1 font-mono-nums font-medium text-[#2D6A5E]">
                          <Clock className="w-3 h-3" />
                          {formatTime12h(evt.reminderTime)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span style={{ color: accent.text }} className="font-medium">
                          {CATEGORY_LABELS[evt.category]}
                        </span>
                        {evt.scheduleType !== 'once' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 capitalize">
                              <Repeat className="w-3 h-3" />
                              {evt.scheduleType}
                            </span>
                          </>
                        )}
                      </div>
                      <p
                        className={`mt-1 text-sm font-semibold group-hover:text-[#2D6A5E] transition-colors truncate ${
                          isDoneToday ? 'line-through text-[#8A9B94]' : 'text-[#1A2421]'
                        }`}
                      >
                        {evt.title}
                      </p>
                      <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-[#6B7D76]">
                        <Users className="w-3 h-3" />
                        <span className="font-mono-nums">{evt.participantIds.length}</span> synced
                      </p>
                    </button>
                  </div>

                  {selectedDate === todayStr && (
                    <button
                      type="button"
                      onClick={() => onToggleTodayDone(evt)}
                      title={isDoneToday ? 'Completed today' : 'Mark done for today'}
                      className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border transition-colors cursor-pointer shrink-0 ${
                        isDoneToday
                          ? 'bg-[#2D6A5E] border-[#2D6A5E] text-white'
                          : 'bg-white border-[#CED9D2] text-[#4F625B] hover:bg-[#EFF4F0]'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
