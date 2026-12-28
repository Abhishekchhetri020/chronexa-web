import { parseTimetableXml } from "./parse_timetable_xml.js";

import { formatCardPatterns, cardPeriodReader } from "../solver/card_patterns.js";
import { collectExtras } from "./chronexa_extras.js";

const TABLE_OPTIONS = "canadd,export:silent";
const DATABASE_OPTIONS = "idprefix:Chronexa,groupstype1,decimalseparatordot,lessonsincludeclasseswithoutstudents,handlestudentsafterlessons";
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const CX_NAMESPACE = "urn:chronexa";
const ids = (list) => list?.join(",") ?? "";
const text = (value) => value == null ? "" : String(value);

const tables = [
  ["periods", "period", (s) => s.bell?.periods, (p) => ({
    period: p.index, name: p.label, short: p.label, starttime: clock(p.startMin), endtime: clock(p.endMin),
  })],
  ["breaks", "break", (s) => s.breaks, (b, index) => ({
    break: b.index ?? index + 1, name: b.name, short: b.printtext ?? b.name, starttime: b.starttime, endtime: b.endtime,
    sufficientfortransfer: b.sufficientForBuildingTransfer ? "1" : undefined,
  })],
  ...["days", "weeks", "terms"].map((unit) => [
    unit + "defs", unit + "def", (s) => definitions(s, unit), (d) => ({
      id: d.id, [unit]: d.bits ?? d[unit], name: d.name, short: d.short,
    }),
  ]),
  ["subjects", "subject", (s) => s.subjects, (s) => ({
    id: s.id, name: s.name, short: s.abbr ?? s.short ?? s.name, partner_id: "",
    roomtiers: s.roomTiers ? JSON.stringify(s.roomTiers) : undefined,
  })],
  ["teachers", "teacher", (s) => s.teachers, (t) => ({
    id: t.id, name: t.name, short: t.abbr ?? t.short ?? t.name, gender: t.gender, color: t.color,
    email: t.email, mobile: t.mobile, partner_id: "", firstname: t.firstName ?? t.firstname,
    lastname: t.lastName ?? t.lastname,
  })],
  ["buildings", "building", (s) => s.buildings, (b) => ({
    id: b.id, name: b.name, short: b.short ?? b.name, color: b.color, partner_id: "",
  })],
  ["classrooms", "classroom", (s) => s.classrooms, (r) => ({
    id: r.id, name: r.name, short: r.short ?? r.name, capacity: r.capacity ?? "*",
    buildingid: r.buildingId, partner_id: "",
  })],
  ["classes", "class", (s) => s.classes, (c) => ({
    id: c.id, name: c.name, short: c.short ?? c.name, classroomids: ids(c.classroomIds ?? c._classroomIds),
    teacherid: c.teacherId ?? c._teacherId ?? c.classTeacherId ?? c.teacherid ?? c.classteacher ?? c.classTeacher, grade: c._grade, studentcount: c.studentCount ?? undefined, partner_id: "",
  })],
  ["groups", "group", (s) => s.groups, (g) => ({
    id: g.id, classid: g.classId ?? g.classid, name: g.name, entireclass: g.entireClass || g.entireclass ? "1" : "0",
    divisiontag: g.divisionTag ?? 0, studentcount: g.studentCount, studentids: ids(g.studentIds),
  })],
  ["lessons", "lesson", (s) => s.lessons, (l, _index, school) => ({
    id: l.id, subjectid: l.subjectId, classids: ids(l.classIds), groupids: ids(l.groupIds),
    teacherids: ids(l.teacherIds), classroomids: ids(lessonRooms(l)),
    periodspercard: l.cardPatterns?.length && l._cardPatternXmlAttribute !== "durationperiods"
      ? formatCardPatterns(l.cardPatterns)
      : l.lessonLength || l.periodsPerCard || (l.isLabDouble ? 2 : 1),
    durationperiods: l._cardPatternXmlAttribute === "durationperiods" && l.cardPatterns?.length
      ? formatCardPatterns(l.cardPatterns) : undefined,
    periodsperweek: l.periodsPerWeek ?? 0,
    daysdefid: l.daysDefId ?? defaultDefinition(school, "days", /any/i),
    weeksdefid: l.weeksDefId ?? defaultDefinition(school, "weeks", /all/i),
    termsdefid: l.termsDefId ?? defaultDefinition(school, "terms", /year|yr/i),
    seminargroup: l.seminarGroup, capacity: l.maxstudents ?? l._capacityRaw ?? "*", studentcount: l.studentCount ?? undefined,
    roomtiers: l.roomTiers ? JSON.stringify(l.roomTiers) : undefined, partner_id: "",
    fixedday: l.fixedDay, fixedperiod: l.fixedPeriod,
  })],
];

