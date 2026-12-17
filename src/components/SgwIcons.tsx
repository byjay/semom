import React from 'react';

interface IconProps {
  className?: string;
}

export const SgwBrandMark: React.FC<IconProps> = ({ className = 'h-7 w-7' }) => (
  <svg
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="36" height="36" rx="9" fill="#0F172A" />
    <path
      d="M10 9.5C10 8.67 10.67 8 11.5 8H20.5L26 13.5V26.5C26 27.33 25.33 28 24.5 28H11.5C10.67 28 10 27.33 10 26.5V9.5Z"
      fill="#1D4ED8"
    />
    <path
      d="M20 8V13.5C20 14.05 20.45 14.5 21 14.5H26L20 8Z"
      fill="#93C5FD"
    />
    <rect x="13.5" y="17.5" width="9" height="1.8" rx="0.9" fill="#FFFFFF" />
    <rect x="13.5" y="21.2" width="6.5" height="1.8" rx="0.9" fill="#DBEAFE" />
  </svg>
);

export const AppIconRecord: React.FC<IconProps> = ({ className = 'h-6 w-6' }) => (
  <svg
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="10"
      y="4"
      width="8"
      height="13"
      rx="4"
      fill="currentColor"
      fillOpacity="0.18"
      stroke="currentColor"
      strokeWidth="1.9"
    />
    <path
      d="M6.5 13.5C6.5 17.64 9.86 21 14 21C18.14 21 21.5 17.64 21.5 13.5"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
    <path
      d="M14 21V24.5M10.5 24.5H17.5"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
    />
    <path
      d="M4 11.5V15.5M24 11.5V15.5"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeOpacity="0.55"
    />
  </svg>
);

