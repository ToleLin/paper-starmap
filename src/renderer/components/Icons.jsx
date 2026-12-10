// Small stroke icons drawn for this app (20x20 grid, 1.6 stroke, round joins).
function Svg({ size = 18, children, ...rest }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {children}
    </svg>
  );
}

export const IconSearch = p => <Svg {...p}><circle cx="8.8" cy="8.8" r="5.3" /><path d="m13 13 4 4" /></Svg>;
export const IconClose = p => <Svg {...p}><path d="M5 5l10 10M15 5 5 15" /></Svg>;
export const IconHistory = p => <Svg {...p}><path d="M3.5 10a6.5 6.5 0 1 0 2-4.7" /><path d="M3 3.8v3h3" /><path d="M10 6.5V10l2.5 1.6" /></Svg>;
export const IconSettings = p => <Svg {...p}><path d="M4 5.5h6M14 5.5h2M4 10h2M10 10h6M4 14.500h8M16 14.500h0" /><circle cx="12" cy="5.5" r="1.8" /><circle cx="8" cy="10" r="1.8" /><circle cx="14" cy="14.500" r="1.8" /></Svg>;
export const IconInfo = p => <Svg {...p}><circle cx="10" cy="10" r="7" /><path d="M10 9.2v4.300" /><path d="M10 6.500h.01" /></Svg>;
export const IconHelp = p => <Svg {...p}><circle cx="10" cy="10" r="7" /><path d="M7.900 8.100a2.200 2.200 0 1 1 3.200 2c-.700.400-1.100.800-1.100 1.600" /><path d="M10 14.200h.01" /></Svg>;
export const IconSun = p => <Svg {...p}><circle cx="10" cy="10" r="3.200" /><path d="M10 2.500v1.800M10 15.700v1.800M2.500 10h1.800M15.700 10h1.800M4.700 4.700 6 6M14 14l1.300 1.300M15.300 4.700 14 6M6 14l-1.300 1.300" /></Svg>;
export const IconMoon = p => <Svg {...p}><path d="M16 11.600A6.600 6.600 0 0 1 8.400 4a6.600 6.600 0 1 0 7.600 7.600z" /></Svg>;
export const IconPlus = p => <Svg {...p}><path d="M10 4.500v11M4.500 10h11" /></Svg>;
export const IconMinus = p => <Svg {...p}><path d="M4.500 10h11" /></Svg>;
export const IconFit = p => <Svg {...p}><path d="M3.500 7V3.500H7M13 3.500h3.500V7M16.500 13v3.500H13M7 16.500H3.500V13" /><rect x="7" y="7" width="6" height="6" rx="1" /></Svg>;
export const IconLabel = p => <Svg {...p}><path d="M3.500 5h13M10 5v10.500M7.500 15.500h5" /></Svg>;
export const IconFilter = p => <Svg {...p}><path d="M3.500 4.500h13l-5 6.200v4.800l-3-1.500v-3.300z" /></Svg>;
export const IconDownload = p => <Svg {...p}><path d="M10 3.500v8.500M6.500 8.800 10 12.300l3.500-3.500M4 15.800h12" /></Svg>;
export const IconExternal = p => <Svg {...p}><path d="M11.500 4h4.500v4.500M16 4l-7 7M14 11.500v3.500a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3.500" /></Svg>;
export const IconChevronDown = p => <Svg {...p}><path d="m5.500 8 4.500 4.500L14.500 8" /></Svg>;
export const IconChevronRight = p => <Svg {...p}><path d="m8 5.500 4.500 4.500L8 14.500" /></Svg>;
export const IconCheck = p => <Svg {...p}><path d="m4.500 10.500 3.500 3.500 7.500-8" /></Svg>;
export const IconAlert = p => <Svg {...p}><path d="M10 3.200 17.200 16H2.800z" /><path d="M10 8.200v3.600" /><path d="M10 13.900h.01" /></Svg>;
export const IconList = p => <Svg {...p}><path d="M7 5.500h9.500M7 10h9.500M7 14.500h9.500" /><path d="M3.500 5.500h.01M3.500 10h.01M3.500 14.500h.01" /></Svg>;
export const IconTable = p => <Svg {...p}><rect x="3.500" y="4" width="13" height="12" rx="1.500" /><path d="M3.500 8h13M3.500 12h13M8.500 4v12" /></Svg>;
export const IconGraph = p => <Svg {...p}><circle cx="5.500" cy="6" r="2" /><circle cx="14.500" cy="5" r="1.600" /><circle cx="13" cy="14.500" r="2.300" /><path d="M7.400 6.500 13 5.300M6.600 7.700l4.800 5.300M14.200 6.600l-.700 5.600" /></Svg>;
export const IconTrash = p => <Svg {...p}><path d="M4.500 6h11M8 6V4.300h4V6M6 6l.700 10h6.600L14 6M8.700 8.800v4.600M11.300 8.800v4.600" /></Svg>;
export const IconFolder = p => <Svg {...p}><path d="M3 6a1.500 1.500 0 0 1 1.500-1.500h3l1.700 2H15.500A1.500 1.500 0 0 1 17 8v6.500a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 3 14.500z" /></Svg>;
export const IconCopy = p => <Svg {...p}><rect x="7" y="7" width="9" height="9.500" rx="1.500" /><path d="M13 7V5a1.500 1.500 0 0 0-1.500-1.500h-6A1.500 1.500 0 0 0 4 5v7a1.500 1.500 0 0 0 1.500 1.500H7" /></Svg>;
export const IconRefresh = p => <Svg {...p}><path d="M16 10a6 6 0 1 1-1.800-4.300" /><path d="M16.300 3.500v3.200h-3.200" /></Svg>;
export const IconMore = p => <Svg {...p}><path d="M5 10h.01M10 10h.01M15 10h.01" stroke-width="2.400" /></Svg>;
export const IconArrowLeft = p => <Svg {...p}><path d="M16 10H4.500M9 5.500 4.500 10 9 14.500" /></Svg>;
export const IconLock = p => <Svg {...p}><rect x="4.500" y="9" width="11" height="7.500" rx="1.500" /><path d="M7 9V6.800a3 3 0 0 1 6 0V9" /></Svg>;
export const IconUnlock = p => <Svg {...p}><rect x="4.500" y="9" width="11" height="7.500" rx="1.500" /><path d="M7 9V6.800a3 3 0 0 1 5.700-1.300" /></Svg>;
export const IconStar = p => <Svg {...p}><path d="M10 3c.800 3.700 2.700 5.600 6.400 6.400-3.700.800-5.600 2.700-6.400 6.400-.800-3.700-2.700-5.600-6.400-6.400C7.300 8.600 9.200 6.700 10 3z" /></Svg>;
export const IconPanelLeft = p => <Svg {...p}><rect x="3" y="4" width="14" height="12" rx="1.800" /><path d="M8 4v12" /></Svg>;

/** The app mark: a small constellation around a four-point star. */
export function Logo({ size = 26 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="14" fill="#12152a" />
      <g stroke="#8f97e8" stroke-width="1.600" stroke-linecap="round" opacity="0.750">
        <path d="M32 31 14.500 17.500M32 31 50 15.500M32 31 47 48.500M32 31 17.500 47M14.500 17.500 17.500 47M50 15.500 47 48.500" />
      </g>
      <circle cx="14.500" cy="17.500" r="4.600" fill="#9aa6fc" />
      <circle cx="50" cy="15.500" r="6.200" fill="#d1d8fe" />
      <circle cx="47" cy="48.500" r="5.200" fill="#6c74e7" />
      <circle cx="17.500" cy="47" r="3.600" fill="#b5bffe" />
      <path d="M32 19.500c1.500 6.600 4.900 10 11.500 11.500C36.900 32.500 33.500 35.900 32 42.500 30.500 35.900 27.100 32.500 20.500 31 27.100 29.500 30.500 26.100 32 19.500z" fill="#f2c14e" />
    </svg>
  );
}
