import React from 'react';

export const NetworkGlobeEmblem: React.FC<{ className?: string }> = ({ className = 'w-20 h-20' }) => (
  <svg viewBox="0 0 120 120" className={className} fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="globeGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.55" />
        <stop offset="65%" stopColor="#0284c7" stopOpacity="0.2" />
        <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#22d3ee" />
        <stop offset="100%" stopColor="#3b82f6" />
      </linearGradient>
    </defs>
    <circle cx="60" cy="60" r="56" fill="url(#globeGlow)" />
    <g className="globe-orbit-animated">
      <ellipse cx="60" cy="64" rx="46" ry="18" transform="rotate(-18 60 64)" stroke="#22d3ee" strokeWidth="1.5" strokeOpacity="0.6" />
      <ellipse cx="60" cy="64" rx="44" ry="15" transform="rotate(14 60 64)" stroke="#60a5fa" strokeWidth="1.2" strokeOpacity="0.45" />
      <circle cx="20" cy="52" r="2.5" fill="#67e8f9" />
      <circle cx="101" cy="69" r="2.7" fill="#38bdf8" />
      <circle cx="88" cy="30" r="2.1" fill="#a5f3fc" />
    </g>
    <circle cx="60" cy="60" r="32" fill="#061c46" fillOpacity="0.88" stroke="url(#ringGrad)" strokeWidth="2.2" className="globe-core-animated" />
    <ellipse cx="60" cy="60" rx="16" ry="32" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.45" />
    <line x1="28" y1="60" x2="92" y2="60" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.4" />
    {/* Wi-Fi arcs */}
    <path d="M40 50C45.5 44.5 52.5 41.5 60 41.5C67.5 41.5 74.5 44.5 80 50" stroke="#67e8f9" strokeWidth="4.5" strokeLinecap="round" className="wifi-wave-animated" />
    <path d="M47 58C50.5 54.5 55 52.5 60 52.5C65 52.5 69.5 54.5 73 58" stroke="#38bdf8" strokeWidth="4.5" strokeLinecap="round" className="wifi-wave-animated" />
    <circle cx="60" cy="66" r="4.5" fill="#a5f3fc" />
  </svg>
);

export const CitySkylineVector: React.FC<{ className?: string }> = ({ className = 'w-full h-24' }) => (
  <svg viewBox="0 0 260 90" className={className} preserveAspectRatio="none" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="cityGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.82" />
        <stop offset="55%" stopColor="#2563eb" stopOpacity="0.45" />
        <stop offset="100%" stopColor="#030c22" stopOpacity="0.08" />
      </linearGradient>
      <linearGradient id="cityAccentPurple" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#c084fc" stopOpacity="0.85" />
        <stop offset="65%" stopColor="#6366f1" stopOpacity="0.4" />
        <stop offset="100%" stopColor="#030c22" stopOpacity="0.05" />
      </linearGradient>
    </defs>
    {/* Glow horizon */}
    <ellipse cx="130" cy="86" rx="125" ry="20" fill="#0ea5e9" fillOpacity="0.28" />
    {/* Buildings silhouette */}
    <path
      d="M0 90V64H14V48H24V60H32V34H44V62H52V42H66V26H74V16H78V26H86V56H96V38H110V52H118V22H134V58H144V30H156V46H168V19H180V54H190V36H204V60H214V42H228V56H240V46H252V66H260V90H0Z"
      fill="url(#cityGrad)"
    />
    {/* Accent neon towers */}
    <path d="M66 90V26H74V16H78V26H86V90H66Z" fill="url(#cityAccentPurple)" fillOpacity="0.55" />
    <path d="M168 90V19H180V90H168Z" fill="url(#cityAccentPurple)" fillOpacity="0.45" />
    {/* Glowing window dots */}
    <g fill="#7dd3fc" fillOpacity="0.85">
      <rect x="36" y="40" width="3" height="3" />
      <rect x="36" y="47" width="3" height="3" />
      <rect x="69" y="31" width="3" height="3" fill="#f0abfc" />
      <rect x="76" y="31" width="3" height="3" fill="#f0abfc" />
      <rect x="69" y="38" width="3" height="3" />
      <rect x="122" y="28" width="3" height="3" />
      <rect x="127" y="35" width="3" height="3" />
      <rect x="171" y="26" width="3" height="3" fill="#67e8f9" />
      <rect x="171" y="33" width="3" height="3" />
      <rect x="195" y="42" width="3" height="3" />
      <rect x="218" y="48" width="3" height="3" />
    </g>
    {/* Network arcs above skyline */}
    <path d="M20 62 Q78 20 130 48 T242 46" stroke="#38bdf8" strokeWidth="1.2" strokeOpacity="0.55" strokeDasharray="3 3" />
    <circle cx="75" cy="30" r="2.3" fill="#67e8f9" />
    <circle cx="175" cy="35" r="2.3" fill="#67e8f9" />
  </svg>
);

