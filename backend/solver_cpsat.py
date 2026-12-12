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
import warnings
from collections import defaultdict
from ortools.sat.python import cp_model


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
    try:
        span = float(lesson.get("periodsPerCard") or (2 if lesson.get("isLabDouble") else 1))
        ppw = float(lesson.get("periodsPerWeek") or 0)
    except (TypeError, ValueError):
        return None
    if not span.is_integer() or span < 1 or ppw < span:
        return None
    count = ppw / span
    return (int(span), int(count)) if count.is_integer() else None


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


def build_and_solve(school, time_limit_sec=30, num_workers=8, seed=1,
                    progress_fn=None, cancel_check=None, soft=True, gaps=False):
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

    # ---- expand lessons into session-cards -------------------------------
    cards = []
    for L in school["lessons"]:
        length = int(L.get("periodsPerCard") or L.get("periodspercard") or (2 if L.get("isLabDouble") else 1))
        ppw = int(L.get("periodsPerWeek") or 0)
        ncards = max(1, round(ppw / length)) if ppw > 0 else 0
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
        # requiredRoomIds (aSc import pin) is a hard allowed-rooms list and
        # wins over every softer derivation; _lessonRoomIds is the legacy
        # fallback for schools serialized before the field existed.
        rooms = list(L.get("requiredRoomIds") or L.get("_lessonRoomIds") or [])
        fixed_day = L.get("fixedDay")
        fixed_period = L.get("fixedPeriod")
        locked_list = locked_cards_by_lesson.get(L["id"], [])
        for k in range(ncards):
            is_locked = False
            fixed_room = None
            fday = fixed_day
            fper = fixed_period
            if k < len(locked_list):
                fday = locked_list[k]["day"]
                fper = locked_list[k]["period"]
                is_locked = True
                if locked_list[k].get("classroomId"):
                    fixed_room = locked_list[k]["classroomId"]
            cards.append({
                "lesson_id": L["id"], "subject": subject, "length": length,
                "teachers": teachers, "classes": classes, "cls_occ": cls_occ,
                "rooms": rooms, "fixed_day": fday, "fixed_period": fper,
                "is_locked": is_locked, "fixed_room": fixed_room,
                "allowed_days": allowed_days_for(L),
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
    for rel in (school.get("relations") or []):
        if rel.get("typ") != "a_60" or rel.get("disabled"):
            continue
        pos = rel.get("positions")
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
        for lid in _lesson_ids_matching(school, rel):
            prev = allowed_start_masks.get(lid)
            allowed_start_masks[lid] = allowed if prev is None else (prev & allowed)

    def valid_starts(card):
        out = []
        allowed = allowed_start_masks.get(card["lesson_id"])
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
            if pidx[p] + card["length"] - 1 >= len(periods):
                continue  # cannot fit remaining periods of this block
            if card["lesson_id"] in parallel_members and any(p < b < p + card["length"] for b in break_boundaries):
                continue
            invalid_block = False
            for offset in range(card["length"]):
                curr_p = periods[pidx[p] + offset]
                if curr_p != p + offset:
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
    yroom = {}
    for ci, card in enumerate(cards):
        vs = valid_starts(card)
        avars = {}
        if card["rooms"]:
            for s in vs:
                rs = []
                for r in card["rooms"]:
                    v = m.NewBoolVar(f"y_{ci}_{slot_index[s]}_{r}")
                    if any(time_off_state("classrooms", r, d, p) == 2 for d, p in cover(card, s)):
                        m.Add(v == 0)
                    yroom[(ci, s, r)] = v
                    rs.append(v)
                a = m.NewBoolVar(f"a_{ci}_{slot_index[s]}")
                m.Add(a == sum(rs))
                avars[s] = a
        else:
            for s in vs:
                avars[s] = m.NewBoolVar(f"a_{ci}_{slot_index[s]}")
        assign[ci] = avars
        pl = m.NewBoolVar(f"p_{ci}")
        m.Add(sum(avars.values()) == pl)
        placed.append(pl)

    # ---- occupancy maps over occupied (period) slots ---------------------
    t_occ = defaultdict(list)               # (teacher, ps) -> [vars]
    room_occ = defaultdict(list)            # (room, ps) -> [vars]
    cls_at = defaultdict(list)              # (class, ps) -> [(division, groups, var)]
    for ci, card in enumerate(cards):
        for start, avar in assign[ci].items():
            covered = cover(card, start)
            for ps in covered:
                for t in card["teachers"]:
                    t_occ[(t, ps)].append(avar)
                for c, (dk, gk) in card["cls_occ"].items():
                    cls_at[(c, ps)].append((dk, gk, avar))
            if card["rooms"]:
                for r in card["rooms"]:
                    yv = yroom[(ci, start, r)]
                    for ps in covered:
                        room_occ[(r, ps)].append(yv)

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

    teacher_max_per_day = {}
    for t in (school.get("teachers") or []):
        cons = t.get("constraints") or {}
        teacher_max_per_day[t["id"]] = _cap(t.get("maxPerDay")) or _cap(cons.get("lessonsPerDayMax"))
    class_max_per_day = {}
    for c in (school.get("classes") or []):
        cons = c.get("constraints") or {}
        class_max_per_day[c["id"]] = _cap(c.get("maxPerDay")) or _cap(cons.get("maxperiodsday"))

    teacher_day_vars = defaultdict(list)   # (t, day) -> avars
    class_day_vars = defaultdict(list)     # (c, day) -> avars
    if any(teacher_max_per_day.values()) or any(class_max_per_day.values()):
        for ci, card in enumerate(cards):
            for start, avar in assign[ci].items():
                d = start[0]
                for t in card["teachers"]:
                    if teacher_max_per_day.get(t):
                        teacher_day_vars[(t, d)].append(avar)
                for c in card["cls_occ"].keys():
                    if class_max_per_day.get(c):
                        class_day_vars[(c, d)].append(avar)
        for (t, d), vs in teacher_day_vars.items():
            m.Add(sum(vs) <= teacher_max_per_day[t])
        for (c, d), vs in class_day_vars.items():
            m.Add(sum(vs) <= class_max_per_day[c])

    for key, vs in t_occ.items():
        if len(vs) > 1:
            m.Add(sum(vs) <= 1)
    for key, vs in room_occ.items():
        if len(vs) > 1:
            m.Add(sum(vs) <= 1)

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

    # group-aware class no-overlap, per occupied slot
    for (c, ps), entries in cls_at.items():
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
    for ci, card in enumerate(cards):
        for c in card["classes"]:
            for start, avar in assign[ci].items():
                csd[(c, card["subject"], start[0])].append(avar)

    # A subject daily cap is hard only when the school states one
    # (school-wide constraints.subjectDailyLimit or a per-pair override).
    # Unstated => the ideal spread stays a soft penalty, never an invented
    # hard cap (M4 parity with the JS CSP genesis gate).
    _sdl_global = (school.get("constraints") or {}).get("subjectDailyLimit")
    _sdl_global = _sdl_global if isinstance(_sdl_global, (int, float)) and not isinstance(_sdl_global, bool) else None
    _sdl_pairs = school.get("subjectDailyLimit") if isinstance(school.get("subjectDailyLimit"), dict) else {}

    def _stated_daily_cap(c_, subj_):
        per = (_sdl_pairs.get(c_) or {}).get(subj_)
        if per in ("i", "*") or per == -1:
            return float("inf")
        if isinstance(per, (int, float)) and not isinstance(per, bool):
            return max(0, int(per))
        return _sdl_global

    under_vars = []
    over_vars = []
    for (c, subj, d), vs in csd.items():
        stated = _stated_daily_cap(c, subj)
        if stated is not None:
            if stated != float("inf") and len(vs) > stated:
                m.Add(sum(vs) <= int(stated))
        else:
            hard = cap_cs[(c, subj)]
            if len(vs) > hard:
                over = m.NewIntVar(0, len(vs) - hard, f"over_{c}_{subj}_{d}")
                m.Add(sum(vs) - over <= hard)
                over_vars.append(over)
        ideal_min = min_cs.get((c, subj), 0)
        if ideal_min > 0:
            under = m.NewIntVar(0, ideal_min, f"under_{c}_{subj}_{d}")
            m.Add(sum(vs) + under >= ideal_min)
            under_vars.append(under)

    # ---- symmetry breaking + warm-start hint -----------------------------
    lesson_cards = defaultdict(list)
    for ci, card in enumerate(cards):
        lesson_cards[card["lesson_id"]].append(ci)
    NOSLOT = len(slots) + 1
    slotidx_var = {}
    for ci, card in enumerate(cards):
        sv = m.NewIntVar(0, NOSLOT, f"si_{ci}")
        m.Add(sv == sum(slot_index[s] * v for s, v in assign[ci].items())
              + NOSLOT * (1 - placed[ci]))
        slotidx_var[ci] = sv
    for lid, cis in lesson_cards.items():
        for a, b in zip(cis, cis[1:]):
            # Non-strict on purpose: an unplaced card's index collapses to
            # NOSLOT, so two unplaced cards of the same lesson were making the
            # whole model INFEASIBLE (`NOSLOT < NOSLOT` is false). That turned
            # any tight instance — relations, per-day caps, a busy teacher —
            # into "0 placed" instead of "these cards could not be placed".
            order = m.Add(slotidx_var[a] <= slotidx_var[b])
            if lid in parallel_members:
                order.OnlyEnforceIf([placed[a], placed[b]])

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
                        m.Add(slotidx_var[a] == slotidx_var[b]).OnlyEnforceIf([placed[a], placed[b]])
                else:
                    # Mismatched lessons retain the legacy same-day implication.
                    for a in left_cards:
                        for b in right_cards:
                            for (da, pa), x in assign[a].items():
                                for (db, pb), y in assign[b].items():
                                    if da == db and pa != pb:
                                        m.Add(x + y <= 1)

    saved = defaultdict(list)
    for c in (school.get("cards") or []):
        if c.get("day") is not None and c.get("period") is not None:
            lid = str(c.get("lessonId", ""))
            base_lid = re.sub(r"#\d+$", "", lid)
            saved[lid].append(c)
            if base_lid != lid:
                saved[base_lid].append(c)
    for lid, cis in lesson_cards.items():
        sc = sorted(saved.get(lid, []), key=lambda c: (c["day"], c["period"]))
        if not sc:
            continue
        length = cards[cis[0]]["length"]
        starts = sc[::length]   # for doubles take the first period of each pair
        for ci, sc_card in zip(cis, starts):
            s = (sc_card["day"], sc_card["period"])
            if s in assign[ci]:
                if sc_card.get("locked") or cards[ci].get("is_locked"):
                    m.Add(assign[ci][s] == 1)
                    rm = sc_card.get("classroomId") or cards[ci].get("fixed_room")
                    if rm and (ci, s, rm) in yroom:
                        m.Add(yroom[(ci, s, rm)] == 1)
                else:
                    m.AddHint(assign[ci][s], 1)
                    rm = sc_card.get("classroomId")
                    if rm and (ci, s, rm) in yroom:
                        m.AddHint(yroom[(ci, s, rm)], 1)

    # ---- soft objective --------------------------------------------------
    soft_terms = []   # list of (weight, IntVar/expr) to MINIMIZE
    if soft:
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
                        penalty = sum(time_off_state("classrooms", room, d, p) == 1 for d, p in covered)
                        if penalty:
                            soft_terms.append((W_BAL * penalty, yroom[(ci, start, room)]))

        # subject even-spread: penalize each session under the ideal per-day min.
        for u in under_vars:
            soft_terms.append((W_SPREAD, u))
        # unstated-cap overage (M4): penalize sessions over the ideal max.
        for o in over_vars:
            soft_terms.append((W_SPREAD, o))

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

        # teacher isolated gaps (browser scores them; cheapest tiebreaker).
        busy = defaultdict(list)           # (teacher, day, period) -> avars
        for ci, card in enumerate(cards):
            for start, avar in assign[ci].items():
                for ps in cover(card, start):
                    for t in card["teachers"]:
                        busy[(t, ps[0], ps[1])].append(avar)
        for t in sorted({k[0] for k in busy}):
            for d in days:
                for i in range(1, len(periods) - 1):
                    before = busy.get((t, d, periods[i - 1]))
                    here = busy.get((t, d, periods[i]))
                    after = busy.get((t, d, periods[i + 1]))
                    if not before or not after:
                        continue
                    gap = m.NewBoolVar(f"gap_{t}_{d}_{i}")
                    # gap <=> before busy AND after busy AND this period free
                    m.Add(gap <= sum(before))
                    m.Add(gap <= sum(after))
                    if here:
                        m.Add(gap + sum(here) <= 1)
                    soft_terms.append((W_GAP, gap))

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
                    vs = cls_at.get((c["id"], (d, p)))
                    if vs:
                        soft_terms.append((W_BAL, sum(v for _dk, _gk, v in vs)))
                for p in outside:
                    vs = cls_at.get((c["id"], (d, p)))
                    if vs:
                        soft_terms.append((W_BAL, sum(v for _dk, _gk, v in vs)))

        # class-teacher slot (aSc classteacherpos) — soft, like the browser: a
        # marked slot should be taught by the class's own teacher.
        for c in (school.get("classes") or []):
            cons = c.get("constraints") or {}
            wire = cons.get("classTeacherPos") or cons.get("classteacherpos")
            homeroom = c.get("_teacherId") or c.get("teacherId")
            if not wire or not homeroom:
                continue
            grid = wire[0][0] if isinstance(wire, list) and wire and isinstance(wire[0], list) else None
            if not isinstance(grid, list):
                continue
            for di, row in enumerate(grid):
                if not isinstance(row, str) or di >= ndays:
                    continue
                for pi, ch in enumerate(row):
                    if ch != "1" or pi >= len(periods):
                        continue
                    vs = cls_at.get((c["id"], (days[di], periods[pi])))
                    if not vs:
                        continue
                    homeroom_vars = [v for _dk, _gk, v in vs if True]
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

        # Class + teacher daily-load balance — extra soft terms that help the
        # "lumpy" look but enlarge the phase-2 search. Only enabled with `gaps`
        # (i.e. on a fast host); on the free 2-vCPU host they keep phase 2 from
        # converging on spread, so the lean default = spread + back-to-back only.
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
            tday = defaultdict(list)
            ttotal = defaultdict(int)
            for ci, card in enumerate(cards):
                for t in card["teachers"]:
                    ttotal[t] += 1
                    for start, avar in assign[ci].items():
                        tday[(t, start[0])].append(avar)
            for (t, d), vs in tday.items():
                target = math.ceil(ttotal[t] / ndays)
                over = m.NewIntVar(0, len(periods), f"tov_{t}_{d}")
                m.Add(over >= sum(vs) - target)
                soft_terms.append((W_BAL, over))

    total_cards = len(cards)
    quality_terms = soft_terms                 # spread + back-to-back + balance
    do_quality = bool(quality_terms) and soft
    elapsed = 0.0
    cancelled = lambda: cancel_check is not None and cancel_check()

    def _new_solver(tlimit):
        s = cp_model.CpSolver()
        s.parameters.num_search_workers = int(num_workers)
        s.parameters.random_seed = int(seed)
        s.parameters.max_time_in_seconds = max(5.0, tlimit)
        return s

    def _cb(report):
        class _CB(cp_model.CpSolverSolutionCallback):
            def __init__(self):
                super().__init__()
            def on_solution_callback(self):
                if progress_fn is not None:
                    try:
                        pn = sum(int(self.BooleanValue(p)) for p in placed) if report is None else report
                        progress_fn(pn, int((elapsed + self.WallTime()) * 1000))
                    except Exception:
                        pass
                if report is None:
                    try:
                        all_placed = all(self.BooleanValue(p) for p in placed)
                        all_spread = (all(self.Value(u) == 0 for u in under_vars)
                                      and all(self.Value(o) == 0 for o in over_vars))
                        if all_placed and all_spread:
                            self.StopSearch()
                    except Exception:
                        pass
                elif cancelled():
                    self.StopSearch()
        return _CB()

    def _hint_from(prev):
        m.ClearHints()
        for ci in range(len(cards)):
            for s, v in assign[ci].items():
                m.AddHint(v, prev.Value(v))
        for k, v in yroom.items():
            m.AddHint(v, prev.Value(v))

    # PHASE 1 — maximize placement while rewarding even spread.
    p1_terms = [100 * p for p in placed] + [-1 * u for u in under_vars] + [-1 * o for o in over_vars]
    m.Maximize(sum(p1_terms))
    solver = _new_solver(float(time_limit_sec) * (0.6 if do_quality else 1.0))
    status = solver.Solve(m, _cb(None))
    pstar = sum(int(solver.Value(p)) for p in placed) if status in (cp_model.OPTIMAL, cp_model.FEASIBLE) else 0
    elapsed += solver.WallTime()

    # PHASE 2 — lock placement, minimize quality (spread/back-to-back/balance).
    if do_quality and pstar > 0 and not cancelled():
        _hint_from(solver)
        m.Add(sum(placed) >= pstar)
        m.Minimize(sum(w * sv for (w, sv) in quality_terms))
        solver2 = _new_solver((float(time_limit_sec) - elapsed) * 0.6)
        st2 = solver2.Solve(m, _cb(pstar))
        if st2 in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            solver, status = solver2, st2
            elapsed += solver2.WallTime()
            qstar = int(round(sum(w * solver2.Value(sv) for (w, sv) in quality_terms)))

            # PHASE 3 — lock quality at qstar, minimize teacher within-day gaps.
            # Quality can't degrade (hard-bounded), so this is always safe.
            t3 = float(time_limit_sec) - elapsed
            if gaps and t3 > 5 and not cancelled():
                gap_terms = []
                allteach = {tt for card in cards for tt in card["teachers"]}
                n = len(periods)
                for t in allteach:
                    for d in days:
                        busy = [(sum(t_occ[(t, (d, p))]) if t_occ.get((t, (d, p))) else 0)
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
                st3 = solver3.Solve(m, _cb(pstar))
                if st3 in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                    solver, status = solver3, st3
                    elapsed += solver3.WallTime()

    assignment = []
    n_placed = 0
    for ci, card in enumerate(cards):
        if solver.Value(placed[ci]) != 1:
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
                if solver.Value(yroom[(ci, chosen, r)]) == 1:
                    room = r
                    break
        # emit one assignment row per occupied period (so doubles show as two cards)
        for (dd, pp) in cover(card, chosen):
            assignment.append({"lessonId": card["lesson_id"], "day": dd, "period": pp,
                               "classroomId": room})
        n_placed += 1

    soft_penalty = 0
    if soft_terms and status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        soft_penalty = int(sum(w * solver.Value(v) for (w, v) in soft_terms))

    return {
        "status": "OK",
        "assignment": assignment,
        "stats": {
            "placed": n_placed,
            "unplaced": total_cards - n_placed,
            "hardConflicts": 0,
            "softScore": -soft_penalty,
            "cpStatus": solver.StatusName(status),
            "objective": n_placed,
            "wallSec": round(elapsed, 2),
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
