"""
Chronexa OR-Tools CP-SAT solver.

Translates the app's `school` JSON (from js/xml/parse_timetable_xml.js) into a
CP-SAT model and returns an assignment in the same shape the browser solver
returns, so the existing backend_client.js consumes it unchanged.

Model
-----
Each lesson is expanded into sessions ("cards"): a lab-double (isLabDouble,
periodspercard=2) becomes one card that occupies TWO consecutive same-day
periods; a single becomes a 1-period card. periodsPerWeek/periodsPerCard cards
per lesson.

Hard constraints (mirror the JS solver's FAIL semantics):
  - teacher / room no-overlap, per occupied period
  - class no-overlap, GROUP-AWARE (whole-class vs division vs group)
  - lab-double = two consecutive periods, same day, same room
  - subject per-day cap = ceil(sessions / days)  (the EVS even-spread rule:
    6/wk -> 1/day, 7/wk -> one day gets 2)
  - fixed day/period

Subject even-spread: per-day cap = ceil(sessions/days) (6/wk -> 1/day, 7/wk -> 2
on one day) is enforced as HARD at cap+1 (forbids the egregious "3 of a 6/wk
subject on one day" even when the soft phase can't fully converge on a slow host)
plus SOFT toward the ideal cap.

Two/three-phase solve (so quality never un-places cards):
  PHASE 1  maximize placement (doubles hard)            -> pstar
  PHASE 2  lock placed>=pstar, minimize spread + no-back-to-back  (lean; reaches
           OPTIMAL even on a 2-vCPU host)
  PHASE 3  (gaps=True, fast host only) lock quality, minimize teacher within-day
           gaps. Off by default — the per-period gap model is too heavy for
           CP-SAT here and degrades spread/convergence on the free host.
"""
import math
import re
import threading
import time
import warnings
from collections import defaultdict
from ortools.sat.python import cp_model


def _indexed_bells(school):
    """Match resolveSolverBells for legacy exports without mutating the request."""
    def indexed(bell):
        if not isinstance(bell, dict) or not isinstance(bell.get("periods"), list):
            return bell
        rows = []
        for i, row in enumerate(bell["periods"], 1):
            if row.get("index") is None:
                row = dict(row, index=i)
                if row.get("isTeaching") is None:
                    row["isTeaching"] = str(row.get("label", "")).lower() != "break"
            rows.append(row)
        return dict(bell, periods=rows)

    bells = [indexed(b) for b in school.get("bells") or []]
    bell = indexed(school.get("bell"))
    if bells and (not isinstance(bell, dict) or not bell.get("periods")):
        bell = next((b for b in bells if b.get("id") == bell), bells[0])
    return dict(school, bell=bell, bells=bells)


def _teaching_periods(school):
    bell = school.get("bell")
    if not isinstance(bell, dict) or not bell.get("periods"):
        bells = school.get("bells")
        if isinstance(bells, list) and bells:
            if isinstance(bell, str):
                found = next((b for b in bells if isinstance(b, dict) and b.get("id") == bell), None)
                bell = found or bells[0]
            else:
                bell = bells[0]
    ps = []
    if isinstance(bell, dict) and bell.get("periods"):
        ps = [p for p in bell["periods"] if p.get("isTeaching", True) is not False]
    if not ps:
        dp = int(school.get("periodsPerDay") or 8)
        return list(range(1, dp + 1))
    return [p["index"] for p in ps]


def _cap_early(v):
    """Numeric view of a limit that may be "", "*", "i" or a string number."""
    if v is None or v == "" or v == "*" or v == "i":
        return None
    try:
        n = int(v)
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def _compile_time_map(pos, days, ppd):
    """Port of relation_enforcer.compileTimeMap: per-day period bitmasks."""
    full = (1 << min(ppd, 31)) - 1 if ppd < 31 else 0x7FFFFFFF
    out = [full] * max(1, days)
    if pos is None or pos == "":
        return out
    if isinstance(pos, dict):
        try:
            lo, hi = int(pos.get("from")), int(pos.get("to"))
        except (TypeError, ValueError):
            return out
        mask = 0
        for p in range(max(1, lo), min(ppd, hi) + 1):
            mask |= 1 << (p - 1)
        return [mask] * max(1, days)
    if isinstance(pos, str):
        s = pos.strip()
        if not s or any(c not in "01" for c in s):
            return out
        if len(s) <= ppd:
            mask = 0
            for i, ch in enumerate(s):
                if ch == "1":
                    mask |= 1 << i
            return [mask] * max(1, days)
        if len(s) >= days * ppd:
            res = []
            for d in range(days):
                mask = 0
                for p in range(ppd):
                    if s[d * ppd + p] == "1":
                        mask |= 1 << p
                res.append(mask)
            return res
    return out


def _banned_day_masks(pos, days, ppd):
    """a_32/a_33 banned cells: bitstring = checked cells; list/range = banned
    1-based periods on every day (mirrors csp_solver._bannedDayMasks)."""
    if isinstance(pos, str) and pos.strip() and all(c in "01" for c in pos.strip()) \
            and len(pos.strip()) >= ppd:
        return _compile_time_map(pos, days, ppd)
    out = [0] * max(1, days)

    def add_period(n):
        if n is not None and 1 <= n <= ppd:
            bit = 1 << (n - 1)
            for d in range(len(out)):
                out[d] |= bit

    if isinstance(pos, list):
        for v in pos:
            try:
                add_period(int(v))
            except (TypeError, ValueError):
                pass
    elif isinstance(pos, str):
        for tok in pos.split(","):
            tok = tok.strip()
            if not tok:
                continue
            m_ = re.match(r"^(\d+)\s*-\s*(\d+)$", tok)
            if m_:
                for p in range(int(m_.group(1)), int(m_.group(2)) + 1):
                    add_period(p)
            else:
                try:
                    add_period(int(tok))
                except ValueError:
                    pass
    elif isinstance(pos, dict):
        try:
            for p in range(int(pos.get("from")), int(pos.get("to")) + 1):
                add_period(p)
        except (TypeError, ValueError):
            pass
    return out


def _calendar_mask(school, lesson, kind):
    own = lesson.get("weekMask" if kind == "week" else "termMask")
    if own is not None:
        return int(own) & 0xFFFFFFFF
    defs = school.get("weeksDefs" if kind == "week" else "termsDefs") or []
    def_id = lesson.get("weeksDefId" if kind == "week" else "termsDefId")
    defn = next((d for d in defs if d and d.get("id") == def_id), None)
    if defn is not None:
        raw = defn.get("bits")
        if raw is None:
            raw = defn.get("weeks") if kind == "week" else defn.get("terms")
        raw = "" if raw is None else str(raw)
    else:
        raw = str(lesson.get("weeks" if kind == "week" else "terms") or "")
    raw = raw.strip()
    if not raw:
        return 0x7FFFFFFF
    mask = 0
    for group in raw.split(","):
        g = group.strip()
        for i, ch in enumerate(g):
            if ch == "1":
                mask |= 1 << i
    return mask


def _lesson_rooms_py(lesson):
    rooms = []
    for key in ("_lessonRoomIds", "classroomIdsExpanded", "requiredRoomIds"):
        for r in lesson.get(key) or []:
            if r not in rooms:
                rooms.append(r)
    if lesson.get("preferredRoomId") and lesson["preferredRoomId"] not in rooms:
        rooms.append(lesson["preferredRoomId"])
    return rooms


def _options_match_py(opts, lesson, school):
    if not opts:
        return True
    span = max(1, int(lesson.get("periodsPerCard") or lesson.get("lessonLength")
                      or (2 if lesson.get("isLabDouble") else 1)))
    lengths = opts.get("lengths") or []
    if lengths and not any(span >= 3 if n >= 3 else span == n for n in lengths):
        return False
    groups = lesson.get("groupIds") or []
    if opts.get("entireClassOnly") and groups:
        return False
    if opts.get("dividedOnly") and not groups:
        return False
    if opts.get("joinedOnly") and len(lesson.get("classIds") or []) <= 1:
        return False
    for key, kind in (("weekIds", "week"), ("termIds", "term")):
        want_ids = opts.get(key) or []
        if want_ids:
            want = 0
            for w in want_ids:
                want |= 1 << (int(w) - 1)
            if not (_calendar_mask(school, lesson, kind) & want):
                return False
    return True


def _side_matchers_py(school, rel):
    """Port of relation_enforcer.relationSideMatchers (isA/isB predicates)."""
    def side(subjects, classes, teachers, classrooms, opts):
        S = {x for x in (subjects or []) if x}
        C = {x for x in (classes or []) if x}
        T = {x for x in (teachers or []) if x}
        R = {x for x in (classrooms or []) if x}

        def match(lesson):
            if not lesson:
                return False
            if S and lesson.get("subjectId") not in S:
                return False
            if C and not (set(lesson.get("classIds") or []) & C):
                return False
            if T and not (set(lesson.get("teacherIds") or []) & T):
                return False
            if R:
                rooms = _lesson_rooms_py(lesson)
                if rooms and not (set(rooms) & R):
                    return False
            return _options_match_py(opts, lesson, school)

        return match

    return (side(rel.get("subjectids"), rel.get("classids"), rel.get("teacherids"),
                 rel.get("classroomids"), rel.get("optionsA")),
            side(rel.get("subject2ids"), rel.get("class2ids"), rel.get("teacher2ids"),
                 rel.get("classroom2ids"), rel.get("optionsB")))


def _follow_matchers_py(school, rel):
    """Port of relation_enforcer.followSideMatchers: (isA, isB, has side-B filters)."""
    s1, s2 = rel.get("subjectids") or [], rel.get("subject2ids") or []
    has_b = bool(rel.get("class2ids") or rel.get("teacher2ids") or rel.get("classroom2ids")
                 or rel.get("optionsB"))
    side_a, side_b = _side_matchers_py(school, {
        **rel,
        "subjectids": s1 if s2 else s1[:1],
        "subject2ids": s2 or s1[1:2],
        "class2ids": rel.get("class2ids") or rel.get("classids"),
        "teacher2ids": rel.get("teacher2ids") if has_b else rel.get("teacherids"),
        "classroom2ids": rel.get("classroom2ids") if has_b else rel.get("classroomids"),
    })
    whole = {g.get("id") for g in school.get("groups") or []
             if g.get("entireClass") or g.get("entireclass")} if rel.get("dividedOnly") else None

    def divided(lesson):
        return whole is None or any(g not in whole for g in lesson.get("groupIds") or [])

    return (lambda L: divided(L) and side_a(L), lambda L: divided(L) and side_b(L), has_b)


_APPLYTO_KEYS = {
    "teachers", "classes", "global", "subjects_classes", "classrooms", "students",
    "grades", "groups", "teachers_classes", "teachers_grades", "subjects",
    "section_numbers", "subjects_section_numbers", "classes_incl_empty_seminars",
    "lessons",
}


def _normalize_applyto_py(val):
    if val is None or val == "":
        return None
    key = str(val).strip().lower()
    return key if key in _APPLYTO_KEYS else None


_ADV_GLOBAL_DEFAULT_PY = {
    "a_15", "a_16", "a_36", "a_39", "a_43", "a_50", "a_51", "a_24", "a_25", "a_58", "a_79",
}
_ADV_PAIR_PY = {
    "a_1", "a_11", "a_14", "a_21", "a_22", "a_30", "a_34",
    "a_40", "a_41", "a_42", "a_49", "a_76", "a_82", "a_83",
}


def _adv_side_lessons_py(school, rel, lesson_rows=None):
    """(A lessons, B lessons) mirroring csp_solver buildModel matching."""
    is_a, is_b = _side_matchers_py(school, rel)
    has_b_spec = bool([x for x in (rel.get("subject2ids") or []) if x]
                      or (rel.get("class2ids") or []) or (rel.get("teacher2ids") or [])
                      or (rel.get("classroom2ids") or [])
                      or (rel.get("optionsB") and rel.get("optionsB")))
    subjects = [x for x in (rel.get("subjectids") or []) if x]
    legacy_b = subjects[1] if (not has_b_spec and len(subjects) > 1) else None
    ra, rb = [], []
    for lesson in (school.get("lessons") or []) if lesson_rows is None else lesson_rows:
        side_a = is_a(lesson)
        if has_b_spec:
            side_b = is_b(lesson)
        elif legacy_b:
            side_b = lesson.get("subjectId") == legacy_b
        elif rel.get("typ") in _ADV_PAIR_PY:
            side_b = side_a
        else:
            side_b = False
        if side_a:
            ra.append(lesson)
        if side_b:
            rb.append(lesson)
    return ra, rb


def _bucket_keys_py(school, rel, lesson, room_id=None):
    """Apply-to bucket keys for one lesson (mirror of _bucketsForOccurrence)."""
    scope = _normalize_applyto_py(rel.get("applyto")) or (
        "global" if rel.get("typ") in _ADV_GLOBAL_DEFAULT_PY
        else "teachers" if rel.get("typ") == "a_84" else "classes")
    class_ids = lesson.get("classIds") or []
    rel_teachers = {x for x in (rel.get("teacherids") or []) if x}
    teachers = [t for t in (lesson.get("teacherIds") or [])
                if not rel_teachers or t in rel_teachers]
    subj = lesson.get("subjectId")
    class_by_id = {c["id"]: c for c in school.get("classes") or []}

    def grade_of(cid):
        c = class_by_id.get(cid) or {}
        return str(c.get("grade") if c.get("grade") is not None else c.get("_grade") or "")

    if scope == "global":
        return ["G"]
    if scope == "teachers":
        return [f"t:{t}" for t in teachers]
    if scope == "subjects":
        return [f"s:{subj}"]
    if scope == "subjects_classes":
        return [f"{cid}:{subj}" for cid in class_ids]
    if scope == "teachers_classes":
        return [f"{t}:{cid}" for t in teachers for cid in class_ids]
    if scope == "teachers_grades":
        seen, out = set(), []
        for t in teachers:
            for cid in class_ids:
                k = f"{t}:{grade_of(cid)}"
                if k not in seen:
                    seen.add(k)
                    out.append(k)
        return out
    if scope == "grades":
        seen, out = set(), []
        for cid in class_ids:
            g = grade_of(cid)
            if g not in seen:
                seen.add(g)
                out.append(f"g:{g}")
        return out
    if scope == "groups":
        group_by_id = {g["id"]: g for g in school.get("groups") or []}
        out = []
        for cid in class_ids:
            gids = [gid for gid in (lesson.get("groupIds") or [])
                    if group_by_id.get(gid, {}).get("classId") == cid]
            if gids:
                out += [f"{cid}:{gid}" for gid in gids]
            else:
                out.append(f"{cid}:__entire__")
        return out
    if scope == "classrooms":
        return [f"r:{room_id}"] if room_id else []
    if scope == "students":
        return [f"st:{sid}" for sid in (lesson.get("studentIds") or [])]
    if scope == "section_numbers":
        return [f"sec:{lesson.get('sectionNumber') or 0}"]
    if scope == "subjects_section_numbers":
        return [f"{subj}:{lesson.get('sectionNumber') or 0}"]
    if scope == "lessons":
        return [lesson.get("id")]
    return list(class_ids)


_TIER_NAMES_PY = ["optimal", "normal", "bad", "emergency"]


def _tier_value_py(v):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return max(0, min(3, int(v)))
    name = str(v or "").lower()
    return _TIER_NAMES_PY.index(name) if name in _TIER_NAMES_PY else None


def _expand_room_tiers_py(school, lesson):
    out = {}
    subject = next((s for s in school.get("subjects") or []
                    if s.get("id") == lesson.get("subjectId")), None)
    declared = lesson.get("roomTiers") if lesson.get("roomTiers") else (
        (subject or {}).get("roomTiers") or {})
    class_by_id = {c["id"]: c for c in school.get("classes") or []}
    all_rooms = school.get("classrooms") or []

    def add(room_id, tier):
        if room_id and tier is not None:
            out[room_id] = tier

    for key, raw in (declared or {}).items():
        tier = _tier_value_py(raw)
        if tier is None:
            continue
        if key == "@home":
            for cid in lesson.get("classIds") or []:
                c = class_by_id.get(cid) or {}
                for rid in c.get("classroomIds") or c.get("_classroomIds") or []:
                    add(rid, tier)
        elif key == "@teacher":
            teacher_by_id = {t["id"]: t for t in school.get("teachers") or []}
            for tid in lesson.get("teacherIds") or []:
                for rid in (teacher_by_id.get(tid) or {}).get("classroomIds") or []:
                    add(rid, tier)
        elif key == "@shared":
            for rm in all_rooms:
                if rm.get("isShared"):
                    add(rm["id"], tier)
        elif key == "@subject":
            for rm in all_rooms:
                if lesson.get("subjectId") in (rm.get("allowedSubjectIds") or []):
                    add(rm["id"], tier)
        else:
            add(key, tier)
    return out


def _room_tier_py(school, lesson, room_id):
    """Tier value 0 optimal .. 3 emergency for (lesson, room), JS parity."""
    if not room_id or not lesson:
        return 1
    expanded = _expand_room_tiers_py(school, lesson)
    if room_id in expanded:
        return expanded[room_id]
    declared = bool(lesson.get("roomTiers")) or bool(
        next((s for s in school.get("subjects") or []
              if s.get("id") == lesson.get("subjectId")), {}).get("roomTiers"))
    if not declared and room_id == lesson.get("preferredRoomId") and (
            len(lesson.get("_lessonRoomIds") or []) > 1
            or len(lesson.get("classroomIdsExpanded") or []) > 1):
        return 0
    return 1


def _holiday_blocked_cells(school, week_count, term_count):
    """Port of time_off.holidayBlockedCells: set of (week, term, weekday)."""
    cells = set()
    holidays = school.get("holidays") or []
    if not holidays:
        return cells
    day_defs = school.get("daysDefs") or school.get("days") or []

    def _mask(raw):
        mask = 0
        for g in str(raw or "").split(","):
            for i, ch in enumerate(g.strip()):
                if ch == "1":
                    mask |= 1 << i
        return mask

    def _resolve(h, kind, count):
        all_ = set(range(count))
        raw_id = h.get("weeksDefId", h.get("week")) if kind == "week" else h.get("termsDefId", h.get("term"))
        raw_idx = h.get("weekIndex") if kind == "week" else h.get("termIndex")
        if raw_idx is not None:
            try:
                i = int(raw_idx)
                return {i} if 0 <= i < count else set()
            except (TypeError, ValueError):
                return all_
        if raw_id is not None and raw_id != "":
            if isinstance(raw_id, int) or str(raw_id).isdigit():
                i = int(raw_id)
                return {i} if 0 <= i < count else set()
            defs = (school.get("weeksDefs") or school.get("weeks") or []) if kind == "week" \
                else (school.get("termsDefs") or school.get("terms") or [])
            idx = next((i for i, d in enumerate(defs) if d.get("id") == raw_id), -1)
            if idx < 0:
                return all_
            d = defs[idx]
            mask = _mask(d.get("bits", d.get("weeks" if kind == "week" else "terms", "")))
            out = {i for i in range(count) if (mask >> i) & 1}
            return out or {idx if idx < count else 0}
        return all_

    import datetime as _dt
    for h in holidays:
        if not isinstance(h, dict):
            continue
        weekdays = set()
        if isinstance(h.get("day"), (int, float)):
            weekdays.add(int(h["day"]))
        for d in h.get("days") or []:
            try:
                weekdays.add(int(d))
            except (TypeError, ValueError):
                pass
        if h.get("dayPattern"):
            d = next((x for x in day_defs if x.get("id") == h["dayPattern"]), None)
            if d:
                mask = _mask(d.get("bits", d.get("days", "")))
                weekdays.update(i for i in range(7) if (mask >> i) & 1)
        if not weekdays and h.get("startDate"):
            try:
                dt = _dt.date.fromisoformat(str(h["startDate"])[:10])
                weekdays.add(dt.weekday())  # Mon=0, matches JS (getUTCDay+6)%7
            except ValueError:
                pass
        if not weekdays:
            continue
        for w in _resolve(h, "week", week_count):
            for t in _resolve(h, "term", term_count):
                for d in weekdays:
                    cells.add((w, t, d))
    return cells


def _student_indexes_for_lesson(school, lesson):
    """Student indexes a lesson applies to (enrolled in its subject and the
    student's class matches the lesson's classes) — mirror of
    student_blocks.js studentIndexesForLesson."""
    if not lesson or lesson.get("subjectId") is None:
        return []
    students = school.get("students") or []
    idx_by_id = {s["id"]: i for i, s in enumerate(students)}
    explicit = lesson.get("studentIds") or []
    if explicit:
        out, seen = [], set()
        for sid in explicit:
            si = idx_by_id.get(sid)
            if si is not None and si not in seen:
                seen.add(si)
                out.append(si)
        return out
    out, seen = [], set()
    for e in school.get("studentSubjects") or []:
        if not e or e.get("subjectId") != lesson.get("subjectId") or e.get("studentId") is None:
            continue
        si = idx_by_id.get(e["studentId"])
        if si is None or si in seen:  # duplicate enrollment rows must not double-count
            continue
        stu = students[si]
        lclasses = lesson.get("classIds") or []
        if stu.get("classId") and lclasses and stu["classId"] not in lclasses:
            continue
        seen.add(si)
        out.append(si)
    return out


def _build_option_blocks_py(school):
    """Greedy block colouring — mirror of student_blocks.buildOptionBlocks."""
    by_student = {}
    for e in school.get("studentSubjects") or []:
        if not e or e.get("studentId") is None or e.get("subjectId") is None:
            continue
        by_student.setdefault(e["studentId"], set()).add(e["subjectId"])
    counts = {}
    for subs in by_student.values():
        for s in subs:
            counts[s] = counts.get(s, 0) + 1
    electives = [sid for sid, _ in sorted(counts.items(), key=lambda kv: (-kv[1], str(kv[0])))]
    blocks = []
    for sid in electives:
        takers = {stu for stu, subs in by_student.items() if sid in subs}
        placed = False
        for b in blocks:
            if not (takers & b["students"]):
                b["subjects"].add(sid)
                b["students"] |= takers
                placed = True
                break
        if not placed:
            blocks.append({"subjects": {sid}, "students": set(takers)})
    return [{"id": f"block-{i + 1}", "name": f"Block {i + 1}",
             "subjectIds": sorted(b["subjects"])} for i, b in enumerate(blocks)]


def _student_clashes_py(school, assignment):
    """Per-student double-bookings — mirror of student_blocks.studentClashes."""
    lesson_by_id = {L["id"]: L for L in school.get("lessons") or []}
    students = school.get("students") or []
    per_slot = {}
    for c in assignment or []:
        lesson = lesson_by_id.get(c.get("lessonId"))
        if not lesson:
            continue
        sis = _student_indexes_for_lesson(school, lesson)
        if not sis:
            continue
        wk, tm = _calendar_scope(school, lesson)
        span = max(1, int(c.get("span") or lesson.get("periodsPerCard") or lesson.get("lessonLength")
                          or (2 if lesson.get("isLabDouble") else 1)))
        for off in range(span):
            for si in sis:
                per_slot.setdefault((si, c["day"], c["period"] + off), []).append(
                    (c["lessonId"], wk, tm))
    def _slices_overlap(a, b):
        # Empty scope set = unrestricted on that axis.
        return (not a[1] or not b[1] or a[1] & b[1]) and (not a[2] or not b[2] or a[2] & b[2])

    out = []
    for (si, d, p), entries in sorted(per_slot.items()):
        if len({e[0] for e in entries}) < 2:
            continue
        # Slice-disjoint lessons (e.g. Week A vs Week B) never clash.
        if not any(entries[a][0] != entries[b][0] and _slices_overlap(entries[a], entries[b])
                   for a in range(len(entries)) for b in range(a + 1, len(entries))):
            continue
        out.append({"studentId": students[si]["id"] if si < len(students) else str(si),
                    "day": d, "period": p,
                    "lessonIds": sorted({e[0] for e in entries})})
    return out


