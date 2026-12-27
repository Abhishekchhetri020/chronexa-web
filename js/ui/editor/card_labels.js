/* Names for a card, from the fullest to the shortest. The grid shows the first
 * one that fits whole, so a name is never cut with dots. */
const key = (s) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
const KEEP_CAPS = /^(EVS|SST|GK|IT|ICT|AI|PE|PT|AV|CCA)$/;

/** "MATHS LAB PD" → "Maths Lab". Short codes and mixed case stay as typed. */
export function tidyName(value) {
  let s = String(value || "").replace(/\s+/g, " ").trim();
  s = s.replace(/(\S)\s+(periods?|pd)\.?$/i, "$1");
  if (s.length > 4 && s === s.toUpperCase() && !/\w\.\w/.test(s)) {
    s = s.replace(/[A-Z]{2,}/g, w => KEEP_CAPS.test(w) ? w : w[0] + w.slice(1).toLowerCase());
  }
  return s;
}

function rawForms(subject, extraShort) {
  const own = tidyName(subject.abbr || subject.name);
  const full = tidyName(subject.name);
  const out = [];
  // "Science" says more than "Sci" and is still short.
  if (full && !/[\s.]/.test(full) && full.length <= 9 && full.length > own.length) out.push(full);
  out.push(own);
  if (extraShort) out.push(extraShort);
  const words = own.replace(/\./g, " ").trim().split(/\s+/);
  if (words.length >= 2 && words[0].length > 1) {
    const last = words.at(-1);
    out.push(words.join(" "));
    if (words.length > 2) out.push(words.slice(0, -1).join(" "));
    const first = words[0].length > 3 ? words[0][0] : words[0];
    const head3 = words[0].length > 3 ? words[0].slice(0, 3) : words[0];
    out.push(words[0], `${head3} ${last[0]}`, `${first} ${last}`, `${first} ${last.slice(0, 3)}`, `${words[0][0]} ${last.slice(0, 3)}`);
  } else if (words.length === 1 && own.length > 4) out.push(own.slice(0, 3));
  return [...new Set(out.filter(Boolean))];
}

let memo = { sig: "", map: null };
/** Forms that belong to this subject alone, then its unique short codes. */
export function subjectLabels(subjects, subject, codes, shortFn) {
  const sig = subjects.map(s => `${s.id}~${s.name}~${s.abbr}`).join("|");
  const fullSig = (shortFn ? 'w|' : '') + sig;
  if (memo.sig !== fullSig) {
    const owners = new Map();
    const raw = new Map(subjects.map(s => [s.id, rawForms(s, shortFn ? shortFn(s) : '')]));
    // A subject's own name is never taken by another one's shortening:
    // "Maths" stays Maths although "Maths Lab" could shrink to it.
    for (const s of subjects) for (const f of [s.abbr, s.name]) if (f) owners.set(key(tidyName(f)), new Set([s.id]));
    const named = new Set(owners.keys());
    for (const [id, forms] of raw) for (const f of forms) {
      const k = key(f);
      if (named.has(k)) continue;
      if (!owners.has(k)) owners.set(k, new Set());
      owners.get(k).add(id);
    }
    memo = { sig: fullSig, map: new Map([...raw].map(([id, forms]) =>
      [id, forms.filter(f => owners.get(key(f)).size === 1 && owners.get(key(f)).has(id))])) };
  }
  const forms = memo.map.get(subject.id) || rawForms(subject, shortFn ? shortFn(subject) : '');
  return [...new Set([...forms, ...codes])];
}

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
/** "1st Floor" → "1st F", "1st"; "Nursery" → "Nurs", "Nur"; "Class 10" → "C 10" */
function shortForms(name) {
  const words = name.trim().split(/\s+/), first = words[0], last = words.at(-1);
  if (words.length < 2) return first.length > 4 ? [first.slice(0, 4), first.slice(0, 3)] : [];
  if (last.length < 3) return [`${first[0]} ${last}`];
  return [`${first.slice(0, 3)} ${last[0]}`, first.slice(0, 3)];
}

/** ["VIII A", "VIII B"] → "VIII A, VIII B", "VIIIA, VIIIB", "8A, 8B", "8AB", "2 classes", "2 cl"
 *  With every class name given, one class may also use a short form no other class could. */
export function classLabels(names, all = []) {
  if (!names.length) return [];
  const tight = names.map(n => n.replace(/\s+/g, ""));
  const parts = names.map(n => /^([IVX]+)\s*(.*)$/.exec(n)).map(m => m && ROMAN.includes(m[1]) ? [ROMAN.indexOf(m[1]), m[2].trim()] : null);
  const out = [names.join(", "), tight.join(", ")];
  if (parts.every(Boolean)) {
    out.push(parts.map(p => p.join("")).join(", "));
    if (names.length > 1 && parts.every(p => p[0] === parts[0][0] && p[1].length === 1)) {
      out.push(names[0].split(/\s/)[0] + " " + parts.map(p => p[1]).join(""), parts[0][0] + parts.map(p => p[1]).join(""));
    }
  }
  if (names.length > 1) out.push(`${names.length} classes`, `${names.length} cl`);
  else if (!parts[0] && all.length) {
    const taken = new Set(all.filter(n => n !== names[0]).flatMap(n => [n, ...shortForms(n)]).map(key));
    out.push(...shortForms(names[0]).filter(f => !taken.has(key(f))));
  }
  return [...new Set(out)];
}

/** ["Mr. Zaid Khan"] → "Zaid Khan", "Zaid"; two teachers → "Zaid +1" */
export function personLabels(names) {
  const bare = names.map(n => String(n).replace(/^(mr|mrs|ms|miss|md|dr|shri|smt|sri)\.?\s+/i, "").trim()).filter(Boolean);
  if (!bare.length) return [];
  const first = bare[0].split(/\s+/)[0];
  const more = bare.length > 1 ? ` +${bare.length - 1}` : "";
  return [...new Set([bare.join(", "), bare[0] + more, first + more])];
}