function clock(minutes) {
  if (minutes == null) return "";
  return Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0");
}

function definitions(school, unit) {
  const defined = school[unit + "Defs"];
  if (defined?.length) return defined;
  const legacy = school[unit];
  if (Array.isArray(legacy) && legacy.length && legacy.every((d) => d?.id)) return legacy;
  return defined;
}

function defaultDefinition(school, unit, preferredName) {
  const defs = definitions(school, unit) ?? [];
  // A lesson with no pattern runs every day / week / term. Pin it to a
  // definition that says the same; the last one would narrow it instead.
  const coversAll = (d) => /^1+$/.test(String(d?.bits ?? d?.[unit] ?? ""));
  return (defs.find((d) => preferredName.test(d.name)) ?? defs.find(coversAll))?.id;
}

function lessonRooms(lesson) {
  if (Array.isArray(lesson.classroomIdsExpanded)) return lesson.classroomIdsExpanded;
  const imported = lesson._lessonRoomIds;
  if (imported?.length && lesson.preferredRoomId === imported[0]) return imported;
  return lesson.preferredRoomId ? [lesson.preferredRoomId] : [];
}

function children(parent, name) {
  return Array.from(parent.children).filter((child) => child.tagName === name && !child.namespaceURI);
}

function rowTable(root, name) {
  let table = children(root, name)[0];
  if (!table) {
    table = root.ownerDocument.createElement(name);
    table.setAttribute("options", TABLE_OPTIONS);
    root.appendChild(table);
  }
  return table;
}

function addColumns(table, columns) {
  const declared = (table.getAttribute("columns") ?? "").split(",").filter(Boolean);
  for (const name of columns) {
    if (!declared.includes(name)) declared.push(name);
  }
  table.setAttribute("columns", declared.join(","));
}

function setAttributes(row, attrs, original) {
  const changed = [];
  for (const [key, value] of Object.entries(attrs)) {
    if (original && text(original[key]) === text(value)) continue;
    row.setAttribute(key, text(value));
    changed.push(key);
  }
  return changed;
}

function dayCount(school) {
  return Math.max(school.daysPerWeek || 0, 1 + Math.max(-1, ...(school.cards || []).map((card) => card.day))) || 6;
}

function withDefaultDefinitions(school) {
  const days = dayCount(school);
  const bitmask = (day) => Array.from({ length: days }, (_, i) => i === day ? "1" : "0").join("");
  const weekdays = Array.from({ length: days }, (_, i) => {
    const name = DAYS[i] || (i === 6 ? "Sunday" : "Day " + (i + 1));
    return { id: "DAY_" + i, name, short: name.slice(0, 2), bits: bitmask(i) };
  });
  return {
    ...school,
    daysDefs: definitions(school, "days")?.length ? definitions(school, "days") : [
      ...weekdays, { id: "DAY_ANY", name: "Any day", short: "X", bits: weekdays.map((d) => d.bits).join(",") },
    ],
    weeksDefs: definitions(school, "weeks")?.length ? definitions(school, "weeks") :
      [{ id: "WEEK_ALL", name: "All weeks", short: "All", bits: "1" }],
    termsDefs: definitions(school, "terms")?.length ? definitions(school, "terms") :
      [{ id: "TERM_YR", name: "Whole year", short: "YR", bits: "1" }],
  };
}