export const RouterIllustration: React.FC<{ className?: string }> = ({ className = 'w-28 h-24' }) => (
  <svg viewBox="0 0 140 110" className={className} fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="routerFloor" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.45" />
        <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="routerBody" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#1e3a8a" />
        <stop offset="100%" stopColor="#0f172a" />
      </linearGradient>
    </defs>
    <ellipse cx="70" cy="92" rx="58" ry="12" fill="url(#routerFloor)" />
    {/* Antennas */}
    <rect x="34" y="34" width="5" height="34" rx="2.5" transform="rotate(-12 34 34)" fill="#38bdf8" />
    <rect x="102" y="34" width="5" height="34" rx="2.5" transform="rotate(12 102 34)" fill="#38bdf8" />
    {/* Wi-Fi Signal */}
    <path d="M52 34C57 29 63 26.5 70 26.5C77 26.5 83 29 88 34" stroke="#22d3ee" strokeWidth="3.2" strokeLinecap="round" />
    <path d="M58 41C61.5 37.5 65.5 36 70 36C74.5 36 78.5 37.5 82 41" stroke="#38bdf8" strokeWidth="3.2" strokeLinecap="round" />
    <circle cx="70" cy="47" r="3" fill="#67e8f9" />
    {/* Router Base */}
    <path d="M24 72L42 58H98L116 72H24Z" fill="#1d4ed8" fillOpacity="0.6" stroke="#38bdf8" strokeWidth="1.2" />
    <rect x="24" y="72" width="92" height="16" rx="4" fill="url(#routerBody)" stroke="#38bdf8" strokeWidth="1.3" />
    {/* LEDs */}
    <circle cx="38" cy="80" r="2.8" fill="#34d399" />
    <circle cx="50" cy="80" r="2.2" fill="#38bdf8" />
    <circle cx="60" cy="80" r="2.2" fill="#38bdf8" />
    <circle cx="70" cy="80" r="2.2" fill="#60a5fa" />
    <rect x="86" y="78" width="18" height="4" rx="2" fill="#0ea5e9" fillOpacity="0.5" />
  </svg>
);

export const ShieldGlobeIllustration: React.FC<{ className?: string }> = ({ className = 'w-28 h-24' }) => (
  <svg viewBox="0 0 140 110" className={className} fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="shieldHalo" cx="50%" cy="55%" r="50%">
        <stop offset="0%" stopColor="#10b981" stopOpacity="0.4" />
        <stop offset="65%" stopColor="#0ea5e9" stopOpacity="0.18" />
        <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="shieldFill" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#34d399" />
        <stop offset="100%" stopColor="#059669" />
      </linearGradient>
    </defs>
    <circle cx="70" cy="56" r="50" fill="url(#shieldHalo)" />
    <circle cx="80" cy="58" r="28" fill="#082f49" fillOpacity="0.85" stroke="#38bdf8" strokeWidth="1.4" />
    <ellipse cx="80" cy="58" rx="14" ry="28" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.45" />
    <line x1="52" y1="58" x2="108" y2="58" stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.45" />
    <path
      d="M58 26L82 35V56C82 71 71 82 58 88C45 82 34 71 34 56V35L58 26Z"
      fill="url(#shieldFill)"
      stroke="#a7f3d0"
      strokeWidth="1.6"
    />
    <path d="M47 57L55 65L70 48" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// Custom Sidebar Icons matching the exact style and colors of the reference sidebar
export const SidebarIconHome: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M3.5 10.6L12 3.2L20.5 10.6V19.8C20.5 20.46 19.96 21 19.3 21H14.6V15.2H9.4V21H4.7C4.04 21 3.5 20.46 3.5 19.8V10.6Z"
      fill="#ffffff"
    />
  </svg>
);

