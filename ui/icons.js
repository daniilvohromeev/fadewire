"use strict";
const paths = {
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42",
  moon: "M20.8 13.4A9 9 0 0 1 10.6 3.2a9 9 0 1 0 10.2 10.2Z",
  gear: "M10 2h4l.6 2.8 1.8 1 2.7-.85 2 3.5-2.05 2v3l2.05 2-2 3.5-2.7-.85-1.8 1-.6 2.9h-4l-.6-2.9-1.8-1-2.7.85-2-3.5 2.05-2v-3l-2.05-2 2-3.5 2.7.85 1.8-1zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0",
  dots: "M4 12h.2M12 12h.2M20 12h.2",
  speaker:
    "M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2 M12 10a4 4 0 1 1 0 8a4 4 0 1 1 0-8 M11.8 6h.4",
  audio:
    "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2 M16 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6 M6 12h.2M9 12h.2",
  check: "M4 12l5 5L20 6",
  split: "M3 12h4c5 0 4-7 9-7h5m-4-4 4 4-4 4M7 12c5 0 4 7 9 7h5m-4-4 4 4-4 4",
  plus: "M12 5v14M5 12h14",
  pads: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  grip: "M8 5h.3M8 12h.3M8 19h.3M15 5h.3M15 12h.3M15 19h.3",
  play: "M7 4l12 8-12 8z",
  down: "M6 9l6 6 6-6",
  link: "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  tray: "M3 15v5h18v-5M12 3v12m-5-5 5 5 5-5",
  mixer:
    "M5 3v6m0 4v8M12 3v11m0 4v3M19 3v3m0 4v11M2 9h6v4H2zM9 14h6v4H9zM16 6h6v4h-6z",
  route:
    "M3 4h6v6H3zM15 14h6v6h-6zM9 7h7q2 0 2 2v5M6 14v4q0 1 1 1h4m-2-2 2 2-2 2",
  apps: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  keys: "M2 5h20v14H2zM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15h8",
  game: "M8 6h8c3 0 4 2 5 7l.5 3c.4 3-2.2 4-4.1 2L15 15H9l-2.4 3C4.7 20 2 19 2.5 16l.5-3c1-5 2-7 5-7ZM6 10.5h4M8 8.5v4m7-1h.1m2.4-2h.1",
  chat: "M4 17a9 8 0 1 1 4 2l-5 2zM8 12h.1m3.9 0h.1m3.9 0h.1",
  media:
    "M9 17V6l12-3v11M9 9l12-3M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0ZM21 14a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Z",
  aux: "M3 10v4m4-8v12m5-15v18m5-13v8m4-6v4",
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8",
  master: "M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  mute: "M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6",
  headphones:
    "M3 14v-2a9 9 0 0 1 18 0v2M3 13h5v8H6q-3 0-3-3zM21 13h-5v8h2q3 0 3-3z",
  stream:
    "M8 7a7 7 0 0 0 0 10m8-10a7 7 0 0 1 0 10M5 4a11 11 0 0 0 0 16M19 4a11 11 0 0 1 0 16M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  power: "M12 2v9M6 5a9 9 0 1 0 12 0",
  reset: "M4 9a8.5 8.5 0 1 1 0 7M4 4v5h5",
  edit: "M4 5h6M4 11h4m-4 6h2m5-3 8-8 3 3-8 8-5 2z",
  close: "m6 6 12 12M6 18 18 6",
};
const icon = (key, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
