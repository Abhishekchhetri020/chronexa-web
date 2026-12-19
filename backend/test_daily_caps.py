"""Cloud CP-SAT parity checks (R3-B4).

Run: backend/.venv/bin/python backend/test_daily_caps.py
Kept as a plain script because the backend has no pytest harness and the JS
suite cannot execute Python.
"""
import sys
from collections import Counter, defaultdict

sys.path.insert(0, "backend")
from solver_cpsat import build_and_solve  # noqa: E402


def solve(ppw=8, teacher_cap=None, class_cap=None):
    sch = {
        "schoolName": "caps", "daysPerWeek": 5, "periodsPerDay": 6,
        "bell": {"periods": [{"index": i, "isTeaching": True} for i in range(1, 7)]},
        "subjects": [{"id": "bio", "name": "Bio"}],
        "teachers": [{"id": "t1", "name": "T1", **({"maxPerDay": teacher_cap} if teacher_cap else {})}],
        "classes": [{"id": "c1", "name": "IX A", **({"maxPerDay": class_cap} if class_cap else {})}],
        "classrooms": [{"id": "r1", "name": "R1"}],
        "lessons": [{"id": "l1", "subjectId": "bio", "teacherIds": ["t1"],
                     "classIds": ["c1"], "periodsPerWeek": ppw}],
        "cards": [], "relations": [], "groups": [],
    }
    out = build_and_solve(sch, time_limit_sec=10, num_workers=4)
    return out, Counter(p["day"] for p in out["assignment"])


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + ((" — " + detail) if detail else ""))
    return cond



def solve_day_pattern(days, bits, ppw=6, days_defs=None):
    defs = days_defs if days_defs is not None else [
        {"id": "d-mo", "name": "Monday", "bits": "100000"},
        {"id": "d-any", "name": "Any day", "bits": "100000,010000,001000,000100,000010"},
    ]
    sch = {
        "schoolName": "daypattern", "daysPerWeek": days, "periodsPerDay": 6,
        "bell": {"periods": [{"index": i, "isTeaching": True} for i in range(1, 7)]},
        "daysDefs": defs,
        "subjects": [{"id": "bio", "name": "Bio"}],
        "teachers": [{"id": "t1", "name": "T1"}],
        "classes": [{"id": "c1", "name": "IX A"}],
        "classrooms": [{"id": "r1", "name": "R1"}],
        "lessons": [{"id": "l1", "subjectId": "bio", "teacherIds": ["t1"],
                     "classIds": ["c1"], "periodsPerWeek": ppw, "daysDefId": bits}],
        "cards": [], "relations": [], "groups": [],
    }
    out = build_and_solve(sch, time_limit_sec=10, num_workers=4)
    return out, sorted({p["day"] for p in out["assignment"]})


ok = True

# 1. teacher daily cap binds
out, per_day = solve(ppw=8, teacher_cap=2)
ok &= check("teacher cap 2 is respected", all(v <= 2 for v in per_day.values()), str(dict(per_day)))
ok &= check("teacher cap 2 still places everything", out["stats"]["placed"] == 8, str(out["stats"]))

# 2. class daily cap binds
out, per_day = solve(ppw=8, class_cap=2)
ok &= check("class cap 2 is respected", all(v <= 2 for v in per_day.values()), str(dict(per_day)))

# 3. an impossible cap degrades to unplaced cards, not INFEASIBLE
out, per_day = solve(ppw=8, teacher_cap=1)
ok &= check("impossible cap → OPTIMAL, not INFEASIBLE", out["stats"]["cpStatus"] == "OPTIMAL", out["stats"]["cpStatus"])
ok &= check("impossible cap places what fits (5 days x 1)", out["stats"]["placed"] == 5, str(out["stats"]))
ok &= check("impossible cap leaves the rest unplaced", out["stats"]["unplaced"] == 3, str(out["stats"]))

# 4. aSc constraint keys work as well as top-level fields
sch_cons = {
    "schoolName": "keys", "daysPerWeek": 5, "periodsPerDay": 6,
    "bell": {"periods": [{"index": i, "isTeaching": True} for i in range(1, 7)]},
    "subjects": [{"id": "bio", "name": "Bio"}],
    "teachers": [{"id": "t1", "name": "T1", "constraints": {"lessonsPerDayMax": 2}}],
    "classes": [{"id": "c1", "name": "IX A", "constraints": {"maxperiodsday": 2}}],
    "classrooms": [{"id": "r1", "name": "R1"}],
    "lessons": [{"id": "l1", "subjectId": "bio", "teacherIds": ["t1"], "classIds": ["c1"], "periodsPerWeek": 8}],
    "cards": [], "relations": [], "groups": [],
}
out = build_and_solve(sch_cons, time_limit_sec=10, num_workers=4)
per_day = Counter(p["day"] for p in out["assignment"])
ok &= check("aSc keys honoured (lessonsPerDayMax / maxperiodsday)",
            all(v <= 2 for v in per_day.values()) and out["stats"]["placed"] == 8, str(dict(per_day)))



