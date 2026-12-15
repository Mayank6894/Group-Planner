import React from 'react';
import { CATEGORY_ACCENTS } from '../types';
import type { EventCategory } from '../types';

interface CategoryGraphicProps {
  category: EventCategory;
  size?: 'sm' | 'md' | 'lg';
}

export const CategoryGraphic: React.FC<CategoryGraphicProps> = ({ category, size = 'md' }) => {
  const accent = CATEGORY_ACCENTS[category];
  const boxClass =
    size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-12 h-12 rounded-2xl' : 'w-10 h-10 rounded-xl';
  const iconClass = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';

  return (
    <div
      className={`${boxClass} flex items-center justify-center shrink-0 border`}
      style={{ backgroundColor: accent.softBg, borderColor: accent.border, color: accent.text }}
      aria-hidden="true"
    >
      {category === 'medicine' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="6" y="7" width="12" height="14" rx="2.5" />
          <path d="M8 7V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V7" />
          <path d="M12 11v6M9 14h6" strokeLinecap="round" />
        </svg>
      )}
      {category === 'insurance' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M12 3l7 3v5.5c0 4.6-3 8.2-7 9.5-4-1.3-7-4.9-7-9.5V6l7-3Z" />
          <path d="M9.5 12l1.8 1.8 3.5-3.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {category === 'trip' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="5" y="7" width="14" height="13" rx="2.5" />
          <path d="M9 7V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v2M5 12h14" />
        </svg>
      )}
      {category === 'school' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M3 9l9-4 9 4-9 4-9-4Z" strokeLinejoin="round" />
          <path d="M7 11.2V16c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-4.8" />
          <path d="M21 10v5" strokeLinecap="round" />
        </svg>
      )}
      {category === 'office' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="M9 7V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v2M3 12.5h18" />
        </svg>
      )}
      {category === 'family' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M4 11l8-6.5L20 11v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8Z" strokeLinejoin="round" />
          <circle cx="12" cy="13.5" r="2" />
          <path d="M9 19a3 3 0 0 1 6 0" strokeLinecap="round" />
        </svg>
      )}
      {category === 'daily' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4l2.8 1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {category === 'bills' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M6 3h12v18l-2.5-1.5L13 21l-2.5-1.5L8 21l-2-1.5V3Z" strokeLinejoin="round" />
          <path d="M9 8h6M9 12h6M9 16h3.5" strokeLinecap="round" />
        </svg>
      )}
      {category === 'shopping' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 1.9-1.5L21 8H6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="10" cy="20" r="1" />
          <circle cx="18" cy="20" r="1" />
        </svg>
      )}
      {category === 'birthday' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M4 13h16v7H4zM3 20h18M8 13V9m8 4V9M8 9c-1.2-1.2 1.2-1.8 0-3m8 3c-1.2-1.2 1.2-1.8 0-3" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12 13V7m0 0c-1.2-1.2 1.2-1.8 0-3" strokeLinecap="round" />
        </svg>
      )}
      {category === 'errands' && (
        <svg className={iconClass} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M5 10h14l-1.3 9H6.3L5 10Z" strokeLinejoin="round" />
          <path d="M8.5 10l3.5-5 3.5 5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
};