function timeOffSlots(raw) {
  if (!Array.isArray(raw)) {
    return Object.fromEntries(Object.entries(raw || {}).flatMap(([key, status]) => {
      if (status === "preferred" || status === "conditional") return [[key, "?"]];
      if (status === "unavailable" || status === "blocked") return [[key, "0"]];
      return [];
    }));
  }
  const slots = {};
  raw.forEach((row, day) => row?.forEach((status, index) => {
    if (status === 1 || status === 2) slots[day + "_" + (index + 1)] = status === 1 ? "?" : "0";
  }));
  return slots;
}

function updateTimeOff(row, entity, before, school) {
  if (entity.timeOff === undefined && before?.timeOff === undefined) return;
  const slots = timeOffSlots(entity.timeOff);
  const previous = timeOffSlots(before?.timeOff);
  if (before && Object.keys(slots).length === Object.keys(previous).length &&
      Object.entries(slots).every(([key, value]) => previous[key] === value)) return;

  const child = children(row, "timeoff")[0];
  const original = (row.getAttribute("timeoff") ?? child?.textContent ?? "").trim().split(",");
  const periods = Math.max(0, ...(school.bell?.periods || []).map((p) => p.index));
  const mask = Array.from({ length: Math.max(dayCount(school), original.length) }, (_, day) => {
    const prior = original[day] || "";
    return Array.from({ length: Math.max(periods + 1, prior.length) }, (_, period) =>
      slots[day + "_" + period] ?? (prior[period] === "." || (!prior[period] && period === 0) ? "." : "1"),
    ).join("");
  }).join(",");
  if (child && !row.hasAttribute("timeoff")) {
    child.textContent = mask;
  } else {
    row.setAttribute("timeoff", mask);
    addColumns(row.parentElement, ["timeoff"]);
  }
}

function updateConstraints(row, entity, before) {
  // Keep the aSc constraints spelling in sync with the top-level
  // classroom concurrency cap so it round-trips through <constraints>.
  if (entity.maxConcurrentLessons != null) {
    entity.constraints = { ...(entity.constraints || {}), maxCardsPos: String(entity.maxConcurrentLessons) };
  }
  const current = entity.constraints ?? {};
  const previous = before?.constraints ?? {};
  const keys = [...new Set([...Object.keys(current), ...Object.keys(previous)])];
  for (const key of keys) {
    if (current[key] === previous[key]) continue;
    const xmlKey = key === "classTeacherPos" ? "classteacherpos" : key;
    if (!/^[A-Za-z_][\w.-]*$/.test(xmlKey)) continue;
    let box = children(row, "constraints")[0];
    if (!box) {
      box = row.ownerDocument.createElement("constraints");
      row.appendChild(box);
    }
    const entry = children(box, xmlKey)[0];
    const value = current[key];
    if (value == null) {
      entry?.remove();
      box.removeAttribute(xmlKey);
    } else if (entry) {
      entry.textContent = typeof value === "object" ? JSON.stringify(value) : value;
    } else {
      box.setAttribute(xmlKey, typeof value === "object" ? JSON.stringify(value) : value);
    }
  }
}