# --- parity with the browser's HARD rules -----------------------------------
def solve_custom(school, secs=10):
    out = build_and_solve(school, time_limit_sec=secs, num_workers=4)
    return out, Counter(p["day"] for p in out["assignment"])


def base_school():
    return {
        "schoolName": "parity", "daysPerWeek": 5, "periodsPerDay": 6,
        "bell": {"periods": [{"index": i, "isTeaching": True} for i in range(1, 7)]},
        "subjects": [{"id": "games", "name": "Games"}],
        "teachers": [{"id": "t1", "name": "T1"}, {"id": "t2", "name": "T2"}],
        "classes": [{"id": "cA", "name": "IX A"}, {"id": "cB", "name": "IX B"}],
        "classrooms": [{"id": "ground", "name": "Ground"}],
        "lessons": [
            {"id": "la", "subjectId": "games", "teacherIds": ["t1"], "classIds": ["cA"], "periodsPerWeek": 2},
            {"id": "lb", "subjectId": "games", "teacherIds": ["t2"], "classIds": ["cB"], "periodsPerWeek": 2},
        ],
        "cards": [], "relations": [], "groups": [],
    }


# a_15: subject maxParallel caps cards of one subject in the same period.
sch = base_school()
sch["subjects"][0]["maxParallel"] = 1
out, _ = solve_custom(sch)
per_slot = Counter((p["day"], p["period"]) for p in out["assignment"])
ok &= check("a_15 subject cap of 1 never puts two cards in one period",
            all(v <= 1 for v in per_slot.values()), str(dict(per_slot)))

# a_60: cards may only start inside the marked window.
sch = base_school()
sch["relations"] = [{"typ": "a_60", "subjectids": ["games"],
                     "classids": ["cA", "cB"], "positions": {"from": 3, "to": 4}}]
out, _ = solve_custom(sch)
outside = [p for p in out["assignment"] if not (3 <= p["period"] <= 4)]
ok &= check("a_60 window respected (periods 3-4 only)", not outside, str(outside[:3]))
ok &= check("a_60 still places the cards", out["stats"]["placed"] >= 1, str(out["stats"]))

# teacher max consecutive is scored, not hard: the run should stay short.
sch = base_school()
sch["teachers"][0]["maxConsecutivePeriods"] = 1
sch["lessons"] = [
    {"id": "la", "subjectId": "games", "teacherIds": ["t1"], "classIds": ["cA"], "periodsPerWeek": 5},
]
out, _ = solve_custom(sch, secs=15)
per_day = defaultdict(list)
for p in out["assignment"]:
    per_day[p["day"]].append(p["period"])
runs = []
for d, ps in per_day.items():
    ps = sorted(ps)
    run = best = 1
    for a, b in zip(ps, ps[1:]):
        run = run + 1 if b == a + 1 else 1
        best = max(best, run)
    runs.append(best)
ok &= check("teacher max-consecutive 1 keeps runs short", all(r <= 2 for r in runs), str(dict(per_day)))



# --- soft parity: windows, class-teacher slot, gap caps --------------------
def solve_with(mutate, secs=12):
    sch = base_school()
    mutate(sch)
    out, _ = solve_custom(sch, secs)
    return out


# class lunch window: the solver should avoid it when there is room elsewhere.
def _lunch(sch):
    sch["lessons"] = [{"id": "la", "subjectId": "games", "teacherIds": ["t1"],
                       "classIds": ["cA"], "periodsPerWeek": 2}]
    sch["classes"][0]["constraints"] = {"lunch_periodfrom": 3, "lunch_periodto": 4}
out = solve_with(_lunch)
in_lunch = [p for p in out["assignment"] if p["period"] in (3, 4)]
ok &= check("lunch window avoided when avoidable", len(in_lunch) <= 1, str(in_lunch))

# class-teacher slot: the marked period should go to the homeroom teacher.
def _ctp(sch):
    sch["lessons"] = [
        {"id": "la", "subjectId": "games", "teacherIds": ["t1"], "classIds": ["cA"], "periodsPerWeek": 2},
        {"id": "lb", "subjectId": "games", "teacherIds": ["t2"], "classIds": ["cA"], "periodsPerWeek": 2},
    ]
    sch["classes"] = [{"id": "cA", "name": "IX A", "_teacherId": "t1",
                       "constraints": {"classTeacherPos": [[["1"]]]}}]
    sch["classes"][0]["constraints"]["classTeacherPos"] = [[["1", "0", "0", "0", "0", "0"]]]
