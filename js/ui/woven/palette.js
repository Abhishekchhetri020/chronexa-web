/* Woven subject family palette, icons and loom logo.
 * Exact colours from design/woven/woven.html. A subject colour explicitly set
 * by the user always wins over the family default. */

export const WOVEN_FAMILIES = {
  en: { c: "#c3122f", l: "#f9d5df", t: "#ffffff", dl: "#4a1b38" },
  hi: { c: "#c2410c", l: "#fbdcc8", t: "#ffffff", dl: "#4d271c" },
  ma: { c: "#f2a900", l: "#fcebbd", t: "#2a1c00", dl: "#463818" },
  sc: { c: "#12805c", l: "#c9e8dc", t: "#ffffff", dl: "#163b3b" },
  ss: { c: "#7a4b2a", l: "#e8d9cd", t: "#ffffff", dl: "#3a292d" },
  ev: { c: "#5a9e1b", l: "#dcedc6", t: "#0f2200", dl: "#253e25" },
  it: { c: "#5d7290", l: "#dde4ec", t: "#ffffff", dl: "#2f3946" },
  la: { c: "#7b2fbe", l: "#e5d4f5", t: "#ffffff", dl: "#36215c" },
  gk: { c: "#a8566b", l: "#f5dfe5", t: "#ffffff", dl: "#4a2a34" },
  ar: { c: "#c2188f", l: "#f7d0ea", t: "#ffffff", dl: "#451b4b" },
  li: { c: "#77706a", l: "#e9e5e0", t: "#ffffff", dl: "#3b3734" },
};

const HANDED_OUT = new Set((
  "007AFF34C759FF3B30FF9F0AFFCC00AF52DEFF2D555AC8FAA2845E8E8E9330B0C7FF648264D2FFBF5AF2FFD60A" +
  "AC8E6832D74BFF453A0A84FF5E5CE6EB4D3D1AAD1910AEFFF76260576B95E95B548B572A7B68EE20B2AAFF7F50"
).match(/.{6}/g));

function isHandedOutColor(value) {
  const hex = String(value || "").replace("#", "").toUpperCase();
  return !/^[0-9A-F]{6}$/.test(hex) || HANDED_OUT.has(hex) ||
    (/^(3C|64|8C|B4|DD){3}$/.test(hex) && hex.includes("DD") && hex.includes("3C"));
}