export const SidebarIconLiveTower: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="8.5" r="2.1" fill="#38bdf8" />
    <path d="M8.5 19.5L12 10.5L15.5 19.5" stroke="#38bdf8" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M9.7 16.2H14.3" stroke="#67e8f9" strokeWidth="1.8" strokeLinecap="round" />
    <path d="M7.6 12.2C6.3 10.9 6.3 6.2 7.6 4.8" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" />
    <path d="M16.4 12.2C17.7 10.9 17.7 6.2 16.4 4.8" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" />
    <path d="M4.8 14.2C2.6 11.4 2.6 5.6 4.8 2.8" stroke="#0ea5e9" strokeWidth="1.7" strokeLinecap="round" />
    <path d="M19.2 14.2C21.4 11.4 21.4 5.6 19.2 2.8" stroke="#0ea5e9" strokeWidth="1.7" strokeLinecap="round" />
  </svg>
);

export const SidebarIconDatabase: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <ellipse cx="12" cy="6" rx="7.5" ry="2.8" fill="#67e8f9" />
    <path d="M4.5 7.5V11.2C4.5 12.75 7.86 14 12 14C16.14 14 19.5 12.75 19.5 11.2V7.5C17.7 8.7 15 9.3 12 9.3C9 9.3 6.3 8.7 4.5 7.5Z" fill="#22d3ee" />
    <path d="M4.5 12.8V16.8C4.5 18.35 7.86 19.6 12 19.6C16.14 19.6 19.5 18.35 19.5 16.8V12.8C17.7 14 15 14.6 12 14.6C9 14.6 6.3 14 4.5 12.8Z" fill="#0ea5e9" />
  </svg>
);

export const SidebarIconBroom: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path d="M19.8 3.6L12.6 10.8" stroke="#93c5fd" strokeWidth="2.5" strokeLinecap="round" />
    <path d="M10.4 9.8L14.2 13.6L12.5 15.3L8.7 11.5L10.4 9.8Z" fill="#38bdf8" />
    <path d="M8.8 11.6L13.5 16.3L7.6 20.5L5.8 18.7L6.7 17.2L4.9 17.8L3.4 16.3L8.8 11.6Z" fill="#facc15" />
  </svg>
);

export const SidebarIconBars: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <rect x="4" y="13.5" width="4" height="6.5" rx="1.2" fill="#7dd3fc" />
    <rect x="10" y="9" width="4" height="11" rx="1.2" fill="#38bdf8" />
    <rect x="16" y="4.5" width="4" height="15.5" rx="1.2" fill="#0ea5e9" />
  </svg>
);

export const SidebarIconAnomalyTriangle: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M10.7 4.2C11.28 3.2 12.72 3.2 13.3 4.2L21.1 17.8C21.68 18.8 20.96 20 19.8 20H4.2C3.04 20 2.32 18.8 2.9 17.8L10.7 4.2Z"
      fill="#ef4444"
    />
    <rect x="11.15" y="8.8" width="1.7" height="5.4" rx="0.85" fill="#050b18" />
    <circle cx="12" cy="16.7" r="1.05" fill="#050b18" />
  </svg>
);