out = solve_with(_ctp)
# The marked slot is day 0 / period 1 and t1 is the homeroom teacher (lesson la).
slot = [p for p in out["assignment"] if p["day"] == 0 and p["period"] == 1]
ok &= check("class-teacher slot gives the marked slot to the homeroom teacher",
            bool(slot) and all(p["lessonId"] == "la" for p in slot), str(slot))

# A mandatory mask must be filled on both mornings.
def _mandatory_mornings(sch):
    _ctp(sch)
    sch["classes"][0]["constraints"].update(
        teacherPositionMode="mandatory", classTeacherPos=[[["1", "1"]]])
out = solve_with(_mandatory_mornings)
morning = {(p["day"], p["lessonId"]) for p in out["assignment"]
           if p["day"] < 2 and p["period"] == 1}
ok &= check("mandatory class-teacher slots are filled", morning == {(0, "la"), (1, "la")}, str(morning))

# teacher gap caps stay soft: cards still place, gaps reduce.
def _gaps(sch):
    sch["teachers"][0]["constraints"] = {"teachers_maxgapsday": 0}
    sch["lessons"] = [{"id": "la", "subjectId": "games", "teacherIds": ["t1"],
                       "classIds": ["cA"], "periodsPerWeek": 2}]
out = solve_with(_gaps)
ok &= check("gap cap still places every card", out["stats"]["unplaced"] == 0, str(out["stats"]))
per_day = defaultdict(list)
for p in out["assignment"]:
    per_day[p["day"]].append(p["period"])
ok &= check("gap cap of 0 leaves no isolated hole", all(
    sorted(ps) == list(range(min(ps), max(ps) + 1)) for ps in per_day.values()), str(dict(per_day)))

# ── day pattern (aSc daysdefid) — parity with js/solver/csp_solver.js ────────
out, used_days = solve_day_pattern(5, "d-mo")
ok &= check("Monday-only lesson is placed on Monday only", used_days == [0], str(used_days))
ok &= check("Monday-only lesson still places every period", out["stats"]["placed"] == 6, str(out["stats"]))

out, used_days = solve_day_pattern(5, "d-any")
ok &= check("two-day pattern stays inside Mon-Fri", all(d <= 4 for d in used_days), str(used_days))

out, used_days = solve_day_pattern(5, "missing-id")
ok &= check("unknown day pattern fails open (any day)", len(used_days) >= 1, str(used_days))

# --- M2: requiredRoomIds is a hard pin, preferredRoomId stays soft ----------
sch = base_school()
sch["classrooms"] = [{"id": "r1", "name": "MP Hall"}, {"id": "r2", "name": "Art Room"}]
sch["lessons"] = [{"id": "la", "subjectId": "games", "teacherIds": ["t1"], "classIds": ["cA"],
                   "periodsPerWeek": 3, "requiredRoomIds": ["r1"], "preferredRoomId": "r2",
                   "_lessonRoomIds": ["r1", "r2"]}]
out = solve_custom(sch)[0]
ok &= check("M2 required room honoured over preference/expansion",
            out["stats"]["placed"] == 3 and all(p["classroomId"] == "r1" for p in out["assignment"]),
            str([(p["day"], p["period"], p["classroomId"]) for p in out["assignment"]]))

# --- M4: unstated subject daily limit invents no hard cap --------------------
def _m4_school(extra=None):
    sch = base_school()
    sch["teachers"][0]["timeOff"] = {f"{d}_{p}": "unavailable" for d in (1, 3) for p in range(1, 7)}
    sch["lessons"] = [{"id": "la", "subjectId": "games", "teacherIds": ["t1"], "classIds": ["cA"],
                       "periodsPerWeek": 10}]
    if extra:
        sch.update(extra)
    return sch

out = solve_custom(_m4_school())[0]
ok &= check("M4 unstated cap places over the ideal spread (10 on 3 available days)",
            out["stats"]["placed"] == 10, str(out["stats"]))

out = solve_custom(_m4_school({"constraints": {"subjectDailyLimit": 2}}))[0]
per_day = Counter(p["day"] for p in out["assignment"])
ok &= check("M4 stated cap of 2 stays hard",
            all(v <= 2 for v in per_day.values()) and out["stats"]["placed"] <= 6,
            str(dict(per_day)))

print("\n" + ("ALL BACKEND CHECKS PASSED" if ok else "BACKEND CHECKS FAILED"))
sys.exit(0 if ok else 1)
