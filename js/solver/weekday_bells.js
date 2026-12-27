// Zero-based day -> named bell id. A profile restricts the existing grid,
// never renumbers slots or reopens a class break. Unknown ids inherit.
export function weekdayBell(school, day) {
  const id = school?.weekdayBellIds?.[day];
  if (!id) return null;
  return school.bells?.find(b => b.id === id && Array.isArray(b.periods)) || null;
}

export function weekdayClosed(school, day, period) {
  const bell = weekdayBell(school, day);
  return !!bell && !bell.periods.some(p => +p.index === +period && p.isTeaching !== false);
}

export function weekdayTime(school, day, period) {
  const row = weekdayBell(school, day)?.periods.find(p => +p.index === +period);
  if (!row || row.isTeaching === false) return "";
  const base = school.bell?.periods?.find(p => +p.index === +period);
  function clock(value, minutes) {
    if (value) return value;
    if (!Number.isFinite(minutes)) return "";
    return [Math.floor(minutes / 60), minutes % 60].map(v => String(v).padStart(2, "0")).join(":");
  }
  return [clock(row.starttime, row.startMin ?? base?.startMin),
          clock(row.endtime, row.endMin ?? base?.endMin)].filter(Boolean).join("–");
}

// Editors store divisions inside classes. Solvers and imported XML use flat groups.
// Produce a detached view so editing/saving never rewrites the source relations.
export function schedulingView(school) {
  if (!school || school[prepared]) return school;
  const nested = (school.lessons || []).some(l => l.classGroupMap);
  // The editor labelled marked slots "must teach" before it stored a mode.
  // Imported masks retain their original preference semantics.
  const needsMode = c => c.teacherId && !c._teacherId && !!parseClassTeacherGrid(c.constraints?.classTeacherPos)
    && !c.constraints.teacherPositionMode;
  const needsGridParse = c => typeof c.constraints?.classTeacherPos === "string" && !!parseClassTeacherGrid(c.constraints.classTeacherPos);
  const upgrade = school.classes?.some(c => needsMode(c) || needsGridParse(c));
  const expand = (school.relations || []).some(r => r.typ === "n_12" && (r.perClass || r.importance === "strict"));
  if (!nested && !expand && !upgrade) return school;
  const groups = new Map((school.groups || []).map(g => [g.id, g]));
  if (nested) for (const cls of school.classes || []) {
    (cls.divisions || []).forEach((div, i) => {
      for (const g of div.groups || []) {
        if (g.id === "g_full" || g.entireClass || groups.has(g.id)) continue;
        groups.set(g.id, { ...g, classId: cls.id, divisionTag: i + 1 });
      }
    });
  }
  const lessons = (school.lessons || []).map(l => {
    if (!l.classGroupMap) return l;
    const groupIds = (l.classIds || []).map(id => l.classGroupMap[id])
      .filter(id => id && id !== "g_full" && groups.has(id));
    return { ...l, groupIds };
  });
  const relations = (school.relations || []).flatMap(r => {
    if (r.typ !== "n_12" || r.disabled || r.perClass === false ||
        (!r.perClass && r.importance !== "strict") || !r.subjectids?.length ||
        r.teacherids?.length || r.classroomids?.length) return [r];
    const pairs = [];
    for (const c of school.classes || []) {
      if (r.classids?.length && !r.classids.includes(c.id)) continue;
      const members = lessons.filter(l => l.classIds?.includes(c.id) && r.subjectids.includes(l.subjectId));
      if (!members.length) continue;
      if (!r.perClass && (members.length < 2 || members.some(l => !l.groupIds?.length))) return [r];
      pairs.push({ ...r, id: r.id + ":" + c.id, typ: "n_18", perClass: true, classids: [c.id],
        lessonids: members.map(l => l.id) });
    }
    return pairs.length ? pairs : [r];
  });
  const view = { ...school, lessons, groups: [...groups.values()], relations, [prepared]: true };
  if (upgrade) view.classes = school.classes.map(c => {
    if (!needsMode(c) && !needsGridParse(c)) return c;
    const next = { ...c.constraints };
    if (needsGridParse(c)) next.classTeacherPos = [[parseClassTeacherGrid(c.constraints.classTeacherPos)]];
    if (needsMode(c)) next.teacherPositionMode = "mandatory";
    return { ...c, constraints: next };
  });
  if (school._idx) view._idx = { ...school._idx, lessonById: Object.fromEntries(lessons.map(l => [l.id, l])) };
  if (upgrade && view._idx) view._idx.classById = Object.fromEntries(view.classes.map(c => [c.id,c]));
  return view;
}
const prepared = Symbol("schedulingView");

