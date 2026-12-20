/**
 * Classic Timetable XML → SchoolData (per docs/DATA_SHAPES.md).
 *
 * Browser-side only — no upload, all parsing in the user's tab.
 *
 * Output shape:
 *   {
 *     schoolName, bell:{periods:[...]},
 *     teachers, classes, classrooms, subjects, lessons,
 *     cards: [{lessonId, day, period, classroomId?}],   // placed cards from the XML
 *     _idx: {                                            // viewer-only indexes
 *       teacherById, classById, classroomById, subjectById, lessonById,
 *       cardsByClass:  {classId:  [{day,period,subject,teacher,classroom,lessonId}]},
 *       cardsByTeacher:{teacherId:[{day,period,subject,classes,classroom,lessonId}]},
 *       cardsByRoom:   {roomId:   [{day,period,subject,teacher,classes,lessonId}]}
 *     }
 *   }
 *
 * Day indexing matches DATA_SHAPES.md: 0=Mon..5=Sat (CLASSIC daysdef bit positions).
 * Period indexing is 1-based to mirror <card period="N">.
 *
 */
import { applyExtras } from "./chronexa_extras.js";
import { parseCardPatterns } from "../solver/card_patterns.js";
import { inferParallelSubgroups } from "./infer_parallel_subgroups.js";

