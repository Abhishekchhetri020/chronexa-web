// [vite-esm] module — shared inline SVG icon set (16px, 1.75 stroke, round
// caps) used by the editor surface so no UI text falls back to emoji.
// Usage: window.ChrxIcons.svg("teacher", 16) → "<svg …>" string.
(function (global) {
  "use strict";
  const P = {
    save:     '<path d="M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8"/>',
    class:    '<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-5h6v5"/><path d="M9 11h.01M15 11h.01M12 11h.01"/>',
    teacher:  '<circle cx="12" cy="8" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    room:     '<path d="M4 21V5a2 2 0 0 1 2-2h9v18"/><path d="M15 21h5V9h-5"/><path d="M11 12h.01"/>',
    subject:  '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    calendar: '<rect x="3" y="4.5" width="18" height="16" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
    clock:    '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    grid:     '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
    table:    '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M9 10v10"/>',
    rows:     '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9.5h18M3 14.5h18"/>',
    palette:  '<path d="M12 3a9 9 0 1 0 0 18c1.2 0 2-.9 2-2 0-.6-.3-1-.6-1.4-.3-.4-.4-.8-.4-1.1 0-1 .9-1.5 2-1.5h1.5A4.5 4.5 0 0 0 21 10.5C21 6.4 17 3 12 3z"/><circle cx="7.5" cy="11.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="10.5" cy="7.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="15" cy="7.5" r="1.1" fill="currentColor" stroke="none"/>',
    layers:   '<path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 13 9 5 9-5"/>',
    moon:     '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
    sun:      '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
    plus:     '<path d="M12 5v14M5 12h14"/>',
    minus:    '<path d="M5 12h14"/>',
    maximize: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
    minimize: '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>',
    check:    '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x:        '<path d="M6 6l12 12M18 6 6 18"/>',
    menu:     '<path d="M4 6h16M4 12h16M4 18h16"/>',
    search:   '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    expand:   '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>',
    chevL:    '<path d="m14.5 6-6 6 6 6"/>',
    chevR:    '<path d="m9.5 6 6 6-6 6"/>',
    chevD:    '<path d="m6 9.5 6 6 6-6"/>',
    tray:     '<path d="M3 13v4a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-4"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/><path d="M12 3v8m0 0-3-3m3 3 3-3"/>',
    hand:     '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-6a1.5 1.5 0 0 1 3 0v6m0-5a1.5 1.5 0 0 1 3 0V13m0-2a1.5 1.5 0 0 1 3 0v4a7 7 0 0 1-7 7h-1.5a6 6 0 0 1-5-2.7L4.7 15a1.6 1.6 0 0 1 2.6-1.8L8 14.5"/>',
    unlock:   '<rect x="5" y="10.5" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0"/>',
    lock:     '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    warn:     '<path d="M12 3.5 21 19H3L12 3.5z"/><path d="M12 9.5v4M12 16.5h.01"/>',
    info:     '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    sparkle:  '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    refresh:  '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/>',
    undo:     '<path d="M9 14l-5-5 5-5M4 9h10a5 5 0 0 1 0 10h-3"/>',
    redo:     '<path d="m15 14 5-5-5-5m5 5H10a5 5 0 0 0 0 10h3"/>',
    camera:   '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.5-2h5L16 6h1.5A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-8z"/><circle cx="12" cy="12.5" r="3.5"/>',
    export:   '<path d="M12 15V4m0 0 4 4m-4-4-4 4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    print:    '<path d="M7 8V4h10v4"/><rect x="3" y="8" width="18" height="9" rx="2"/><path d="M7 14h10v6H7z"/>',
    school:   '<path d="M3 21h18"/><path d="M4 21V10l8-6 8 6v11"/><path d="M10 21v-6h4v6"/>',
    users:    '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.5A5 5 0 0 1 21 19.5"/>',
    lesson:   '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5v-15z"/><path d="M4 18v2.5A2.5 2.5 0 0 0 6.5 23H19"/><path d="M9 8h6M9 11.5h6"/>',
    link:     '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
    flask:    '<path d="M9 3h6M10 3v6L4.5 18a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9V3"/><path d="M7.5 15h9"/>',
    play:     '<path d="M7 4.5v15l12-7.5-12-7.5z"/>',
    cloud:    '<path d="M7 18a4 4 0 0 1-.6-7.95A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 9.5H7z"/>',
    shield:   '<path d="M12 3 4.5 6v5.5c0 4.5 3 8.3 7.5 9.5 4.5-1.2 7.5-5 7.5-9.5V6L12 3z"/><path d="m9 12 2 2 4-4"/>',
    dot:      '<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/>',
    move:     '<path d="M12 3v18M3 12h18"/><path d="m8.5 7.5 3.5-3.5 3.5 3.5M8.5 16.5l3.5 3.5 3.5-3.5M7.5 8.5 4 12l3.5 3.5M16.5 8.5 20 12l-3.5 3.5"/>',
    bolt:     '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>',
    bulb:     '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.7.6 1 1.4 1 2.3h6c0-.9.3-1.7 1-2.3A7 7 0 0 0 12 2z"/>',
    chart:    '<path d="M3 20h18"/><rect x="5" y="11" width="3" height="9" rx="1"/><rect x="10.5" y="6" width="3" height="14" rx="1"/><rect x="16" y="13" width="3" height="7" rx="1"/>',
    trend:    '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    file:     '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    globe:    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    image:    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-6 6-2-2-5 5"/>',
    trash:    '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
    edit:     '<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="m14 7 3 3"/>',
    ban:      '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6 18.4 18.4"/>',
    target:   '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    merge:    '<rect x="4" y="6" width="9" height="12" rx="1.5"/><rect x="11" y="6" width="9" height="12" rx="1.5"/>',
    swap:     '<path d="M4 8h15l-4-4M20 16H5l4 4"/>',
    scissors: '<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8.1 8.4 20 18M8.1 15.6 20 6"/>',
    broom:    '<path d="M15 4l-6 6"/><path d="M5 14l5-5 5 5-6 6H4v-5z"/><path d="M6.5 16.5l1 1M9 14l1.5 1.5"/>',
    arrowL:   '<path d="M19 12H5m6-6-6 6 6 6"/>',
    arrowR:   '<path d="M5 12h14m-6-6 6 6-6 6"/>',
    arrowU:   '<path d="M12 19V5m-6 6 6-6 6 6"/>',
    arrowD:   '<path d="M12 5v14m-6-6 6 6 6-6"/>',
  };
  function svg(name, size, extra) {
    const body = P[name];
    if (!body) return "";
    const s = size || 16;
    return `<svg class="chrx-ic chrx-ic--${name}${extra ? " " + extra : ""}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  }
  function node(name, size, extra) {
    const wrap = document.createElement("span");
    wrap.className = "chrx-ic-wrap";
    wrap.innerHTML = svg(name, size, extra);
    return wrap.firstChild;
  }
  // At ribbon sizes a filled second layer distinguishes related tools.
  // Small menu icons keep their simpler single-stroke silhouettes.
  const ribbon = {
    swap: ['M3 8H20L15.5 3.5 M21 16H4L8.5 20.5', 'M3 6.5H8V9.5H3Z M16 14.5H21V17.5H16Z'],
    chart: ['M2 21H22 M4 21V12H8V21 M10 21V4H14V21 M16 21V9H20V21', 'M10 12H14V21H10Z M4 17H8V21H4Z M16 15H20V21H16Z'],
    save: ['M3 3H17L21 7V21H3Z M7 3V9H15V3', 'M7 21V13H17V21Z'],
    info: ['M12 2A10 10 0 1 1 12 22A10 10 0 1 1 12 2Z M9.2 9A2.900 2.900 0 0 1 14.800 10Q14.800 12 12 13.5', 'M10.800 16H13.200V18.400H10.800Z'],
    home: ['M3 11L12 3L21 11 M5 9.5V21H19V9.5', 'M10 14H14V21H10Z'],
    school: ['M2 21H22 M4 21V9L12 4L20 9V21 M9 21V15H15V21 M12 4V1H17', 'M7 10h3v3H7z M14 10h3v3h-3z'],
    subject: ['M12 7Q8 3 2 5V19Q8 17 12 21Q16 17 22 19V5Q16 3 12 7V21', 'M15 5L19 4V14L17 12L15 14Z'],
    class: ['M3 4H21V15H3Z M12 15V20 M7 21L12 19L17 21 M6 8H11 M6 11H9', 'M14 7H19V12H14Z'],
    room: ['M3 21H21 M5 21V3H17V21 M14 12h.1', 'M6 4L12 6V18L6 20Z'],
    teacher: ['M11 4H22V16H17 M14 8H19 M3 21V18Q3 14 8 14H12L17 11 M12 21V18L18 14', 'M11 9A3.5 3.5 0 1 1 4 9A3.5 3.5 0 1 1 11 9Z'],
    lesson: ['M3 5H21V21H3Z M8 3V7 M16 3V7 M3 10H21 M6 17H10 M15 13H18', 'M5 12H12V15H5Z M13 16H19V19H13Z'],
    users: ['M2 20Q2 15 8 15T14 20 M16 14Q22 14 22 19 M11 9A3 3 0 1 1 5 9A3 3 0 1 1 11 9Z', 'M20 8A3.5 3.5 0 1 1 13 8A3.5 3.5 0 1 1 20 8Z'],
    link: ['M3 4H10V10H3Z M10 7H16Q18 7 18 9V14 M6 10V15Q6 17 8 17H14', 'M14 14H21V21H14Z'],
    flask: ['M8 3H16 M10 3V10L4 19Q3 21 6 21H18Q21 21 20 19L14 10V3','M7 18L10 13L14 14L17 18Z'],
    bolt: ['M3 6H8 M2 11H6 M3 16H5', 'M14 2L7 14H12L10 22L21 9H15L18 2Z'],
    cloud: ['M7 18H6A4.5 4.5 0 0 1 5 9A7 7 0 0 1 18.5 9A4.5 4.5 0 0 1 18 18H17','M7 14L12 9L17 14H14V21H10V14Z'],
    shield: ['M12 2L21 6V11Q21 18 12 22Q3 18 3 11V6Z','M6 12L8 10L11 13L16 8L18 10L11 17Z'],
    print: ['M6 8V3H18V8 M6 17H3V8H21V17H18 M17 11H18','M6 14H18V22H6Z'],
  };
  function commandSvg(name) {
    const layers = ribbon[name];
    if (!layers) return svg(name,30);
    return `<svg class="chrx-ic chrx-ic--${name}" width="30" height="30" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="${layers[0]}"/><path d="${layers[1]}" stroke="none" fill="var(--command-detail,currentColor)"/></svg>`;
  }
  global.ChrxIcons = { svg, commandSvg, node, has: n => !!P[n] };
})(window);

// [vite-esm] exports
export const ChrxIcons = window.ChrxIcons;