def _assign_supervisions_py(school, assignment):
    """Port of js/solver/supervision_assign.js (see that module for the model).
    Returns (rows, unfilled) — rows are classroomsupervisions-shaped dicts."""
    bell = school.get("bell") if isinstance(school.get("bell"), dict) else {}
    if not bell.get("periods"):
        bells = school.get("bells") or []
        bell = bells[0] if bells else {}
    bell_periods = bell.get("periods") or []
    bell_breaks = [p for p in bell_periods if p.get("isTeaching") is False]
    rooms = [r for r in (school.get("classrooms") or []) if r.get("needsSupervision")]
    # Demand slots: bell break periods, else school.breaks entries
    # (period = break index, duty during the break after that period).
    break_defs = []  # (period, start, end, from_breaks_entity)
    for bp in bell_breaks:
        break_defs.append((bp["index"], bp.get("start"), bp.get("end"), False))
    if not break_defs:
        for br in school.get("breaks") or []:
            try:
                idx = int(br.get("break", br.get("index", br.get("period"))))
            except (TypeError, ValueError):
                continue
            break_defs.append((idx, br.get("starttime", br.get("start")),
                               br.get("endtime", br.get("end")), True))
    if not break_defs or not rooms:
        return [], []
    crit = (school.get("settings") or {}).get("supervisionCriteria") or {}
    ndays = int(school.get("daysPerWeek") or len(school.get("days") or []) or 6)

    def _minutes(p):
        def parse(s):
            if isinstance(s, str):
                mm = re.match(r"^(\d{1,2}):(\d{2})", s)
                if mm:
                    return int(mm.group(1)) * 60 + int(mm.group(2))
            return None
        a, b = parse(p.get("start")), parse(p.get("end"))
        if a is not None and b is not None and b > a:
            return b - a
        return int((school.get("settings") or {}).get("supervisionMinutesPerDuty") or 15)

    def _num(v):
        if v is None or v in ("", "*", "i"):
            return None
        try:
            n = int(v)
        except (TypeError, ValueError):
            return None
        return n if n > 0 else None

    def _mark(t, day, period):
        off = t.get("timeOff")
        if isinstance(off, list):
            row = off[day] if day < len(off) else None
            return row[period - 1] if isinstance(row, list) and 0 < period <= len(row) else None
        if isinstance(off, dict):
            return off.get(f"{day}_{period}")
        return None

    lesson_by_id = {L["id"]: L for L in school.get("lessons") or []}
    same_day = {}
    for c in assignment or []:
        k = (c.get("lessonId"), c.get("day"))
        same_day[k] = same_day.get(k, 0) + 1
    teaching = set()
    for c in assignment or []:
        L = lesson_by_id.get(c.get("lessonId"))
        if not L:
            continue
        span = max(1, int(c.get("span") or L.get("periodsPerCard") or L.get("lessonLength")
                         or (2 if L.get("isLabDouble") else 1)))
        rows_p = list(range(c["period"], c["period"] + span)) \
            if span > 1 and (c.get("span") or same_day.get((c["lessonId"], c["day"])) == 1) else [c["period"]]
        for tid in L.get("teacherIds") or []:
            for p in rows_p:
                teaching.add((tid, c["day"], p))

    prev_teach, next_teach = {}, {}
    for i, p in enumerate(bell_periods):
        prev = next((bell_periods[j]["index"] for j in range(i - 1, -1, -1)
                     if bell_periods[j].get("isTeaching") is not False), None)
        nxt = next((bell_periods[j]["index"] for j in range(i + 1, len(bell_periods))
                    if bell_periods[j].get("isTeaching") is not False), None)
        prev_teach[p["index"]], next_teach[p["index"]] = prev, nxt
    first_idx = bell_periods[0]["index"] if bell_periods else None
    last_idx = bell_periods[-1]["index"] if bell_periods else None

    class T:
        pass

    teachers = []
    for t in school.get("teachers") or []:
        cons = t.get("constraints") or {}
        o = T()
        o.id = t["id"]
        o.raw = t
        o.min_count = _num(t.get("supervisionMinCount", cons.get("supervisionMinCount")))
        o.max_count = _num(t.get("supervisionMaxCount", cons.get("supervisionMaxCount")))
        o.min_minutes = _num(t.get("supervisionMinMinutes", cons.get("supervisionMinMinutes")))
        o.max_minutes = _num(t.get("supervisionMaxMinutes", cons.get("supervisionMaxMinutes")))
        o.count, o.minutes, o.per_day = 0, 0, {}
        teachers.append(o)
    by_id = {t.id: t for t in teachers}
    booked = set()
    minutes_by_period = {p["index"]: _minutes(p) for p in bell_periods}
    for s in school.get("classroomsupervisions") or []:
        t = by_id.get(s.get("teacherid"))
        if t is None or s.get("day") is None or s.get("period") is None:
            continue
        t.count += 1
        t.minutes += minutes_by_period.get(s["period"], 15)
        t.per_day[s["day"]] = t.per_day.get(s["day"], 0) + 1
        booked.add((t.id, s["day"], s["period"]))

    def eligible(t, day, period, from_breaks=False):
        if (t.id, day, period) in booked:
            return False
        if not from_breaks and (t.id, day, period) in teaching:
            return False
        if crit.get("noSupervisionOnTimeOff") is not False and _mark(t.raw, day, period) == "unavailable":
            return False
        if crit.get("avoidFirstPeriod") and period == first_idx:
            return False
        if crit.get("avoidLastPeriod") and period == last_idx:
            return False
        if crit.get("avoidAdjacentLessons"):
            if from_breaks:
                pv = period
                nx = next((tp for tp in sorted({p["index"] for p in bell_periods
                                                  if p.get("isTeaching") is not False})
                           if tp > period), None)
            else:
                pv, nx = prev_teach.get(period), next_teach.get(period)
            if pv is not None and (t.id, day, pv) in teaching:
                return False
            if nx is not None and (t.id, day, nx) in teaching:
                return False
        if t.max_count is not None and t.count >= t.max_count:
            return False
        if t.max_minutes is not None and t.minutes >= t.max_minutes:
            return False
        if crit.get("maxPerTeacherPerDay", 0) and t.per_day.get(day, 0) >= crit["maxPerTeacherPerDay"]:
            return False
        if crit.get("maxPerTeacherWeek", 0) and t.count >= crit["maxPerTeacherWeek"]:
            return False
        return True

    slots = []
    for d in range(ndays):
        for (bidx, bstart, bend, from_breaks) in break_defs:
            for r in rooms:
                slots.append((d, bidx, r["id"], _minutes({"start": bstart, "end": bend}), from_breaks))
    slots.sort(key=lambda s: (s[0], s[1], str(s[2])))
    rows, unfilled = [], []
    for (d, period, rid, mins, from_breaks) in slots:
        cands = [t for t in teachers if eligible(t, d, period, from_breaks)]
        if not cands:
            unfilled.append({"classroomid": rid, "day": d, "period": period})
            continue

        def deficit(t):
            return max(0, (t.min_count or 0) - t.count) * 1000 + max(0, (t.min_minutes or 0) - t.minutes)

        cands.sort(key=lambda t: (-deficit(t), t.count, t.minutes, str(t.id)))
        pick = cands[0]
        pick.count += 1
        pick.minutes += mins
        pick.per_day[d] = pick.per_day.get(d, 0) + 1
        booked.add((pick.id, d, period))
        rows.append({"id": f"sup-gen-{len(rows) + 1}", "classroomid": rid,
                     "teacherid": pick.id, "day": d, "period": period, "source": "generated"})
    return rows, unfilled


def _lesson_ids_matching(school, rel):
    """Lesson ids in a relation's scope: subject sets A/B intersected with classes."""
    a_set = {x for x in (rel.get("subjectids") or []) if x}
    b_set = {x for x in (rel.get("subject2ids") or []) if x}
    subjects = a_set | b_set
    class_set = {x for x in (rel.get("classids") or []) if x}
    out = []
    for L in (school.get("lessons") or []):
        if subjects and L.get("subjectId") not in subjects:
            continue
        if class_set and not (set(L.get("classIds") or []) & class_set):
            continue
        out.append(L["id"])
    return out


def _division_tag(group):
    try:
        return int(group.get("divisionTag") or 0)
    except (TypeError, ValueError):
        return 0


def _parallel_shape(lesson):
    if lesson.get("cardPatterns"):
        return tuple(lesson["cardPatterns"][0])
    try:
        span = float(lesson.get("periodsPerCard") or (2 if lesson.get("isLabDouble") else 1))
        ppw = float(lesson.get("periodsPerWeek") or 0)
    except (TypeError, ValueError):
        return None
    if not span.is_integer() or span < 1 or ppw < span:
        return None
    count = ppw / span
    return (int(span),) * int(count) if count.is_integer() else None


def _calendar_scope(school, lesson):
    scope = []
    for field in ("weeks", "terms"):
        defn = next((d for d in school.get(f"{field}Defs") or [] if d.get("id") == lesson.get(f"{field}DefId")), {})
        bits = defn.get("bits") or defn.get(field) or ",".join(defn.get("vals") or []) or lesson.get(field) or ""
        scope.append({i for row in str(bits).split(",") for i, bit in enumerate(row.strip()) if bit == "1"})
    return scope


def _parallel_sets(school):
    by_id = {lesson["id"]: lesson for lesson in school["lessons"]}
    for rel in school.get("relations") or []:
        if rel.get("typ") != "n_18" or rel.get("disabled"):
            continue
        ids = list(dict.fromkeys(rel.get("lessonids") or []))
        members = [by_id[lid] for lid in ids if lid in by_id]
        shape = _parallel_shape(members[0]) if len(members) >= 2 else None
        if not shape or len(ids) != len(members) or any(_parallel_shape(lesson) != shape for lesson in members):
            warnings.warn(f"Parallel subgroups require equal occurrence counts and spans: {ids}", stacklevel=2)
            shape = None
        yield members, shape


def _lesson_spans(lesson):
    if lesson.get("cardPatterns"):
        return lesson["cardPatterns"][0]
    length = int(lesson.get("periodsPerCard") or lesson.get("periodspercard")
                 or lesson.get("lessonLength") or (2 if lesson.get("isLabDouble") else 1))
    ppw = int(lesson.get("periodsPerWeek") or 0)
    return [length] * (max(1, round(ppw / length)) if ppw > 0 else 0)


def _match_card_spans(spans, cards):
    available = sorted(cards, key=lambda c: (not c.get("locked"), c["day"], c["period"]))
    matched = []
    for span in spans:
        index = next((i for i, c in enumerate(available) if (c.get("span") or 1) == span), None)
        matched.append(available.pop(index) if index is not None else None)
    return matched


def build_and_solve(school, time_limit_sec=30, num_workers=8, seed=1,
                    progress_fn=None, cancel_check=None, soft=True, gaps=False, progress_total_fn=None):
    from collections import Counter
    from itertools import product
    from time import monotonic

    school = _indexed_bells(school)
    options = (num_workers, seed, progress_fn, cancel_check, soft, gaps, progress_total_fn)
    lessons = school.get("lessons") or []
    if not any(l.get("cardPatterns") for l in lessons):
        return _solve_fixed_patterns(school, time_limit_sec, *options)

    def incompatible(message):
        return {
            "status": "ERROR", "assignment": [],
            "stats": {"placed": 0, "unplaced": sum(len(_lesson_spans(l)) for l in lessons),
                      "hardConflicts": 1, "softScore": 0, "cpStatus": "INFEASIBLE", "cardPatternVersion": 1},
            "violations": [{"message": message}],
        }

    locks = defaultdict(Counter)
    lock_starts = Counter()
    for card in school.get("cards") or []:
        if card.get("locked") and card.get("day") is not None and card.get("period") is not None:
            lid = re.sub(r"#\d+$", "", str(card["lessonId"]))
            span = card.get("span") or 1
            locks[lid][span] += 1
            lock_starts[(lid, card["day"], card["period"], span)] += 1
    indexes, choices = [], []
    for i, lesson in enumerate(lessons):
        if not lesson.get("cardPatterns"):
            continue
        patterns = []
        for spans in lesson["cardPatterns"]:
            if (not spans or any(type(span) is not int or not 1 <= span <= 30 for span in spans)
                    or sum(spans) != float(lesson["periodsPerWeek"])):
                raise ValueError("Each card pattern must contain positive lengths adding up to periods per week")
            pattern = tuple(sorted(spans))
            if not (locks[lesson["id"]] - Counter(pattern)) and pattern not in patterns:
                patterns.append(pattern)
        if not patterns:
            return incompatible("Locked cards do not match any of the lesson's card length patterns.")
        indexes.append(i)
        choices.append(patterns)

    parallel_ids = [
        list(dict.fromkeys(rel.get("lessonids") or []))
        for rel in school.get("relations") or [] if rel.get("typ") == "n_18" and not rel.get("disabled")
    ]

    count = math.prod(map(len, choices))
    started = monotonic()
    best, best_score = None, None
    for tried, patterns in enumerate(product(*choices)):
        remaining = time_limit_sec - (monotonic() - started)
        if tried and (remaining <= 0 or (cancel_check and cancel_check())):
            break
        branch_lessons = lessons.copy()
        for i, spans in zip(indexes, patterns):
            branch_lessons[i] = {**lessons[i], "cardPatterns": [spans]}
        if parallel_ids:
            by_id = {lesson["id"]: lesson for lesson in branch_lessons}
            groups = [[by_id[lid] for lid in ids if lid in by_id] for ids in parallel_ids]
            if any(len(group) > 1 and any(l.get("cardPatterns") for l in group)
                   and len({_parallel_shape(l) for l in group}) != 1 for group in groups):
                continue
        budget = time_limit_sec if count == 1 else max(0.01, remaining / min(8, count - tried))
        result = _solve_fixed_patterns({**school, "lessons": branch_lessons}, budget, *options)
        stats = result["stats"]
        assigned_starts = Counter((c["lessonId"], c["day"], c["period"], c["span"])
                                  for c in result["assignment"] if "span" in c)
        score = (sum((assigned_starts & lock_starts).values()),
                  stats["unplaced"] == 0 and stats["hardConflicts"] == 0,
                 sum(c.get("span", 1) for c in result["assignment"]),
                 -stats["hardConflicts"], stats["softScore"])
        if best_score is None or score > best_score:
            best, best_score = result, score
    if best is None:
        return incompatible("Parallel lessons need the same card length pattern.")
    best["stats"]["wallSec"] = round(monotonic() - started, 2)
    best["stats"]["cardPatternVersion"] = 1
    return best


def _leading_int(value):
    """Match parseInt: "30" -> 30, "*" or blank -> None."""
    found = re.match(r"\s*[-+]?\d+", str(value)) if value is not None else None
    return int(found.group()) if found else None


def _first_int(*values):
    return next((n for n in map(_leading_int, values) if n is not None), None)


def _lesson_students(school, lesson, groups_by_id, classes_by_id):
    """Headcount, mirroring lessonStudentCount in js/solver/constraints.js."""
    direct = _first_int(lesson.get("studentCount"), lesson.get("maxstudents"), lesson.get("maxStudents"))
    if direct is not None:
        return direct
    for ids, rows in ((lesson.get("groupIds"), groups_by_id), (lesson.get("classIds"), classes_by_id)):
        total = sum(_leading_int((rows.get(i) or {}).get("studentCount")) or 0 for i in ids or [])
        if total > 0:
            return total
    return 0


def _room_limits(room):
    """(lessons at once, students at once or 0 for no limit)."""
    cons = room.get("constraints") or {}
    lessons = _first_int(room.get("maxConcurrentLessons"), cons.get("maxCardsPos"))
    lessons = max(1, lessons) if lessons is not None else (99 if room.get("isShared") else 1)
    return lessons, _first_int(room.get("capacity"), cons.get("maxStudentsPos")) or 0


def _lesson_rooms(lesson, rooms_by_id):
    """Rooms a lesson may use, and whether it must have one.

    Same order as the browser: pinned list, chosen list, imported list, then
    the single preferred room, then any room of the required type. A required
    type also narrows an explicit list; a room with no type is not refused.
    """
    wanted = lesson.get("requiredRoomType")
    rooms = list(lesson.get("requiredRoomIds") or lesson.get("classroomIdsExpanded")
                 or lesson.get("_lessonRoomIds") or [])
    if not rooms and lesson.get("preferredRoomId") in rooms_by_id:
        rooms = [lesson["preferredRoomId"]]
    if not wanted:
        return rooms, False
    if not rooms:
        return [r for r, row in rooms_by_id.items() if row.get("roomType") == wanted], True
    return [r for r in rooms if (rooms_by_id.get(r) or {}).get("roomType") in (None, "", wanted)], True


def _rooms_per_card(lesson, sessions, locked):
    """Port of constraints.roomsPerCard: each session's own rooms, or None."""
    lists = lesson.get("classroomIdsByCard")
    if not isinstance(lists, list) or not any(lists):
        return None
    left = [[r for r in (rooms or []) if r] for rooms in lists]
    out = [None] * sessions
    for i, card in enumerate(locked[:sessions]):
        room = (card or {}).get("classroomId")
        if not room:
            continue
        at = next((n for n, rooms in enumerate(left) if room in rooms), None)
        out[i] = [room] if at is None else left.pop(at)
    return [rooms if rooms is not None else (left.pop(0) if left else []) for rooms in out]