export const SidebarIconBrain: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M9.2 4.5C7.4 4.5 6 5.9 6 7.7C4.8 8.2 4 9.4 4 10.8C4 12 4.6 13.1 5.6 13.7C5.3 14.3 5.2 15 5.4 15.8C5.8 17.4 7.3 18.5 9 18.5H11V5.2C10.5 4.7 9.9 4.5 9.2 4.5Z"
      fill="#22d3ee"
    />
    <path
      d="M14.8 4.5C14.1 4.5 13.5 4.7 13 5.2V18.5H15C16.7 18.5 18.2 17.4 18.6 15.8C18.8 15 18.7 14.3 18.4 13.7C19.4 13.1 20 12 20 10.8C20 9.4 19.2 8.2 18 7.7C18 5.9 16.6 4.5 14.8 4.5Z"
      fill="#0ea5e9"
    />
    <path d="M8 9.2C8.8 9.2 9.4 9.8 9.4 10.6M7.6 13.5C8.5 13.5 9.3 14 9.6 14.8M16 9.2C15.2 9.2 14.6 9.8 14.6 10.6M16.4 13.5C15.5 13.5 14.7 14 14.4 14.8" stroke="#04153b" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

export const SidebarIconPieChart: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path d="M11.2 4.2C6.8 4.6 3.5 8.3 3.5 12.7C3.5 17.4 7.3 21.2 12 21.2C16.4 21.2 20.1 17.9 20.5 13.5H11.2V4.2Z" fill="#38bdf8" />
    <path d="M13.2 2.8V11.5H21.8C21.3 6.8 17.8 3.3 13.2 2.8Z" fill="#7dd3fc" />
  </svg>
);

export const SidebarIconLightbulb: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M12 3.2C8.35 3.2 5.4 6.15 5.4 9.8C5.4 12.1 6.55 14.1 8.35 15.3C8.85 15.65 9.2 16.2 9.25 16.85L9.35 17.8H14.65L14.75 16.85C14.8 16.2 15.15 15.65 15.65 15.3C17.45 14.1 18.6 12.1 18.6 9.8C18.6 6.15 15.65 3.2 12 3.2Z"
      fill="#facc15"
    />
    <rect x="9.3" y="18.6" width="5.4" height="1.6" rx="0.8" fill="#cbd5e1" />
    <rect x="10.2" y="20.7" width="3.6" height="1.4" rx="0.7" fill="#94a3b8" />
  </svg>
);

export const SidebarIconReport: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path d="M6 3.5H14.5L18.5 7.5V19.5C18.5 20.3 17.8 21 17 21H6C5.2 21 4.5 20.3 4.5 19.5V5C4.5 4.2 5.2 3.5 6 3.5Z" fill="#22d3ee" />
    <path d="M14.5 3.5V7.5H18.5L14.5 3.5Z" fill="#7dd3fc" />
    <rect x="7.5" y="10.5" width="8" height="1.7" rx="0.8" fill="#04153b" />
    <rect x="7.5" y="13.8" width="8" height="1.7" rx="0.8" fill="#04153b" />
    <rect x="7.5" y="17.1" width="5.2" height="1.7" rx="0.8" fill="#04153b" />
  </svg>
);

export const SidebarIconGear: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M10.4 2.8H13.6L14.1 5.1C14.7 5.3 15.3 5.6 15.8 6L18 5.1L19.6 7.8L17.8 9.4C17.9 10.1 17.9 10.9 17.8 11.6L19.6 13.2L18 15.9L15.8 15C15.3 15.4 14.7 15.7 14.1 15.9L13.6 18.2H10.4L9.9 15.9C9.3 15.7 8.7 15.4 8.2 15L6 15.9L4.4 13.2L6.2 11.6C6.1 10.9 6.1 10.1 6.2 9.4L4.4 7.8L6 5.1L8.2 6C8.7 5.6 9.3 5.3 9.9 5.1L10.4 2.8Z"
      transform="translate(0 1.5)"
      fill="#38bdf8"
    />
    <circle cx="12" cy="12" r="3.1" fill="#04153b" />
  </svg>
);

export const SidebarIconInfo: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="9" fill="#38bdf8" />
    <rect x="11" y="10.4" width="2" height="6.2" rx="1" fill="#04153b" />
    <circle cx="12" cy="7.5" r="1.2" fill="#04153b" />
  </svg>
);

