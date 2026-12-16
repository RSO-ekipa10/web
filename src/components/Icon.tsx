// 24x24 outline icons drawn with the text colour. Each is a list of path data.
const PATHS = {
  markets: ["M3 3v18h18", "M7 15l4-4 3 3 6-7"],
  portfolio: ["M21 12a9 9 0 1 1-9-9v9z", "M15 3.5A9 9 0 0 1 20.5 9H15z"],
  "market-data": ["M3 12h4l3-8 4 16 3-8h4"],
  wallet: ["M3 7a2 2 0 0 1 2-2h12v3", "M3 7v10a2 2 0 0 0 2 2h15V8H5a2 2 0 0 1-2-1z", "M16.5 13.5h.01"],
  members: ["M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M2.5 20a6.5 6.5 0 0 1 13 0", "M16 4.6a3.5 3.5 0 0 1 0 6.8", "M18.5 14.2A6.5 6.5 0 0 1 21.5 20"],
  invites: ["M3 6h18v12H3z", "M3 7l9 6 9-6"],
  audit: ["M9 6h11", "M9 12h11", "M9 18h11", "M4 6h.01", "M4 12h.01", "M4 18h.01"],
  tenants: ["M4 21V5l8-3v19", "M12 9h8v12", "M2 21h20", "M8 8h.01", "M8 12h.01", "M8 16h.01", "M16 13h.01", "M16 17h.01"],
  profile: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4 21a8 8 0 0 1 16 0"],
  join: ["M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4", "M10 17l5-5-5-5", "M15 12H3"],
  plus: ["M12 5v14", "M5 12h14"],
  menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  "sign-out": ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "M16 17l5-5-5-5", "M21 12H9"],
  back: ["M19 12H5", "M12 19l-7-7 7-7"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7v5l3 2"],
} as const;

export type IconName = keyof typeof PATHS;

/** Decorative: the text next to it says the same, so screen readers skip it. */
export function Icon({ name, className = "icon" }: { name: IconName; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** The logo: three rising bars, as in favicon.svg. The colours come from the stylesheet. */
export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect className="brand-mark-ground" width="32" height="32" rx="7" />
      <g className="brand-mark-bars">
        <rect x="7.5" y="17" width="4" height="8" rx="1" />
        <rect x="14" y="12" width="4" height="13" rx="1" />
        <rect x="20.5" y="7" width="4" height="18" rx="1" />
      </g>
    </svg>
  );
}