function relativeLuminance(hex) {
  const clean = String(hex || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return 0.5;
  const [r, g, b] = [0, 2, 4].map(i => {
    const v = parseInt(clean.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastInk(hex) {
  return relativeLuminance(hex) > 0.36 ? "#2a1a1f" : "#ffffff";
}

export function familyKeyForName(name) {
  const n = String(name || "");
  if (/english|literacy|phonics|rhymes|conversation|\beng\b/i.test(n)) return "en";
  if (/hindi/i.test(n)) return "hi";
  if (/math|numeracy|algebra|geometry|statistic/i.test(n)) return "ma";
  if (/science|\bsci\b|physics|chem|bio/i.test(n) && !/political/i.test(n)) return "sc";
  if (/s\.?s\.?t|social|hist|polit|geog|econ|civic|commerce|business|account/i.test(n)) return "ss";
  if (/e\.?v\.?s|environment/i.test(n)) return "ev";
  if (/information|comput|coding|robot|\bi\.?c?\.?t\b/i.test(n)) return "it";
  if (/urdu|sanskrit|\bsans\b|french|german|spanish|bengali|punjabi|marathi|tamil|telugu|kannada|gujarati|arabic/i.test(n)) return "la";
  if (/general|financial|\bg\.?k\b|fin\s*l/i.test(n)) return "gk";
  if (/sport|dance|music|\bart\b|craft|p\.?e\b|physical ed|yoga|games/i.test(n)) return "ar";
  return "li";
}

/** Resolve Woven family & colours for a subject. User-chosen colours win. */
export function subjectFamily(subject) {
  if (!subject) return { key: "li", ...WOVEN_FAMILIES.li, custom: false };
  if (subject.color && !isHandedOutColor(subject.color)) {
    const hex = subject.color.startsWith("#") ? subject.color : "#" + subject.color;
    return {
      key: "custom",
      c: hex,
      l: `color-mix(in srgb, ${hex} 24%, #ffffff)`,
      dl: `color-mix(in srgb, ${hex} 34%, #261920)`,
      t: contrastInk(hex),
      custom: true,
    };
  }
  const key = familyKeyForName(`${subject.name || ""} ${subject.abbr || ""}`);
  return { key, ...WOVEN_FAMILIES[key], custom: false };
}

/** Dominant subject family for a teacher, based on their lessons/cards. */
export function teacherDominantFamily(school, teacherId) {
  const counts = new Map();
  const byId = school?._idx?.subjectById || Object.fromEntries((school?.subjects || []).map(s => [s.id, s]));
  const lessons = (school?.lessons || []).filter(l => (l.teacherIds || []).includes(teacherId));
  for (const l of lessons) {
    const subj = byId[l.subjectId];
    if (!subj) continue;
    const f = subjectFamily(subj);
    const weight = Math.max(1, Number(l.periodsPerWeek) || 1);
    const id = f.custom ? `custom:${f.c}` : f.key;
    const prev = counts.get(id) || { f, weight: 0 };
    prev.weight += weight;
    counts.set(id, prev);
  }
  let best = null;
  for (const entry of counts.values()) {
    if (!best || entry.weight > best.weight) best = entry;
  }
  return best ? best.f : { key: "li", ...WOVEN_FAMILIES.li, custom: false };
}

/** Two-letter initials stripping Indian/English honorific prefixes. */
export function teacherInitials(name) {
  const clean = String(name || "").trim().replace(/^(Ms|Mr|Mrs|Md|Dr|Prof|Miss)\.?\s+/i, "");
  const word = clean.split(/[\s(]/)[0] || clean;
  return word.slice(0, 2) || "T";
}

/** Woven inline SVG icons (exact paths from design/woven/common.js, no emoji). */
export const WOVEN_ICON_PATHS = {
  week: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11M15 9v11"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c.5-4 3-6 6-6s5.5 2 6 6M16 5a3.5 3.5 0 010 6.5M18 14.5c1.8 1 2.8 3 3 5.5"/>',
  rules: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
  print: '<path d="M7 9V3h10v6M7 18H4V9h16v9h-3"/><path d="M7 14h10v7H7z"/>',
  find: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
  alert: '<path d="M12 4l9 16H3zM12 10v4M12 17.2v.1"/>',
  go: '<path d="M7 4l13 8-13 8z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  moon: '<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  thread: '<path d="M4 6h16M4 18h16M7 6v12M17 6v12M7 10l10-2M7 14l10-2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};

const WOVEN_SHORT_SUBJECT = {
  "ENGLISH": "Eng",
  "INFORMATION TECHNOLOGY": "IT",
  "MATHS LAB PERIOD": "M Lab",
  "MATHS LAB PD": "M Lab",
  "MATHS LAB": "M Lab",
  "SCI LAB PERIOD": "S Lab",
  "SCI LAB PD": "S Lab",
  "SCI LAB": "S Lab",
  "SCIENCE LAB": "S Lab",
  "SCIENCE LAB PD": "S Lab",
  "GENERAL KNOWLEDGE": "GK",
  "SPORTS MEET PRACTICE": "Sports",
  "FOUNDATION ENGLISH": "F Eng",
  "FN. ENGLISH": "F Eng",
  "FN ENGLISH": "F Eng",
  "FOUNDATION MATHS": "F Mat",
  "FN. MATHS": "F Mat",
  "FN MATHS": "F Mat",
  "FOUNDATION SCIENCE": "F Sci",
  "FN. SCIENCE": "F Sci",
  "FN SCIENCE": "F Sci",
  "FOUNDATION EVS": "F EVS",
  "FN. EVS": "F EVS",
  "FN EVS": "F EVS",
  "FN. E.V.S": "F EVS",
  "FOUNDATION SST": "F SST",
  "FN. SST": "F SST",
  "FN SST": "F SST",
  "FN. S.S.T": "F SST",
  "FOUNDATION HINDI": "F Hin",
  "FN. HINDI": "F Hin",
  "FN HINDI": "F Hin",
  "SANSKRIT": "Sans",
  "E.V.S": "EVS",
  "S.S.T": "SST",
  "FINANCIAL LITERACY": "Fin L",
};

export function wovenShortSubject(subject) {
  if (!subject) return "";
  const raw = String(subject.name || subject.abbr || "").trim();
  const key = raw.toUpperCase().replace(/\s+/g, " ");
  if (WOVEN_SHORT_SUBJECT[key]) return WOVEN_SHORT_SUBJECT[key];
  if (/leisure/i.test(raw)) return "Leis";
  if (/sports\s+meet/i.test(raw)) return "Sports";
  if (/^maths?$/i.test(raw)) return "Maths";
  if (/^hindi$/i.test(raw)) return "Hindi";
  if (/^science$/i.test(raw)) return "Sci";
  if (/^urdu$/i.test(raw)) return "Urdu";
  if (/^dance$/i.test(raw)) return "Dance";
  if (/^music$/i.test(raw)) return "Music";
  if (/^art$/i.test(raw)) return "Art";
  // Never slice a word mid-word (e.g. slice(0, 5)). Let card_labels.js handle
  // the subject's own short name and unique code ladder.
  return "";
}

export function wovenIcon(name, size = 20) {
  const d = WOVEN_ICON_PATHS[name] || "";
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

export const WOVEN_LOGO_SVG =
  `<svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><g stroke-width="6" fill="none" stroke-linecap="round"><path d="M12 5v30M28 5v30" stroke="#ff6a3d"/><path d="M5 12h30" stroke="#fff"/><path d="M5 28h30" stroke="#ff5c86"/><path d="M12 8v9M28 24v9" stroke="#ff6a3d"/></g></svg>`;