function updateTable(root, spec, school, original) {
  const [name, rowName, records, attributes] = spec;
  const current = records(school);
  if (!current) return;
  const previous = original ? records(original) ?? [] : [];
  const existing = children(root, name)[0];
  if (!existing && original && !current.length) return;
  const table = existing ?? rowTable(root, name);
  const key = name === "periods" ? "period" : name === "breaks" ? "break" : "id";
  const indexByKey = (list, data) => new Map(list.map((record, index) => [text(attributes(record, index, data)[key]), index]));
  const oldRecords = indexByKey(previous, original);
  const newRecords = indexByKey(current, school);
  const matched = new Set();
  const update = (row, index, beforeIndex) => {
    const entity = current[index];
    const before = previous[beforeIndex];
    const currentAttrs = attributes(entity, index, school);
    const beforeAttrs = before ? attributes(before, beforeIndex, original) : undefined;
    const changed = setAttributes(row, currentAttrs, beforeAttrs);
    if (changed.length) addColumns(table, changed);
    updateTimeOff(row, entity, before, school);
    updateConstraints(row, entity, before);
  };
  for (const row of children(table, rowName)) {
    const id = row.getAttribute(key);
    if (!oldRecords.has(id)) continue; // Preserve source rows outside the editor model.
    const index = newRecords.get(id);
    if (index === undefined) row.remove();
    else {
      update(row, index, oldRecords.get(id));
      matched.add(index);
    }
  }
  current.forEach((_entity, index) => {
    if (matched.has(index)) return;
    const row = root.ownerDocument.createElement(rowName);
    table.appendChild(row);
    update(row, index);
  });
}

function cardAttributes(card) {
  const rooms = card._cardRoomIds;
  return {
    lessonid: card.lessonId, period: card.period, weeks: card.weeks ?? "1", terms: card.terms ?? "1",
    classroomids: card.classroomId === rooms?.[0] ? ids(rooms) : text(card.classroomId),
    ...(card.locked ? { locked: "1" } : {}),
    durationperiods: card.span,
  };
}

function updateCards(root, school, original) {
  if (!school.cards) return;
  const table = rowTable(root, "cards");
  const sourceRows = children(table, "card");
  const previousRows = new Map();
  const byPosition = new Map();
  for (const card of original?.cards || []) {
    if (!previousRows.has(card._xmlRow)) previousRows.set(card._xmlRow, []);
    previousRows.get(card._xmlRow).push(card);
    const key = [card.lessonId, card.day, card.period].join("\0");
    if (!byPosition.has(key)) byPosition.set(key, []);
    byPosition.get(key).push(card._xmlRow);
  }
  const currentRows = new Map();
  const fresh = [];
  for (const card of school.cards) {
    // Older snapshots lack XML provenance. Match their placements in order.
    const key = [card.lessonId, card.day, card.period].join("\0");
    const sourceRow = card._xmlRow ?? byPosition.get(key)?.shift();
    if (sourceRow === undefined || !previousRows.has(sourceRow)) {
      fresh.push(card);
      continue;
    }
    if (!currentRows.has(sourceRow)) currentRows.set(sourceRow, []);
    currentRows.get(sourceRow).push(card);
  }
  function place(row, cards, before) {
    const first = cards[0];
    const attributes = cardAttributes(first);
    const old = before && cardAttributes(before[0]);
    if (old?.locked && !attributes.locked) attributes.locked = "0";
    const sameDays = before?.length === cards.length &&
      before.every((card, index) => card.day === cards[index].day);
    if (!sameDays) {
      // Keep the width aSc wrote (it must match the file's daysdefs); only a
      // card moved past that width, or a row with no days, needs the school's.
      const days = new Set(cards.map((card) => card.day));
      const written = row.getAttribute("days")?.length || 0;
      const length = written ? Math.max(written, 1 + Math.max(...days)) : dayCount(school);
      attributes.days = Array.from({ length }, (_, i) => days.has(i) ? "1" : "0").join("");
    }
    const changed = setAttributes(row, attributes, old);
    if (changed.length) addColumns(table, changed);
  }
  sourceRows.forEach((row, index) => {
    const before = previousRows.get(index);
    if (!before) return;
    const cards = currentRows.get(index);
    if (!cards?.length) {
      row.remove();
      return;
    }
    const groups = new Map();
    for (const card of cards) {
      const key = JSON.stringify(cardAttributes(card));
      if (!groups.has(key)) groups.set(key, []);
      const group = groups.get(key);
      // Two cards of the same lesson on the same day remain two physical rows.
      if (group.some((other) => other.day === card.day)) fresh.push(card);
      else group.push(card);
    }
    let target = row;
    for (const group of groups.values()) {
      const next = row.cloneNode(true);
      place(target, group, before);
      target.after(next);
      target = next;
    }
    target.remove();
  });
  for (const card of fresh) {
    const row = root.ownerDocument.createElement("card");
    table.appendChild(row);
    place(row, [card]);
  }
}

