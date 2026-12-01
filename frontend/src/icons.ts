const icons = {
  spool: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v2m9 7h-2m-7 9v-2m-9-7h2"/>',
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  inventory: '<path d="M3 7h18v13H3zM2 4h20v3H2zm7 7h6"/>',
  ace: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16m8-16v16m-4-12v8"/>',
  analytics: '<path d="M3 3v18h18M8 16v-4m5 4V8m5 8V5"/>',
  catalogue: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="18" r="2" fill="currentColor"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  logout: '<path d="M10 17l5-5-5-5m5 5H3m10-9h7v18h-7"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  scan: '<path d="M8 3H3v5m13-5h5v5m0 8v5h-5m-8 0H3v-5m4-8v8m4-8v8m3-8v8m3-8v8"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5m-4-3a7 7 0 0 1 12-3l3 3m-16 6 3 3a7 7 0 0 0 12-3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/>',
  boxes: '<path d="m12 3 8 4v11l-8 4-8-4V7zM4 7l8 4 8-4m-8 4v11"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
} as const;

export function icon(name: keyof typeof icons) {
  return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>';
}
