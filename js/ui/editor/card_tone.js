/* Calm card colours: one hue per subject family, so English looks the same in
 * every school and red is left free to mean a clash. A colour the school chose
 * itself always wins; the ones aSc and Chronexa hand out in turn do not count
 * as a choice. "School colours" in Customize shows the stored colours as they are. */
const FAMILIES = [
  [/HINDI/, 22, 75],
  [/URDU|SANSKRIT|\bSANS\b|FRENCH|GERMAN|SPANISH|BENGALI|PUNJABI|MARATHI|TAMIL|TELUGU|KANNADA|GUJARATI|ARABIC/, 265, 55],
  [/PHYSICAL ED|SPORT|GAMES|DANCE|MUSIC|CRAFT|\bART\b|LIBRARY|LEISURE|ACTIVITY|GENERAL KNOW|\bG\.?K\b|YOGA|CLUB|ASSEMBLY|\bP\.?[ET]\b|SLEEP|CIRCLE|DUTY/, 200, 8],
  [/INFORMATION|COMPUTER|CODING|ROBOT|\bI\.?C?\.?T\b|\bA\.?I\b|FINANCIAL|FIN LIT/, 214, 65],
  [/MATH|NUMERACY|ALGEBRA|GEOMETRY|STATISTIC/, 46, 80],
  [/\bS\.?S\.?T\b|SOCIAL|HISTORY|CIVICS|GEOGRAPHY|ECONOMIC|POLITICAL|COMMERCE|BUSINESS|ACCOUNT/, 182, 50],
  [/SCIENCE|\bSCI\b|PHYSICS|CHEMISTRY|BIOLOGY|E\.?V\.?S|ENVIRONMENT/, 140, 42],
  [/ENGLISH|\bENG\b|LITERA|GRAMMAR|PHONICS|RHYMES|CONVERSATION/, 325, 55],
];
const HANDED_OUT = new Set(("007AFF34C759FF3B30FF9F0AFFCC00AF52DEFF2D555AC8FAA2845E8E8E9330B0C7FF648264D2FFBF5AF2FFD60A" +
  "AC8E6832D74BFF453A0A84FF5E5CE6EB4D3D1AAD1910AEFFF76260576B95E95B548B572A7B68EE20B2AAFF7F50").match(/.{6}/g));

function hexTone(value) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(value || ""));
  if (!m) return null;
  const [r, g, b] = m.slice(1).map(v => parseInt(v, 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!d) return { h: 200, s: 8 };
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const s = d / (1 - Math.abs(max + min - 1));
  return { h: Math.round(h * 60), s: Math.round(Math.min(.75, s) * 100) };
}

/** aSc colours new entries from one wheel: every channel is one of six steps. */
function handedOut(value) {
  const hex = String(value || "").replace("#", "").toUpperCase();
  return !/^[0-9A-F]{6}$/.test(hex) || HANDED_OUT.has(hex) ||
    (/^(3C|64|8C|B4|DD){3}$/.test(hex) && hex.includes("DD") && hex.includes("3C"));
}

const cache = new Map();
export function subjectTone(subject) {
  if (!subject) return { h: 200, s: 8 };
  const name = `${subject.name || ""} ${subject.abbr || ""}`.toUpperCase();
  const key = name + "|" + (subject.color || "");
  let tone = cache.get(key);
  if (tone) return tone;
  if (!handedOut(subject.color)) tone = hexTone(subject.color);
  if (!tone) {
    const family = FAMILIES.find(([re]) => re.test(name));
    if (family) tone = { h: family[1], s: family[2] };
    else {
      let h = 0;
      for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xffff;
      // Keep clear of 340-20: that red belongs to clashes.
      tone = { h: 25 + h % 310, s: 45 };
    }
  }
  if (cache.size > 2000) cache.clear();
  cache.set(key, tone);
  return tone;
}

const KEY = "chronexa.editor.cardColours";
/** True when the user asked for the school's stored colours instead. */
export function schoolColours() {
  try { return localStorage.getItem(KEY) === "school"; } catch { return false; }
}
export function setSchoolColours(on) {
  try { localStorage.setItem(KEY, on ? "school" : "calm"); } catch {}
}