export const AppIconUploadAudio: React.FC<IconProps> = ({
  className = 'h-6 w-6',
}) => (
  <svg
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M6 7.5C6 6.12 7.12 5 8.5 5H16.5L22 10.5V20.5C22 21.88 20.88 23 19.5 23H8.5C7.12 23 6 21.88 6 20.5V7.5Z"
      fill="#EFF6FF"
      stroke="#1D4ED8"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path
      d="M16 5V10.5H21.5"
      stroke="#1D4ED8"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path
      d="M14 19V12.5M14 12.5L11 15.5M14 12.5L17 15.5"
      stroke="#0F172A"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const AppIconAnalyze: React.FC<IconProps> = ({
  className = 'h-6 w-6',
}) => (
  <svg
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="4.5"
      y="5"
      width="19"
      height="18"
      rx="3.5"
      fill="currentColor"
      fillOpacity="0.16"
      stroke="currentColor"
      strokeWidth="1.8"
    />
    <path
      d="M8.5 10.5H19.5M8.5 14.5H15.5M8.5 18.5H13"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
    <circle cx="19" cy="17.5" r="2.6" fill="currentColor" />
  </svg>
);

export const AppIconCalendarSort: React.FC<IconProps> = ({
  className = 'h-6 w-6',
}) => (
  <svg
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="4.5"
      y="6.5"
      width="19"
      height="17"
      rx="3.5"
      fill="#ECFDF5"
      stroke="#047857"
      strokeWidth="1.8"
    />
    <path
      d="M4.5 11.5H23.5M9.5 4.5V8M18.5 4.5V8"
      stroke="#047857"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
    <path
      d="M9.5 16L12.5 19L18.5 14"
      stroke="#0F172A"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const AppIconBusinessCard: React.FC<IconProps> = ({
  className = 'h-5 w-5',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="2.5"
      y="5"
      width="19"
      height="14"
      rx="3"
      fill="#EFF6FF"
      stroke="#1D4ED8"
      strokeWidth="1.75"
    />
    <circle cx="8" cy="11" r="2" fill="#1D4ED8" />
    <path
      d="M5.5 15.5C6.1 14.3 7 13.8 8 13.8C9 13.8 9.9 14.3 10.5 15.5"
      stroke="#1D4ED8"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    <path
      d="M13 10H18.5M13 13.5H17.5"
      stroke="#0F172A"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
  </svg>
);

export const AppIconPdfDownload: React.FC<IconProps> = ({
  className = 'h-4 w-4',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M6 3.5C6 2.67 6.67 2 7.5 2H14.5L19 6.5V20.5C19 21.33 18.33 22 17.5 22H7.5C6.67 22 6 21.33 6 20.5V3.5Z"
      fill="currentColor"
      fillOpacity="0.16"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path
      d="M14 2V7H19"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path
      d="M12.5 11V17.5M12.5 17.5L9.75 14.75M12.5 17.5L15.25 14.75"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const AppIconMomEmblem: React.FC<IconProps> = ({
  className = 'h-8 w-8',
}) => (
  <svg
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="36" height="36" rx="8" fill="#0F172A" />
    <path
      d="M10 10H21L26 15V26H10V10Z"
      stroke="#FFFFFF"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path d="M20.5 10V15.5H26" stroke="#93C5FD" strokeWidth="1.8" />
    <path
      d="M13.5 19H22.5M13.5 22.5H19.5"
      stroke="#93C5FD"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);

export const SeastarWaveMark: React.FC<IconProps> = ({
  className = 'h-10 w-10',
}) => (
  <svg
    viewBox="0 0 48 44"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M27 36C14 33 7 24 8 11C10 21 17 28 31 32.5L27 36Z"
      fill="#9CC2E5"
    />
    <path
      d="M32 34C18 30 12 20 14 7C16 18 22 25.5 36 30.5L32 34Z"
      fill="#4D88C4"
    />
    <path
      d="M37 32C23.5 27.5 18 17.5 20.5 4C22.5 15.5 28 23 41 28.5L37 32Z"
      fill="#1A4D8C"
    />
  </svg>
);

export const AppIconCalendarSchedule: React.FC<IconProps> = ({
  className = 'h-5 w-5',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="3"
      y="4.5"
      width="18"
      height="16.5"
      rx="3"
      fill="#EFF6FF"
      stroke="#1D4ED8"
      strokeWidth="1.75"
    />
    <path
      d="M3 9.5H21M8 2.5V6M16 2.5V6"
      stroke="#1D4ED8"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
    <rect x="6.5" y="12.5" width="4" height="3" rx="0.8" fill="#1D4ED8" />
    <rect x="12.5" y="12.5" width="5" height="2" rx="0.8" fill="#0F172A" />
    <rect x="12.5" y="16" width="3.5" height="2" rx="0.8" fill="#047857" />
  </svg>
);

export const AppIconLauncherVoice: React.FC<IconProps> = ({
  className = 'h-12 w-12',
}) => (
  <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
    <rect width="56" height="56" rx="16" fill="#1D4ED8" />
    <rect x="23" y="12" width="10" height="18" rx="5" fill="#FFFFFF" />
    <path
      d="M17 25C17 31.08 21.92 36 28 36C34.08 36 39 31.08 39 25"
      stroke="#DBEAFE"
      strokeWidth="2.8"
      strokeLinecap="round"
    />
    <path
      d="M28 36V43M22 43H34"
      stroke="#DBEAFE"
      strokeWidth="2.8"
      strokeLinecap="round"
    />
    <path
      d="M12 22V28M44 22V28"
      stroke="#93C5FD"
      strokeWidth="2.5"
      strokeLinecap="round"
    />
  </svg>
);

export const AppIconLauncherSpeakers: React.FC<IconProps> = ({
  className = 'h-12 w-12',
}) => (
  <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
    <rect width="56" height="56" rx="16" fill="#0F172A" />
    <circle cx="22" cy="21" r="5.5" fill="#93C5FD" />
    <path
      d="M13 38C13 33.58 17.03 30 22 30C26.97 30 31 33.58 31 38"
      stroke="#FFFFFF"
      strokeWidth="2.6"
      strokeLinecap="round"
    />
    <circle cx="35.5" cy="23.5" r="4.5" fill="#34D399" />
    <path
      d="M32 38C32.5 34.4 35.4 31.8 39 31.8C41.8 31.8 44 33.2 44 36.2"
      stroke="#34D399"
      strokeWidth="2.4"
      strokeLinecap="round"
    />
  </svg>
);

export const AppIconLauncherMom: React.FC<IconProps> = ({
  className = 'h-12 w-12',
}) => (
  <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
    <rect width="56" height="56" rx="16" fill="#0F3A60" />
    <path
      d="M16 14C16 12.9 16.9 12 18 12H32L40 20V42C40 43.1 39.1 44 38 44H18C16.9 44 16 43.1 16 42V14Z"
      fill="#FFFFFF"
    />
    <path d="M31.5 12V20.5H40" fill="#BFDBFE" />
    <rect x="21" y="25" width="14" height="2.6" rx="1.3" fill="#0F172A" />
    <rect x="21" y="31" width="14" height="2.6" rx="1.3" fill="#1D4ED8" />
    <rect x="21" y="37" width="9" height="2.6" rx="1.3" fill="#64748B" />
  </svg>
);

export const AppIconLauncherCalendar: React.FC<IconProps> = ({
  className = 'h-12 w-12',
}) => (
  <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
    <rect width="56" height="56" rx="16" fill="#EFF6FF" stroke="#BFDBFE" strokeWidth="1.5" />
    <rect x="12" y="15" width="32" height="28" rx="5" fill="#FFFFFF" stroke="#1D4ED8" strokeWidth="2.4" />
    <path d="M12 23H44" stroke="#1D4ED8" strokeWidth="2.4" />
    <path d="M20 11V17M36 11V17" stroke="#1D4ED8" strokeWidth="2.6" strokeLinecap="round" />
    <rect x="17" y="28" width="7" height="5" rx="1.5" fill="#1D4ED8" />
    <rect x="27" y="28" width="12" height="3.2" rx="1.5" fill="#0F172A" />
    <rect x="27" y="34.5" width="8.5" height="3.2" rx="1.5" fill="#047857" />
  </svg>
);

export const AppIconLauncherTodo: React.FC<IconProps> = ({
  className = 'h-12 w-12',
}) => (
  <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
    <rect width="56" height="56" rx="16" fill="#047857" />
    <rect x="13" y="14" width="30" height="28" rx="5" fill="#FFFFFF" />
    <path
      d="M19 23.5L22 26.5L26.5 21.5"
      stroke="#047857"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <rect x="29.5" y="22.8" width="8.5" height="2.6" rx="1.3" fill="#0F172A" />
    <path
      d="M19 33L22 36L26.5 31"
      stroke="#1D4ED8"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <rect x="29.5" y="32.3" width="8.5" height="2.6" rx="1.3" fill="#475569" />
  </svg>
);

export const AppIconLauncherCardOcr: React.FC<IconProps> = ({
  className = 'h-12 w-12',
}) => (
  <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
    <rect width="56" height="56" rx="16" fill="#F1F5F9" stroke="#CBD5E1" strokeWidth="1.5" />
    <rect x="11" y="17" width="34" height="22" rx="4" fill="#FFFFFF" stroke="#0F172A" strokeWidth="2.2" />
    <circle cx="19.5" cy="26" r="3.2" fill="#1D4ED8" />
    <path
      d="M14.5 34C15.6 31.8 17.4 30.8 19.5 30.8C21.6 30.8 23.4 31.8 24.5 34"
      stroke="#1D4ED8"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
    <rect x="27.5" y="23.5" width="12" height="2.6" rx="1.3" fill="#0F172A" />
    <rect x="27.5" y="29.5" width="9" height="2.4" rx="1.2" fill="#64748B" />
  </svg>
);

export const AppIconLauncherArchive: React.FC<IconProps> = ({
  className = 'h-12 w-12',
}) => (
  <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
    <rect width="56" height="56" rx="16" fill="#334155" />
    <path
      d="M12 19C12 17.34 13.34 16 15 16H23L26.5 19.5H41C42.66 19.5 44 20.84 44 22.5V38C44 39.66 42.66 41 41 41H15C13.34 41 12 39.66 12 38V19Z"
      fill="#FFFFFF"
    />
    <rect x="19" y="27" width="18" height="2.6" rx="1.3" fill="#1D4ED8" />
    <rect x="19" y="32.5" width="12" height="2.6" rx="1.3" fill="#64748B" />
  </svg>
);

export const AppIconLauncherEmail: React.FC<IconProps> = ({
  className = 'h-12 w-12',
}) => (
  <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
    <rect width="56" height="56" rx="16" fill="#DBEAFE" stroke="#93C5FD" strokeWidth="1.5" />
    <rect x="12" y="17" width="32" height="22" rx="4" fill="#FFFFFF" stroke="#1D4ED8" strokeWidth="2.4" />
    <path
      d="M13.5 19.5L28 30.5L42.5 19.5"
      stroke="#1D4ED8"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