def _solve_fixed_patterns(school, time_limit_sec, num_workers, seed,
                          progress_fn, cancel_check, soft, gaps, progress_total_fn):
    started = time.monotonic()
    # daysPerWeek is optional in the payload; a missing key used to raise
    # KeyError and surface as a 500 / job error. Fall back to the explicit days
    # list, then to a 5-day week, mirroring the frontend's default.
    ndays_req = school.get("daysPerWeek")
    if not ndays_req:
        ndays_req = len(school.get("days") or []) or 5
    days = list(range(int(ndays_req)))
    ndays = len(days)
    periods = _teaching_periods(school)                 # e.g. [1..7]
    pidx = {p: i for i, p in enumerate(periods)}        # period value -> 0-based index
    slots = [(d, p) for d in days for p in periods]
    slot_index = {s: i for i, s in enumerate(slots)}

    groups_by_id = {g["id"]: g for g in school.get("groups", [])}
    classes_by_id = {c["id"]: c for c in school.get("classes") or []}
    rooms_by_id = {r["id"]: r for r in school.get("classrooms") or []}
    room_limits = {r: _room_limits(row) for r, row in rooms_by_id.items()}
    parallel_sets = list(_parallel_sets(school))
    parallel_members = {lesson["id"] for members, shape in parallel_sets if shape for lesson in members}
    break_boundaries = {int(str(b.get("index"))) for b in school.get("breaks", []) if str(b.get("index")).isdigit()}

    # aSc daysdefid — a lesson's day pattern restricts which weekdays it may use
    # (see js/solver/csp_solver.js, added with B2). Bits are one per weekday,
    # comma-separated for combined day groups ("100000,010000" = Mon or Tue);
    # the union is the allowed set. Absent/empty means "no restriction".
    daysdef_by_id = {}
    for _dd in (school.get("daysDefs") or school.get("days") or []):
        if isinstance(_dd, dict) and _dd.get("id"):
            daysdef_by_id[_dd["id"]] = _dd

    def allowed_days_for(L):
        did = L.get("daysDefId")
        dd = daysdef_by_id.get(did) if did else None
        if not dd:
            return None
        bits = str(dd.get("bits") if dd.get("bits") is not None else (dd.get("days") or "")).strip()
        if not bits:
            return None
        out = set()
        for group in bits.split(","):
            g = group.strip()
            for i, ch in enumerate(g):
                if ch == "1":
                    out.add(i)
        return out or None

    # Index locked cards by lessonId and normalized baseId
    locked_cards_by_lesson = defaultdict(list)
    for c in (school.get("cards") or []):
        if c.get("locked") and c.get("day") is not None and c.get("period") is not None:
            lid = str(c.get("lessonId", ""))
            base_lid = re.sub(r"#\d+$", "", lid)
            locked_cards_by_lesson[lid].append(c)
            if base_lid != lid:
                locked_cards_by_lesson[base_lid].append(c)
    for k in locked_cards_by_lesson:
        locked_cards_by_lesson[k].sort(key=lambda c: (c["day"], c["period"]))

    # Week/term slice counts + per-lesson slices (gap #5): occupancy is
    # slice-aware so Week A and Week B lessons may co-place, same-week clash.
    def _infer_axis_count(arr, defs):
        n = len(arr) if isinstance(arr, list) else 0
        for d in defs or []:
            raw = str(d.get("bits", d.get("weeks", d.get("terms", ""))) or "")
            for g in raw.split(","):
                n = max(n, len(g.strip()))
        return max(1, n)

    _wk_count = _infer_axis_count(school.get("weeks"), school.get("weeksDefs"))
    _tm_count = _infer_axis_count(school.get("terms"), school.get("termsDefs"))

    def _slices_for(L):
        wk, tm = _calendar_scope(school, L)
        if not wk:
            wk = set(range(_wk_count))
        if not tm:
            tm = set(range(_tm_count))
        return [(w, t) for w in sorted(wk) for t in sorted(tm)]

    _holiday_cells = _holiday_blocked_cells(school, _wk_count, _tm_count)

    # ---- expand lessons into session-cards -------------------------------
    cards = []
    for L in school["lessons"]:
        spans = _lesson_spans(L)
        explicit_span = bool(L.get("cardPatterns"))
        teachers = L.get("teacherIds") or []
        classes = L.get("classIds") or []
        subject = L.get("subjectId")
        # class -> (division, group IDs). Disjointness is known only within
        # one division. A whole-class or multi-division member conflicts
        # with any other lesson of the class in that slot.
        cls_occ = {}
        gids = [g for g in (L.get("groupIds") or []) if g in groups_by_id]
        for c in classes:
            mine = [groups_by_id[g] for g in gids if groups_by_id[g].get("classId") == c]
            divisions = {_division_tag(g) for g in mine}
            if len(divisions) != 1 or any(g.get("entireClass") for g in mine):
                cls_occ[c] = ("W", (None,))
            else:
                div = divisions.pop()
                gkey = tuple(dict.fromkeys(g["id"] for g in mine))
                cls_occ[c] = (("D", div), gkey)
        rooms, needs_room = _lesson_rooms(L, rooms_by_id)
        listed = L.get("requiredRoomIds") or L.get("classroomIdsExpanded") or L.get("_lessonRoomIds") or []
        students = _lesson_students(school, L, groups_by_id, classes_by_id)
        fixed_day = L.get("fixedDay")
        fixed_period = L.get("fixedPeriod")
        locked_list = locked_cards_by_lesson.get(L["id"], [])
        if explicit_span:
            locked_list = _match_card_spans(spans, locked_list)
        own_rooms = _rooms_per_card(L, len(spans), locked_list)
        for k, length in enumerate(spans):
            is_locked = False
            preserve_card = False
            fixed_room = None
            fday = fixed_day if not explicit_span or k == 0 else None
            fper = fixed_period if not explicit_span or k == 0 else None
            if k < len(locked_list) and locked_list[k]:
                fday = locked_list[k]["day"]
                fper = locked_list[k]["period"]
                is_locked = True
                preserve_card = bool(locked_list[k].get("_mppHardLock"))
                if locked_list[k].get("classroomId"):
                    fixed_room = locked_list[k]["classroomId"]
            card_rooms, must_have_room = rooms, needs_room
            if fixed_room and (not listed or (preserve_card and fixed_room in listed)):
                card_rooms = [fixed_room]       # the lock's own room wins
            elif is_locked and not fixed_room and needs_room and not listed:
                card_rooms, must_have_room = [], False  # locked without a room: keep it so
            if own_rooms is not None:
                card_rooms, must_have_room = own_rooms[k], False
            cards.append({
                "own_rooms": own_rooms is not None,
                "lesson_id": L["id"], "subject": subject, "length": length,
                "explicit_span": explicit_span,
                "teachers": teachers, "classes": classes, "cls_occ": cls_occ,
                "rooms": card_rooms, "needs_room": must_have_room, "students": students,
                "fixed_day": fday, "fixed_period": fper,
                "is_locked": is_locked, "fixed_room": fixed_room, "preserve_card": preserve_card,
                "allowed_days": allowed_days_for(L),
                "slices": _slices_for(L),
            })

    m = cp_model.CpModel()

    locked_days_set = set(school.get("lockedDays") or school.get("blockedDays") or [])
    time_off = {
        kind: {row["id"]: row["timeOff"] for row in school.get(kind, []) if row.get("timeOff")}
        for kind in ("teachers", "classes", "subjects", "classrooms")
    }

    def time_off_state(kind, entity, day, period):
        off = time_off[kind].get(entity)
        if isinstance(off, dict):
            value = off.get(f"{day}_{period}")
        elif isinstance(off, list) and day < len(off) and isinstance(off[day], list) and 0 < period <= len(off[day]):
            value = off[day][period - 1]
        else:
            return 0
        if value in ("unavailable", "blocked", 2, "2"):
            return 2
        if value in ("conditional", "preferred", 1, "1"):
            return 1
        return 0

    def entity_states(card, day, period):
        yield time_off_state("subjects", card["subject"], day, period)
        for kind in ("teachers", "classes"):
            for entity in card[kind]:
                yield time_off_state(kind, entity, day, period)

    # aSc conditions the browser enforces as HARD rules. The cloud run must not
    # hand back a timetable the browser would refuse to place (R3-B4 parity):
    #   a_15  subject.maxParallel  — at most N cards of a subject in one period
    #   a_60  relation positions   — these cards may only start inside a window
    subject_max_parallel = {}
    for sj in (school.get("subjects") or []):
        cons = sj.get("constraints") or {}
        cap = _cap_early(sj.get("maxParallel")) or _cap_early(cons.get("maxParallel"))
        if cap:
            subject_max_parallel[sj["id"]] = cap
    allowed_start_masks = {}          # lesson id -> set of allowed period values
    # Full-bell positions (0-based in the bell list) index the R2 time-map bits.
    _bell_obj = school.get("bell")
    if not isinstance(_bell_obj, dict) or not _bell_obj.get("periods"):
        _bells = school.get("bells") or []
        if _bells:
            _bell_obj = next((b for b in _bells if b.get("id") == _bell_obj), _bells[0]) \
                if isinstance(_bell_obj, str) else _bells[0]
    _bell_periods_all = [p.get("index") for p in (_bell_obj.get("periods") or [])] \
        if isinstance(_bell_obj, dict) else []
    ppd_bell = len(_bell_periods_all) or len(periods)
    bell_pos = {p: i for i, p in enumerate(_bell_periods_all)}

    def _pos_of(p):
        return bell_pos.get(p, p - 1)

    teaching_positions = {_pos_of(p) for p in periods}
    allowed_day_masks = {}            # lesson id -> per-day masks (a_60 2D)
    strict_start_bans = {}            # lesson id -> per-day masks (a_32 strict)
    strict_end_bans = {}              # lesson id -> per-day masks (a_33 strict)
    source_by_id = {L["id"]: L for L in school["lessons"]}
    relation_rows = [
        {**source_by_id[card["lesson_id"]], "periodsPerCard": card["length"], "_card_index": ci}
        for ci, card in enumerate(cards)
    ]

    def relation_key(card):
        return (card["lesson_id"], card["length"])

    for rel in (school.get("relations") or []):
        if rel.get("disabled"):
            continue
        if rel.get("typ") == "a_60":
            pos = rel.get("positions")
            # R2 2D time maps: bitstring positions restrict every occupied cell.
            if isinstance(pos, str) and pos.strip() and all(c in "01" for c in pos.strip()):
                masks = _compile_time_map(pos, ndays, ppd_bell)
                ra, _rb = _adv_side_lessons_py(school, rel, relation_rows)
                for lesson in ra:
                    lid = (lesson["id"], lesson["periodsPerCard"])
                    prev = allowed_day_masks.get(lid)
                    allowed_day_masks[lid] = masks if prev is None else \
                        [a & b for a, b in zip(prev, masks)]
                continue
            if isinstance(pos, str) and "-" in pos:
                try:
                    lo, hi = (int(x) for x in pos.split("-")[:2])
                except ValueError:
                    continue
            elif isinstance(pos, dict):
                try:
                    lo, hi = int(pos.get("from")), int(pos.get("to"))
                except (TypeError, ValueError):
                    continue
            else:
                continue
            allowed = {p for p in periods if lo <= p <= hi}
            if not allowed:
                continue
            ra, _rb = _adv_side_lessons_py(school, rel, relation_rows)
            for lesson in ra:
                lid = (lesson["id"], lesson["periodsPerCard"])
                prev = allowed_start_masks.get(lid)
                allowed_start_masks[lid] = allowed if prev is None else (prev & allowed)
        elif rel.get("typ") in ("a_32", "a_33"):
            # Strict (param1 = 0) bans are hard, mirroring buildModel.
            try:
                p1v = int(rel.get("param1") or 0)
            except (TypeError, ValueError):
                p1v = 0
            if p1v != 0 or rel.get("importance") != "strict":
                continue
            masks = _banned_day_masks(rel.get("positions"), ndays, ppd_bell)
            if not any(masks):
                continue
            ra, _rb = _adv_side_lessons_py(school, rel, relation_rows)
            target = strict_start_bans if rel.get("typ") == "a_32" else strict_end_bans
            for lesson in ra:
                lid = (lesson["id"], lesson["periodsPerCard"])
                prev = target.get(lid)
                target[lid] = masks if prev is None else [a | b for a, b in zip(prev, masks)]

    # JSON object keys are strings, while solver day numbers are integers.
    named = {b["id"]: {int(row["index"]) for row in b["periods"]
                       if row.get("isTeaching") is not False}
             for b in school.get("bells") or []
             if b.get("id") and isinstance(b.get("periods"), list)}
    weekday_periods = {int(day): named[bid]
                       for day, bid in (school.get("weekdayBellIds") or {}).items()
                       if bid in named and str(day).isdigit()}

    # A class with its own bell may only use that bell's teaching periods.
    class_periods = {c["id"]: named[c["bellId"]] for c in school.get("classes") or []
                     if c.get("bellId") in named
                     and any(b.get("id") == c["bellId"] and b["periods"] for b in school["bells"]
                             if isinstance(b.get("periods"), list))}

    def valid_starts(card):
        out = []
        bell_sets = [] if card["preserve_card"] else \
            [class_periods[c] for c in card["classes"] if c in class_periods]
        allowed = allowed_start_masks.get(relation_key(card))
        for (d, p) in slots:
            if allowed is not None and p not in allowed:
                continue
            if card["fixed_day"] is not None and d != card["fixed_day"]:
                continue
            if card.get("allowed_days") is not None and d not in card["allowed_days"]:
                continue
            if card["fixed_period"] is not None and p != card["fixed_period"]:
                continue
            if card["fixed_day"] is None and d in locked_days_set:
                continue
            if _holiday_cells and any((w, t, d) in _holiday_cells for (w, t) in card.get("slices") or []):
                continue
            if pidx[p] + card["length"] - 1 >= len(periods):
                continue  # cannot fit remaining periods of this block
            if card["lesson_id"] in parallel_members and any(p < b < p + card["length"] for b in break_boundaries):
                continue
            invalid_block = False
            for offset in range(card["length"]):
                curr_p = periods[pidx[p] + offset]
                if curr_p != p + offset or (d in weekday_periods and curr_p not in weekday_periods[d]) \
                        or any(curr_p not in allowed_periods for allowed_periods in bell_sets):
                    invalid_block = True
                    break
                bit = 1 << _pos_of(curr_p)
                adm = allowed_day_masks.get(relation_key(card))
                if adm is not None and not (adm[d] & bit):
                    invalid_block = True
                    break
                if offset == 0:
                    sb = strict_start_bans.get(relation_key(card))
                    if sb is not None and (sb[d] & bit):
                        invalid_block = True
                        break
                if offset == card["length"] - 1:
                    eb = strict_end_bans.get(relation_key(card))
                    if eb is not None and (eb[d] & bit):
                        invalid_block = True
                        break
                if 2 in entity_states(card, d, curr_p):
                    invalid_block = True
                    break
            if invalid_block:
                continue
            out.append((d, p))
        return out

    def cover(card, start):
        d, p = start
        return [(d, periods[pidx[p] + offset]) for offset in range(card["length"])]

    # assign[ci][start] bool ; placed[ci] ; yroom[(ci,start,room)]
    assign = {}
    placed = []
    pattern_locks = []
    yroom = {}
    for ci, card in enumerate(cards):
        vs = valid_starts(card)
        avars = {}
        if card["rooms"]:
            for s in vs:
                cov = cover(card, s)
                valid_r = [
                    r for r in card["rooms"]
                    if not (((card["explicit_span"] or card["preserve_card"]) and card["fixed_room"] and r != card["fixed_room"])
                            or any(time_off_state("classrooms", r, d, p) == 2 for d, p in cov)
                            or (not card["is_locked"] and 0 < room_limits.get(r, (1, 0))[1] < card["students"]))
                ]
                if not valid_r:
                    continue
                if len(valid_r) == 1:
                    r = valid_r[0]
                    v = m.NewBoolVar(f"a_{ci}_{slot_index[s]}")
                    yroom[(ci, s, r)] = v
                    avars[s] = v
                else:
                    rs = []
                    for r in valid_r:
                        v = m.NewBoolVar(f"y_{ci}_{slot_index[s]}_{r}")
                        yroom[(ci, s, r)] = v
                        rs.append(v)
                    a = m.NewBoolVar(f"a_{ci}_{slot_index[s]}")
                    m.Add(a == sum(rs))
                    avars[s] = a
        elif not card["needs_room"]:
            for s in vs:
                avars[s] = m.NewBoolVar(f"a_{ci}_{slot_index[s]}")
        assign[ci] = avars
        pl = m.NewBoolVar(f"p_{ci}")
        m.Add(sum(avars.values()) == pl)
        if card["preserve_card"]:
            m.Add(pl == 1)
        elif card["explicit_span"] and card["is_locked"]:
            pattern_locks.append(pl)
        placed.append(pl)

    def add_limit(entries, cap):
        """Keep sum(weight * var) <= cap over (weight, var, locked) entries.

        Locked cards are pinned later. Where they already pass the limit, keep
        them and add nothing more, so one lock cannot make the run infeasible.
        """
        cap = max(cap, sum(w for w, _v, locked in entries if locked))
        if sum(w for w, _v, _locked in entries) > cap:
            m.Add(sum(w * v for w, v, _locked in entries) <= cap)

    def room_is_locked(card, room):
        return card["is_locked"] and (room == card["fixed_room"] or len(card["rooms"]) == 1)

    # ---- occupancy maps over occupied (period) slots ---------------------
    # Slice-aware (gap #5): keys carry the (week, term) slice so disjoint
    # Week A / Week B lessons may co-place; same-slice lessons still clash.
    # Merged views (cls_merged / t_merged) feed the soft scorers, which —
    # like the JS/WASM window scorers — look at the day regardless of slice.
    homeroom_slots = defaultdict(list)
    homeroom_slot_cards = defaultdict(set)
    homerooms = {c["id"]: (c.get("_teacherId") or c.get("teacherId") or c.get("classTeacherId"))
                 for c in school.get("classes", []) if (c.get("constraints") or {}).get("classTeacherPos")
                 or (c.get("constraints") or {}).get("classteacherpos")}
    t_occ = defaultdict(list)               # (teacher, ps, slice) -> [vars]
    room_occ = defaultdict(list)            # (room, ps, slice) -> [(students, var, locked)]
    cls_at = defaultdict(list)              # (class, ps, slice) -> [(division, groups, var)]
    for ci, card in enumerate(cards):
        for start, avar in assign[ci].items():
            covered = cover(card, start)
            for sl in card.get("slices") or [(0, 0)]:
                for ps in covered:
                    for t in card["teachers"]:
                        t_occ[(t, ps, sl)].append(avar)
                    for c, (dk, gk) in card["cls_occ"].items():
                        if homerooms.get(c) and homerooms.get(c) in card["teachers"]:
                            homeroom_slots[c, ps].append(avar)
                            homeroom_slot_cards[c, ps].add(ci)
                        cls_at[(c, ps, sl)].append((dk, gk, avar))
            if card["rooms"]:
                for r in card["rooms"]:
                    yv = yroom.get((ci, start, r))
                    if yv is None:
                        continue
                    for sl in card.get("slices") or [(0, 0)]:
                        for ps in covered:
                            locked = room_is_locked(card, r)
                            room_occ[(r, ps, sl)].append((card["students"], yv, locked))
    homeroom_cards = set()                  # cards that can fill a marked class teacher period
    for cls in school.get("classes", []):
        cons = cls.get("constraints") or {}
        if cons.get("teacherPositionMode") != "mandatory":
            continue
        # p405: Skip classes with no assigned class teacher (e.g. Floor duty rows).
        if not homerooms.get(cls["id"]):
            continue
        wire = cons.get("classTeacherPos") or cons.get("classteacherpos") or [[[]]]
        if isinstance(wire, str):
            try:
                wire = json.loads(wire)
            except Exception:
                wire = [[[]]]
        grid_rows = wire[0][0] if isinstance(wire, list) and wire and isinstance(wire[0], list) and wire[0] else []
        marked_slots = []
        distinct_cards = set()
        for d, row in zip(days, grid_rows):
            for p, mark in zip(periods, row):
                if mark == "1":
                    svars = homeroom_slots[cls["id"], (d, p)]
                    marked_slots.append((d, p, svars))
                    distinct_cards.update(homeroom_slot_cards[cls["id"], (d, p)])
        feasible_slots = [(d, p, svars) for (d, p, svars) in marked_slots if svars]
        if not feasible_slots:
            continue
        # p405: If the class teacher has fewer eligible cards than marked slots
        # (e.g. 5 lessons for 6 mornings), enforce coverage on the mathematical
        # maximum (min(feasible_slots, distinct_cards)) instead of INFEASIBLE.
        max_cov = min(len(feasible_slots), len(distinct_cards))
        homeroom_cards |= distinct_cards
        if max_cov >= len(marked_slots):
            for _d, _p, svars in marked_slots:
                m.Add(sum(svars) >= 1)
        elif max_cov > 0:
            cov_vars = []
            for d, p, svars in feasible_slots:
                cov = m.NewBoolVar(f"ct_cov_{cls['id']}_{d}_{p}")
                m.Add(cov <= sum(svars))
                cov_vars.append(cov)
            m.Add(sum(cov_vars) >= max_cov)
    # Option-block hard student ban (gap #16): with option blocks configured,
    # no student may be double-booked (proper class-matched tagging).
    if school.get("optionBlocks") and school.get("students"):
        _lesson_src = {L["id"]: L for L in school.get("lessons") or []}
        _per_student = defaultdict(list)
        for ci, card in enumerate(cards):
            _sis = _student_indexes_for_lesson(school, _lesson_src.get(card["lesson_id"]))
            if not _sis:
                continue
            for start, avar in assign[ci].items():
                for _sl in card.get("slices") or [(0, 0)]:
                    for _ps in cover(card, start):
                        for _si in _sis:
                            _per_student[(_si, _ps, _sl)].append(avar)
        for _vs in _per_student.values():
            if len(_vs) > 1:
                m.Add(sum(_vs) <= 1)
    cls_merged = defaultdict(list)
    for (c, ps, _sl), entries in cls_at.items():
        cls_merged[(c, ps)].extend(entries)
    t_merged = defaultdict(list)
    for (t, ps, _sl), vs in t_occ.items():
        t_merged[(t, ps)].extend(vs)

    # ---- per-entity daily caps (parity with the JS / WASM solvers) --------
    # Before this the cloud run ignored every per-teacher and per-class limit,
    # so "Generate in cloud" produced a different timetable from the browser on
    # the same file (Round 3 bug R3-B4). The caps read the same keys the JS
    # solver reads, with top-level fields winning over aSc constraint keys.
    def _cap(v):
        if v is None or v == "" or v == "*" or v == "i":
            return None
        try:
            n = int(v)
        except (TypeError, ValueError):
            return None
        return n if n > 0 else None

    # School-wide defaults, used where a teacher, class or subject has no limit.
    _defaults = (school.get("globals") or {}).get("constraints") or {}
    teacher_max_per_day = {}
    for t in (school.get("teachers") or []):
        cons = t.get("constraints") or {}
        teacher_max_per_day[t["id"]] = _cap(t.get("maxPerDay")) or _cap(cons.get("lessonsPerDayMax")) \
            or _cap(_defaults.get("teacherMaxPerDay"))
    class_max_per_day = {}
    for c in (school.get("classes") or []):
        cons = c.get("constraints") or {}
        class_max_per_day[c["id"]] = _cap(c.get("maxPerDay")) or _cap(cons.get("maxperiodsday")) \
            or _cap(_defaults.get("classMaxPerDay"))

    # Limits are in periods, so a double counts as two.
    teacher_day_vars = defaultdict(list)   # (t, day) -> [(periods, var, locked)]
    class_day_vars = defaultdict(list)     # (c, day) -> [(periods, var, locked)]
    if any(teacher_max_per_day.values()) or any(class_max_per_day.values()):
        for ci, card in enumerate(cards):
            for start, avar in assign[ci].items():
                d = start[0]
                for t in card["teachers"]:
                    if teacher_max_per_day.get(t):
                        teacher_day_vars[(t, d)].append((card["length"], avar, card["is_locked"]))
                for c in card["cls_occ"].keys():
                    if class_max_per_day.get(c):
                        class_day_vars[(c, d)].append((card["length"], avar, card["is_locked"]))
        for (t, d), vs in teacher_day_vars.items():
            add_limit(vs, teacher_max_per_day[t])
        for (c, d), vs in class_day_vars.items():
            add_limit(vs, class_max_per_day[c])

    for key, vs in t_occ.items():
        if len(vs) > 1:
            m.Add(sum(vs) <= 1)
    for (room, _ps, _sl), entries in room_occ.items():
        max_lessons, max_students = room_limits.get(room, (1, 0))
        add_limit([(1, v, locked) for _n, v, locked in entries], max_lessons)
        if max_students and max_lessons > 1:
            add_limit(entries, max_students)

    # ---- class stays in one building per day ------------------------------
    settings = school.get("settings") or {}
    building_of = {r: row.get("buildingId") or row.get("buildingid") for r, row in rooms_by_id.items()}
    if settings.get("classInOneBuildingPerDay") is True and settings.get("buildingsAffectSolver") is not False:
        by_class_day = defaultdict(lambda: defaultdict(list))  # (class, day) -> building -> [(var, locked)]
        for (ci, start, r), yv in yroom.items():
            if building_of.get(r):
                locked = room_is_locked(cards[ci], r)
                for c in cards[ci]["classes"]:
                    by_class_day[(c, start[0])][building_of[r]].append((yv, locked))
        for (c, d), by_building in by_class_day.items():
            if len(by_building) < 2:
                continue
            used = []
            for n, vs in enumerate(by_building.values()):
                b = m.NewBoolVar(f"bld_{c}_{d}_{n}")
                for v, _locked in vs:
                    m.AddImplication(v, b)
                used.append((1, b, any(locked for _v, locked in vs)))
            add_limit(used, 1)

    # ---- a_15 (subject.maxParallel): at most N cards of a subject per period -
    if subject_max_parallel:
        subj_occ = defaultdict(list)     # (subject, period-value) -> avars
        for ci, card in enumerate(cards):
            cap = subject_max_parallel.get(card["subject"])
            if not cap:
                continue
            for start, avar in assign[ci].items():
                for ps in cover(card, start):
                    subj_occ[(card["subject"], ps[1])].append(avar)
        for (subj, _p), vs in subj_occ.items():
            cap = subject_max_parallel[subj]
            if len(vs) > cap:
                m.Add(sum(vs) <= cap)

    # group-aware class no-overlap, per occupied slot (slice-aware)
    for (c, ps, _sl), entries in cls_at.items():
        by_div = defaultdict(list)
        by_group = defaultdict(list)
        for dk, group_ids, v in entries:
            by_div[dk].append(v)
            for group_id in group_ids:
                by_group[group_id].append(v)
        for vs in by_group.values():
            if len(vs) > 1:
                m.Add(sum(vs) <= 1)
        if len(by_div) > 1:
            div_active = []
            for dk, vs in by_div.items():
                da = m.NewBoolVar(f"div_{c}_{slot_index[ps]}_{dk}")
                m.AddMaxEquality(da, vs)
                div_active.append(da)
            m.Add(sum(div_active) <= 1)

    # ---- subject even-spread (HARD cap) -----------------------------------
    # Ideal per-day cap = ceil(sessions / days): 6/wk -> 1/day, 7/wk -> 2 on one
    # day. Enforced as a HARD cap = ideal (no +1 slack). Reasons:
    #   1. Matches the JS CSP solver's subjectDailyLimit so Best mode (JS
    #      draft -> WASM/HF polish) can't relax the spread that the draft
    #      just enforced. Was +1 historically: that slack let the polish
    #      stage consolidate two same-subject cards on one day (e.g.
    #      English II B on Tue), producing a visible block that the renderer
    #      then hid.
    #   2. Surfaces the true bottleneck (teacher availability, room cap,
    #      relation conflict) instead of masking it behind a spread
    #      violation. If the instance is genuinely infeasible under cap=ideal,
    #      the cards stay unplaced and the user/operator can see WHY.
    # Tradeoff: ~few instances may end up with 1-3 cards unplaced where the
    # previous +1 would have clustered them. Acceptable — better to place
    # fewer cards cleanly than to silently violate user expectations.
    ncards_cs = defaultdict(int)
    for card in cards:
        for c in card["classes"]:
            ncards_cs[(c, card["subject"])] += 1
    # Spread over the days the (class, subject) pair may actually use. A day
    # pattern can shrink that week to one day, and ceil(6 / 5) = 2 would then
    # leave four cards unplaced for a reason nobody asked for — the JS draft
    # places them, so the polish stage must not call it infeasible (B2).
    # Widest pattern among the lessons contributing to the pair.
    avail_days_cs = defaultdict(int)
    for L in school["lessons"]:
        allowed = allowed_days_for(L)
        width = ndays if allowed is None else max(1, len(allowed & set(days)))
        for c in (L.get("classIds") or []):
            k = (c, L.get("subjectId"))
            avail_days_cs[k] = max(avail_days_cs.get(k, 0), width)
    cap_cs = {k: max(1, math.ceil(v / (avail_days_cs.get(k) or ndays)))
              for k, v in ncards_cs.items()}
    min_cs = {k: math.floor(v / (avail_days_cs.get(k) or ndays))
              for k, v in ncards_cs.items()}
    csd = defaultdict(list)                 # (class, subject, day) -> [start vars]
    csd_periods = defaultdict(list)         # same key -> [(periods, var, locked)]
    for ci, card in enumerate(cards):
        for c in card["classes"]:
            for start, avar in assign[ci].items():
                csd[(c, card["subject"], start[0])].append(avar)
                csd_periods[(c, card["subject"], start[0])].append((card["length"], avar, card["is_locked"]))

    # A subject daily cap is hard only when the school states one
    # (a per-pair override, the subject's own limit, or the school-wide default).
    # Unstated => the ideal spread stays a soft penalty, never an invented
    # hard cap (M4 parity with the JS CSP genesis gate).
    _sdl_global = _defaults.get("subjectDailyLimit")
    if _sdl_global is None:
        _sdl_global = (school.get("constraints") or {}).get("subjectDailyLimit")
    _sdl_global = _cap(_sdl_global)
    _sdl_subject = {}
    for s_ in school.get("subjects") or []:
        own = (s_.get("constraints") or {}).get("maxPerDay")
        _sdl_subject[s_.get("id")] = _cap(s_.get("maxPerDay") if own is None else own)
    _sdl_pairs = school.get("subjectDailyLimit") if isinstance(school.get("subjectDailyLimit"), dict) else {}

    def _stated_daily_cap(c_, subj_, longest):
        per = (_sdl_pairs.get(c_) or {}).get(subj_)
        if per in ("i", "*") or per == -1:
            return float("inf")
        if isinstance(per, (int, float)) and not isinstance(per, bool):
            return max(0, int(per))
        # These still let one whole double fit, as in the browser.
        stated_ = _sdl_subject.get(subj_) or _sdl_global
        return None if stated_ is None else max(stated_, longest)

    _cd_scale_map = {"none": 0.0, "low": 0.35, "medium": 0.7, "ideal": 1.0, "ideal+": 2.0}
    subj_dist_scale = {}
    for _s in (school.get("subjects") or []):
        _raw_cd = ((_s.get("constraints") or {}).get("cardDistribution") or "ideal")
        _key_cd = _raw_cd.strip().lower() if isinstance(_raw_cd, str) else "ideal"
        subj_dist_scale[_s["id"]] = _cd_scale_map.get(_key_cd, 1.0)

    under_vars = []
    over_vars = []
    under_scales = []
    over_scales = []
    ideal_plus_days = defaultdict(dict)
    spread_upper_bound = 0
    for (c, subj, d), vs in csd.items():
        _scale = subj_dist_scale.get(subj, 1.0)
        blocks = csd_periods[(c, subj, d)]
        stated = _stated_daily_cap(c, subj, max(length for length, _v, _locked in blocks))
        if stated is not None:
            if stated != float("inf"):
                add_limit(blocks, int(stated))
        elif _scale > 0.0:
            hard = cap_cs[(c, subj)]
            if len(vs) > hard:
                over = m.NewIntVar(0, len(vs) - hard, f"over_{c}_{subj}_{d}")
                m.Add(sum(vs) - over <= hard)
                over_vars.append(over)
                over_scales.append(_scale)
                spread_upper_bound += len(vs) - hard
        ideal_min = min_cs.get((c, subj), 0)
        if ideal_min > 0 and _scale > 0.0:
            under = m.NewIntVar(0, ideal_min, f"under_{c}_{subj}_{d}")
            m.Add(sum(vs) + under >= ideal_min)
            under_vars.append(under)
            under_scales.append(_scale)
            spread_upper_bound += ideal_min
        if _scale >= 2.0 and vs:
            ideal_plus_days[(c, subj)][d] = vs

    # ---- symmetry breaking + warm-start hint -----------------------------
    lesson_cards = defaultdict(list)
    for ci, card in enumerate(cards):
        lesson_cards[card["lesson_id"]].append(ci)
    NOSLOT = len(slots) + 1
    slotidx_var = {}

    def _slotidx(ci):
        sv = slotidx_var.get(ci)
        if sv is None:
            sv = m.NewIntVar(0, NOSLOT, f"si_{ci}")
            m.Add(sv == sum(slot_index[s] * v for s, v in assign[ci].items())
                  + NOSLOT * (1 - placed[ci]))
            slotidx_var[ci] = sv
        return sv

    for lid, cis in lesson_cards.items():
        for a, b in zip(cis, cis[1:]):
            # Non-strict on purpose: an unplaced card's index collapses to
            # NOSLOT, so two unplaced cards of the same lesson were making the
            # whole model INFEASIBLE (`NOSLOT < NOSLOT` is false). That turned
            # any tight instance — relations, per-day caps, a busy teacher —
            # into "0 placed" instead of "these cards could not be placed".
            # Cards with rooms of their own are not interchangeable.
            if cards[a]["own_rooms"] and cards[a]["rooms"] != cards[b]["rooms"]:
                continue
            if cards[a]["explicit_span"] and (cards[a]["length"] != cards[b]["length"]
                    or any(cards[i][key] is not None for i in (a, b) for key in ("fixed_day", "fixed_period"))):
                continue
            order = m.Add(_slotidx(a) <= _slotidx(b))
            if cards[a]["explicit_span"] or lid in parallel_members:
                order.OnlyEnforceIf([placed[a], placed[b]])

    paired = {frozenset(r.get("lessonids") or []) for r in school.get("relations") or []
              if r.get("typ") == "n_18" and r.get("perClass") and not r.get("disabled")}
    for members, shape in parallel_sets:
        scopes = [_calendar_scope(school, lesson) for lesson in members]
        for i, left in enumerate(members):
            for j, right in enumerate(members[i + 1:], start=i + 1):
                if any(a and b and a.isdisjoint(b) for a, b in zip(scopes[i], scopes[j])):
                    continue
                left_cards = lesson_cards[left["id"]]
                right_cards = lesson_cards[right["id"]]
                if shape:
                    # A placed card's slot index is its unique one-hot start.
                    for a, b in zip(left_cards, right_cards):
                        if frozenset(l["id"] for l in members) in paired:
                            m.Add(placed[a] == placed[b])
                        m.Add(_slotidx(a) == _slotidx(b)).OnlyEnforceIf([placed[a], placed[b]])
                else:
                    # Unequal shapes: still sync occurrence k starts pairwise
                    # for k < min(counts), then retain the same-day implication.
                    for a, b in zip(left_cards, right_cards):
                        m.Add(_slotidx(a) == _slotidx(b)).OnlyEnforceIf([placed[a], placed[b]])
                    for a in left_cards:
                        for b in right_cards:
                            for (da, pa), x in assign[a].items():
                                for (db, pb), y in assign[b].items():
                                    if da == db and pa != pb:
                                        m.Add(x + y <= 1)

    # ---- card relations: n_* hard/soft + advanced a_* + n_19 (R3) ----------
    # Encodings mirror js/solver/wasm/cp_sat_solver.mjs and the JS solver's
    # semantics (relation_side matchers, applyto buckets, time-map gating).
    # Strict caps are hard; strict floors and all non-strict violations are
    # weighted by the R2 relative importance factors. Unsupported types are
    # reported in stats.unenforcedRelations, never silently ignored.
    rel_soft_terms = []
    enforced_typs = {"n_18", "a_60"}
    lesson_by_id = {L["id"]: L for L in school.get("lessons") or []}
    lesson_occ = defaultdict(list)          # (lid, (d, p)) -> start vars covering
    for ci, card in enumerate(cards):
        for start, avar in assign[ci].items():
            for ps in cover(card, start):
                lesson_occ[(card["lesson_id"], ps)].append(avar)
    lesson_blocks = defaultdict(list)       # (lid, day) -> [(first, last period, var)]
    lesson_starts = defaultdict(list)       # (lid, day, period) -> vars whose block starts there
    lesson_ends = defaultdict(list)         # (lid, day, period) -> vars whose block ends there
    for ci, card in enumerate(cards):
        for start, avar in assign[ci].items():
            last = cover(card, start)[-1][1]
            lesson_blocks[(card["lesson_id"], start[0])].append((start[1], last, avar))
            lesson_starts[(card["lesson_id"], *start)].append(avar)
            lesson_ends[(card["lesson_id"], start[0], last)].append(avar)

    def _occ(lid, d, p):
        vs = lesson_occ.get((lid, (d, p)))
        return vs or None

    _bool_or_cache = {}

    def bool_or(vars_, tag):
        vs = [v for v in (vars_ or []) if v is not None]
        if not vs:
            return None
        if len(vs) == 1:
            return vs[0]
        # Cache key includes the actual var set: tags alone collide across
        # days (e.g. distinct-room bools reuse one tag per room every day).
        key = (tag, tuple(id(v) for v in vs))
        if key in _bool_or_cache:
            return _bool_or_cache[key]
        b = m.NewBoolVar(tag)
        m.AddMaxEquality(b, vs)
        _bool_or_cache[key] = b
        return b

    _day_bool_cache = {}

    def day_bool(lid, d):
        key = (lid, d)
        if key in _day_bool_cache:
            return _day_bool_cache[key]
        vs = []
        for p in periods:
            v = _occ(lid, d, p)
            if v:
                vs += v
        b = bool_or(vs, f"dl_{lid}_{d}") if vs else None
        _day_bool_cache[key] = b
        return b

    _seq = [0]

    def imp_weight(rel):
        factor = {"strict": 400, "high": 4, "normal": 1, "low": 0.25, "optimize": 0.05}.get(
            rel.get("importance") or "normal", 1)
        return max(1, round(250 * factor))

    def penalize_over(bools, cap, weight, strict_hard, tag):
        bs = [b for b in bools if b is not None]
        if len(bs) <= cap:
            return
        if strict_hard:
            m.Add(sum(bs) <= cap)
            return
        _seq[0] += 1
        over = m.NewIntVar(0, len(bs), f"adv_{tag}_{_seq[0]}")
        m.Add(sum(bs) - over <= cap)
        rel_soft_terms.append((weight, over))

    def n_match(rel):
        """relationLessonMatcher port: subjects A|B, classes, teachers, rooms."""
        if rel.get("typ") in ("n_5", "n_6"):
            is_a, is_b, _has_b = _follow_matchers_py(school, rel)
            return [L for L in school.get("lessons") or [] if is_a(L) or is_b(L)]
        subjects = {x for x in (rel.get("subjectids") or []) if x} | \
                   {x for x in (rel.get("subject2ids") or []) if x}
        classes = {x for x in (rel.get("classids") or []) if x}
        teachers = {x for x in (rel.get("teacherids") or []) if x}
        rooms = {x for x in (rel.get("classroomids") or []) if x}
        out = []
        for L in school.get("lessons") or []:
            if subjects and L.get("subjectId") not in subjects:
                continue
            if classes and not (set(L.get("classIds") or []) & classes):
                continue
            if teachers and not (set(L.get("teacherIds") or []) & teachers):
                continue
            if rooms:
                lr = _lesson_rooms_py(L)
                if lr and not (set(lr) & rooms):
                    continue
            out.append(L)
        return out

    _break_vals = []
    if isinstance(_bell_obj, dict):
        _break_vals = [p.get("index") for p in (_bell_obj.get("periods") or [])
                       if p.get("isTeaching") is False]
    _next_p = {p: (periods[i + 1] if i + 1 < len(periods) else None)
               for i, p in enumerate(periods)}
    _prev_p = {p: (periods[i - 1] if i else None) for i, p in enumerate(periods)}

    _rel_budget = [60000]

    def _budget_hit(n=1):
        _rel_budget[0] -= n
        return _rel_budget[0] < 0

    for rel in (school.get("relations") or []):
        if not rel or rel.get("disabled"):
            continue
        typ = rel.get("typ")
        if typ == "n_18":
            enforced_typs.add(typ)
            continue
        if typ in ("n_3", "n_4", "n_11", "n_14", "n_15", "n_17"):
            matched = n_match(rel)
            if not matched:
                continue
            w_rel = 100000 if rel.get("importance") == "strict" else imp_weight(rel)
            half_point = ppd_bell // 2
            if typ == "n_17":
                for L in matched:
                    for ci in lesson_cards.get(L["id"], []):
                        for (d, p), avar in assign[ci].items():
                            if p < half_point:
                                rel_soft_terms.append((w_rel, avar))
                enforced_typs.add(typ)
                continue
            for L in matched:
                cis = lesson_cards.get(L["id"], [])
                if not cis:
                    continue
                day_bools = [b for b in (day_bool(L["id"], d) for d in days) if b is not None]
                if typ == "n_14":
                    p_bools = []
                    for p in periods:
                        vs = []
                        for d in days:
                            v = _occ(L["id"], d, p)
                            if v:
                                vs += v
                        b = bool_or(vs, f"pl_{L['id']}_{p}")
                        if b is not None:
                            p_bools.append(b)
                    if len(p_bools) > 1:
                        _seq[0] += 1
                        over = m.NewIntVar(0, len(p_bools), f"n14_{L['id']}_{_seq[0]}")
                        m.Add(sum(p_bools) - over <= 1)
                        rel_soft_terms.append((w_rel, over))
                elif typ == "n_11":
                    if len(day_bools) > 1:
                        _seq[0] += 1
                        over = m.NewIntVar(0, len(day_bools), f"n11_{L['id']}_{_seq[0]}")
                        m.Add(sum(day_bools) - over <= 1)
                        rel_soft_terms.append((w_rel, over))
                elif typ == "n_4":
                    target = max(1, math.ceil(len(cis) / 2))
                    if target > 1 and day_bools:
                        _seq[0] += 1
                        under = m.NewIntVar(0, target, f"n4_{L['id']}_{_seq[0]}")
                        m.Add(sum(day_bools) + under >= target)
                        rel_soft_terms.append((w_rel, under))
                elif typ == "n_3":
                    _seq[0] += 1
                    over = m.NewIntVar(0, len(cis), f"n3_{L['id']}_{_seq[0]}")
                    m.Add(over + sum(day_bools) - sum(placed[ci] for ci in cis) >= 0)
                    rel_soft_terms.append((w_rel, over))
                elif typ == "n_15":
                    for i in range(len(days) - 1):
                        ba, bb = day_bool(L["id"], days[i]), day_bool(L["id"], days[i + 1])
                        if ba is not None and bb is not None:
                            _seq[0] += 1
                            adj = m.NewBoolVar(f"n15_{L['id']}_{i}_{_seq[0]}")
                            m.Add(adj >= ba + bb - 1)
                            rel_soft_terms.append((w_rel, adj))
            enforced_typs.add(typ)
            continue
        if typ not in ("n_0", "n_1", "n_2", "n_5", "n_6", "n_7", "n_8", "n_9",
                       "n_10", "n_12", "n_13", "n_16"):
            continue
        matched = n_match(rel)
        if len(matched) < (1 if typ == "n_16" else 2):
            continue
        A, n = matched, len(matched)
        pairs = n * (n - 1) // 2
        est = len(matched) * len(periods) if typ == "n_16" \
            else pairs * len(days) * len(periods) * len(periods)
        if typ != "n_9" and _budget_hit(est):
            continue
        if typ == "n_2":
            for a in range(n):
                for b in range(a + 1, n):
                    for d in days:
                        for p in periods:
                            x, y = _occ(A[a]["id"], d, p), _occ(A[b]["id"], d, p)
                            if x and y:
                                m.Add(sum(x) + sum(y) <= 1)
        elif typ in ("n_12", "n_13"):
            for a in range(n):
                for b in range(a + 1, n):
                    for d in days:
                        for pa in periods:
                            x = _occ(A[a]["id"], d, pa)
                            if not x:
                                continue
                            for pb in periods:
                                if pb == pa:
                                    continue
                                y = _occ(A[b]["id"], d, pb)
                                if y:
                                    m.Add(sum(x) + sum(y) <= 1)
        elif typ == "n_1":
            for a in range(n):
                for b in range(a + 1, n):
                    if len(rel.get("subjectids") or []) != 1 and A[a].get("subjectId") == A[b].get("subjectId"):
                        continue
                    for d in days:
                        ba, bb = day_bool(A[a]["id"], d), day_bool(A[b]["id"], d)
                        if ba is not None and bb is not None:
                            m.Add(ba + bb <= 1)
        elif typ == "n_9":
            primary = rel.get("subjectids") or []
            secondary = rel.get("subject2ids") or []
            leaders, followers = (primary, secondary) if secondary else (primary[:1], primary[1:2])
            for leader in matched:
                if leader.get("subjectId") not in leaders:
                    continue
                for follower in matched:
                    if follower.get("subjectId") not in followers or leader["id"] == follower["id"]:
                        continue
                    for ca in lesson_cards.get(leader["id"], []):
                        for cb in lesson_cards.get(follower["id"], []):
                            card_a, card_b = cards[ca], cards[cb]
                            # day equality + order via start-weighted sums:
                            day_a = sum(d * v for (d, _p), v in assign[ca].items())
                            day_b = sum(d * v for (d, _p), v in assign[cb].items())
                            per_a = sum(p * v for (_d, p), v in assign[ca].items())
                            per_b = sum(p * v for (_d, p), v in assign[cb].items())
                            m.Add(day_a == day_b).OnlyEnforceIf([placed[ca], placed[cb]])
                            m.Add(per_b - per_a >= card_a["length"]) \
                                .OnlyEnforceIf([placed[ca], placed[cb]])
        elif typ in ("n_8", "n_10"):
            for a in range(n):
                for b in range(a + 1, n):
                    if A[a].get("subjectId") == A[b].get("subjectId"):
                        continue
                    for d1 in days:
                        for d2 in days:
                            if d1 == d2:
                                continue
                            ba = day_bool(A[a]["id"], d1)
                            bb = day_bool(A[b]["id"], d2)
                            if ba is not None and bb is not None:
                                m.Add(ba + bb <= 1)
        elif typ == "n_5":
            is_a, is_b, has_b = _follow_matchers_py(school, rel)
            sided = has_b or bool(rel.get("subject2ids"))
            for a in range(n):
                for b in range(a + 1, n):
                    if sided:
                        if not (is_a(A[a]) and is_b(A[b])) and not (is_a(A[b]) and is_b(A[a])):
                            continue
                    elif A[a].get("subjectId") == A[b].get("subjectId"):
                        continue
                    # Each block needs the other lesson directly before or after it.
                    for one, other in ((A[a]["id"], A[b]["id"]), (A[b]["id"], A[a]["id"])):
                        for d in days:
                            by_block = defaultdict(list)
                            for first, last, v in lesson_blocks.get((one, d), []):
                                by_block[(first, last)].append(v)
                            for (first, last), vs in by_block.items():
                                beside = lesson_ends.get((other, d, _prev_p[first]), []) \
                                    + lesson_starts.get((other, d, _next_p[last]), [])
                                m.Add(sum(vs) - sum(beside) <= 0)
        elif typ == "n_6":
            first = rel.get("subjectids") or []
            if first and (rel.get("subject2ids") or len(first) > 1):
                is_a, is_b, _has_b = _follow_matchers_py(school, rel)
                a_lessons = [L for L in matched if is_a(L)]
                b_lessons = [L for L in matched if is_b(L)]
                for AL in a_lessons:
                    for d in days:
                        by_end = defaultdict(list)
                        for _first, last, v in lesson_blocks.get((AL["id"], d), []):
                            by_end[last].append(v)
                        for last, vs in by_end.items():
                            after = [v for BL in b_lessons if BL is not AL
                                     for v in lesson_starts.get((BL["id"], d, _next_p[last]), [])]
                            m.Add(sum(vs) - sum(after) <= 0)
        elif typ == "n_7":
            if _break_vals:
                for a in range(n):
                    for b in range(a + 1, n):
                        if A[a].get("subjectId") == A[b].get("subjectId"):
                            continue
                        for d in days:
                            for pa in periods:
                                for pb in periods:
                                    if pa >= pb or not any(pa < bp < pb for bp in _break_vals):
                                        continue
                                    x1 = _occ(A[a]["id"], d, pa)
                                    y1 = _occ(A[b]["id"], d, pb)
                                    if x1 and y1:
                                        m.Add(sum(x1) + sum(y1) <= 1)
                                    x2 = _occ(A[a]["id"], d, pb)
                                    y2 = _occ(A[b]["id"], d, pa)
                                    if x2 and y2:
                                        m.Add(sum(x2) + sum(y2) <= 1)
        elif typ == "n_0":
            for a in range(n):
                for b in range(a + 1, n):
                    if A[a].get("subjectId") == A[b].get("subjectId"):
                        continue
                    for one, other in ((A[a]["id"], A[b]["id"]), (A[b]["id"], A[a]["id"])):
                        for d in days:
                            for p in periods:
                                ending = lesson_ends.get((one, d, p), [])
                                starting = lesson_starts.get((other, d, _next_p[p]), [])
                                if ending and starting:
                                    m.Add(sum(ending) + sum(starting) <= 1)
        elif typ == "n_16":
            # first/last teaching period only (teaching-mask edges)
            first_p, last_p = periods[0], periods[-1]
            mset = {L["id"] for L in matched}
            wants_last = rel.get("positions") == "last"
            for ci, card in enumerate(cards):
                if card["lesson_id"] not in mset:
                    continue
                for (d, p), avar in assign[ci].items():
                    ok = (p == (last_p - card["length"] + 1)) if wants_last else (p == first_p)
                    if not ok:
                        m.Add(avar == 0)
        enforced_typs.add(typ)

    # ---- advanced a_* encodings (mirror of the WASM section) ----------------
    def _param1(rel):
        try:
            return int(rel.get("param1") or 0)
        except (TypeError, ValueError):
            return 0

    def relation_cards(lesson):
        return lesson.get("_card_indexes", lesson_cards.get(lesson["id"], []))

    def merge_relation_rows(rows):
        by_id = {}
        for row in rows:
            lesson = by_id.setdefault(row["id"], {**source_by_id[row["id"]], "_card_indexes": []})
            lesson["_card_indexes"].append(row["_card_index"])
        return list(by_id.values())

    def _cells_for(lessons_, gate_masks):
        cells = defaultdict(list)   # (bk, d, p) -> vars
        for L in lessons_:
            bks = _bucket_keys_py(school, rel_cur, L)
            if not bks:
                continue
            for ci in relation_cards(L):
                card = cards[ci]
                for start, avar in assign[ci].items():
                    for (d, p) in cover(card, start):
                        if gate_masks is not None and not (gate_masks[d] & (1 << _pos_of(p))):
                            continue
                        for bk in bks:
                            cells[(bk, d, p)].append(avar)
        return cells

    def _expected_bks_all():
        s = set()
        for L in RA:
            s.update(_bucket_keys_py(school, rel_cur, L))
        return sorted(s)

    def _pbools(cells, bk, d, side):
        mm = {}
        for p in periods:
            b = bool_or(cells.get((bk, d, p)), f"advb_{tag}_{side}_{bk}_{d}_{p}")
            if b is not None:
                mm[_pos_of(p)] = b
        return mm

    def _day_any(cells, bk, d, side):
        vs = []
        for p in periods:
            vs += cells.get((bk, d, p)) or []
        return bool_or(vs, f"advb_{tag}_{side}_day_{bk}_{d}") if vs else None

    def _internal_gaps(pbools):
        out = []
        poss = sorted(pbools)
        for pos in range(ppd_bell):
            if pos in pbools:
                continue
            before = [pbools[q] for q in poss if q < pos]
            after = [pbools[q] for q in poss if q > pos]
            if not before or not after:
                continue
            _seq[0] += 1
            gb = m.NewBoolVar(f"adv_{tag}_igap_{_seq[0]}")
            bb = bool_or(before, f"advb_{tag}_igb_{_seq[0]}")
            ab = bool_or(after, f"advb_{tag}_iga_{_seq[0]}")
            m.Add(gb >= bb + ab - 1)
            out.append(gb)
        return out

    def _not_bool(b, tag2):
        _seq[0] += 1
        nb = m.NewBoolVar(f"adv_{tag}_{tag2}_{_seq[0]}")
        m.Add(nb + b == 1)
        return nb

    _week_count_r3 = len(school.get("weeks") or []) or len(school.get("weeksDefs") or []) or 1

    def _week_bits_of(lesson):
        wk = _calendar_scope(school, lesson)[0]
        return wk if wk else set(range(_week_count_r3))

    for rel_cur in (school.get("relations") or []):
        if not rel_cur or rel_cur.get("disabled"):
            continue
        typ = rel_cur.get("typ")
        if typ not in ("a_0", "a_7", "a_10", "a_22", "a_28", "a_32", "a_33", "a_36",
                       "a_61", "a_63", "a_64", "a_71", "a_72", "a_81", "a_84", "a_85", "a_86",
                       "a_1", "a_3", "a_4", "a_5", "a_6", "a_8", "a_9", "a_11", "a_12", "a_13",
                       "a_14", "a_15", "a_16", "a_17", "a_18", "a_19", "a_20", "a_21", "a_23",
                       "a_24", "a_25", "a_26", "a_27", "a_29", "a_30", "a_31", "a_34", "a_37",
                       "a_38", "a_39", "a_40", "a_41", "a_42", "a_43", "a_48", "a_49", "a_50",
                       "a_51", "a_54", "a_55", "a_56", "a_57", "a_58", "a_59", "a_67", "a_68",
                       "a_69", "a_70", "a_73", "a_74", "a_75", "a_76", "a_77", "a_78", "a_79",
                       "a_80", "a_82", "a_83"):
            continue
        p1 = _param1(rel_cur)
        try:
            p2 = int(rel_cur.get("param2")) if rel_cur.get("param2") is not None else None
        except (TypeError, ValueError):
            p2 = None
        weight = imp_weight(rel_cur)
        strict = rel_cur.get("importance") == "strict"
        tm_a = _compile_time_map(rel_cur.get("positions"), ndays, ppd_bell)
        tm_b = _compile_time_map(rel_cur.get("positions2"), ndays, ppd_bell)
        rows_a, rows_b = _adv_side_lessons_py(school, rel_cur, relation_rows)
        RA, RB = merge_relation_rows(rows_a), merge_relation_rows(rows_b)
        tag = f"{typ}_{rel_cur.get('id') or 'x'}"
        if typ in ("a_32", "a_33"):
            banned = _banned_day_masks(rel_cur.get("positions"), ndays, ppd_bell)
            bad = []
            if any(banned):
                for L in RA:
                    for ci in relation_cards(L):
                        card = cards[ci]
                        for (d, p), avar in assign[ci].items():
                            probe = _pos_of(p) if typ == "a_32" else _pos_of(p) + card["length"] - 1
                            if probe >= 0 and (banned[d] & (1 << probe)):
                                bad.append(avar)
            if len(bad) > p1:
                _seq[0] += 1
                over = m.NewIntVar(0, len(bad), f"adv_{typ}_over_{_seq[0]}")
                m.Add(sum(bad) - over <= p1)
                rel_soft_terms.append((weight, over))
            enforced_typs.add(typ)
            continue
        if typ in ("a_0", "a_7", "a_10"):
            cells = _cells_for(RA, tm_a)
            bks = sorted({k[0] for k in cells})
            if typ == "a_10":
                for bk in bks:
                    for d in days:
                        bs = [bool_or(cells.get((bk, d, p)), f"advb_{tag}_{bk}_{d}_{p}") for p in periods]
                        penalize_over(bs, p1, weight, strict, f"{tag}_a10")
            elif typ == "a_0":
                for bk in bks:
                    bs = []
                    for d in days:
                        vs = []
                        for p in periods:
                            vs += cells.get((bk, d, p)) or []
                        b = bool_or(vs, f"advb_{tag}_{bk}_{d}")
                        if b is not None:
                            bs.append(b)
                    penalize_over(bs, p1, weight, strict, f"{tag}_a0")
            else:
                for bk in bks:
                    for p in periods:
                        bs = [bool_or(cells.get((bk, d, p)), f"advb_{tag}_{bk}_{d}_{p}") for d in days]
                        penalize_over(bs, p1, weight, strict, f"{tag}_a7")
            enforced_typs.add(typ)
            continue
        if typ == "a_22":
            cells_a = _cells_for(RA, tm_a)
            cells_b = _cells_for(RB, tm_b)
            bks = sorted({k[0] for k in cells_a} | {k[0] for k in cells_b})
            for bk in bks:
                for d in days:
                    for pa in periods:
                        ba = bool_or(cells_a.get((bk, d, pa)), f"advb_{tag}a_{bk}_{d}_{pa}")
                        if ba is None:
                            continue
                        for pb in periods:
                            diff = _pos_of(pb) - _pos_of(pa)
                            if diff < 1 or diff > p1 + 1:
                                continue
                            bb = bool_or(cells_b.get((bk, d, pb)), f"advb_{tag}b_{bk}_{d}_{pb}")
                            if bb is None:
                                continue
                            if strict:
                                m.Add(ba + bb <= 1)
                            else:
                                _seq[0] += 1
                                pbv = m.NewBoolVar(f"adv_{tag}_pair_{_seq[0]}")
                                m.Add(pbv >= ba + bb - 1)
                                rel_soft_terms.append((weight, pbv))
            enforced_typs.add(typ)
            continue
        if typ == "a_36":
            cells = _cells_for(RA, tm_a)
            expected = set()
            for L in RA:
                expected.update(_bucket_keys_py(school, rel_cur, L))
            for bk in sorted(expected):
                slot_sums = []
                max_slot = 0
                for d in days:
                    for p in periods:
                        vs = cells.get((bk, d, p)) or []
                        max_slot = max(max_slot, len(vs))
                        slot_sums.append(sum(vs))
                top = m.NewIntVar(0, max(p1, max_slot, 1), f"adv_{tag}_top_{bk}")
                for ss in slot_sums:
                    m.Add(top >= ss)
                deficit = m.NewIntVar(0, max(0, p1), f"adv_{tag}_def_{bk}")
                m.Add(deficit + top >= p1)
                rel_soft_terms.append((weight * 3, deficit))
            enforced_typs.add(typ)
            continue
        if typ == "a_84":
            cells = _cells_for(RA, tm_a)
            bks = sorted({k[0] for k in cells})
            win_len = max(1, p1 + 1)
            for bk in bks:
                for d in days:
                    pbools = {}
                    for p in periods:
                        b = bool_or(cells.get((bk, d, p)), f"advb_{tag}_{bk}_{d}_{p}")
                        if b is not None:
                            pbools[p] = b
                    if not pbools:
                        continue
                    day_enough = None
                    if p2 is not None and p2 > 1:
                        day_enough = m.NewBoolVar(f"adv_{tag}_enough_{bk}_{d}")
                        cnt = sum(pbools.values())
                        m.Add(cnt >= p2 * day_enough)
                        m.Add(cnt <= (p2 - 1) + len(periods) * day_enough)
                    for wi in range(0, ppd_bell - win_len + 1):
                        wvars = []
                        ok = True
                        for k in range(win_len):
                            p = _bell_periods_all[wi + k] if wi + k < len(_bell_periods_all) else None
                            b = pbools.get(p)
                            if b is None:
                                ok = False
                                break
                            wvars.append(b)
                        if not ok:
                            continue
                        if strict:
                            if day_enough is not None:
                                m.Add(sum(wvars) + win_len * day_enough <= p1 + win_len)
                            else:
                                m.Add(sum(wvars) <= p1)
                        else:
                            _seq[0] += 1
                            wb = m.NewBoolVar(f"adv_{tag}_win_{bk}_{d}_{wi}")
                            m.Add(wb >= sum(wvars) - (win_len - 1))
                            if day_enough is not None:
                                m.Add(wb <= day_enough)
                            rel_soft_terms.append((weight, wb))
            enforced_typs.add(typ)
            continue
        if typ in ("a_81", "a_85"):
            building_of = {}
            if typ == "a_85":
                for rm in school.get("classrooms") or []:
                    building_of[rm["id"]] = rm.get("buildingId") or rm.get("buildingid") or rm.get("building") or ""
                if not any(building_of.values()):
                    enforced_typs.add(typ)
                    continue
            vcells = defaultdict(list)  # (bk, d, p, value) -> yroom vars
            for L in RA:
                for ci in relation_cards(L):
                    card = cards[ci]
                    for (d0, p0), _avar in assign[ci].items():
                        for r in card["rooms"]:
                            yv = yroom.get((ci, (d0, p0), r))
                            if yv is None:
                                continue
                            value = r if typ == "a_81" else building_of.get(r)
                            if value is None or value == "":
                                continue
                            for (d, p) in cover(card, (d0, p0)):
                                if not (tm_a[d] & (1 << _pos_of(p))):
                                    continue
                                for bk in _bucket_keys_py(school, rel_cur, L, r):
                                    vcells[(bk, d, p, value)].append(yv)
            bks = sorted({k[0] for k in vcells})
            for bk in bks:
                for d in days:
                    changes = []
                    for wi in range(len(_bell_periods_all) - 1):
                        pa = _bell_periods_all[wi]
                        pb = _bell_periods_all[wi + 1]
                        if pa not in pidx or pb not in pidx:
                            continue
                        vals_a = {k[3]: v for k, v in vcells.items()
                                  if k[0] == bk and k[1] == d and k[2] == pa}
                        vals_b = {k[3]: v for k, v in vcells.items()
                                  if k[0] == bk and k[1] == d and k[2] == pb}
                        if not vals_a or not vals_b:
                            continue
                        _seq[0] += 1
                        ch = m.NewBoolVar(f"adv_{tag}_ch_{bk}_{d}_{wi}")
                        for v, vs_a in vals_a.items():
                            ba = bool_or(vs_a, f"advv_{tag}_{bk}_{d}_{pa}_{v}")
                            not_b = [bool_or(vs_b, f"advv_{tag}_{bk}_{d}_{pb}_{v2}")
                                     for v2, vs_b in vals_b.items() if v2 != v]
                            not_b = [x for x in not_b if x is not None]
                            if ba is not None and not_b:
                                m.Add(ch >= ba + sum(not_b) - 1)
                        changes.append(ch)
                    penalize_over(changes, p1, weight, strict, f"{tag}_chg")
            enforced_typs.add(typ)
            continue
        if typ == "a_28":
            cells = _cells_for(RA, tm_a)
            bks = sorted({k[0] for k in cells})
            for bk in bks:
                gap_bools = []
                for d in days:
                    pbools = {}
                    for p in periods:
                        b = bool_or(cells.get((bk, d, p)), f"advb_{tag}_{bk}_{d}_{p}")
                        if b is not None:
                            pbools[p] = b
                    for p in periods:
                        before_vars, after_vars = [], []
                        for cp in periods:
                            if cp == p:
                                continue
                            vs = cells.get((bk, d, cp))
                            if vs:
                                (before_vars if cp < p else after_vars).extend(vs)
                        if not before_vars or not after_vars:
                            continue
                        _seq[0] += 1
                        gb = m.NewBoolVar(f"adv_{tag}_gap_{bk}_{d}_{p}_{_seq[0]}")
                        bb = bool_or(before_vars, f"advb_{tag}_bef_{bk}_{d}_{p}")
                        ab = bool_or(after_vars, f"advb_{tag}_aft_{bk}_{d}_{p}")
                        occ_b = pbools.get(p)
                        m.Add(gb >= bb + ab - (occ_b if occ_b is not None else 0) - 1)
                        gap_bools.append(gb)
                penalize_over(gap_bools, p1, weight, strict, f"{tag}_gaps")
            enforced_typs.add(typ)
            continue
        if typ == "a_61":
            by_subject = {}
            for L in RA:
                for ci in relation_cards(L):
                    card = cards[ci]
                    gated_any = False
                    for start, avar in assign[ci].items():
                        if any(tm_a[d] & (1 << _pos_of(p)) for (d, p) in cover(card, start)):
                            gated_any = True
                            break
                    if not gated_any:
                        continue
                    per_class = by_subject.setdefault(L.get("subjectId"), {})
                    for cid in card["classes"]:
                        per_class.setdefault(cid, []).extend(assign[ci].values())
            for subj, per_class in by_subject.items():
                bs = [bool_or(vs, f"advb_{tag}_{subj}_{cid}") for cid, vs in per_class.items()]
                penalize_over(bs, p1, weight, strict, f"{tag}_sec")
            enforced_typs.add(typ)
            continue
        if typ == "a_86":
            used_by_bucket = {}
            for L in RA:
                bks = _bucket_keys_py(school, rel_cur, L)
                if not bks:
                    continue
                wk_bits = _week_bits_of(L)
                for ci in relation_cards(L):
                    card = cards[ci]
                    for start, avar in assign[ci].items():
                        for (d, p) in cover(card, start):
                            if not (tm_a[d] & (1 << _pos_of(p))):
                                continue
                            for w in wk_bits:
                                t = w * ndays + d
                                for bk in bks:
                                    used_by_bucket.setdefault(bk, {}).setdefault(t, []).append(avar)
            for bk, mm in used_by_bucket.items():
                tbools = {}
                for t, vs in mm.items():
                    b = bool_or(vs, f"advb_{tag}_{bk}_{t}")
                    if b is not None:
                        tbools[t] = b
                for t, b1 in tbools.items():
                    for delta in range(1, p1 + 1):
                        b2 = tbools.get(t + delta)
                        if b2 is None:
                            continue
                        if strict:
                            m.Add(b1 + b2 <= 1)
                        else:
                            _seq[0] += 1
                            pbv = m.NewBoolVar(f"adv_{tag}_pair_{bk}_{t}_{delta}_{_seq[0]}")
                            m.Add(pbv >= b1 + b2 - 1)
                            rel_soft_terms.append((weight, pbv))
            enforced_typs.add(typ)
            continue
        if typ in ("a_63", "a_64"):
            classes_by_subject = {}
            for L in RA:
                classes_by_subject.setdefault(L.get("subjectId"), set()).update(
                    L.get("classIds") or [])
            checkpoints = list(range(_week_count_r3 * ndays)) if typ == "a_64" else \
                [(w + 1) * ndays - 1 for w in range(_week_count_r3)]
            work = sum(len(s) * len(checkpoints) for s in classes_by_subject.values())
            if work > 20000:
                continue  # reported unenforced, by design (see WASM mirror)
            contrib = {}
            for L in RA:
                wk_bits = _week_bits_of(L)
                for ci in relation_cards(L):
                    card = cards[ci]
                    for start, avar in assign[ci].items():
                        for (d, p) in cover(card, start):
                            if not (tm_a[d] & (1 << _pos_of(p))):
                                continue
                            for w in wk_bits:
                                t = w * ndays + d
                                for cid in card["classes"]:
                                    contrib.setdefault((L.get("subjectId"), cid), {}).setdefault(t, []).append(avar)
            for subj, class_set in classes_by_subject.items():
                class_list = sorted(class_set)
                if len(class_list) < 2:
                    continue
                cum = []
                for cid in class_list:
                    mm = contrib.get((subj, cid)) or {}
                    cum.append([[v for t, vs in mm.items() if t <= cp for v in vs]
                                for cp in checkpoints])
                if strict:
                    for cpi in range(len(checkpoints)):
                        for a in range(len(class_list)):
                            for b in range(a + 1, len(class_list)):
                                m.Add(sum(cum[a][cpi]) - sum(cum[b][cpi]) <= p1)
                                m.Add(sum(cum[b][cpi]) - sum(cum[a][cpi]) <= p1)
                else:
                    for cpi in range(len(checkpoints)):
                        _seq[0] += 1
                        max_v = m.NewIntVar(0, 10000, f"adv_{tag}_max_{subj}_{cpi}_{_seq[0]}")
                        min_v = m.NewIntVar(0, 10000, f"adv_{tag}_min_{subj}_{cpi}_{_seq[0]}")
                        counts = [sum(cum[i][cpi]) for i in range(len(class_list))]
                        for e in counts:
                            m.Add(max_v >= e)
                            m.Add(min_v <= e)
                        excess = m.NewIntVar(0, 10000, f"adv_{tag}_exc_{subj}_{cpi}_{_seq[0]}")
                        m.Add(excess + min_v - max_v >= -p1)
                        rel_soft_terms.append((weight, excess))
            enforced_typs.add(typ)
            continue
        if typ in ("a_3", "a_4", "a_5", "a_6", "a_9", "a_12", "a_13", "a_17", "a_18", "a_19",
                   "a_26", "a_27", "a_29", "a_31", "a_37", "a_38", "a_67", "a_68", "a_69", "a_70", "a_75"):
            cells = _cells_for(RA, tm_a)
            bks = _expected_bks_all() if typ == "a_29" else sorted(
                {k[0] for k in cells} | set(_expected_bks_all()))

            def _deficit_on(vars_, cap, tag2, gate_any=None):
                _seq[0] += 1
                deficit = m.NewIntVar(0, max(1, cap), f"adv_{tag}_{tag2}_{_seq[0]}")
                if gate_any is not None:
                    m.Add(deficit + sum(vars_) - ppd_bell * gate_any >= cap - ppd_bell)
                else:
                    m.Add(deficit + sum(vars_) >= cap)
                rel_soft_terms.append((weight, deficit))

            for bk in bks:
                day_maps = [_pbools(cells, bk, d, "S") for d in days]
                counts = [[b for b in mm.values()] for mm in day_maps]
                total_vars = [v for c in counts for v in c]
                if typ in ("a_3", "a_29"):
                    for di in range(len(days)):
                        any_b = bool_or(counts[di], f"advb_{tag}_any_{bk}_{di}") if counts[di] else None
                        if typ == "a_3" and any_b is None:
                            continue
                        _deficit_on(counts[di], p1, f"d{bk}_{di}", any_b if typ == "a_3" else None)
                elif typ == "a_9":
                    dbs = [b for b in (bool_or(c, f"advb_{tag}_day_{bk}_{di}") if c else None
                                       for di, c in enumerate(counts)) if b is not None]
                    _deficit_on(dbs, p1, f"days_{bk}")
                elif typ in ("a_12", "a_38"):
                    _deficit_on(total_vars, p1, f"tot_{bk}")
                elif typ in ("a_13", "a_31"):
                    penalize_over(total_vars, p1, weight, strict, f"{tag}_tot")
                elif typ == "a_17":
                    per_pos = {}
                    for mm in day_maps:
                        for pos, b in mm.items():
                            per_pos.setdefault(pos, []).append(b)
                    bs = [bool_or(vs, f"advb_{tag}_pos_{bk}_{pos}") for pos, vs in per_pos.items()]
                    penalize_over(bs, p1, weight, strict, f"{tag}_pos")
                elif typ == "a_4":
                    for mm in day_maps:
                        penalize_over(_internal_gaps(mm), p1, weight, strict, f"{tag}_g4")
                elif typ == "a_5":
                    all_gaps = []
                    for mm in day_maps:
                        all_gaps += _internal_gaps(mm)
                    penalize_over(all_gaps, p1, weight, strict, f"{tag}_g5")
                elif typ in ("a_26", "a_27"):
                    for mm in day_maps:
                        poss = sorted(mm)
                        for i in range(1, len(poss)):
                            ln = poss[i] - poss[i - 1] - 1
                            if ln <= 0:
                                continue
                            _seq[0] += 1
                            gb = m.NewBoolVar(f"adv_{tag}_grun_{bk}_{poss[i]}_{_seq[0]}")
                            m.Add(gb >= mm[poss[i - 1]] + mm[poss[i]] - 1)
                            w = weight * (max(0, p1 - ln) if typ == "a_26" else max(0, ln - p1))
                            if w:
                                rel_soft_terms.append((w, gb))
                elif typ in ("a_6", "a_37"):
                    for di, mm in enumerate(day_maps):
                        _seq[0] += 1
                        run_v = m.NewIntVar(0, ppd_bell, f"adv_{tag}_run_{bk}_{di}_{_seq[0]}")
                        for s in range(ppd_bell):
                            win = []
                            for e in range(s, ppd_bell):
                                b = mm.get(e)
                                if b is None:
                                    break
                                win.append(b)
                                m.Add(run_v >= sum(win))
                        over = m.NewIntVar(0, ppd_bell, f"adv_{tag}_runover_{bk}_{di}_{_seq[0]}")
                        m.Add(over >= run_v - p1)
                        if strict:
                            m.Add(over == 0)
                        else:
                            rel_soft_terms.append((weight, over))
                elif typ in ("a_18", "a_19"):
                    for di, mm in enumerate(day_maps):
                        if not mm:
                            continue
                        poss = sorted(mm)
                        _seq[0] += 1
                        first_v = m.NewIntVar(0, ppd_bell, f"adv_{tag}_first_{bk}_{di}_{_seq[0]}")
                        last_v = m.NewIntVar(0, ppd_bell, f"adv_{tag}_last_{bk}_{di}_{_seq[0]}")
                        fb_terms, lb_terms = [], []
                        for pos in poss:
                            prevs = [mm[q] for q in poss if q < pos]
                            nexts = [mm[q] for q in poss if q > pos]
                            prev_any = bool_or(prevs, f"advb_{tag}_prev_{bk}_{di}_{pos}") if prevs else None
                            next_any = bool_or(nexts, f"advb_{tag}_next_{bk}_{di}_{pos}") if nexts else None
                            fb = m.NewBoolVar(f"adv_{tag}_fb_{bk}_{di}_{pos}")
                            lb = m.NewBoolVar(f"adv_{tag}_lb_{bk}_{di}_{pos}")
                            m.Add(fb >= mm[pos] - (prev_any if prev_any is not None else 0))
                            m.Add(fb <= mm[pos])
                            if prev_any is not None:
                                m.Add(fb + prev_any <= 1)
                            m.Add(lb >= mm[pos] - (next_any if next_any is not None else 0))
                            m.Add(lb <= mm[pos])
                            if next_any is not None:
                                m.Add(lb + next_any <= 1)
                            fb_terms.append(pos * fb)
                            lb_terms.append(pos * lb)
                        m.Add(first_v == sum(fb_terms))
                        m.Add(last_v == sum(lb_terms))
                        any_b = bool_or([mm[q] for q in poss], f"advb_{tag}_spanany_{bk}_{di}")
                        if typ == "a_19":
                            over = m.NewIntVar(0, ppd_bell, f"adv_{tag}_spanover_{bk}_{di}_{_seq[0]}")
                            m.Add(over + first_v - last_v - ppd_bell * any_b >= 1 - p1 - ppd_bell)
                            if strict:
                                m.Add(over == 0)
                            else:
                                rel_soft_terms.append((weight, over))
                        else:
                            deficit = m.NewIntVar(0, max(1, p1), f"adv_{tag}_spandef_{bk}_{di}_{_seq[0]}")
                            m.Add(deficit + last_v - first_v - ppd_bell * any_b >= p1 - 1 - ppd_bell)
                            rel_soft_terms.append((weight, deficit))
                elif typ == "a_75":
                    for mm in day_maps:
                        poss = sorted(mm)
                        for i in range(len(poss)):
                            for j in range(i + 1, len(poss)):
                                if poss[j] - poss[i] >= p1:
                                    break
                                _seq[0] += 1
                                vb = m.NewBoolVar(f"adv_{tag}_near_{bk}_{poss[i]}_{poss[j]}_{_seq[0]}")
                                between = [mm[q] for q in poss[i + 1:j]]
                                m.Add(vb >= mm[poss[i]] + mm[poss[j]] - sum(between) - 1)
                                if strict:
                                    m.Add(vb == 0)
                                else:
                                    rel_soft_terms.append((weight, vb))
                elif typ in ("a_67", "a_68", "a_69", "a_70"):
                    by_day = typ in ("a_69", "a_70")
                    count_lead = typ in ("a_69", "a_67")
                    week_edges = []
                    for di, mm in enumerate(day_maps):
                        if not mm:
                            continue
                        poss = sorted(mm)
                        edge_bools = []
                        if count_lead:
                            any_rest = bool_or([mm[q] for q in poss], f"advb_{tag}_la_{bk}_{di}")
                            for pos in range(poss[0]):
                                _seq[0] += 1
                                eb = m.NewBoolVar(f"adv_{tag}_lead_{bk}_{di}_{pos}_{_seq[0]}")
                                m.Add(eb >= any_rest)
                                edge_bools.append(eb)
                        else:
                            any_rest = bool_or([mm[q] for q in poss], f"advb_{tag}_ta_{bk}_{di}")
                            for pos in range(poss[-1] + 1, ppd_bell):
                                _seq[0] += 1
                                eb = m.NewBoolVar(f"adv_{tag}_trail_{bk}_{di}_{pos}_{_seq[0]}")
                                m.Add(eb >= any_rest)
                                edge_bools.append(eb)
                        if by_day:
                            penalize_over(edge_bools, p1, weight, strict, f"{tag}_edge")
                        else:
                            week_edges += edge_bools
                    if not by_day:
                        penalize_over(week_edges, p1, weight, strict, f"{tag}_edge")
            enforced_typs.add(typ)
            continue
        if typ in ("a_1", "a_11", "a_14", "a_21", "a_30", "a_34", "a_40", "a_41", "a_42",
                   "a_49", "a_76", "a_82", "a_83"):
            cells_a = _cells_for(RA, tm_a)
            cells_b = _cells_for(RB, tm_b)
            bks = sorted({k[0] for k in cells_a} | {k[0] for k in cells_b} | set(_expected_bks_all()))

            def _pair_prohibit(x, y, tag2):
                if strict:
                    m.Add(x + y <= 1)
                    return
                _seq[0] += 1
                pbv = m.NewBoolVar(f"adv_{tag}_{tag2}_{_seq[0]}")
                m.Add(pbv >= x + y - 1)
                rel_soft_terms.append((weight, pbv))

            for bk in bks:
                diff_days = []
                day_a = [_day_any(cells_a, bk, d, "A") for d in days]
                day_b = [_day_any(cells_b, bk, d, "B") for d in days]
                if typ == "a_1":
                    both = []
                    for di in range(len(days)):
                        if day_a[di] is None or day_b[di] is None:
                            continue
                        _seq[0] += 1
                        bb = m.NewBoolVar(f"adv_{tag}_both_{bk}_{di}_{_seq[0]}")
                        m.Add(bb >= day_a[di] + day_b[di] - 1)
                        both.append(bb)
                    penalize_over(both, p1, weight, strict, f"{tag}_both")
                elif typ == "a_11":
                    for di in range(len(days) - 1):
                        if day_a[di] is not None and day_b[di + 1] is not None:
                            _pair_prohibit(day_a[di], day_b[di + 1], f"nxt_{bk}_{di}")
                elif typ == "a_42":
                    _seq[0] += 1
                    viol = m.NewBoolVar(f"adv_{tag}_viol42_{bk}_{_seq[0]}")
                    for d1 in range(len(days)):
                        for d2 in range(d1 + 1, len(days)):
                            if day_b[d1] is not None and day_a[d2] is not None:
                                m.Add(viol >= day_b[d1] + day_a[d2] - 1)
                    if strict:
                        m.Add(viol == 0)
                    else:
                        rel_soft_terms.append((weight, viol))
                elif typ == "a_41":
                    _seq[0] += 1
                    viol = m.NewBoolVar(f"adv_{tag}_viol41_{bk}_{_seq[0]}")
                    slot_b = []
                    for di, d in enumerate(days):
                        mm_a = _pbools(cells_a, bk, d, "A")
                        mm_b = _pbools(cells_b, bk, d, "B")
                        for pos in sorted(mm_a):
                            before_same = [mm_b[q] for q in sorted(mm_b) if q < pos]
                            cands = list(slot_b) + before_same
                            before_any = bool_or(cands, f"advb_{tag}_pb_{bk}_{di}_{pos}") if cands else None
                            if before_any is not None:
                                m.Add(viol >= mm_a[pos] + before_any - 1)
                        slot_b += list(mm_b.values())
                    if strict:
                        m.Add(viol == 0)
                    else:
                        rel_soft_terms.append((weight, viol))
                for di, d in enumerate(days):
                    mm_a = _pbools(cells_a, bk, d, "A")
                    mm_b = _pbools(cells_b, bk, d, "B")
                    poss = sorted(set(mm_a) | set(mm_b))
                    if typ == "a_14":
                        _seq[0] += 1
                        diff = m.NewBoolVar(f"adv_{tag}_diff_{bk}_{di}_{_seq[0]}")
                        for pos in poss:
                            ba, bb = mm_a.get(pos), mm_b.get(pos)
                            if ba is not None and bb is not None:
                                m.Add(diff >= ba - bb)
                                m.Add(diff >= bb - ba)
                            elif ba is not None:
                                m.Add(diff >= ba)
                            elif bb is not None:
                                m.Add(diff >= bb)
                        diff_days.append(diff)
                    elif typ == "a_21":
                        for pos in poss:
                            if pos in mm_a and pos in mm_b:
                                _pair_prohibit(mm_a[pos], mm_b[pos], f"same_{bk}_{di}_{pos}")
                    elif typ == "a_30":
                        for pos in poss:
                            ba = mm_a.get(pos)
                            if ba is None:
                                continue
                            later_b = [mm_b[q] for q in poss if q > pos and q in mm_b]
                            if strict:
                                m.Add(ba - sum(later_b) <= 0)
                            else:
                                _seq[0] += 1
                                vb = m.NewBoolVar(f"adv_{tag}_nob_{bk}_{di}_{pos}_{_seq[0]}")
                                m.Add(vb >= ba - sum(later_b))
                                rel_soft_terms.append((weight, vb))
                    elif typ in ("a_34", "a_40"):
                        _seq[0] += 1
                        viol = m.NewBoolVar(f"adv_{tag}_viol_{bk}_{di}_{_seq[0]}")
                        for i in range(len(poss)):
                            for j in range(i + 1, len(poss)):
                                p, q = poss[i], poss[j]
                                if typ == "a_40":
                                    if p in mm_b and q in mm_a:
                                        m.Add(viol >= mm_b[p] + mm_a[q] - 1)
                                else:
                                    if p in mm_a and q in mm_b and p in mm_b and q in mm_a:
                                        m.Add(viol >= mm_a[p] + mm_b[q] + mm_b[p] + mm_a[q] - 3)
                        if strict:
                            m.Add(viol == 0)
                        else:
                            rel_soft_terms.append((weight, viol))
                    elif typ == "a_49":
                        gaps = _internal_gaps(mm_a)
                        gap_poss = []
                        all_poss = sorted(mm_a)
                        for pos in range(ppd_bell):
                            if pos in mm_a:
                                continue
                            if any(q < pos for q in all_poss) and any(q > pos for q in all_poss):
                                gap_poss.append(pos)
                        for gi, gb in enumerate(gaps):
                            pos = gap_poss[gi]
                            bb = mm_b.get(pos)
                            if strict:
                                if bb is not None:
                                    m.Add(gb - bb <= 0)
                                else:
                                    m.Add(gb == 0)
                            else:
                                _seq[0] += 1
                                vb = m.NewBoolVar(f"adv_{tag}_unfill_{bk}_{di}_{pos}_{_seq[0]}")
                                m.Add(vb >= gb - (bb if bb is not None else 0))
                                rel_soft_terms.append((weight, vb))
                    elif typ == "a_76":
                        for pos in range(ppd_bell - 1):
                            if pos in mm_a and pos + 1 in mm_b:
                                _pair_prohibit(mm_a[pos], mm_b[pos + 1], f"adj1_{bk}_{di}_{pos}")
                            if pos in mm_b and pos + 1 in mm_a:
                                _pair_prohibit(mm_b[pos], mm_a[pos + 1], f"adj2_{bk}_{di}_{pos}")
                    elif typ in ("a_82", "a_83"):
                        ba, bb = day_a[di], day_b[di]
                        if ba is None or bb is None:
                            continue
                        pair_bools = []
                        for i in range(len(poss)):
                            for j in range(i + 1, len(poss)):
                                a1, b2 = mm_a.get(poss[i]), mm_b.get(poss[j])
                                if a1 is None or b2 is None:
                                    continue
                                _seq[0] += 1
                                pbv = m.NewBoolVar(f"adv_{tag}_ord_{bk}_{di}_{poss[i]}_{poss[j]}_{_seq[0]}")
                                m.Add(pbv >= a1 + b2 - 1)
                                m.Add(pbv <= a1)
                                m.Add(pbv <= b2)
                                pair_bools.append(pbv)
                        if strict:
                            m.Add(sum(pair_bools) - ba - bb >= -1)
                        else:
                            _seq[0] += 1
                            vb = m.NewBoolVar(f"adv_{tag}_noord_{bk}_{di}_{_seq[0]}")
                            m.Add(vb >= ba + bb - sum(pair_bools) - 1)
                            rel_soft_terms.append((weight, vb))
                if typ == "a_14":
                    penalize_over(diff_days, p1, weight, strict, f"{tag}_diff")
            enforced_typs.add(typ)
            continue
        if typ in ("a_15", "a_16", "a_24", "a_25", "a_39", "a_43", "a_50", "a_51",
                   "a_58", "a_79", "a_80"):
            cells = _cells_for(RA, tm_a)
            bks = sorted({k[0] for k in cells} | set(_expected_bks_all()))
            room_set = {x for x in (rel_cur.get("classroomids") or []) if x}
            if typ in ("a_15", "a_16"):
                for bk in bks:
                    if typ == "a_15":
                        for d in days:
                            for p in periods:
                                vs = cells.get((bk, d, p)) or []
                                if len(vs) > p1:
                                    penalize_over(vs, p1, weight, strict, f"{tag}_cap")
                    else:
                        slot_sums, max_slot = [], 0
                        for d in days:
                            for p in periods:
                                vs = cells.get((bk, d, p)) or []
                                max_slot = max(max_slot, len(vs))
                                slot_sums.append(sum(vs))
                        _seq[0] += 1
                        top = m.NewIntVar(0, max(p1, max_slot, 1), f"adv_{tag}_top_{bk}_{_seq[0]}")
                        for ss in slot_sums:
                            m.Add(top >= ss)
                        deficit = m.NewIntVar(0, max(0, p1), f"adv_{tag}_def_{bk}_{_seq[0]}")
                        m.Add(deficit + top >= p1)
                        rel_soft_terms.append((weight * 3, deficit))
                enforced_typs.add(typ)
                continue
            if typ in ("a_50", "a_51"):
                per_bucket = {}
                expected50 = set(_expected_bks_all())
                for L in RA:
                    for ci in relation_cards(L):
                        card = cards[ci]
                        for start, _av in assign[ci].items():
                            gated = sum(1 for (d, p) in cover(card, start)
                                        if tm_a[d] & (1 << _pos_of(p)))
                            if not gated:
                                continue
                            for r in card["rooms"]:
                                if r not in room_set:
                                    continue
                                yv = yroom.get((ci, start, r))
                                if yv is None:
                                    continue
                                for bk in _bucket_keys_py(school, rel_cur, L, r):
                                    expected50.add(bk)
                                    per_bucket.setdefault(bk, []).append((yv, gated))
                for bk in sorted(expected50):
                    terms = per_bucket.get(bk) or []
                    expr = sum(c * v for v, c in terms)
                    if typ == "a_50":
                        if strict:
                            if terms:
                                m.Add(expr <= p1)
                        elif terms:
                            _seq[0] += 1
                            over = m.NewIntVar(0, 10000, f"adv_{tag}_over_{bk}_{_seq[0]}")
                            m.Add(expr - over <= p1)
                            rel_soft_terms.append((weight, over))
                    else:
                        _seq[0] += 1
                        deficit = m.NewIntVar(0, max(1, p1), f"adv_{tag}_def_{bk}_{_seq[0]}")
                        if terms:
                            m.Add(deficit + expr >= p1)
                        else:
                            m.Add(deficit == p1)
                        rel_soft_terms.append((weight, deficit))
                enforced_typs.add(typ)
                continue
            building_of = {}
            for rm in school.get("classrooms") or []:
                building_of[rm["id"]] = rm.get("buildingId") or rm.get("buildingid") or rm.get("building") or ""
            if typ in ("a_58", "a_79") and not any(building_of.values()):
                enforced_typs.add(typ)
                continue
            room_cells, bld_cells, teach_cells = {}, {}, {}
            for L in RA:
                for ci in relation_cards(L):
                    card = cards[ci]
                    for start, avar in assign[ci].items():
                        covered = [(d, p) for (d, p) in cover(card, start)
                                   if tm_a[d] & (1 << _pos_of(p))]
                        if not covered:
                            continue
                        for r in card["rooms"]:
                            yv = yroom.get((ci, start, r))
                            if yv is None:
                                continue
                            bld = building_of.get(r) or ""
                            for (d, p) in covered:
                                for bk in _bucket_keys_py(school, rel_cur, L, r):
                                    room_cells.setdefault((bk, d, p, r), []).append(yv)
                                    if bld:
                                        bld_cells.setdefault((bk, d, p, bld), []).append(yv)
                        for (d, p) in covered:
                            for bk in _bucket_keys_py(school, rel_cur, L):
                                for t in card["teachers"]:
                                    teach_cells.setdefault((bk, d, p, t), []).append(avar)

            def _distinct_bools(cells_map, bk, keep):
                by_key = {}
                for (b2, d, p, kk), vs in cells_map.items():
                    if b2 != bk or not keep(d, p):
                        continue
                    by_key.setdefault(kk, []).extend(vs)
                return [bool_or(vs, f"advb_{tag}_{bk}_{kk}") for kk, vs in by_key.items()]

            for bk in bks:
                if typ == "a_24":
                    for d in days:
                        bs = _distinct_bools(room_cells, bk, lambda dd, p, d=d: dd == d)
                        penalize_over(bs, p1, weight, strict, f"{tag}_r24")
                elif typ in ("a_25", "a_80"):
                    bs = _distinct_bools(room_cells, bk, lambda dd, p: True)
                    penalize_over(bs, p1, weight, strict, f"{tag}_r25")
                elif typ == "a_58":
                    for d in days:
                        bs = _distinct_bools(bld_cells, bk, lambda dd, p, d=d: dd == d)
                        penalize_over(bs, p1, weight, strict, f"{tag}_b58")
                elif typ == "a_79":
                    bs = _distinct_bools(bld_cells, bk, lambda dd, p: True)
                    penalize_over(bs, p1, weight, strict, f"{tag}_b79")
                elif typ == "a_39":
                    for d in days:
                        for p in periods:
                            bs = _distinct_bools(room_cells, bk, lambda dd, pp, d=d, p=p: dd == d and pp == p)
                            penalize_over(bs, p1, weight, strict, f"{tag}_r39")
                elif typ == "a_43":
                    for d in days:
                        for p in periods:
                            bs = _distinct_bools(teach_cells, bk, lambda dd, pp, d=d, p=p: dd == d and pp == p)
                            penalize_over(bs, p1, weight, strict, f"{tag}_t43")
            enforced_typs.add(typ)
            continue
        if typ in ("a_8", "a_20", "a_23", "a_48", "a_54", "a_55", "a_56", "a_57", "a_59",
                   "a_73", "a_74", "a_77", "a_78"):
            cells = _cells_for(RA, tm_a)
            bks = sorted({k[0] for k in cells} | set(_expected_bks_all()))

            def _build_used_wd():
                used = {}
                for L in RA:
                    lbks = _bucket_keys_py(school, rel_cur, L)
                    if not lbks:
                        continue
                    wk_bits = _week_bits_of(L)
                    for ci in relation_cards(L):
                        card = cards[ci]
                        for start, avar in assign[ci].items():
                            for (d, p) in cover(card, start):
                                if not (tm_a[d] & (1 << _pos_of(p))):
                                    continue
                                for w in wk_bits:
                                    t = w * ndays + d
                                    for bk in lbks:
                                        used.setdefault(bk, {}).setdefault(t, []).append(avar)
                return used

            def _t_bools(used, bk):
                mm = used.get(bk) or {}
                out = {}
                for t, vs in mm.items():
                    b = bool_or(vs, f"advb_{tag}_{bk}_t{t}")
                    if b is not None:
                        out[t] = b
                return out

            def _unused_window_bools(tbools, total_t, tag2):
                out = []
                win_len = p1 + 1
                used_arr = [tbools.get(t) for t in range(total_t)]
                unused = [(_not_bool(b, f"{tag2}_u{t}") if b is not None else None)
                          for t, b in enumerate(used_arr)]
                for s in range(0, total_t - win_len + 1):
                    if any(used_arr[s + k] is not None for k in range(win_len)):
                        continue
                    before_any = bool_or([b for b in used_arr[:s] if b is not None],
                                         f"advb_{tag}_{tag2}b_{s}")
                    after_any = bool_or([b for b in used_arr[s + win_len:] if b is not None],
                                        f"advb_{tag}_{tag2}a_{s}")
                    if before_any is None or after_any is None:
                        continue
                    _seq[0] += 1
                    wb = m.NewBoolVar(f"adv_{tag}_{tag2}_{s}_{_seq[0]}")
                    win_vars = [u for u in unused[s:s + win_len] if u is not None]
                    m.Add(wb >= sum(win_vars) + before_any + after_any - (len(win_vars) + 1))
                    out.append(wb)
                return out

            if typ == "a_54":
                subjects = sorted({L.get("subjectId") for L in RA})
                for bk in bks:
                    for d in days:
                        bs = []
                        for subj in subjects:
                            vs = []
                            for L in RA:
                                if L.get("subjectId") != subj:
                                    continue
                                for p in periods:
                                    vs += cells.get((bk, d, p)) or []
                            b = bool_or(vs, f"advb_{tag}_{bk}_{d}_{subj}") if vs else None
                            if b is not None:
                                bs.append(b)
                        penalize_over(bs, p1, weight, strict, f"{tag}_subj")
                enforced_typs.add(typ)
                continue
            if typ == "a_55":
                def _start2(bk, d, pos):
                    if pos >= len(_bell_periods_all):
                        return None
                    p = _bell_periods_all[pos]
                    vs = []
                    for L in RA:
                        if bk not in _bucket_keys_py(school, rel_cur, L):
                            continue
                        for ci in relation_cards(L):
                            card = cards[ci]
                            if card["length"] < 2:
                                continue
                            av = assign[ci].get((d, p))
                            if av is not None:
                                vs.append(av)
                    return bool_or(vs, f"advb_{tag}_s2_{bk}_{d}_{pos}") if vs else None

                for bk in bks:
                    for d in days:
                        mm = _pbools(cells, bk, d, "S")
                        for s in range(ppd_bell - 3):
                            occ4 = [mm.get(s + k) for k in range(4)]
                            if any(b is None for b in occ4):
                                continue
                            s0 = _start2(bk, d, s)
                            s2 = _start2(bk, d, s + 2)
                            _seq[0] += 1
                            vb = m.NewBoolVar(f"adv_{tag}_run4_{bk}_{d}_{s}_{_seq[0]}")
                            m.Add(vb >= sum(occ4) - (s0 if s0 is not None else 0)
                                  - (s2 if s2 is not None else 0) - 3)
                            if strict:
                                m.Add(vb == 0)
                            else:
                                rel_soft_terms.append((weight, vb))
                        for s in range(ppd_bell - 4):
                            occ5 = [mm.get(s + k) for k in range(5)]
                            if any(b is None for b in occ5):
                                continue
                            _seq[0] += 1
                            vb = m.NewBoolVar(f"adv_{tag}_run5_{bk}_{d}_{s}_{_seq[0]}")
                            m.Add(vb >= sum(occ5) - 4)
                            if strict:
                                m.Add(vb == 0)
                            else:
                                rel_soft_terms.append((weight, vb))
                enforced_typs.add(typ)
                continue
            if typ == "a_56":
                subjects = sorted({L.get("subjectId") for L in RA if L.get("subjectId")})
                win_len = max(2, p1 + 1)
                work = 0
                for _bk in bks:
                    work += len(days) * max(0, ppd_bell - win_len + 1) * \
                        (win_len * (win_len - 1) // 2) * len(subjects) * len(subjects)
                if len(subjects) <= 12 and work <= 40000:
                    def _occ_subj(bk, d, pos, subj):
                        if pos >= len(_bell_periods_all):
                            return None
                        p = _bell_periods_all[pos]
                        vs = []
                        for L in RA:
                            if L.get("subjectId") != subj:
                                continue
                            if bk not in _bucket_keys_py(school, rel_cur, L):
                                continue
                            vs += cells.get((bk, d, p)) or []
                        return bool_or(vs, f"advb_{tag}_os_{bk}_{d}_{pos}_{subj}") if vs else None

                    for bk in bks:
                        for d in days:
                            for s in range(ppd_bell - win_len + 1):
                                occs = []
                                ok = True
                                for k in range(win_len):
                                    any_b = bool_or(
                                        [b for b in (_occ_subj(bk, d, s + k, sj) for sj in subjects)
                                         if b is not None],
                                        f"advb_{tag}_any_{bk}_{d}_{s + k}")
                                    if any_b is None:
                                        ok = False
                                        break
                                    occs.append(any_b)
                                if not ok:
                                    continue
                                diff_terms = []
                                for i in range(win_len):
                                    for j in range(i + 1, win_len):
                                        for s1 in subjects:
                                            for s2 in subjects:
                                                if s1 == s2:
                                                    continue
                                                b1 = _occ_subj(bk, d, s + i, s1)
                                                b2 = _occ_subj(bk, d, s + j, s2)
                                                if b1 is None or b2 is None:
                                                    continue
                                                _seq[0] += 1
                                                db = m.NewBoolVar(f"adv_{tag}_diff_{bk}_{d}_{s}_{i}_{j}_{_seq[0]}")
                                                m.Add(db >= b1 + b2 - 1)
                                                m.Add(db <= b1)
                                                m.Add(db <= b2)
                                                diff_terms.append(db)
                                pairs = win_len * (win_len - 1) // 2
                                _seq[0] += 1
                                vb = m.NewBoolVar(f"adv_{tag}_run_{bk}_{d}_{s}_{_seq[0]}")
                                m.Add(vb >= sum(occs) + sum(diff_terms) - (win_len + pairs - 1))
                                if strict:
                                    m.Add(vb == 0)
                                else:
                                    rel_soft_terms.append((weight, vb))
                    enforced_typs.add(typ)
                continue
            if typ == "a_59":
                scoped = _expected_bks_all()
                if scoped:
                    together = []
                    for d in days:
                        for p in periods:
                            bs = []
                            for bk in scoped:
                                b = bool_or(cells.get((bk, d, p)), f"advb_{tag}_tog_{bk}_{d}_{p}")
                                if b is not None:
                                    bs.append(b)
                            if len(bs) < len(scoped):
                                continue
                            _seq[0] += 1
                            tb_ = m.NewBoolVar(f"adv_{tag}_tog_{d}_{p}_{_seq[0]}")
                            m.Add(tb_ >= sum(bs) - (len(scoped) - 1))
                            together.append(tb_)
                    _seq[0] += 1
                    deficit = m.NewIntVar(0, max(1, p1), f"adv_{tag}_def_{_seq[0]}")
                    m.Add(deficit + sum(together) >= p1)
                    rel_soft_terms.append((weight * 3, deficit))
                enforced_typs.add(typ)
                continue
            used_wd = _build_used_wd()
            if typ == "a_8":
                by_pos = {}
                for L in RA:
                    lbks = _bucket_keys_py(school, rel_cur, L)
                    wk_bits = _week_bits_of(L)
                    for ci in relation_cards(L):
                        card = cards[ci]
                        for start, avar in assign[ci].items():
                            for (d, p) in cover(card, start):
                                if not (tm_a[d] & (1 << _pos_of(p))):
                                    continue
                                for bk in lbks:
                                    mm = by_pos.setdefault((bk, _pos_of(p)), {})
                                    for w in wk_bits:
                                        mm.setdefault(w * ndays + d, []).append(avar)
                for (bk, pos), mm in by_pos.items():
                    bs = [bool_or(vs, f"advb_{tag}_{bk}_{pos}_t{t}")
                          for t, vs in mm.items()]
                    penalize_over(bs, p1, weight, strict, f"{tag}_a8")
                enforced_typs.add(typ)
                continue
            if typ in ("a_74", "a_78"):
                for bk in bks:
                    tb = _t_bools(used_wd, bk)
                    if typ == "a_74":
                        bs = list(tb.values())
                    else:
                        by_day = {}
                        for t, b in tb.items():
                            by_day.setdefault(t % ndays, []).append(b)
                        bs = [bool_or(vs, f"advb_{tag}_{bk}_wd{dd}") for dd, vs in by_day.items()]
                    penalize_over(bs, p1, weight, strict, f"{tag}_wd")
                enforced_typs.add(typ)
                continue
            if typ == "a_77":
                for bk in bks:
                    tb = _t_bools(used_wd, bk)
                    for w in range(_week_count_r3):
                        for d in range(ndays):
                            b1 = tb.get(w * ndays + d)
                            if b1 is None:
                                continue
                            for delta in range(1, p1 + 1):
                                if d + delta >= ndays:
                                    break
                                b2 = tb.get(w * ndays + d + delta)
                                if b2 is None:
                                    continue
                                if strict:
                                    m.Add(b1 + b2 <= 1)
                                else:
                                    _seq[0] += 1
                                    pbv = m.NewBoolVar(f"adv_{tag}_pair_{bk}_{w}_{d}_{delta}_{_seq[0]}")
                                    m.Add(pbv >= b1 + b2 - 1)
                                    rel_soft_terms.append((weight, pbv))
                enforced_typs.add(typ)
                continue
            if typ == "a_20":
                for bk in bks:
                    tb = _t_bools(used_wd, bk)
                    for w in range(_week_count_r3):
                        week_map = {t % ndays: b for t, b in tb.items() if t // ndays == w}
                        wins = _unused_window_bools(week_map, ndays, f"w{bk}_{w}")
                        if strict:
                            for wb in wins:
                                m.Add(wb == 0)
                        else:
                            for wb in wins:
                                rel_soft_terms.append((weight, wb))
                enforced_typs.add(typ)
                continue
            if typ == "a_73":
                for bk in bks:
                    wins = _unused_window_bools(_t_bools(used_wd, bk),
                                                 _week_count_r3 * ndays, f"all_{bk}")
                    if strict:
                        for wb in wins:
                            m.Add(wb == 0)
                    else:
                        for wb in wins:
                            rel_soft_terms.append((weight, wb))
                enforced_typs.add(typ)
                continue
            if typ == "a_23":
                for bk in bks:
                    tb = _t_bools(used_wd, bk)
                    for w in range(_week_count_r3):
                        for s in range(ndays - p1):
                            win = [tb.get(w * ndays + s + k) for k in range(p1 + 1)]
                            if any(b is None for b in win):
                                continue
                            _seq[0] += 1
                            wb = m.NewBoolVar(f"adv_{tag}_run_{bk}_{w}_{s}_{_seq[0]}")
                            m.Add(wb >= sum(win) - p1)
                            if strict:
                                m.Add(wb == 0)
                            else:
                                rel_soft_terms.append((weight, wb))
                enforced_typs.add(typ)
                continue
            if typ == "a_48":
                for bk in bks:
                    tb = _t_bools(used_wd, bk)
                    week_map = {}
                    for w in range(_week_count_r3):
                        vs = [tb[w * ndays + d] for d in range(ndays) if w * ndays + d in tb]
                        b = bool_or(vs, f"advb_{tag}_wk_{bk}_{w}") if vs else None
                        if b is not None:
                            week_map[w] = b
                    wins = _unused_window_bools(week_map, _week_count_r3, f"wk_{bk}")
                    if strict:
                        for wb in wins:
                            m.Add(wb == 0)
                    else:
                        for wb in wins:
                            rel_soft_terms.append((weight, wb))
                enforced_typs.add(typ)
                continue
            if typ == "a_57":
                by_slot = {}
                for L in RA:
                    lbks = _bucket_keys_py(school, rel_cur, L)
                    wk_bits = _week_bits_of(L)
                    term_bits = _calendar_scope(school, L)[1] or {0}
                    slices = [(w, t) for w in sorted(wk_bits) for t in sorted(term_bits)]
                    for ci in relation_cards(L):
                        card = cards[ci]
                        for start, avar in assign[ci].items():
                            for (d, p) in cover(card, start):
                                if not (tm_a[d] & (1 << _pos_of(p))):
                                    continue
                                for bk in lbks:
                                    mm = by_slot.setdefault((bk, d, p), {})
                                    for sl in slices:
                                        mm.setdefault(sl, []).append(avar)
                for (bk, d, p), mm in by_slot.items():
                    bs = [bool_or(vs, f"advb_{tag}_{bk}_{d}_{p}_{sl}") for sl, vs in mm.items()]
                    penalize_over(bs, p1, weight, strict, f"{tag}_slice")
                enforced_typs.add(typ)
                continue
        if typ in ("a_71", "a_72"):
            want = 3 if typ == "a_71" else 0
            per_bucket = defaultdict(list)
            expected = set()
            for L in RA:
                expected.update(_bucket_keys_py(school, rel_cur, L))
            for L in RA:
                for ci in relation_cards(L):
                    card = cards[ci]
                    for (d0, p0), _avar in assign[ci].items():
                        gated = sum(1 for (d, p) in cover(card, (d0, p0))
                                    if tm_a[d] & (1 << _pos_of(p)))
                        if not gated:
                            continue
                        for r in card["rooms"]:
                            if _room_tier_py(school, L, r) != want:
                                continue
                            yv = yroom.get((ci, (d0, p0), r))
                            if yv is None:
                                continue
                            for bk in _bucket_keys_py(school, rel_cur, L, r):
                                per_bucket[bk].append((yv, gated))
                                expected.add(bk)
            for bk in sorted(expected):
                terms = per_bucket.get(bk) or []
                expr = sum(c * v for v, c in terms)
                if typ == "a_71":
                    if strict:
                        if terms:
                            m.Add(expr <= p1)
                    elif terms:
                        _seq[0] += 1
                        over = m.NewIntVar(0, 10000, f"adv_{tag}_over_{bk}")
                        m.Add(expr - over <= p1)
                        rel_soft_terms.append((weight, over))
                else:
                    _seq[0] += 1
                    deficit = m.NewIntVar(0, max(1, p1), f"adv_{tag}_def_{bk}")
                    if terms:
                        m.Add(deficit + expr >= p1)
                    else:
                        m.Add(deficit == p1)
                    rel_soft_terms.append((weight, deficit))
            enforced_typs.add(typ)
            continue

    # ---- n_19 reserve space (soft deficit) ----------------------------------
    for rel in (school.get("relations") or []):
        if not rel or rel.get("disabled") or rel.get("typ") != "n_19":
            continue
        if rel.get("importance") == "optimize":
            continue
        subj_set = {x for x in (rel.get("subjectids") or []) if x}
        if not subj_set:
            continue
        class_set = {x for x in (rel.get("classids") or []) if x}
        w_r = {"strict": 5000, "high": 1000}.get(rel.get("importance") or "normal", 250)
        total_periods = rel.get("totalPeriods")
        for cls in school.get("classes") or []:
            cid = cls["id"]
            if class_set and cid not in class_set:
                continue
            demand = 0
            try:
                tp = int(total_periods) if total_periods is not None else 0
            except (TypeError, ValueError):
                tp = 0
            if tp > 0:
                demand = tp
            else:
                for L in school.get("lessons") or []:
                    if L.get("subjectId") in subj_set and cid in (L.get("classIds") or []):
                        demand += int(L.get("periodsPerWeek") or 0)
            if not demand:
                continue
            usable = len(periods) * ndays
            a_terms, c_terms = [], []
            for ci, card in enumerate(cards):
                if cid not in card["classes"]:
                    continue
                is_reserved = card["subject"] in subj_set
                for avar in assign[ci].values():
                    c_terms.append(card["length"] * avar)
                    if is_reserved:
                        a_terms.append(card["length"] * avar)
            _seq[0] += 1
            deficit = m.NewIntVar(0, demand, f"adv_n19_def_{cid}_{_seq[0]}")
            # deficit >= (demand - reserved) - (usable - placedAll)
            m.Add(deficit + sum(a_terms) - sum(c_terms) >= demand - usable)
            rel_soft_terms.append((w_r, deficit))
        enforced_typs.add("n_19")

    unenforced_relations = sorted({r.get("typ") for r in (school.get("relations") or [])
                                   if r and not r.get("disabled") and r.get("typ")
                                   and r.get("typ") not in enforced_typs})
    if unenforced_relations:
        warnings.warn(f"Relations not enforced by Cloud mode: {', '.join(unenforced_relations)}")

    saved = defaultdict(list)
    for c in (school.get("cards") or []):
        if c.get("day") is not None and c.get("period") is not None:
            lid = str(c.get("lessonId", ""))
            base_lid = re.sub(r"#\d+$", "", lid)
            saved[lid].append(c)
            if base_lid != lid:
                saved[base_lid].append(c)
    # The JS constructor sends one row per occurrence, including doubles.
    # Keep its starts separate from the existing timetable and its locks.
    raw_draft = school.get("solverDraft")
    draft = defaultdict(list)
    if isinstance(raw_draft, list):
        for c in raw_draft:
            if (isinstance(c, dict) and isinstance(c.get("lessonId"), str)
                    and isinstance(c.get("day"), int) and isinstance(c.get("period"), int)):
                dlid = c["lessonId"]
                base_dlid = re.sub(r"#\d+$", "", dlid)
                draft[dlid].append(c)
                if base_dlid != dlid:
                    draft[base_dlid].append(c)
        for rows in draft.values():
            rows.sort(key=lambda c: (c["day"], c["period"]))
    hinted_var_ids = set()

    def _add_hint(var, val):
        vid = var.Index()
        if vid not in hinted_var_ids:
            m.AddHint(var, val)
            hinted_var_ids.add(vid)

    def _hint_card_assignment(ci, chosen_s, chosen_rm):
        _add_hint(placed[ci], 1 if chosen_s is not None else 0)
        for s_opt, avar in assign[ci].items():
            is_chosen = (s_opt == chosen_s)
            _add_hint(avar, 1 if is_chosen else 0)
            if cards[ci]["rooms"]:
                for r_opt in cards[ci]["rooms"]:
                    yv = yroom.get((ci, s_opt, r_opt))
                    if yv is None:
                        continue
                    if is_chosen:
                        if isinstance(chosen_rm, str) and (ci, chosen_s, chosen_rm) in yroom:
                            _add_hint(yv, 1 if r_opt == chosen_rm else 0)
                    else:
                        _add_hint(yv, 0)

    draft_hints = 0
    draft_start = {}                        # card -> its start in the draft
    for lid, cis in lesson_cards.items():
        sc = sorted(saved.get(lid, []), key=lambda c: (c["day"], c["period"]))
        length = cards[cis[0]]["length"]
        starts = (_match_card_spans([cards[ci]["length"] for ci in cis], sc)
                  if cards[cis[0]]["explicit_span"] else sc[::length])
        for ci, sc_card in zip(cis, starts):
            if sc_card is None:
                continue
            s = (sc_card["day"], sc_card["period"])
            if s in assign[ci]:
                if not cards[ci]["explicit_span"] and (sc_card.get("locked") or cards[ci].get("is_locked")):
                    m.Add(assign[ci][s] == 1)
                    rm = sc_card.get("classroomId") or cards[ci].get("fixed_room")
                    if rm and (ci, s, rm) in yroom:
                        m.Add(yroom[(ci, s, rm)] == 1)
                elif not draft:
                    _hint_card_assignment(ci, s, sc_card.get("classroomId"))
        if draft:
            draft_rows = draft.get(lid, [])
            draft_starts = (_match_card_spans([cards[ci]["length"] for ci in cis], draft_rows)
                            if cards[cis[0]]["explicit_span"] else draft_rows)
            for idx_c, ci in enumerate(cis):
                c = draft_starts[idx_c] if idx_c < len(draft_starts) else None
                if c is None:
                    _hint_card_assignment(ci, None, None)
                    continue
                s = (c["day"], c["period"])
                if s not in assign[ci]:
                    _hint_card_assignment(ci, None, None)
                    continue
                _hint_card_assignment(ci, s, c.get("classroomId"))
                draft_start[ci] = s
                draft_hints += 1

    # ---- soft objective --------------------------------------------------
    soft_terms = []   # list of (weight, IntVar/expr) to MINIMIZE
    if soft:
        soft_terms.extend(rel_soft_terms)
        # Lexicographic via weight ratios: spread >> back-to-back >> balance >>
        # teacher-gaps. Gaps are the cheapest to sacrifice and the slowest to
        # optimize, so they act as a tiebreaker that never degrades spread.
        W_SPREAD, W_B2B, W_BAL, W_GAP = 1000, 200, 30, 1
        if any(time_off.values()):
            for ci, card in enumerate(cards):
                for start, avar in assign[ci].items():
                    covered = cover(card, start)
                    penalty = sum(state == 1 for d, p in covered for state in entity_states(card, d, p))
                    if penalty:
                        soft_terms.append((W_BAL * penalty, avar))
                    for room in card["rooms"]:
                        yv = yroom.get((ci, start, room))
                        if yv is None:
                            continue
                        penalty = sum(time_off_state("classrooms", room, d, p) == 1 for d, p in covered)
                        if penalty:
                            soft_terms.append((W_BAL * penalty, yv))

        # subject even-spread: scaled by subject.constraints.cardDistribution.
        for u, sc in zip(under_vars, under_scales):
            w = round(W_SPREAD * sc)
            if w > 0:
                soft_terms.append((w, u))
        # unstated-cap overage (M4): penalize sessions over the ideal max.
        for o, sc in zip(over_vars, over_scales):
            w = round(W_SPREAD * sc)
            if w > 0:
                soft_terms.append((w, o))
        # ideal+: discourage consecutive days when weekly sessions <= floor(days/2).
        half_days = len(days) // 2
        for (c_id, subj), dmap in ideal_plus_days.items():
            total_c = ncards_cs.get((c_id, subj), 0)
            if total_c < 2 or total_c > half_days:
                continue
            act_d = {}
            for d, vs in dmap.items():
                b = m.NewBoolVar(f"idp_{c_id}_{subj}_{d}")
                m.AddMaxEquality(b, vs)
                act_d[d] = b
            for di in range(len(days) - 1):
                b1 = act_d.get(days[di])
                b2 = act_d.get(days[di + 1])
                if b1 is not None and b2 is not None:
                    adj = m.NewBoolVar(f"idpa_{c_id}_{subj}_{days[di]}")
                    m.Add(adj >= b1 + b2 - 1)
                    soft_terms.append((round(W_SPREAD * 0.5), adj))

        # teacher max consecutive periods (browser: soft, WASM: soft).
        # A window of cap+1 busy periods is charged 1 per extra busy period.
        tmax_consec = {}
        for t in (school.get("teachers") or []):
            cons = t.get("constraints") or {}
            cap = _cap_early(t.get("maxConsecutivePeriods")) or _cap_early(cons.get("teachers_maxconsecutiveperiods"))
            if cap:
                tmax_consec[t["id"]] = cap
        if tmax_consec:
            tbusy = defaultdict(list)      # (teacher, day, period) -> avars
            for ci, card in enumerate(cards):
                caps = [t for t in card["teachers"] if t in tmax_consec]
                if not caps:
                    continue
                for start, avar in assign[ci].items():
                    for ps in cover(card, start):
                        for t in caps:
                            tbusy[(t, ps[0], ps[1])].append(avar)
            for t, cap in tmax_consec.items():
                for d in days:
                    for i in range(len(periods) - cap):
                        window = periods[i:i + cap + 1]
                        vs = []
                        for p in window:
                            vs.extend(tbusy.get((t, d, p), []))
                        if len(vs) <= cap:
                            continue
                        over = m.NewIntVar(0, len(window), f"tc_{t}_{d}_{i}")
                        m.Add(over >= sum(vs) - cap)
                        soft_terms.append((W_B2B, over))

        # class daily minimum (browser: soft; an empty day is not judged).
        for c in (school.get("classes") or []):
            cons = c.get("constraints") or {}
            floor = _cap_early(c.get("minPerDay")) or _cap_early(cons.get("minperiodsday"))
            if not floor:
                continue
            for d in days:
                vs = []
                for ci, card in enumerate(cards):
                    if c["id"] not in card["cls_occ"]:
                        continue
                    for start, avar in assign[ci].items():
                        if start[0] == d:
                            vs.append(avar)
                if not vs:
                    continue
                active = m.NewBoolVar(f"cactive_{c['id']}_{d}")
                m.AddMaxEquality(active, vs)
                under = m.NewIntVar(0, floor, f"cunder_{c['id']}_{d}")
                m.Add(sum(vs) + under >= floor * active)
                soft_terms.append((W_SPREAD, under))

        # class max days per week (class.constraints.maxdaysweek, soft).
        for c in (school.get("classes") or []):
            cons = c.get("constraints") or {}
            cap = _cap_early(cons.get("maxdaysweek")) or _cap_early(cons.get("maxDaysPerWeek"))
            if not cap or cap >= len(days):
                continue
            worked = []
            for d in days:
                vs = []
                for ci, card in enumerate(cards):
                    if c["id"] not in card["cls_occ"]:
                        continue
                    for start, avar in assign[ci].items():
                        if start[0] == d:
                            vs.append(avar)
                if not vs:
                    continue
                wk = m.NewBoolVar(f"cdw_{c['id']}_{d}")
                m.AddMaxEquality(wk, vs)
                worked.append(wk)
            if len(worked) > cap:
                over = m.NewIntVar(0, len(days), f"cdo_{c['id']}")
                m.Add(sum(worked) - over <= cap)
                soft_terms.append((W_SPREAD * 2, over))

        def _nonneg_cap(*vals):
            for v in vals:
                if v is None or v == "" or v in ("*", "i"):
                    continue
                try:
                    n = int(v)
                    if n >= 0:
                        return n
                except (TypeError, ValueError):
                    pass
            return None

        # teacher max lessons on question-marked / tentative slots (maxOnConditional / maxquestionmarked).
        for t in (school.get("teachers") or []):
            cons = t.get("constraints") or {}
            cap = _nonneg_cap(cons.get("maxOnConditional"), cons.get("maxquestionmarked"), cons.get("maxQuestionMarked"))
            if cap is None:
                continue
            tid = t["id"]
            daily_scope = (cons.get("conditionalScope") == "day")
            bins = defaultdict(list)
            for ci, card in enumerate(cards):
                if tid not in card["teachers"]:
                    continue
                is_cond = bool(card.get("conditional"))
                for start, avar in assign[ci].items():
                    in_tent = any(time_off_state("teachers", tid, d, p) == 1 for d, p in cover(card, start))
                    if not is_cond and not in_tent:
                        continue
                    bkey = start[0] if daily_scope else "week"
                    bins[bkey].append(avar)
            for bkey, vs in bins.items():
                if len(vs) > cap:
                    over = m.NewIntVar(0, len(vs), f"tqm_{tid}_{bkey}")
                    m.Add(sum(vs) - over <= cap)
                    soft_terms.append((W_SPREAD * 2, over))

        # class max lessons in tentative slots (class.constraints.maxquestionmarked).
        for c in (school.get("classes") or []):
            cons = c.get("constraints") or {}
            cap = _nonneg_cap(cons.get("maxquestionmarked"), cons.get("maxQuestionMarked"))
            if cap is None:
                continue
            cid = c["id"]
            vs = []
            for ci, card in enumerate(cards):
                if cid not in card["cls_occ"]:
                    continue
                for start, avar in assign[ci].items():
                    if any(time_off_state("classes", cid, d, p) == 1 for d, p in cover(card, start)):
                        vs.append(avar)
            if len(vs) > cap:
                over = m.NewIntVar(0, len(vs), f"cqm_{cid}")
                m.Add(sum(vs) - over <= cap)
                soft_terms.append((W_SPREAD * 2, over))

        # (Dead upper-bound-only teacher gap vars removed; always 0 under minimization.)

        # class windows (lunch / teaching / required block) — the browser scores
        # these per (class, day, period); the cloud run now does the same.
        for c in (school.get("classes") or []):
            cons = c.get("constraints") or {}
            def _win(lo, hi):
                try:
                    a, b = int(lo), int(hi)
                except (TypeError, ValueError):
                    return []
                return [p for p in periods if a <= p <= b]
            lunch = _win(cons.get("lunch_periodfrom"), cons.get("lunch_periodto"))
            outside = [p for p in periods
                       if p not in _win(cons.get("m_nMaxVyucOd"), cons.get("m_nMaxVyucDo"))] \
                if _win(cons.get("m_nMaxVyucOd"), cons.get("m_nMaxVyucDo")) else []
            for d in days:
                for p in lunch:
                    vs = cls_merged.get((c["id"], (d, p)))
                    if vs:
                        soft_terms.append((W_BAL, sum(v for _dk, _gk, v in vs)))
                for p in outside:
                    vs = cls_merged.get((c["id"], (d, p)))
                    if vs:
                        soft_terms.append((W_BAL, sum(v for _dk, _gk, v in vs)))
            # required block window + second-hours + gapless manual block +
            # stranded-after-lunch + finish-together (Group D row 60 parity
            # with the JS/WASM scorers).
            # Effective gapless mode, mirroring classesNoGapsOn in the JS
            # solver: explicit per-class value wins; unset defaults to
            # mode 2 for asc-xml imports / wizard-stamped new schools.
            _settings = school.get("settings") or {}
            if _settings.get("classesNoGaps") is False:
                _gapless_default = False
            elif _settings.get("classesNoGaps") is True:
                _gapless_default = True
            else:
                _gapless_default = school.get("importProvenance") == "asc-xml"
            _manual_raw = cons.get("m_nManualnyBlok")
            try:
                _manual = int(_manual_raw) if _manual_raw not in (None, "") else (2 if _gapless_default else 0)
            except (TypeError, ValueError):
                _manual = 0
            _esc = 4 if _manual == 2 else 2
            _block_win = _win(cons.get("m_nMinBlokOd"), cons.get("m_nMinBlokDo"))
            _druhe = bool(cons.get("m_bDruheHodiny"))
            _koncit = bool(cons.get("m_bKoncitNaraz"))
            _lunch_pos = [_pos_of(p) for p in lunch]
            _lunch_end = max(_lunch_pos) if _lunch_pos else -1
            _last_vars = []
            for d in days:
                _pbools = {}
                for p in periods:
                    vs = cls_merged.get((c["id"], (d, p)))
                    if vs:
                        _pbools[_pos_of(p)] = bool_or(
                            [v for _dk, _gk, v in vs], f"blk_{c['id']}_{d}_{p}")
                if not _pbools:
                    _last_vars.append(None)
                    continue
                if _block_win:
                    _winpos = {_pos_of(p) for p in _block_win}
                    _act = bool_or(list(_pbools.values()), f"blk_act_{c['id']}_{d}")
                    _has = bool_or([b for pos, b in _pbools.items() if pos in _winpos],
                                   f"blk_has_{c['id']}_{d}")
                    if _act is not None:
                        _seq[0] += 1
                        _miss = m.NewBoolVar(f"blk_miss_{c['id']}_{d}_{_seq[0]}")
                        m.Add(_miss >= _act - (_has if _has is not None else 0))
                        soft_terms.append((W_BAL * _esc, _miss))
                if _druhe and 0 in _pbools:
                    soft_terms.append((W_BAL, _pbools[0]))
                if _manual:
                    _poss = sorted(_pbools)
                    for _pos in range(_poss[0] + 1, _poss[-1]):
                        if _pos not in teaching_positions:
                            continue
                        _before = [_pbools[q] for q in _poss if q < _pos]
                        _after = [_pbools[q] for q in _poss if q > _pos]
                        _seq[0] += 1
                        _gb = m.NewBoolVar(f"blk_gap_{c['id']}_{d}_{_pos}_{_seq[0]}")
                        _bb = bool_or(_before, f"blk_gb_{c['id']}_{d}_{_pos}")
                        _ab = bool_or(_after, f"blk_ga_{c['id']}_{d}_{_pos}")
                        m.Add(_gb >= _bb + _ab - 1 - _pbools.get(_pos, 0))
                        # Strong preference after placement is locked. Keep this
                        # soft so time off and fixed lessons can force a gap.
                        soft_terms.append(((W_SPREAD * _esc * 5) if _gapless_default else (W_BAL * _esc), _gb))
                if _lunch_end >= 0:
                    _post = sorted(q for q in _pbools if q > _lunch_end)
                    for _pos in _post:
                        if _pos - _lunch_end <= 1:
                            continue
                        _others = [_pbools[q] for q in _post if q != _pos]
                        _between = [_pbools[q] for q in _post if _lunch_end < q < _pos]
                        _seq[0] += 1
                        _sb = m.NewBoolVar(f"blk_strand_{c['id']}_{d}_{_pos}_{_seq[0]}")
                        m.Add(_sb >= _pbools[_pos] - sum(_others) - sum(_between))
                        soft_terms.append((W_BAL * 2, _sb))
                if _koncit:
                    _poss = sorted(_pbools)
                    _lb_terms = []
                    for _pos in _poss:
                        _nexts = [_pbools[q] for q in _poss if q > _pos]
                        _next_any = bool_or(_nexts, f"blk_nx_{c['id']}_{d}_{_pos}") if _nexts else None
                        _seq[0] += 1
                        _lb = m.NewBoolVar(f"blk_lb_{c['id']}_{d}_{_pos}_{_seq[0]}")
                        m.Add(_lb >= _pbools[_pos] - (_next_any if _next_any is not None else 0))
                        m.Add(_lb <= _pbools[_pos])
                        if _next_any is not None:
                            m.Add(_lb + _next_any <= 1)
                        _lb_terms.append(_pos * _lb)
                    _seq[0] += 1
                    _last_v = m.NewIntVar(0, ppd_bell, f"blk_last_{c['id']}_{d}_{_seq[0]}")
                    m.Add(_last_v == sum(_lb_terms))
                    _last_vars.append(_last_v)
                else:
                    _last_vars.append(None)
            if _koncit:
                _lvs = [v for v in _last_vars if v is not None]
                for _i in range(len(_lvs)):
                    for _j in range(_i + 1, len(_lvs)):
                        _seq[0] += 1
                        _dv = m.NewIntVar(0, ppd_bell, f"blk_kdiff_{c['id']}_{_i}_{_j}_{_seq[0]}")
                        m.Add(_dv >= _lvs[_i] - _lvs[_j])
                        m.Add(_dv >= _lvs[_j] - _lvs[_i])
                        soft_terms.append((W_BAL, _dv))

        # class-teacher slot (aSc classteacherpos) — soft, like the browser: a
        # marked slot should be taught by the class's own teacher.
        for c in (school.get("classes") or []):
            cons = c.get("constraints") or {}
            wire = cons.get("classTeacherPos") or cons.get("classteacherpos")
            if isinstance(wire, str):
                try:
                    wire = json.loads(wire)
                except Exception:
                    wire = None
            homeroom = c.get("_teacherId") or c.get("teacherId")
            if not wire or not homeroom or cons.get("teacherPositionMode") in ("mandatory", "disabled"):
                continue
            grid = wire[0][0] if isinstance(wire, list) and wire and isinstance(wire[0], list) and wire[0] else None
            if not isinstance(grid, list):
                continue
            for di, row in enumerate(grid):
                if not isinstance(row, str) or di >= ndays:
                    continue
                for pi, ch in enumerate(row):
                    if ch != "1" or pi >= len(periods):
                        continue
                    vs = cls_merged.get((c["id"], (days[di], periods[pi])))
                    if not vs:
                        continue
                    homeroom_vars = homeroom_slots[c["id"], (days[di], periods[pi])]
                    ok_var = m.NewBoolVar(f"ctp_{c['id']}_{di}_{pi}")
                    # ok_var may be 1 only if at least one card there is the homeroom
                    # teacher's; the deficit is what we charge.
                    m.Add(ok_var <= sum(homeroom_vars))
                    soft_terms.append((W_BAL * 2, 1 - ok_var))

        # teacher gap caps (max gaps per day / week) — soft, per entity.
        gap_cap_day, gap_cap_week = {}, {}
        for t in (school.get("teachers") or []):
            cons = t.get("constraints") or {}
            gd = _cap_early(t.get("maxGapsPerDay")) or _cap_early(cons.get("teachers_maxgapsday"))
            gw = _cap_early(cons.get("teachers_maxgapsweek"))
            if gd is not None:
                gap_cap_day[t["id"]] = gd
            if gw is not None:
                gap_cap_week[t["id"]] = gw
        if gap_cap_day or gap_cap_week:
            tbusy2 = defaultdict(list)
            for ci, card in enumerate(cards):
                for start, avar in assign[ci].items():
                    for ps in cover(card, start):
                        for t in card["teachers"]:
                            if t in gap_cap_day or t in gap_cap_week:
                                tbusy2[(t, ps[0], ps[1])].append(avar)
            for t in sorted({k[0] for k in tbusy2}):
                week_gap = []
                for d in days:
                    busy_here = [(p, tbusy2.get((t, d, p))) for p in periods]
                    if not any(v for _p, v in busy_here):
                        continue
                    # prefix/suffix "any busy at or before / after"
                    gap_list = []
                    for i, (p, vs) in enumerate(busy_here):
                        if not vs:
                            continue
                        before = [v for _pp, vv in busy_here[:i] if vv for v in vv]
                        after = [v for _pp, vv in busy_here[i + 1:] if vv for v in vv]
                        if not before or not after:
                            continue
                        gap_list.append((before, vs, after))
                    day_gap_vars = []
                    for before, here, after in gap_list:
                        g = m.NewBoolVar(f"tg_{t}_{d}_{len(day_gap_vars)}")
                        m.Add(g <= sum(before))
                        m.Add(g <= sum(after))
                        m.Add(g + sum(here) <= 1)
                        day_gap_vars.append(g)
                    if not day_gap_vars:
                        continue
                    total = sum(day_gap_vars)
                    week_gap.extend(day_gap_vars)
                    cap = gap_cap_day.get(t)
                    if cap is not None:
                        over = m.NewIntVar(0, len(periods), f"tgo_{t}_{d}")
                        m.Add(over >= total - cap)
                        soft_terms.append((W_BAL, over))
                capw = gap_cap_week.get(t)
                if capw is not None and week_gap:
                    over = m.NewIntVar(0, len(periods) * ndays, f"tgw_{t}")
                    m.Add(over >= sum(week_gap) - capw)
                    soft_terms.append((W_BAL, over))

        # subject even-spread: penalize each session over the ideal per-day cap.
        for (c, subj, d), vs in csd.items():
            cap = cap_cs[(c, subj)]
            if len(vs) > cap:
                over = m.NewIntVar(0, len(periods), f"sp_{c}_{subj}_{d}")
                m.Add(over >= sum(vs) - cap)
                soft_terms.append((W_SPREAD, over))

        # (teacher within-day gaps are handled in PHASE 3 — see below — so they
        # never compete with / degrade the spread objective.)

        # subject back-to-back (singles of same class+subject in adjacent periods)
        # only matters where the per-day cap allows >=2.
        cs_at = defaultdict(list)   # (class, subject, d, p) -> [single start vars]
        for ci, card in enumerate(cards):
            if card["length"] != 1:
                continue
            for c in card["classes"]:
                for start, avar in assign[ci].items():
                    cs_at[(c, card["subject"], start[0], start[1])].append(avar)
        for (c, subj, d, p), vs in cs_at.items():
            if pidx[p] + 1 >= len(periods):
                continue
            nxt = periods[pidx[p] + 1]
            vs2 = cs_at.get((c, subj, d, nxt))
            if not vs2:
                continue
            here = sum(vs)
            there = sum(vs2)
            b2b = m.NewBoolVar(f"b2b_{c}_{subj}_{d}_{p}")
            m.Add(b2b >= here + there - 1)
            soft_terms.append((W_B2B, b2b))

        # Count occupied periods, including every period of a double.
        # The merged variables account for parallel teaching and shared cards.
        demand = defaultdict(int)
        for card in cards:
            for teacher in set(card["teachers"]):
                demand[teacher] += card["length"]
        for t, load in demand.items():
            for d in days:
                busy = [bool_or(t_merged.get((t, (d, p))), f"work_{t}_{d}_{p}")
                        for p in periods]
                busy = [b if b is not None else 0 for b in busy]
                excess = m.NewIntVar(0, len(periods), f"load_{t}_{d}")
                m.Add(excess >= sum(busy) - math.ceil(load / ndays))
                soft_terms.append((90, excess))
                for i in range(4, len(busy)):
                    run = m.NewBoolVar(f"run5_{t}_{d}_{i}")
                    m.Add(run >= sum(busy[i-4:i+1]) - 4)
                    soft_terms.append((350, run))
                for i in range(1, len(busy)-1):
                    left = m.NewBoolVar(f"left_{t}_{d}_{i}")
                    right = m.NewBoolVar(f"right_{t}_{d}_{i}")
                    m.AddMaxEquality(left, busy[:i])
                    m.AddMaxEquality(right, busy[i+1:])
                    idle = m.NewBoolVar(f"idle_{t}_{d}_{i}")
                    m.Add(idle >= left + right - busy[i] - 1)
                    soft_terms.append((150, idle))

        # Optional extra class-load balance on larger hosts.
        if gaps:
            class_day = defaultdict(list)
            class_total = defaultdict(int)
            for ci, card in enumerate(cards):
                for c in card["classes"]:
                    class_total[c] += 1
                    for start, avar in assign[ci].items():
                        class_day[(c, start[0])].append(avar)
            for (c, d), vs in class_day.items():
                target = math.ceil(class_total[c] / ndays)
                over = m.NewIntVar(0, len(periods), f"over_{c}_{d}")
                m.Add(over >= sum(vs) - target)
                soft_terms.append((W_BAL, over))

    total_cards = len(cards)
    if progress_total_fn is not None:
        progress_total_fn(total_cards)
    quality_terms = soft_terms                 # spread + back-to-back + balance
    do_quality = bool(quality_terms) and soft
    elapsed = 0.0
    phase2_note = None
    cancelled = lambda: cancel_check is not None and cancel_check()

    def remaining_time():
        spent = time.monotonic() - started
        return float(time_limit_sec) - spent

    def _new_solver(tlimit):
        s = cp_model.CpSolver()
        s.parameters.num_search_workers = int(num_workers)
        s.parameters.random_seed = int(seed)
        s.parameters.max_time_in_seconds = max(0.01, min(tlimit, remaining_time()))
        return s

    early_stops = []

    def _solve_with_plateau(s, report, *, plateau_sec=None, is_minimize=False, require_all_placed=False,
                            phase_name="", stop_when_perfect=True, model=None):
        done_ev = threading.Event()
        state = {
            "best_obj": None,
            "last_improve": None,
            "all_placed": not require_all_placed,
            "stopped_reason": None,
        }
        state_lock = threading.Lock()

        class _CB(cp_model.CpSolverSolutionCallback):
            def __init__(self):
                super().__init__()

            def on_solution_callback(self):
                now = time.monotonic()
                pn = None
                if report is None:
                    try:
                        pn = sum(int(self.BooleanValue(p)) for p in placed)
                    except Exception:
                        pn = None
                if progress_fn is not None:
                    try:
                        progress_fn(pn if report is None else report,
                                    int((elapsed + self.WallTime()) * 1000))
                    except Exception:
                        pass
                if cancelled():
                    with state_lock:
                        state["stopped_reason"] = "cancelled"
                    self.StopSearch()
                    return
                try:
                    obj = self.ObjectiveValue()
                    with state_lock:
                        improved = (
                            state["best_obj"] is None
                            or (obj < state["best_obj"] if is_minimize else obj > state["best_obj"])
                        )
                        if improved:
                            state["best_obj"] = obj
                            state["last_improve"] = now
                except Exception:
                    with state_lock:
                        if state["last_improve"] is None:
                            state["last_improve"] = now
                if report is None:
                    try:
                        all_placed = (pn == total_cards) if pn is not None else all(self.BooleanValue(p) for p in placed)
                        all_locks = all(self.BooleanValue(lk) for lk in pattern_locks) if pattern_locks else True
                        if all_placed and all_locks:
                            with state_lock:
                                if not state["all_placed"]:
                                    state["all_placed"] = True
                                    state["last_improve"] = now
                            all_spread = (all(self.Value(u) == 0 for u in under_vars)
                                          and all(self.Value(o) == 0 for o in over_vars))
                            if all_spread and stop_when_perfect:
                                with state_lock:
                                    state["stopped_reason"] = f"{phase_name}:perfect"
                                self.StopSearch()
                    except Exception:
                        pass

        cb = _CB()
        watcher = None
        if plateau_sec is not None or cancel_check is not None:
            def _watch():
                while not done_ev.wait(0.2):
                    if cancelled():
                        with state_lock:
                            state["stopped_reason"] = "cancelled"
                        cb.StopSearch()
                        return
                    if plateau_sec is not None:
                        with state_lock:
                            li = state["last_improve"]
                            ap_ok = state["all_placed"]
                        if ap_ok and li is not None and (time.monotonic() - li) >= plateau_sec:
                            with state_lock:
                                state["stopped_reason"] = f"{phase_name}:plateau_{plateau_sec:.0f}s"
                            cb.StopSearch()
                            return
            watcher = threading.Thread(target=_watch, daemon=True)
            watcher.start()
        try:
            st = s.Solve(m if model is None else model, cb)
        finally:
            done_ev.set()
            if watcher is not None:
                watcher.join(timeout=1.0)
        if state["stopped_reason"] and state["stopped_reason"] != "cancelled":
            early_stops.append(state["stopped_reason"])
        return st

    def _hint_from(prev):
        # Hint every variable, the helpers behind the quality goals included.
        # With only the placements hinted, a large school spent the whole
        # quality search rebuilding the helpers and never improved anything.
        m.ClearHints()
        for i in range(len(prev.ResponseProto().solution)):
            var = m.GetIntVarFromProtoIndex(i)
            m.AddHint(var, prev.Value(var))

    # A full draft is only a candidate until CP-SAT accepts it against the
    # complete model. Pin hints for this short probe only. On failure, the
    # same hints are free to move in the ordinary placement search.
    status = cp_model.UNKNOWN
    draft_accepted = False
    if draft_hints == total_cards > 0 and remaining_time() > 10 and not cancelled():
        solver = _new_solver(min(8, remaining_time() * 0.15))
        solver.parameters.fix_variables_to_their_hinted_value = True
        if do_quality:
            # Placement is fixed here. This settles the helper variables at the
            # draft's true penalty, which is where the quality search starts.
            m.Minimize(sum(w * sv for (w, sv) in quality_terms))
        status = _solve_with_plateau(solver, None, phase_name="probe", stop_when_perfect=not do_quality)
        elapsed += solver.WallTime()
        if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            draft_accepted = True

    # A draft that breaks a rule, or lacks some lessons, cannot be pinned whole.
    # Repair it first: each lesson keeps its draft period or steps aside, and
    # only class teacher lessons and lessons without a draft period may move.
    # That model is tiny, so even a slow server gets a real starting timetable
    # instead of rebuilding the whole school from nothing.
    draft_repaired = 0
    if (draft_start and status not in (cp_model.OPTIMAL, cp_model.FEASIBLE)
            and remaining_time() > 5 and not cancelled()):
        repair = m.clone()
        repair.ClearHints()

        def _in_repair(var):
            return repair.GetBoolVarFromProtoIndex(var.Index())

        for ci, keep in draft_start.items():
            if ci in homeroom_cards or cards[ci]["is_locked"]:
                continue
            repair.AddHint(_in_repair(assign[ci][keep]), 1)
            for start, avar in assign[ci].items():
                if start != keep:
                    repair.Add(_in_repair(avar) == 0)
        repair.Maximize(sum(_in_repair(p) for p in placed))
        # On a busy server the short pass may find nothing. Then wait for the
        # first timetable, because everything after this builds on it.
        for share, plateau in ((0.12, None), (0.5, 0.0)):
            solver = _new_solver(remaining_time() * share)
            repair_status = _solve_with_plateau(solver, None, plateau_sec=plateau, phase_name="repair",
                                                stop_when_perfect=False, model=repair)
            elapsed += solver.WallTime()
            if repair_status != cp_model.UNKNOWN or cancelled():
                break
        if repair_status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            repaired, draft_repaired = solver, sum(int(solver.Value(p)) for p in placed)
            _hint_from(solver)
            m.Add(sum(placed) >= draft_repaired)

    # PHASE 1 — maximize placement while rewarding even spread.
    # (A lexicographic placed weight of spread_ub+1 was tried for the
    # benchmark and reverted: it changed the search path enough to break
    # the deterministic GroupD education-block expectation, whose polish
    # terms do not by themselves enforce gaplessness.)
    p1_terms = [100 * p for p in placed] + [-1 * u for u in under_vars] + [-1 * o for o in over_vars]
    # Prefer every feasible pattern lock without making a conflicting set
    # of locks a hard requirement for the whole school.
    lock_weight = 100 * total_cards + spread_upper_bound + 1
    p1_terms.extend(lock_weight * lock for lock in pattern_locks)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        share = 0.6 if do_quality else 1.0
        if draft_repaired:
            # The spread goals slow this climb down, and phase 2 owns them. A
            # short run has no time for phase 2, so it spends all of it here.
            m.Maximize(sum(100 * p for p in placed) + sum(lock_weight * lock for lock in pattern_locks))
            if remaining_time() < 45:
                share = 1.0
        else:
            m.Maximize(sum(p1_terms))
        solver = _new_solver(remaining_time() * share)
        if draft_repaired and total_cards > 100:
            # Improve the repaired timetable in place. A proof is out of reach
            # at this size, and probing the model costs seconds of a short run.
            solver.parameters.use_lns_only = True
            solver.parameters.cp_model_probing_level = 0
            solver.parameters.symmetry_level = 0
        status = _solve_with_plateau(solver, None, plateau_sec=12.0, require_all_placed=True, phase_name="p1",
                                     stop_when_perfect=not draft_repaired)
        elapsed += solver.WallTime()
        if draft_repaired and status == cp_model.UNKNOWN:
            solver, status = repaired, cp_model.FEASIBLE
    pstar = sum(int(solver.Value(p)) for p in placed) if status in (cp_model.OPTIMAL, cp_model.FEASIBLE) else 0

    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        for lock in pattern_locks:
            if solver.Value(lock):
                m.Add(lock == 1)

    # PHASE 1b — placement was not proven maximal (FEASIBLE): climb further
    # from a hinted, floored restart before locking quality.
    if do_quality and status == cp_model.FEASIBLE and 0 < pstar < total_cards and not cancelled():
        remaining1b = remaining_time()
        if remaining1b > 25:
            _hint_from(solver)
            m.Add(sum(placed) >= pstar)
            solver1b = _new_solver(remaining1b * 0.45)
            status1b = _solve_with_plateau(solver1b, None, plateau_sec=None, phase_name="p1b")
            elapsed += solver1b.WallTime()
            if status1b in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                pstar1b = sum(int(solver1b.Value(p)) for p in placed)
                if pstar1b > pstar:
                    pstar, solver, status = pstar1b, solver1b, status1b

    # PHASE 2 — lock placement, minimize quality (spread/back-to-back/balance).
    # Skip Phase 2 entirely when Phase 1 already reached 0 quality penalty.
    p1_quality = None
    if do_quality and pstar > 0 and status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        try:
            p1_quality = int(round(sum(w * solver.Value(sv) for (w, sv) in quality_terms)))
        except Exception:
            p1_quality = None
    if p1_quality == 0 and all(w >= 0 for w, _ in quality_terms):
        early_stops.append("p2:skipped_zero_penalty")
        if pstar == total_cards:
            status = cp_model.OPTIMAL
    elif do_quality and pstar > 0 and remaining_time() > 5 and not cancelled():
        _hint_from(solver)
        m.Add(sum(placed) >= pstar)
        for lock in pattern_locks:
            if solver.Value(lock):
                m.Add(lock == 1)
        m.Minimize(sum(w * sv for (w, sv) in quality_terms))
        solver2 = _new_solver(remaining_time() * 0.6)
        if total_cards > 100:
            # Proving the optimum is out of reach at this size. Put every worker
            # on improving the solution already in hand.
            solver2.parameters.use_lns_only = True
        # Schools rely on this phase for polish, so it keeps its full time and
        # gives up only after a long stretch without any gain.
        st2 = _solve_with_plateau(solver2, pstar, plateau_sec=20.0, is_minimize=True, phase_name="p2")
        elapsed += solver2.WallTime()
        if st2 in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            solver, status = solver2, st2
            qstar = int(round(sum(w * solver2.Value(sv) for (w, sv) in quality_terms)))

            # PHASE 3 — lock quality at qstar, minimize teacher within-day gaps.
            # Quality can't degrade (hard-bounded), so this is always safe.
            t3 = remaining_time()
            if gaps and t3 > 5 and not cancelled():
                gap_terms = []
                allteach = {tt for card in cards for tt in card["teachers"]}
                n = len(periods)
                for t in allteach:
                    for d in days:
                        busy = [(sum(t_merged[(t, (d, p))]) if t_merged.get((t, (d, p))) else 0)
                                for p in periods]
                        pre = [m.NewBoolVar(f"pre_{t}_{d}_{i}") for i in range(n)]
                        suf = [m.NewBoolVar(f"suf_{t}_{d}_{i}") for i in range(n)]
                        for i in range(n):
                            m.Add(pre[i] <= sum(busy[:i + 1]))
                            for b in busy[:i + 1]:
                                m.Add(pre[i] >= b)
                            m.Add(suf[i] <= sum(busy[i:]))
                            for b in busy[i:]:
                                m.Add(suf[i] >= b)
                        for i in range(n):
                            g = m.NewBoolVar(f"gap_{t}_{d}_{i}")
                            m.Add(g <= pre[i])
                            m.Add(g <= suf[i])
                            m.Add(g + busy[i] <= 1)
                            m.Add(g >= pre[i] + suf[i] - busy[i] - 1)
                            gap_terms.append(g)
                _hint_from(solver2)
                m.Add(sum(w * sv for (w, sv) in quality_terms) <= qstar)
                m.Minimize(sum(gap_terms))
                solver3 = _new_solver(t3)
                st3 = _solve_with_plateau(solver3, pstar, plateau_sec=8.0, is_minimize=True, phase_name="p3")
                if st3 in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                    solver, status = solver3, st3
                    elapsed += solver3.WallTime()
        elif isinstance(raw_draft, list):
            phase2_note = "Polish returned no solution. Keeping the CP-SAT placement."

    assignment = []
    moved_locked_rooms = []
    n_placed = 0
    has_solution = status in (cp_model.OPTIMAL, cp_model.FEASIBLE)
    for ci, card in enumerate(cards):
        if not has_solution or solver.Value(placed[ci]) != 1:
            continue
        chosen = None
        for s, v in assign[ci].items():
            if solver.Value(v) == 1:
                chosen = s
                break
        if chosen is None:
            continue
        d, p = chosen
        room = None
        if card["rooms"]:
            for r in card["rooms"]:
                yv = yroom.get((ci, chosen, r))
                if yv is not None and solver.Value(yv) == 1:
                    room = r
                    break
        # A locked card keeps its period, but its room may be closed then or
        # not allowed for the lesson. Say so instead of moving it silently.
        if card["is_locked"] and card["fixed_room"] and card["rooms"] and room != card["fixed_room"]:
            moved_locked_rooms.append({
                "lessonId": card["lesson_id"], "day": chosen[0], "period": chosen[1],
                "lockedRoomId": card["fixed_room"], "classroomId": room,
            })
        if card["explicit_span"]:
            row = {"lessonId": card["lesson_id"], "day": d, "period": p,
                   "classroomId": room, "span": card["length"]}
            if _wk_count > 1:
                row["weeks"] = "".join("1" if any(w == i for w, _ in card["slices"]) else "0" for i in range(_wk_count))
            if _tm_count > 1:
                row["terms"] = "".join("1" if any(t == i for _, t in card["slices"]) else "0" for i in range(_tm_count))
            assignment.append(row)
        else:
            for (dd, pp) in cover(card, chosen):
                assignment.append({"lessonId": card["lesson_id"], "day": dd, "period": pp,
                                   "classroomId": room})
        n_placed += 1

    soft_penalty = 0
    if soft_terms and status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        soft_penalty = int(sum(w * solver.Value(v) for (w, v) in soft_terms))

    # Supervision duties (Group D): assign break duties from the final placement.
    sup_rows, sup_unfilled = [], []
    try:
        sup_rows, sup_unfilled = _assign_supervisions_py(school, assignment)
    except Exception:
        sup_rows, sup_unfilled = [], []

    return {
        "status": "OK",
        "assignment": assignment,
        "supervisions": sup_rows,
        "stats": {
            "placed": n_placed,
            "unplaced": total_cards - n_placed,
            "hardConflicts": 0,
            "softScore": -soft_penalty,
            "cpStatus": solver.StatusName(status),
            "objective": n_placed,
            "wallSec": round(elapsed, 2),
            **({"draftHints": draft_hints, "draftAccepted": draft_accepted} if draft_hints else {}),
            **({"draftRepaired": draft_repaired} if draft_repaired else {}),
            **({"earlyStop": early_stops} if early_stops else {}),
            **({"phase2Note": phase2_note} if phase2_note else {}),
            **({"movedLockedRooms": moved_locked_rooms} if moved_locked_rooms else {}),
            **({"supervisionAssigned": len(sup_rows), "supervisionUnfilled": len(sup_unfilled)}
               if sup_rows or sup_unfilled else {}),
            **({"unenforcedRelations": unenforced_relations,
                "unenforcedNote": "Not enforced by Cloud mode: " + ", ".join(unenforced_relations)}
               if unenforced_relations else {}),
        },
        "violations": [],
    }


if __name__ == "__main__":
    import json, sys
    school = json.load(open(sys.argv[1] if len(sys.argv) > 1 else "/tmp/demo_school.json"))
    tl = int(sys.argv[2]) if len(sys.argv) > 2 else 30
    sf = (sys.argv[3] != "nosoft") if len(sys.argv) > 3 else True
    r = build_and_solve(school, time_limit_sec=tl, soft=sf)
    print(json.dumps(r["stats"], indent=2))