const _global = typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : global);
_global.parseTimetableXml = (function () {
  "use strict";

  const DAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const WEEK = [...DAYS_EN, "Sun"];

  function attr(el, name) { return el.getAttribute(name) || ""; }
  function wholeNumber(value) { return /^\d+$/.test(value) ? Number(value) : undefined; }
  function pickLabel(el) {
    return (el.getAttribute("short") || el.getAttribute("name") || "").trim();
  }
  function pickName(el) {
    return (el.getAttribute("name") || el.getAttribute("short") || "").trim();
  }

  // aSc keeps per-entity limits in a <constraints> child and availability in
  // <timeoff>. The school's own export omits both (they live only in the online
  // document), but aSc's database/desktop exports and Chronexa's own report
  // files carry them — so read them when present instead of dropping them.
  // Keys are kept in aSc spelling so the solver and the XML agree; the few that
  // Chronexa models in camelCase are aliased.
  const CONSTRAINT_KEY_ALIASES = {
    classteacherpos: "classTeacherPos",
    maxquestionmarked: "maxquestionmarked",
  };
  function coerceConstraint(v) {
    const t = String(v).trim();
    if (t === "" || t === "*" || t === "i") return "*";
    if (t === "true" || t === "false") return t === "true";
    if (/^-?\d+$/.test(t)) return parseInt(t, 10);
    return t; // masks like "001000000", nested json, etc.
  }

  /** <constraints a="b"><key>value</key></constraints> -> plain object. */
  function readConstraints(node) {
    let box = null;
    for (const child of node.children || []) {
      if (child.tagName === "constraints") { box = child; break; }
    }
    if (!box) return undefined;
    const out = {};
    const put = (rawKey, rawVal) => {
      const k = CONSTRAINT_KEY_ALIASES[rawKey] || rawKey;
      out[k] = coerceConstraint(rawVal);
    };
    for (const a of Array.from(box.attributes || [])) {
      if (a.name === "columns" || a.name === "options") continue;
      put(a.name, a.value);
    }
    for (const child of box.children || []) put(child.tagName, child.textContent || "");
    return Object.keys(out).length ? out : undefined;
  }
  function timeToMin(t) {
    if (!t) return 0;
    const [h, m] = t.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function readTimeOff(node) {
    const value = node.getAttribute("timeoff") ??
      Array.from(node.children).find((child) => child.tagName === "timeoff")?.textContent;
    const mask = value?.trim();
    if (!mask || !/^[01?.,]+$/.test(mask)) return undefined;
    const slots = {};
    // aSc starts at period 0 even when the first teaching period is 1.
    mask.split(",").forEach((row, day) => {
      for (let period = 0; period < row.length; period++) {
        if (row[period] === "0") slots[`${day}_${period}`] = "unavailable";
        if (row[period] === "?") slots[`${day}_${period}`] = "preferred";
      }
    });
    return slots;
  }

  function readAvailability(node, entity) {
    const constraints = readConstraints(node);
    if (constraints) entity.constraints = constraints;
    const timeOff = readTimeOff(node);
    if (timeOff) entity.timeOff = timeOff;
  }
  /** What is wrong with unreadable text, in words; `detail` keeps the technical part. */
  function unreadable(text, detail) {
    const start = String(text).slice(0, 600).trimStart();
    if (/^(PK\x03\x04|%PDF|\uFFFD|\xD0\xCF)/.test(start)) return "This is not a timetable XML file. It looks like a zip, Office or PDF file with another name.";
    if (/^<(!doctype html|html)/i.test(start)) return "This is a web page, not a timetable XML file. Download the file again.";
    if (!start.startsWith("<")) return "This is not a timetable XML file.";
    const at = /line (\d+)(?: at|,)? column (\d+)/i.exec(detail) || /Line Number (\d+), Column (\d+)/i.exec(detail);
    const where = at ? ` (line ${at[1]}, position ${at[2]})` : "";
    if (!/<\/timetable>\s*$/i.test(String(text).slice(-200))) return `This file is incomplete${where}. It was probably cut off while saving or downloading. Export it again.`;
    return `This file is damaged${where} and cannot be read. Export it again.`;
  }

  async function parseFile(file, options) {
    if (!file) throw new Error("No file provided.");
    const text = await file.text();
    return parseText(text, file.name || "sample.xml", options);
  }

  // options.builtinSample: the caller is a built-in demo/sample loader,
  // not a user import. Built-in samples keep Chronexa genesis solver
  // defaults (no asc-xml provenance); user-imported files get it.
  function parseText(text, sourceName, options) {
    if (!text || !String(text).trim()) {
      throw new Error("The selected XML file is empty.");
    }
    const xml = new DOMParser().parseFromString(text, "application/xml");
    const errNode = xml.querySelector("parsererror");
    if (errNode) throw new Error(unreadable(text, errNode.textContent), { cause: errNode.textContent.slice(0, 300) });

    const root = xml.querySelector("timetable");
    if (!root && !xml.querySelector("lessons") && !xml.querySelector("classes") && !xml.querySelector("teachers")) {
      throw new Error("Not a valid timetable XML file (missing <timetable> data).");
    }
    if (!xml.querySelector("teachers > teacher, classes > class, subjects > subject, lessons > lesson")) {
      throw new Error("This file has no classes, teachers, subjects or lessons.");
    }
    const displayName = root?.getAttribute("displayname")?.trim() ?? "";
    const schoolName = xml.querySelector("globals > global")?.getAttribute("name")?.trim() ||
      (/^(classic timetable|asc timetables|chronexa$)/i.test(displayName) ? "" : displayName);

    // --- Days per week (inferred from daysdefs, mirrors Swift port) ------------
    // CLASSIC's daysdefs has one entry per logical day (Mon, Tue, …) plus aggregate
    // entries ("Any day", "Every day"). A SINGLE-DAY entry has exactly one "1"
    // in its `days` bitmask. We count those to set school.daysPerWeek so the
    // solver's `inferDays()` doesn't fall back to 5 when no cards exist.
    // GD Goenka has 6 single-day entries (Mon-Sat) → 6 × 7 = 42 slots/class
    // and we hit the Swift-port 92%+ placement baseline. Without this, the
    // solver was misreading the school as Mon-Fri and capping at ~75%.
    let daysPerWeek = 0;
    xml.querySelectorAll("daysdefs > daysdef").forEach(d => {
      const days = (d.getAttribute("days") || "").trim();
      // Single-day = no commas (aggregates use comma-separated bitmasks) and
      // exactly one "1" in the bitmask.
      if (days && !days.includes(",")) {
        const ones = (days.match(/1/g) || []).length;
        if (ones === 1) daysPerWeek++;
      }
    });
    if (daysPerWeek === 0) daysPerWeek = 5; // safety: never go below the inferDays default
    // Screens keep their usual six columns; a seven-day school gets Sunday too.
    const dayNames = daysPerWeek > DAYS_EN.length ? WEEK : DAYS_EN;

    // --- Periods (bell schedule from XML, not from local memory) ---------------
    const periods = [];
    xml.querySelectorAll("periods > period").forEach(p => {
      const idx = parseInt(attr(p, "period"), 10);
      if (!idx) return;
      periods.push({
        index: idx,
        label: (p.getAttribute("name") || p.getAttribute("short") || String(idx)).trim(),
        startMin: timeToMin(attr(p, "starttime")),
        endMin:   timeToMin(attr(p, "endtime")),
        isTeaching: true,
      });
    });
    periods.sort((a, b) => a.index - b.index);

    // --- Breaks ---------------------------------------------------------------
    const breaks = [];
    xml.querySelectorAll("breaks > break").forEach(b => {
      const name = (attr(b, "name") || attr(b, "short") || "BREAK").trim();
      breaks.push({
        name,
        printtext: (attr(b, "short") || name).trim(),
        index: attr(b, "break") || undefined,
        starttime: attr(b, "starttime"),
        endtime:   attr(b, "endtime"),
        sufficientForBuildingTransfer:
          attr(b, "sufficientfortransfer") === "1" || attr(b, "transferbetweenbuildings") === "1" || undefined,
      });
    });

    // --- Days/weeks/terms defs (lesson scheduling patterns) --------------------
    // Parsed for round-trip fidelity and so "allowed days" restrictions on
    // lessons stay resolvable. Shape matches the exporter's expectations.
    const parseDefs = (selector, bitsAttr) => {
      const out = [];
      xml.querySelectorAll(selector).forEach(d => {
        const id = attr(d, "id");
        if (!id) return;
        out.push({
          id,
          name: attr(d, "name") || "",
          short: attr(d, "short") || "",
          bits: attr(d, bitsAttr) || "",
        });
      });
      return out;
    };
    const daysDefs  = parseDefs("daysdefs > daysdef", "days");
    const weeksDefs = parseDefs("weeksdefs > weeksdef", "weeks");
    const termsDefs = parseDefs("termsdefs > termsdef", "terms");

    // --- Subjects -------------------------------------------------------------
    const subjects = [];
    const subjectById = Object.create(null);
    xml.querySelectorAll("subjects > subject").forEach(s => {
      const obj = {
        id: attr(s, "id"),
        name: pickName(s),
        abbr: (s.getAttribute("short") || "").trim() || undefined,
        roomTiers: (() => { try { const v = JSON.parse(attr(s, "roomtiers") || "null"); return v && typeof v === "object" ? v : undefined; } catch { return undefined; } })(),
      };
      if (!obj.id) return;
      readAvailability(s, obj);
      subjects.push(obj);
      subjectById[obj.id] = obj;
    });

    // --- Teachers -------------------------------------------------------------
    const teachers = [];
    const teacherById = Object.create(null);
    xml.querySelectorAll("teachers > teacher").forEach(t => {
      const obj = {
        id: attr(t, "id"),
        name: pickName(t),
        abbr: (t.getAttribute("short") || "").trim() || undefined,
        // Carried for XML round-trip fidelity — the export rewrites the
        // <teachers> block, so anything not parsed here is lost on save.
        gender: attr(t, "gender") || undefined,
        color: attr(t, "color") || undefined,
        email: attr(t, "email") || undefined,
        mobile: attr(t, "mobile") || undefined,
        firstName: attr(t, "firstname") || undefined,
        lastName: attr(t, "lastname") || undefined,
      };
      if (!obj.id) return;
      readAvailability(t, obj);
      teachers.push(obj);
      teacherById[obj.id] = obj;
    });

    // --- Buildings ------------------------------------------------------------
    const buildings = [];
    xml.querySelectorAll("buildings > building").forEach(b => {
      const id = attr(b, "id");
      if (!id) return;
      buildings.push({
        id,
        name: pickName(b),
        short: attr(b, "short") || undefined,
        color: attr(b, "color") || undefined,
      });
    });

    // --- Classrooms -----------------------------------------------------------
    const classrooms = [];
    const classroomById = Object.create(null);
    xml.querySelectorAll("classrooms > classroom").forEach(r => {
      const cap = (r.getAttribute("capacity") || "").trim();
      const obj = {
        id: attr(r, "id"),
        name: pickName(r),
        short: attr(r, "short") || undefined,
        capacity: /^\d+$/.test(cap) ? Number(cap) : undefined,
        buildingId: attr(r, "buildingid") || undefined,
        roomType: undefined,
      };
      if (!obj.id) return;
      readAvailability(r, obj);
      const maxCards = parseInt(obj.constraints?.maxCardsPos, 10);
      if (Number.isFinite(maxCards) && maxCards > 0) obj.maxConcurrentLessons = maxCards;
      classrooms.push(obj);
      classroomById[obj.id] = obj;
    });

    // --- Classes --------------------------------------------------------------
    // Per spec, the canonical SchoolData "classes" entry is a single record per
    // grade, with sections inside. To stay useful for the viewer (which renders
    // one row per section), we expose one entry per <class id="..."/> directly,
    // with `id` and `name` mirroring the XML. Mother-section grouping can be
    // layered on by other agents later.
    const classes = [];
    const classById = Object.create(null);
    xml.querySelectorAll("classes > class").forEach(c => {
      // Duty pseudo-classes ("1st Floor" etc.) are imported like any other
      // class — an earlier "Floor" name filter silently dropped them AND
      // every duty lesson/card that referenced only them, which also erased
      // the teachers' duty occupancy from the solver's view.
      const name = pickName(c);
      if (!name) return;
      const obj = {
        id: attr(c, "id"),
        name,
        short: (c.getAttribute("short") || "").trim() || undefined,
        sections: undefined,
        _classroomIds: (attr(c, "classroomids") || "").split(",").filter(Boolean),
        _teacherId: attr(c, "teacherid") || undefined,
        _grade: attr(c, "grade") || undefined,
        studentCount: (() => { const n = parseInt(attr(c, "studentcount"), 10); return Number.isFinite(n) ? n : undefined; })(),
      };
      if (!obj.id) return;
      readAvailability(c, obj);
      classes.push(obj);
      classById[obj.id] = obj;
    });
    // Sort classes by school-order: Nursery, LKG, UKG, then Roman-numeral grades
    classes.sort(classOrder);

    // --- Lessons --------------------------------------------------------------
    // --- Groups (class subdivisions: Boys/Girls, Group 1/Group 2, Entire) ----
    // Without parsing these the solver treats split-group lessons as
    // whole-class conflicts and refuses to schedule simultaneous classes.
    const groups = [];
    const groupById = Object.create(null);
    xml.querySelectorAll("groups > group").forEach(g => {
      const obj = {
        id: attr(g, "id"),
        name: attr(g, "name") || "",
        classId: attr(g, "classid") || "",
        entireClass: attr(g, "entireclass") === "1",
        divisionTag: parseInt(attr(g, "divisiontag") || attr(g, "ascttdivision"), 10) || 0,
        studentCount: attr(g, "studentcount") || undefined,
        studentIds: (attr(g, "studentids") || "").split(",").filter(Boolean),
      };
      if (!obj.id) return;
      groups.push(obj);
      groupById[obj.id] = obj;
    });

    const lessons = [];
    const invalidPatterns = new Set();
    const warnings = [];
    const lessonById = Object.create(null);
    // Parts of a damaged file that cannot be used. They are counted and named, so
    // nothing disappears from a timetable without the person being told.
    const lost = { lessonClass: 0, lessonTeacher: 0, lessonSubject: 0, lessonCount: 0, cardLesson: 0, cardPeriod: 0, cardBell: 0, duplicate: 0 };
    const seenIds = new Set();
    for (const row of xml.querySelectorAll("teachers > teacher, classes > class, subjects > subject, classrooms > classroom, lessons > lesson")) {
      const key = row.localName + "|" + attr(row, "id");
      if (attr(row, "id") && seenIds.has(key)) lost.duplicate++;
      seenIds.add(key);
    }
    xml.querySelectorAll("lessons > lesson").forEach(l => {
      const classIds = (attr(l, "classids") || "").split(",").filter(Boolean);
      const realClassIds = classIds.filter(id => classById[id]);  // drop dangling ids
      if (classIds.length && realClassIds.length === 0) lost.lessonClass++;
      if (realClassIds.length === 0) return;

      const namedTeachers = (attr(l, "teacherids") || "").split(",").filter(Boolean);
      const teacherIds = namedTeachers.filter(id => teacherById[id]);
      if (teacherIds.length < namedTeachers.length) lost.lessonTeacher++;
      if (attr(l, "subjectid") && !subjectById[attr(l, "subjectid")]) lost.lessonSubject++;
      if (attr(l, "periodsperweek") && !(parseFloat(attr(l, "periodsperweek")) >= 0 && parseFloat(attr(l, "periodsperweek")) <= 200)) lost.lessonCount++;
      const subjectId  = attr(l, "subjectid");
      const roomIds    = (attr(l, "classroomids") || "").split(",").filter(Boolean);
      const groupIds   = (attr(l, "groupids") || "").split(",").filter(Boolean)
        .filter(id => groupById[id]);

      const periodsPerWeek = parseFloat(attr(l, "periodsperweek")) || 0;
      const patternAttribute = ["periodspercard", "durationperiods"].find(key => {
        const value = attr(l, key).trim();
        return value && !/^\d+(?:\.0+)?$/.test(value);
      });
      let cardPatterns;
      if (patternAttribute) {
        try {
          cardPatterns = parseCardPatterns(attr(l, patternAttribute), periodsPerWeek);
        } catch (error) {
          const id = attr(l, "id");
          invalidPatterns.add(id);
          warnings.push(`Lesson ${id} imported as single-period cards. ${error.message}`);
        }
      }
      const fixedSpan = patternAttribute ? 1
        : Number(attr(l, "periodspercard") || attr(l, "durationperiods")) || 1;
      const obj = {
        id: attr(l, "id"),
        classIds: realClassIds,
        teacherIds,
        subjectId,
        groupIds,
        periodsPerWeek,
        periodsPerCard: fixedSpan,
        lessonLength: fixedSpan,
        ...(cardPatterns ? { cardPatterns, _cardPatternXmlAttribute: patternAttribute } : {}),
        requiredRoomType: undefined,
        preferredRoomId: roomIds[0] || undefined,
        // aSc pins a lesson to its classroomids list — that is a hard
        // allowed-rooms restriction, unlike a user-chosen preference.
        // Solvers treat requiredRoomIds as the only candidate rooms
        // (never the no-room sentinel, never UI room expansion).
        requiredRoomIds: roomIds.length ? roomIds.slice() : undefined,
        // Chronexa's own "fix to this day / period" (day is 0-based, as in
        // school data); aSc files do not have these attributes.
        fixedDay: wholeNumber(attr(l, "fixedday")),
        fixedPeriod: wholeNumber(attr(l, "fixedperiod")),
        isLabDouble: fixedSpan > 1 || undefined,
        _lessonRoomIds: roomIds,
        // Original def references — the export must emit ids that exist in
        // the file's daysdefs/weeksdefs/termsdefs blocks, or the source
        // application rejects the re-imported lesson as dangling.
        daysDefId: attr(l, "daysdefid") || undefined,
        weeksDefId: attr(l, "weeksdefid") || undefined,
        termsDefId: attr(l, "termsdefid") || undefined,
        seminarGroup: attr(l, "seminargroup") || undefined,
        _capacityRaw: attr(l, "capacity") || undefined,
        studentCount: (() => { const n = parseInt(attr(l, "studentcount") || attr(l, "maxstudents"), 10); return Number.isFinite(n) ? n : undefined; })(),
        roomTiers: (() => { try { const v = JSON.parse(attr(l, "roomtiers") || "null"); return v && typeof v === "object" ? v : undefined; } catch { return undefined; } })(),
      };
      if (!obj.id) return;
      lessons.push(obj);
      lessonById[obj.id] = obj;
    });

    // --- Cards (placed sessions) ---------------------------------------------
    const cards = [];
    xml.querySelectorAll("cards > card").forEach((card, sourceRow) => {
      const lessonId = attr(card, "lessonid");
      const lesson = lessonById[lessonId];
      const periodText = attr(card, "period").trim();
      if (!lesson) {
        if (periodText) lost.cardLesson++;
        return;
      }

      // No period at all is an ordinary unplaced card.
      const period = parseInt(periodText, 10);
      if (!period) {
        if (periodText && period !== 0) lost.cardPeriod++;
        return;
      }
      if (period < 0 || (periods.length && period > Math.max(...periods.map(p => p.index)))) lost.cardBell++;

      // Card-level classroom OVERRIDES lesson-level (per advisor / Classic semantics).
      const cardRoomIds = (attr(card, "classroomids") || "").split(",").filter(Boolean);
      const classroomId = cardRoomIds[0] || lesson.preferredRoomId || undefined;

      const days = attr(card, "days") || "";
      const weeks = attr(card, "weeks") || undefined;
      const terms = attr(card, "terms") || undefined;
      const locked = ["1", "true"].includes(attr(card, "locked")) || undefined;
      const span = invalidPatterns.has(lessonId) ? 1
        : Number(attr(card, "durationperiods") || attr(card, "periodspercard"));
      for (let di = 0; di < days.length && di < dayNames.length; di++) {
        if (days[di] !== "1") continue;
        cards.push({ lessonId, day: di, period, classroomId, weeks, terms, locked, _xmlRow: sourceRow,
          _cardRoomIds: cardRoomIds, ...(Number.isInteger(span) && span > 0 ? { span } : {}) });
      }
    });

    // Phase 6 — relations XML round-trip. aSc Classic doesn't natively store
    // Chronexa's relation set in this wire format; we persist them under a
    // namespaced block <cx:relations><cx:relation …/></cx:relations> so they
    // survive import → export → re-import. On parse, rebuild `school.relations`
    // from that block; on export, render it (see export_timetable_xml.js).
    const relations = [];
    xml.querySelectorAll("cx\\:relations > cx\\:relation, relations > relation").forEach(r => {
      const typ = r.getAttribute("typ");
      if (!typ) return;
      const rel = {
        typ,
        subjectids: (r.getAttribute("subjectids") || "").split(",").filter(Boolean),
        classids: (r.getAttribute("classids") || "").split(",").filter(Boolean),
      };
      if (typ !== "n_18" || r.hasAttribute("subject2ids")) rel.subject2ids = attr(r, "subject2ids").split(",").filter(Boolean);
      if (r.getAttribute("disabled") === "1" || r.getAttribute("disabled") === "true") rel.disabled = true;
      if (r.getAttribute("importance")) rel.importance = r.getAttribute("importance");
      const positions = r.getAttribute("positions");
      if (positions) {
        rel.positions = positions;
        // A period range is an object; "first", "last" and bitstrings are text.
        if (positions.startsWith("{")) try { rel.positions = JSON.parse(positions); } catch { /* keep the text */ }
      }
      if (r.hasAttribute("perClass")) rel.perClass = r.getAttribute("perClass") !== "false";
      if (r.getAttribute("dividedOnly") === "true") rel.dividedOnly = true;
      if (r.hasAttribute("lessonids")) rel.lessonids = attr(r, "lessonids").split(",").filter(Boolean);
      const p1raw = r.getAttribute("param1");
      if (p1raw != null && p1raw !== "") { const pn = parseInt(p1raw, 10); if (Number.isFinite(pn)) rel.param1 = pn; }
      const p2raw = r.getAttribute("param2");
      if (p2raw != null && p2raw !== "") { const pn = parseInt(p2raw, 10); if (Number.isFinite(pn)) rel.param2 = pn; }
      if (r.getAttribute("applyto")) rel.applyto = r.getAttribute("applyto");
      if (r.getAttribute("positions2")) rel.positions2 = r.getAttribute("positions2");
      if (r.getAttribute("filter")) rel.filter = r.getAttribute("filter");
      if (r.getAttribute("filter2")) rel.filter2 = r.getAttribute("filter2");
      if (r.getAttribute("note")) rel.note = r.getAttribute("note");
      for (const key of ["optionsA", "optionsB"]) {
        const raw = r.getAttribute(key.toLowerCase()) || r.getAttribute(key);
        if (!raw) continue;
        try { const v = JSON.parse(raw); if (v && typeof v === "object") rel[key] = v; } catch { /* keep raw out */ }
      }
      for (const key of ["teacherids", "teacher2ids", "class2ids", "classroomids", "classroom2ids"]) {
        const v = r.getAttribute(key);
        if (v) rel[key] = v.split(",").filter(Boolean);
      }
      for (const key of ["totalPeriods", "combinations"]) {
        const v = r.getAttribute(key) || r.getAttribute(key.toLowerCase());
        if (v == null || v === "") continue;
        const n = parseInt(v, 10);
        rel[key] = (v === "auto" || !Number.isFinite(n)) ? (v === "auto" ? "auto" : v) : n;
      }
      relations.push(rel);
    });
    const savedParallel = Array.from(root?.children || []).some(node =>
      node.localName === "relations" && node.getAttribute("parallel-reviewed") === "1");
    const parallelSubgroups = savedParallel ? { created: 0, nearMisses: [] }
      : inferParallelSubgroups(lessons, groups, cards, relations);

    // Chronexa namespaced building settings (written by
    // write_timetable_xml.js updateSettings): only keys actually present
    // in the file appear, so absence keeps solver defaults.
    const settings = {};
    {
      // localName scan (not a selector): escaped-colon selectors miss
      // namespaced elements under jsdom, which the test env uses.
      const cx = Array.from(xml.documentElement.children).find(el => el.localName === "settings");
      if (cx) {
        const asBool = (v) => v === "1" || v === "true" ? true : v === "0" || v === "false" ? false : undefined;
        const ba = asBool(cx.getAttribute("buildingsaffectsolver"));
        if (ba !== undefined) settings.buildingsAffectSolver = ba;
        const co = asBool(cx.getAttribute("classinonebuildingperday"));
        if (co !== undefined) settings.classInOneBuildingPerDay = co;
        const tt = parseInt(cx.getAttribute("transfertimeperiods"), 10);
        if (Number.isFinite(tt)) settings.transferTimePeriods = tt;
      }
    }
    const hasSettings = Object.keys(settings).length > 0;

    // --- Viewer indexes (denormalised for grid rendering) --------------------
    const cardsByClass   = Object.create(null);
    const cardsByTeacher = Object.create(null);
    const cardsByRoom    = Object.create(null);

    for (const c of cards) {
      const lesson = lessonById[c.lessonId];
      if (!lesson) continue;
      const subject = subjectById[lesson.subjectId];
      const room    = c.classroomId ? classroomById[c.classroomId] : null;
      const subjAbbr = subject ? (subject.abbr || subject.name) : "";
      const subjName = subject ? subject.name : "";
      const teacherNames = lesson.teacherIds.map(tid => teacherById[tid]?.name).filter(Boolean);
      const classNames   = lesson.classIds.map(cid => classById[cid]?.name).filter(Boolean);
      const entry = {
        day: c.day, period: c.period,
        lessonId: c.lessonId,
        subjectId: lesson.subjectId, subject: subjName, subjectAbbr: subjAbbr,
        teacherIds: lesson.teacherIds.slice(), teachers: teacherNames,
        classIds: lesson.classIds.slice(),     classes: classNames,
        classroomId: c.classroomId || null,
        classroom: room ? room.name : "",
      };

      for (const cid of lesson.classIds) {
        (cardsByClass[cid] = cardsByClass[cid] || []).push(entry);
      }
      for (const tid of lesson.teacherIds) {
        (cardsByTeacher[tid] = cardsByTeacher[tid] || []).push(entry);
      }
      if (c.classroomId) {
        (cardsByRoom[c.classroomId] = cardsByRoom[c.classroomId] || []).push(entry);
      }
    }

    // Strip viewer-only fields from the canonical contract output
    const cleanLessons = lessons.map(l => ({
      id: l.id,
      classIds: l.classIds,
      teacherIds: l.teacherIds,
      subjectId: l.subjectId,
      groupIds: l.groupIds || [],
      periodsPerWeek: l.periodsPerWeek,
      periodsPerCard: l.periodsPerCard,
      lessonLength: l.lessonLength,
      ...(l.cardPatterns ? { cardPatterns: l.cardPatterns, _cardPatternXmlAttribute: l._cardPatternXmlAttribute } : {}),
      requiredRoomType: l.requiredRoomType,
      preferredRoomId: l.preferredRoomId,
      requiredRoomIds: l.requiredRoomIds,
      fixedDay: l.fixedDay,
      fixedPeriod: l.fixedPeriod,
      isLabDouble: l.isLabDouble,
      _lessonRoomIds: l._lessonRoomIds,
      daysDefId: l.daysDefId,
      weeksDefId: l.weeksDefId,
      termsDefId: l.termsDefId,
      seminarGroup: l.seminarGroup,
      _capacityRaw: l._capacityRaw,
      studentCount: l.studentCount,
      roomTiers: l.roomTiers,
    }));
    const cleanClasses = classes.map(c => ({
      id: c.id, name: c.name, short: c.short, sections: c.sections,
      // Round-trip fields — the exporter's <classes> block reads these; when
      // they were stripped here, every class-teacher assignment was blanked
      // in the exported XML.
      _classroomIds: c._classroomIds,
      _teacherId: c._teacherId,
      _grade: c._grade,
      // Per-class limits (aSc <constraints> child). Whitelisted here because
      // this map silently dropped every field it did not name.
      constraints: c.constraints,
      timeOff: c.timeOff,
      studentCount: c.studentCount,
    }));

    const result = {
      schemaVersion: 1,
      // Provenance for solver-side defaults: an aSc import states only
      // what the file states, so genesis defaults (e.g. an invented
      // subject daily cap) must not be applied to it. See
      // csp_solver.js subjectDailyLimit handling. Built-in demo/sample
      // loaders pass { builtinSample: true } and keep genesis defaults.
      importProvenance: (options && options.builtinSample) ? undefined : "asc-xml",
      schoolName,
      daysPerWeek,
      bell: { periods },
      breaks,
      buildings,
      teachers,
      classes: cleanClasses,
      classrooms,
      subjects,
      lessons: cleanLessons,
      groups,
      cards,
      relations,
      ...(hasSettings ? { settings } : {}),
      daysDefs,
      weeksDefs,
      termsDefs,
      _meta: {
        sourceFilename: sourceName,
        sourceText: text,
        generatedAt: new Date().toISOString(),
        days: dayNames,
        parallelSubgroups,
        ...(warnings.length || Object.values(lost).some(Boolean) ? { warnings: [...warnings, ...lostNotes(lost)] } : {}),
        counts: {
          teachers: teachers.length,
          classes: cleanClasses.length,
          classrooms: classrooms.length,
          subjects: subjects.length,
          lessons: cleanLessons.length,
          cards: cards.length,
          periods: periods.length,
          groups: groups.length,
        },
      },
      _idx: {
        teacherById, classById, classroomById, subjectById, lessonById, groupById,
        cardsByClass, cardsByTeacher, cardsByRoom,
        days: dayNames,
      },
    };
    const extras = Array.from(root?.children || []).find(node => node.localName === "extras" && node.namespaceURI === "urn:chronexa");
    if (extras) applyExtras(result, extras.textContent);
    return result;
  }

  function lostNotes(lost) {
    const n = (count, one, many) => count ? [`${count} ${count === 1 ? one : many}`] : [];
    return [
      ...n(lost.cardLesson, "card was left out: its lesson is not in the file.", "cards were left out: their lessons are not in the file."),
      ...n(lost.cardPeriod, "card was left unplaced: its period is not a number.", "cards were left unplaced: their periods are not numbers."),
      ...n(lost.cardBell, "card is in a period that the bell schedule does not have.", "cards are in periods that the bell schedule does not have."),
      ...n(lost.lessonClass, "lesson was left out: its class is not in the file.", "lessons were left out: their classes are not in the file."),
      ...n(lost.lessonTeacher, "lesson names a teacher who is not in the file.", "lessons name teachers who are not in the file."),
      ...n(lost.lessonSubject, "lesson names a subject that is not in the file.", "lessons name subjects that are not in the file."),
      ...n(lost.lessonCount, "lesson has an impossible number of periods a week.", "lessons have an impossible number of periods a week."),
      ...n(lost.duplicate, "entry uses an id that is already taken.", "entries use ids that are already taken."),
    ];
  }

  // --- Helpers -------------------------------------------------------------
  const ROMAN_ORDER = { "I":1,"II":2,"III":3,"IV":4,"V":5,"VI":6,"VII":7,"VIII":8,"IX":9,"X":10,"XI":11,"XII":12 };
  // Indian/British pre-primary names land before Class I. Variants matter —
  // many schools use "NUR" / "PRE NUR" / "JR KG" / "KG" rather than the full
  // forms; without these they fell through to a generic rank of 100 and ended
  // up *after* X B in the editor.
  const PRE_ORDER = {
    "PRE NURSERY":-6, "PRE-NURSERY":-6, "PRE NUR":-6, "PRENURSERY":-6, "PRE-NUR":-6, "PRENUR":-6, "PN":-6,
    "PLAYGROUP":-5, "PLAY GROUP":-5, "PG":-5,
    "NURSERY":-4, "NUR":-4, "NSY":-4,
    "JR KG":-3, "JR-KG":-3, "JR.KG":-3, "JRKG":-3, "LKG":-3, "L.K.G":-3, "LOWER KG":-3, "JUNIOR KG":-3,
    "SR KG":-2, "SR-KG":-2, "SR.KG":-2, "SRKG":-2, "UKG":-2, "U.K.G":-2, "UPPER KG":-2, "SENIOR KG":-2,
    "KG":-1, "K.G":-1, "K G":-1, "KINDERGARTEN":-1,
    "PREP":-1, "PREPARATORY":-1,
  };

  function classOrder(a, b) {
    return classRank(a.name) - classRank(b.name) || a.name.localeCompare(b.name);
  }
  function classRank(name) {
    const u = (name || "").toUpperCase().trim();
    // Try exact, then strip trailing section letter ("NUR A" → "NUR")
    if (u in PRE_ORDER) return PRE_ORDER[u];
    const m0 = u.match(/^(.+?)\s+([A-Z])$/);
    if (m0 && m0[1] in PRE_ORDER) {
      const sectBoost = (m0[2].charCodeAt(0) - 64) / 100;
      return PRE_ORDER[m0[1]] + sectBoost;
    }
    const m = u.match(/^([IVX]+)\b/);
    if (m && m[1] in ROMAN_ORDER) {
      // Tie-break by section letter
      const sect = u.slice(m[1].length).trim();
      const letterBoost = sect ? (sect.charCodeAt(0) - 64) / 100 : 0;
      return ROMAN_ORDER[m[1]] + letterBoost;
    }
    return 100;
  }

  return { parseFile, parseText, DAYS: DAYS_EN };
})();

// [vite-esm] exports auto-generated by the 2026-07 Vite migration.
export const parseTimetableXml = _global.parseTimetableXml;