const RELATION_LISTS = ["subjectids", "subject2ids", "classids", "lessonids", "teacherids", "teacher2ids", "class2ids", "classroomids", "classroom2ids"];
const RELATION_FIELDS = ["typ", "importance", "positions", "positions2", "param1", "param2", "totalPeriods", "combinations", "applyto", "filter", "filter2", "note", "optionsA", "optionsB", "perClass", "dividedOnly"];

function updateRelations(root, school, original) {
  const current = school.relations;
  if (!current) return;
  const importedSets = original?._meta.parallelSubgroups.created || 0;
  if (!importedSets && JSON.stringify(current) === JSON.stringify(original?.relations ?? [])) return;
  const retainedRows = new Map();
  const originalRows = root.querySelectorAll("cx\\:relations > cx\\:relation[typ], relations > relation[typ]");
  let index = 0;
  for (const row of originalRows) {
    if (!row.getAttribute("typ")) continue;
    const key = JSON.stringify(original?.relations[index++]);
    if (!retainedRows.has(key)) retainedRows.set(key, []);
    retainedRows.get(key).push(row);
  }
  const parallelReviewed = importedSets || current.some(relation => relation.typ === "n_18") ||
    Array.from(root.children).some(node => node.localName === "relations" && node.getAttribute("parallel-reviewed") === "1");
  for (const element of Array.from(root.children)) {
    if (element.localName === "relations" && [null, CX_NAMESPACE].includes(element.namespaceURI)) element.remove();
  }
  if (!current.length && !parallelReviewed) return;
  const doc = root.ownerDocument;
  const block = doc.createElementNS(CX_NAMESPACE, "cx:relations");
  // Remember explicit deletions so an unchanged timetable cannot grow the
  // deleted relations back on the next import.
  if (parallelReviewed) block.setAttribute("parallel-reviewed", "1");
  for (const relation of current) {
    if (!relation.typ) continue;
    const row = doc.createElementNS(CX_NAMESPACE, "cx:relation");
    const retained = retainedRows.get(JSON.stringify(relation))?.shift();
    if (retained) {
      for (const attr of retained.attributes) row.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
      for (const child of retained.childNodes) row.appendChild(child.cloneNode(true));
      block.appendChild(row);
      continue;
    }
    for (const field of RELATION_FIELDS) {
      if (relation[field] != null) {
        const v = relation[field];
        row.setAttribute(field, typeof v === "object" ? JSON.stringify(v) : v);
      }
    }
    for (const field of RELATION_LISTS) {
      if (relation[field]?.length) row.setAttribute(field, ids(relation[field]));
    }
    if (relation.disabled) row.setAttribute("disabled", "1");
    block.appendChild(row);
  }
  root.appendChild(block);
}

const SETTING_NAMES = ["buildingsaffectsolver", "classinonebuildingperday", "transfertimeperiods"];

