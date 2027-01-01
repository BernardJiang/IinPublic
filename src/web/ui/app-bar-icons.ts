const shapes = {
  back: '<path d="m15 5-7 7 7 7"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  nextGroup: '<circle cx="8" cy="7" r="3"/><path d="M2 20v-2a4 4 0 0 1 4-4h4m5 3h7m-3-3 3 3-3 3"/>',
  returnGroup: '<path d="m9 5-5 5 5 5m-5-5h10a5 5 0 0 1 0 10h-2"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  pass: '<path d="m6 6 12 12M18 6 6 18"/>',
  like: '<path d="M20.8 8.6c0 4-8.8 10-8.8 10s-8.8-6-8.8-10a4.6 4.6 0 0 1 8.8-1.8 4.6 4.6 0 0 1 8.8 1.8Z"/>',
  pin: '<path d="m15 3 6 6-4 1-3 4v3l-2 2-7-7 2-2h3l4-3 1-4ZM9 16l-6 5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  broadcast: '<path d="m3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  tag: '<path d="M3 4h8l10 10-7 7L3 10zM7 8h.01"/>',
  auto: '<rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 4v3M8 12h.01M16 12h.01M9 16h6"/>',
  manual: '<path d="M8 13V5a1.5 1.5 0 0 1 3 0v6-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-2a6 6 0 0 1-5-2.7l-3-4.5a1.5 1.5 0 0 1 2.4-1.8l1.6 2Z"/>',
  delete: '<path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/>',
  talk: '<path d="M20 17H9l-5 4V5h16zM8 9h8m-8 4h6"/>',
  home: '<path d="m3 10 9-7 9 7M5 9v12h14V9m-9 12v-6h4v6"/>',
  newPlace: '<path d="M12 21S5 16 5 10a7 7 0 1 1 14 0c0 6-7 11-7 11zM12 7v6m-3-3h6"/>',
  statistics: '<path d="M4 4v16h16M8 16v-4m5 4V6m5 10V9"/>',
  reset: '<path d="M20 8a8 8 0 1 0 .7 7M20 3v5h-5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  location: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  inbox: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  photo: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1"/><path d="m3 16 4-4 4 4 4-5 6 6"/>',
  attachment: '<path d="m9 13 6-6a2 2 0 0 1 3 3l-8 8a4 4 0 0 1-6-6l9-9a6 6 0 0 1 8 8l-9 9"/>',
  share: '<path d="M12 15V3m-4 4 4-4 4 4M8 10H5v11h14V10h-3"/>',
  place: '<path d="M12 21S5 16 5 10a7 7 0 1 1 14 0c0 6-7 11-7 11Z"/><circle cx="12" cy="10" r="2"/>',
  block: '<circle cx="12" cy="12" r="8"/><path d="m6.3 6.3 11.4 11.4"/>',
  pending: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  done: '<path d="m5 12 4 4L19 6"/>',
} as const;

/** Decorative line icons for app controls. */
export function appBarIcon(name: keyof typeof shapes): string {
  return `<svg class="app-bar-btn-icon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${shapes[name]}</svg>`;
}