// Resolve legacy bell references and missing indices before building domains.
export function resolveSolverBells(school) {
  school = schedulingView(school);
  const indexed = bell => {
    if (!Array.isArray(bell?.periods) || !bell.periods.some(p => p && p.index == null)) return bell;
    return { ...bell, periods: bell.periods.map((p, i) => p && p.index == null
      ? { ...p, index: i + 1, isTeaching: p.isTeaching ?? !/^break$/i.test(p.label || "") }
      : p) };
  };
  const bells = (school.bells || []).map(indexed);
  let bell = indexed(school.bell);
  if (!Array.isArray(bell?.periods)) {
    bell = bells.find(b => b.id === school.bell) || bells[0];
    if (!bell && Number.isInteger(school.periodsPerDay) && school.periodsPerDay > 0 && school.periodsPerDay <= 32) {
      bell = { periods: Array.from({ length: school.periodsPerDay }, (_, i) => ({ index: i + 1 })) };
    }
  }
  if (bell === school.bell && bells.every((b, i) => b === school.bells[i])) return school;
  return { ...school, bell, bells };
}

// Return an override only. Default headers already show school times.
export function classBellTime(school, classId, day, period) {
  const cls = school._idx?.classById?.[classId] || school.classes?.find(c=>c.id===classId);
  const profile = cls?.bellId && school.bells?.find(b=>b.id===cls.bellId);
  const row = profile?.periods?.find((p,i)=>Number(p.index ?? i+1)===Number(period));
  if (profile?.periods?.length && (!row || row.isTeaching===false)) return "";
  if (weekdayBell(school,day)) return weekdayTime(school,day,period);
  if (!row) return "";
  const fmt = n => Number.isFinite(n) ? String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0") : "";
  return [row.starttime||fmt(row.startMin),row.endtime||fmt(row.endMin)].filter(Boolean).join("–");
}

/** Parse classTeacherPos whether stored as nested array or XML-imported JSON string. */
export function parseClassTeacherGrid(raw) {
  let wire = raw;
  if (typeof wire === "string") {
    try { wire = JSON.parse(wire); } catch { return null; }
  }
  return Array.isArray(wire) && Array.isArray(wire[0]) && Array.isArray(wire[0][0])
    ? wire[0][0]
    : null;
}

/** Canonical class teacher ID across internal and XML-imported aliases. */
export function classTeacherIdOf(cls) {
  return cls ? (cls._teacherId || cls.teacherId || cls.classTeacherId || cls.teacherid || cls.classteacher || cls.classTeacher || cls.homeTeacherId || "") : "";
}

/** Effective bell profile for a class (class override if present, else school default). */
export function bellForClass(school, classId) {
  const cls = school?._idx?.classById?.[classId] || school?.classes?.find(c => c.id === classId);
  if (cls?.bellId && Array.isArray(school?.bells)) {
    const found = school.bells.find(b => b && b.id === cls.bellId && Array.isArray(b.periods));
    if (found) return found;
  }
  return school?.bell || null;
}

/** True when (day, period) is closed or non-teaching for this class (weekday or class bell). */
export function classPeriodClosed(school, classId, day, period) {
  if (weekdayClosed(school, day, period)) return true;
  const bell = bellForClass(school, classId);
  if (!Array.isArray(bell?.periods) || !bell.periods.length) return false;
  const row = bell.periods.find((p, i) => p && Number(p.index ?? i + 1) === Number(period));
  return !row || row.isTeaching === false;
}

/** Physical [startMin, endMin] clock interval for (classId, day, period), or null if untimed. */
export function periodClockInterval(school, classId, day, period) {
  const parseClock = (value, minutes) => {
    if (Number.isFinite(minutes)) return minutes;
    const m = /^(\d{1,2}):(\d\d)/.exec(String(value || "").trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const wdBell = weekdayBell(school, day);
  const clsBell = classId ? bellForClass(school, classId) : school?.bell;
  const findRow = (b) => b?.periods?.find((p, i) => p && Number(p.index ?? i + 1) === Number(period));
  const row = findRow(wdBell) || findRow(clsBell) || findRow(school?.bell);
  if (!row) return null;
  const base = findRow(school?.bell);
  const start = parseClock(row.starttime, row.startMin ?? base?.startMin);
  const end = parseClock(row.endtime, row.endMin ?? base?.endMin);
  if (start == null || end == null || end <= start) return null;
  return [start, end];
}