function updateSettings(root, school, original) {
  const pick = (s) => {
    const v = (s && s.settings) || {};
    const out = {};
    if (v.buildingsAffectSolver !== undefined) out.buildingsaffectsolver = v.buildingsAffectSolver ? "1" : "0";
    if (v.classInOneBuildingPerDay !== undefined) out.classinonebuildingperday = v.classInOneBuildingPerDay ? "1" : "0";
    if (v.transferTimePeriods !== undefined) out.transfertimeperiods = String(v.transferTimePeriods);
    return out;
  };
  const current = pick(school);
  if (!Object.keys(current).length) return;
  if (JSON.stringify(current) === JSON.stringify(pick(original))) return;
  const unknown = [];
  for (const element of Array.from(root.children)) {
    if (element.localName !== "settings" || ![null, CX_NAMESPACE].includes(element.namespaceURI)) continue;
    unknown.push(...Array.from(element.attributes).filter(a => !a.name.startsWith("xmlns") && !SETTING_NAMES.includes(a.name)));
    element.remove();
  }
  const block = root.ownerDocument.createElementNS(CX_NAMESPACE, "cx:settings");
  // Settings this version does not know came from a newer one: keep them.
  for (const { name, value } of unknown) block.setAttribute(name, value);
  for (const [k, val] of Object.entries(current)) block.setAttribute(k, val);
  root.appendChild(block);
}

function updateSchoolName(root, schoolName) {
  const table = rowTable(root, "globals");
  const row = children(table, "global")[0] ?? root.ownerDocument.createElement("global");
  row.setAttribute("name", schoolName);
  if (!row.parentNode) table.appendChild(row);
  addColumns(table, ["name"]);
}

/**
 * aSc writes a long lesson as one card row per period. Generate stores one row
 * for the whole block, so without this the file lost its later periods.
 * Rows read from a file stay as the file had them, and lessons with their own
 * card lengths keep their row and its durationperiods.
 */
function rowPerPeriod(school) {
  if (!school.cards) return school;
  const lessons = new Map((school.lessons || []).map((l) => [l.id, l]));
  const periodsOf = cardPeriodReader(school.cards);
  return { ...school, cards: school.cards.flatMap((card) => {
    const lesson = lessons.get(card.lessonId);
    if (!lesson || card._xmlRow !== undefined || lesson.cardPatterns?.length || card.day == null || card.period == null) return [card];
    const periods = periodsOf(lesson, card);
    if (periods.length === 1) return [card];
    return periods.map((period, i) => ({ ...card, period, span: undefined, ...(i ? { id: undefined } : {}) }));
  }) };
}

export function writeTimetableXml(school, sourceText) {
  school = rowPerPeriod(school);
  const parser = new DOMParser();
  const source = sourceText && parser.parseFromString(sourceText, "application/xml");
  const template = source?.documentElement?.tagName === "timetable" ? source : null;
  const original = template ? parseTimetableXml.parseText(sourceText) : null;
  const root = template?.documentElement ?? parser.parseFromString("<timetable/>", "application/xml").documentElement;
  let data = school;
  if (!template) {
    root.setAttribute("importtype", "database");
    root.setAttribute("options", DATABASE_OPTIONS);
    root.setAttribute("displayname", "Chronexa");
    data = withDefaultDefinitions(school);
  }
  if (school.schoolName && school.schoolName !== original?.schoolName) updateSchoolName(root, school.schoolName);
  for (const spec of tables) updateTable(root, spec, data, original);
  updateCards(root, data, original);
  updateSettings(root, data, original);
  updateRelations(root, data, original);
  for (const element of Array.from(root.children)) {
    if (element.localName === "extras" && element.namespaceURI === CX_NAMESPACE) element.remove();
  }
  const serialize = () => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    new window.XMLSerializer().serializeToString(root) + "\n";
  // Read the file back to see what it would lose, instead of guessing.
  const output = serialize();
  const extras = collectExtras(data, parseTimetableXml.parseText(output));
  if (!extras) return output;
  const block = root.ownerDocument.createElementNS(CX_NAMESPACE, "cx:extras");
  block.textContent = JSON.stringify(extras);
  root.appendChild(block);
  return serialize();
}
