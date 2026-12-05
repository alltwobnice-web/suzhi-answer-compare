// Stroke icon set generated from the approved mockup (design/v2/src/06-body.html): 24px grid,
// 1.6px stroke through the .i class. Regenerate rather than editing by hand.
const SYMBOLS: Record<string, string> = {
  "i-mark": "<rect width=\"24\" height=\"24\" rx=\"7\" style=\"fill:var(--btn)\"/><path d=\"M6.5 16.5 11.5 8.5\" style=\"fill:none;stroke:var(--btn-ink);stroke-width:1.8;stroke-linecap:round;opacity:.55\"/><path d=\"M11.5 8.5 17.5 14\" style=\"fill:none;stroke:var(--hl);stroke-width:2.2;stroke-linecap:round\"/><circle cx=\"6.5\" cy=\"16.5\" r=\"2.3\" style=\"fill:var(--btn-ink)\"/><circle cx=\"11.5\" cy=\"8.5\" r=\"2.3\" style=\"fill:var(--btn-ink)\"/><circle cx=\"17.5\" cy=\"14\" r=\"2.7\" style=\"fill:var(--hl)\"/>",
  "i-search": "<circle cx=\"11\" cy=\"11\" r=\"6.5\"/><path d=\"m20 20-4.2-4.2\"/>",
  "i-chev-down": "<path d=\"m6 9 6 6 6-6\"/>",
  "i-chev-right": "<path d=\"m9 6 6 6-6 6\"/>",
  "i-chev-left": "<path d=\"m15 6-6 6 6 6\"/>",
  "i-moon": "<path d=\"M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z\"/>",
  "i-sun": "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/>",
  "i-gear": "<path d=\"M4 7h9M17 7h3M4 17h3M11 17h9\"/><circle cx=\"15\" cy=\"7\" r=\"2.2\"/><circle cx=\"9\" cy=\"17\" r=\"2.2\"/>",
  "i-check": "<path d=\"m5 12.5 4.5 4.5L19 7.5\"/>",
  "i-x": "<path d=\"M6 6l12 12M18 6 6 18\"/>",
  "i-plus": "<path d=\"M12 5v14M5 12h14\"/>",
  "i-minus": "<path d=\"M5 12h14\"/>",
  "i-win-max": "<rect x=\"5.5\" y=\"5.5\" width=\"13\" height=\"13\" rx=\"1.5\"/>",
  "i-upload": "<path d=\"M12 15.5V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3\"/>",
  "i-download": "<path d=\"M12 4v11.5M7 10.5l5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3\"/>",
  "i-file": "<path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z\"/><path d=\"M14 3v5h5\"/>",
  "i-folder": "<path d=\"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/>",
  "i-image": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><circle cx=\"9\" cy=\"10\" r=\"1.8\"/><path d=\"m21 16-5-5-9 8\"/>",
  "i-graph": "<circle cx=\"6\" cy=\"7\" r=\"2.4\"/><circle cx=\"18\" cy=\"6\" r=\"2.4\"/><circle cx=\"12\" cy=\"18\" r=\"2.4\"/><path d=\"M8.3 6.7 15.6 6.2M7.2 9.1l3.6 6.8M16.9 8.2l-3.7 7.6\"/>",
  "i-ask": "<path d=\"M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-7l-5 3.5V17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z\"/><path d=\"M8.5 10h7M8.5 13h4\"/>",
  "i-eye": "<path d=\"M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
  "i-clock": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M12 7.5V12l3 2\"/>",
  "i-alert": "<path d=\"M10.3 4.2 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z\"/><path d=\"M12 9.5v4M12 17h.01\"/>",
  "i-info": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M12 11v5M12 8h.01\"/>",
  "i-slash": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M6.2 17.8 17.8 6.2\"/>",
  "i-broken": "<path d=\"M9 7H7a5 5 0 0 0 0 10h2M15 7h2a5 5 0 0 1 0 10h-2\"/><path d=\"M11 4l-1 3M13 20l1-3\"/>",
  "i-link": "<path d=\"M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5\"/>",
  "i-copy": "<rect x=\"8\" y=\"8\" width=\"12\" height=\"12\" rx=\"2\"/><path d=\"M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2\"/>",
  "i-shield": "<path d=\"M12 3 5 6v5.5c0 4.5 3 8 7 9.5 4-1.5 7-5 7-9.5V6z\"/><path d=\"m9 12 2.2 2.2L15.5 10\"/>",
  "i-refresh": "<path d=\"M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4\"/>",
  "i-send": "<path d=\"M12 19V5M6 11l6-6 6 6\"/>",
  "i-timeline": "<path d=\"M3 12h18\"/><path d=\"m7 8.5 3.5 3.5L7 15.5 3.5 12z\"/><path d=\"m17 8.5 3.5 3.5-3.5 3.5-3.5-3.5z\"/>",
  "i-fit": "<path d=\"M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4\"/>",
  "i-box": "<path d=\"m12 3 8 4.5v9L12 21l-8-4.5v-9z\"/><path d=\"m4 7.5 8 4.5 8-4.5M12 12v9\"/>",
  "i-building": "<path d=\"M5 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M15 9h3a1 1 0 0 1 1 1v11M3 21h18M8.5 8h3M8.5 12h3M8.5 16h3\"/>",
  "i-user": "<circle cx=\"12\" cy=\"8\" r=\"3.5\"/><path d=\"M5 20a7 7 0 0 1 14 0\"/>",
  "i-store": "<path d=\"M4.5 10.5V20h15v-9.5\"/><path d=\"M3 7.5 5 4h14l2 3.5V8a2.8 2.8 0 0 1-5.5 0 2.8 2.8 0 0 1-5.5 0A2.8 2.8 0 0 1 3 8z\"/><path d=\"M10 20v-5h4v5\"/>",
  "i-warehouse": "<path d=\"M3 21V9l9-5 9 5v12\"/><path d=\"M7 21v-8h10v8M7 17h10\"/>",
  "i-route": "<circle cx=\"6\" cy=\"18\" r=\"2.2\"/><circle cx=\"18\" cy=\"6\" r=\"2.2\"/><path d=\"M8.2 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.8\"/>",
  "i-tool": "<path d=\"M14.5 5.5a4 4 0 0 0-5.3 5.3L4 16v4h4l5.2-5.2a4 4 0 0 0 5.3-5.3l-2.4 2.4-2.8-.7-.7-2.8z\"/>",
  "i-pin": "<path d=\"M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z\"/><circle cx=\"12\" cy=\"10\" r=\"2.3\"/>",
  "i-event": "<rect x=\"4\" y=\"5\" width=\"16\" height=\"15\" rx=\"2\"/><path d=\"M4 10h16M9 3v4M15 3v4\"/>",
  "i-doc": "<path d=\"M6 3h9l4 4v14H6z\"/><path d=\"M9 11h7M9 15h7M9 7h3\"/>",
  "i-cmd": "<path d=\"M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z\"/>",
  "i-log": "<path d=\"M6 3h12v18H6z\"/><path d=\"M9 8h6M9 12h6M9 16h4\"/>",
  "i-return": "<path d=\"M9 14 4 9l5-5\"/><path d=\"M4 9h10.5a5.5 5.5 0 0 1 0 11H12\"/>",
  "i-arrow-right": "<path d=\"M5 12h14M13 6l6 6-6 6\"/>",
  "i-hash": "<path d=\"M5 9h14M5 15h14M10 4 8 20M16 4l-2 16\"/>",
  "i-palette": "<path d=\"M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 1.8-1 1.3-2.1-.6-1.2.2-2.4 1.5-2.4H17a3.5 3.5 0 0 0 3.5-3.5c0-5-3.8-9-8.5-9z\"/><circle cx=\"8\" cy=\"11\" r=\"1\"/><circle cx=\"11\" cy=\"7.5\" r=\"1\"/><circle cx=\"15.5\" cy=\"8.5\" r=\"1\"/>",
  "i-home": "<path d=\"M4 11 12 4l8 7v9H4z\"/><path d=\"M10 20v-5h4v5\"/>",
  "i-layers": "<path d=\"m12 3 9 5-9 5-9-5z\"/><path d=\"m3 13 9 5 9-5\"/>",
  "i-trash": "<path d=\"M4.5 7h15\"/><path d=\"M9.5 7V5.2a1.2 1.2 0 0 1 1.2-1.2h2.6a1.2 1.2 0 0 1 1.2 1.2V7\"/><path d=\"m6.5 7 .8 11.6A2 2 0 0 0 9.3 20.5h5.4a2 2 0 0 0 2-1.9L17.5 7\"/><path d=\"M10.3 11v5.5M13.7 11v5.5\"/>",
  "i-bookmark": "<path d=\"M7 3.8h10a1 1 0 0 1 1 1V20.2l-6-4.1-6 4.1V4.8a1 1 0 0 1 1-1z\"/>",
  "i-notebook": "<rect x=\"5\" y=\"3.5\" width=\"14\" height=\"17\" rx=\"2\"/><path d=\"M9 3.5v17M12.5 8.5h3.5M12.5 12h3.5\"/>",
  "i-gauge": "<path d=\"M4 17.5a8 8 0 1 1 16 0\"/><path d=\"m12 17.5 3.8-5.2\"/><path d=\"M7.2 11.3l1.1.9M12 7.5v1.4\"/>"
}

export function IconSprite() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <defs dangerouslySetInnerHTML={{ __html: Object.entries(SYMBOLS).map(([id, b]) => `<symbol id="${id}" viewBox="0 0 24 24">${b}</symbol>`).join('') }} />
    </svg>
  )
}

export function Icon({ id, className = 'i' }: { id: string; className?: string }) {
  return (
    <svg className={className} aria-hidden="true">
      <use href={`#${id}`} />
    </svg>
  )
}
