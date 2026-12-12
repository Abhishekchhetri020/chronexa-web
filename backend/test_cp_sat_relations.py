"""R3: cloud CP-SAT must honour the encoded card relations.

Run with an OR-Tools-enabled Python: python backend/test_cp_sat_relations.py
Mirrors e2e/cp-sat-relations.spec.js (the WASM fixtures) against the Python
backend: one tiny school per encoded type, solved through build_and_solve,
then verified directly from the returned assignment.
"""
from collections import Counter

from solver_cpsat import build_and_solve


def base_school():
    return {
        "daysPerWeek": 3,
        "bell": {"periods": [{"index": i} for i in range(1, 6)]},
        "teachers": [{"id": "ta"}, {"id": "tb"}],
        "classes": [{"id": "ca"}, {"id": "cb"}],
        "classrooms": [
            {"id": "r1", "buildingId": "b1"},
            {"id": "r2", "buildingId": "b2"},
            {"id": "r3", "buildingId": "b1"},
        ],
        "subjects": [{"id": "a"}, {"id": "b"}],
        "lessons": [
            {"id": "A", "subjectId": "a", "teacherIds": ["ta"], "classIds": ["ca"], "periodsPerWeek": 3},
            {"id": "B", "subjectId": "b", "teacherIds": ["tb"], "classIds": ["cb"], "periodsPerWeek": 3},
        ],
        "cards": [],
        "relations": [],
    }


def solve(school, soft=False, tl=15):
    out = build_and_solve(school, time_limit_sec=tl, num_workers=2, soft=soft)
    assert out["stats"]["cpStatus"] in ("OPTIMAL", "FEASIBLE"), out["stats"]
    return out


def of(result, lid):
    return [c for c in result["assignment"] if c["lessonId"] == lid]


def main():
    s = base_school()
    s["lessons"][0].update(isLabDouble=True, periodsPerWeek=2)
    s["lessons"][1].update(teacherIds=["ta"], periodsPerWeek=1)
    s["relations"] = [{"typ": "n_9", "subjectids": ["a"], "subject2ids": ["b"]}]
    s["solverDraft"] = [{"lessonId": "A", "day": 1, "period": 2},
                        {"lessonId": "B", "day": 1, "period": 5}]
    out = solve(s)
    assert [(r["day"], r["period"]) for r in out["assignment"]] == [(1, 2), (1, 3), (1, 5)]
    s["solverDraft"][1]["period"] = 3
    out = solve(s)
    assert out["stats"]["placed"] == 2
    a, b = of(out, "A"), of(out, "B")[0]
    assert a[0]["day"] == b["day"] and a[-1]["period"] < b["period"]
    print("PASS occurrence draft certification and conflict recovery")

    # a_0 strict: subject a in ca on at most 2 days.
    s = base_school()
    s["relations"] = [{"typ": "a_0", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 2, "importance": "strict"}]
    out = solve(s)
    assert len({c["day"] for c in of(out, "A")}) <= 2, of(out, "A")
    print("PASS a_0 strict")

    # a_10 strict: at most 1 period of a per day in ca.
    s = base_school()
    s["relations"] = [{"typ": "a_10", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 1, "importance": "strict"}]
    out = solve(s)
    assert all(v <= 1 for v in Counter(c["day"] for c in of(out, "A")).values())
    print("PASS a_10 strict")

    # a_7 strict: same period on at most 2 days.
    s = base_school()
    s["lessons"][0]["periodsPerWeek"] = 4
    s["relations"] = [{"typ": "a_7", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 2, "importance": "strict"}]
    out = solve(s)
    per_period = Counter(c["period"] for c in of(out, "A"))
    assert all(v <= 2 for v in per_period.values()), per_period
    print("PASS a_7 strict")

    # a_22 strict (param1=0): B (subject b) never starts the period right
    # after an A in the same class-day.
    s = base_school()
    s["lessons"][1]["classIds"] = ["ca"]
    s["relations"] = [{"typ": "a_22", "subjectids": ["a", "b"], "classids": ["ca"],
                       "param1": 0, "importance": "strict"}]
    out = solve(s)
    a_cells = {(c["day"], c["period"]) for c in of(out, "A")}
    assert not any((c["day"], c["period"] - 1) in a_cells for c in of(out, "B"))
    print("PASS a_22 strict")

    # a_32 strict: no A starts at period 1.
    s = base_school()
    s["relations"] = [{"typ": "a_32", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 0, "importance": "strict", "positions": [1]}]
    out = solve(s)
    assert all(c["period"] != 1 for c in of(out, "A"))
    print("PASS a_32 strict")

    # a_36 strict-weighted: at least 2 cards share one (day, period).
    s = base_school()
    s["lessons"][0]["periodsPerWeek"] = 2
    s["lessons"][1]["periodsPerWeek"] = 2
    s["relations"] = [{"typ": "a_36", "param1": 2, "importance": "strict"}]
    out = solve(s, soft=True, tl=30)
    slots = Counter((c["day"], c["period"]) for c in out["assignment"])
    assert max(slots.values()) >= 2, slots
    print("PASS a_36 weighted")

    # a_84 strict: teacher ta has no run of 3 consecutive periods.
    s = base_school()
    s["lessons"][0]["periodsPerWeek"] = 4
    s["relations"] = [{"typ": "a_84", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 2, "importance": "strict"}]
    out = solve(s)
    by_day = {}
    for c in of(out, "A"):
        by_day.setdefault(c["day"], set()).add(c["period"])
    for ps in by_day.values():
        for p in ps:
            assert not (p + 1 in ps and p + 2 in ps), ps
    print("PASS a_84 strict")

    # a_81 strict (param1=0): no classroom change between consecutive periods.
    s = base_school()
    s["lessons"][0]["requiredRoomIds"] = ["r1", "r2"]
    s["relations"] = [{"typ": "a_81", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 0, "importance": "strict"}]
    out = solve(s)
    by_day = {}
    for c in of(out, "A"):
        by_day.setdefault(c["day"], {})[c["period"]] = c["classroomId"]
    for row in by_day.values():
        for p, room in row.items():
            if p + 1 in row:
                assert row[p + 1] == room, row
    print("PASS a_81 strict")

    # a_85 strict (param1=0): no building change between consecutive periods.
    s = base_school()
    s["lessons"][0]["requiredRoomIds"] = ["r1", "r2"]
    s["relations"] = [{"typ": "a_85", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 0, "importance": "strict"}]
    out = solve(s)
    building = {"r1": "b1", "r2": "b2"}
    by_day = {}
    for c in of(out, "A"):
        by_day.setdefault(c["day"], {})[c["period"]] = building[c["classroomId"]]
    for row in by_day.values():
        for p, bld in row.items():
            if p + 1 in row:
                assert row[p + 1] == bld, row
    print("PASS a_85 strict")

    # a_71 strict: at most 1 period in the emergency room r1.
    s = base_school()
    s["lessons"][0].update(requiredRoomIds=["r1", "r2"],
                           roomTiers={"r1": "emergency", "r2": "normal"})
    s["relations"] = [{"typ": "a_71", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 1, "importance": "strict"}]
    out = solve(s)
    assert sum(1 for c in of(out, "A") if c["classroomId"] == "r1") <= 1
    print("PASS a_71 strict")

    # a_72 strict-weighted: at least 2 periods in the optimal room r1.
    s = base_school()
    s["lessons"][0].update(requiredRoomIds=["r1", "r2"],
                           roomTiers={"r1": "optimal", "r2": "normal"})
    s["relations"] = [{"typ": "a_72", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 2, "importance": "strict"}]
    out = solve(s, soft=True, tl=30)
    assert sum(1 for c in of(out, "A") if c["classroomId"] == "r1") >= 2
    print("PASS a_72 weighted")

    # n_0: A and B (cross-subject) never adjacent on the same day.
    s = base_school()
    s["relations"] = [{"typ": "n_0", "subjectids": ["a"], "subject2ids": ["b"]}]
    out = solve(s)
    b_cells = {(c["day"], c["period"]) for c in of(out, "B")}
    a_cells = {(c["day"], c["period"]) for c in of(out, "A")}
    assert not any((d, p + 1) in b_cells for d, p in a_cells)
    assert not any((d, p + 1) in a_cells for d, p in b_cells)
    print("PASS n_0")

    # n_19 strict-weighted: free slots for ca stay >= unplaced reserved demand.
    s = base_school()
    s["lessons"][0]["periodsPerWeek"] = 2
    s["lessons"][1]["classIds"] = ["ca"]
    s["lessons"][1]["periodsPerWeek"] = 3
    s["relations"] = [{"typ": "n_19", "subjectids": ["a"], "classids": ["ca"],
                       "totalPeriods": 12, "importance": "strict"}]
    out = solve(s, soft=True, tl=30)
    placed_ca = sum(1 for c in out["assignment"]
                    if c["lessonId"] in ("A", "B"))
    reserved = len(of(out, "A"))
    free = 15 - placed_ca
    assert free >= max(0, 12 - reserved), (placed_ca, reserved)
    print("PASS n_19 weighted")

    # a_28 strict: weekly internal gaps within budget.
    s = base_school()
    s["relations"] = [{"typ": "a_28", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 1, "importance": "strict"}]
    out = solve(s)
    by_day = {}
    for c in of(out, "A"):
        by_day.setdefault(c["day"], set()).add(c["period"])
    total_gaps = 0
    for ps in by_day.values():
        if len(ps) >= 2:
            total_gaps += (max(ps) - min(ps) + 1) - len(ps)
    assert total_gaps <= 1, by_day
    print("PASS a_28 strict")

    # a_61 strict: subject a spans at most 1 section.
    s = base_school()
    s["lessons"][1]["subjectId"] = "a"
    s["relations"] = [{"typ": "a_61", "subjectids": ["a"], "param1": 1,
                       "importance": "strict"}]
    out = solve(s)
    sections = set()
    for L in s["lessons"]:
        if of(out, L["id"]):
            sections.update(L["classIds"])
    assert len(sections) <= 1, sections
    print("PASS a_61 strict")

    # a_63 strict (lead 0): week-end cumulative counts equal across ca/cb.
    s = base_school()
    s["lessons"][1]["subjectId"] = "a"
    s["lessons"][1]["periodsPerWeek"] = 2
    s["relations"] = [{"typ": "a_63", "subjectids": ["a"], "classids": ["ca", "cb"],
                       "param1": 0, "importance": "strict"}]
    out = solve(s)
    assert len(of(out, "A")) == len(of(out, "B")), (of(out, "A"), of(out, "B"))
    print("PASS a_63 strict")

    # a_64 strict (lead 1): day-end cumulative divergence at most 1.
    s = base_school()
    s["lessons"][1]["subjectId"] = "a"
    s["relations"] = [{"typ": "a_64", "subjectids": ["a"], "classids": ["ca", "cb"],
                       "param1": 1, "importance": "strict"}]
    out = solve(s)
    for d in range(3):
        ca_n = sum(1 for c in of(out, "A") if c["day"] <= d)
        cb_n = sum(1 for c in of(out, "B") if c["day"] <= d)
        assert abs(ca_n - cb_n) <= 1, (d, ca_n, cb_n)
    print("PASS a_64 strict")

    # a_86 strict: >= 2 free days between Fri Week A and the Week B card.
    s = base_school()
    s["daysPerWeek"] = 5
    s["weeks"] = [{"id": "0", "name": "Week A"}, {"id": "1", "name": "Week B"}]
    s["weeksDefs"] = [{"id": "WA", "bits": "10"}, {"id": "WB", "bits": "01"}]
    s["lessons"] = [
        {"id": "A", "subjectId": "a", "teacherIds": ["ta"], "classIds": ["ca"],
         "periodsPerWeek": 1, "weeksDefId": "WA"},
        {"id": "B", "subjectId": "a", "teacherIds": ["tb"], "classIds": ["ca"],
         "periodsPerWeek": 1, "weeksDefId": "WB"},
    ]
    s["relations"] = [{"typ": "a_86", "subjectids": ["a"], "classids": ["ca"],
                       "param1": 2, "importance": "strict"}]
    out = solve(s)
    assert len(out["assignment"]) == 2, out["assignment"]
    ta = 0 * 5 + of(out, "A")[0]["day"]
    tb = 1 * 5 + of(out, "B")[0]["day"]
    assert tb - ta - 1 >= 2, (ta, tb)
    print("PASS a_86 strict")

    # R3b freq/gaps: a_13 (max periods/week=2, strict) + a_4 (max gaps/day=1).
    s = base_school()
    s["relations"] = [
        {"typ": "a_13", "subjectids": ["a"], "classids": ["ca"], "param1": 2, "importance": "strict"},
        {"typ": "a_4", "subjectids": ["a"], "classids": ["ca"], "param1": 1, "importance": "strict"},
    ]
    out = solve(s)
    assert len(of(out, "A")) <= 2
    by_day = {}
    for c in of(out, "A"):
        by_day.setdefault(c["day"], set()).add(c["period"])
    for ps in by_day.values():
        gaps = (max(ps) - min(ps) + 1) - len(ps) if len(ps) >= 2 else 0
        assert gaps <= 1, ps
    print("PASS R3b a_13+a_4")

    # R3b pair: a_21 (not same period) + a_40 (A before B each day).
    s = base_school()
    s["lessons"][1]["classIds"] = ["ca"]
    s["relations"] = [
        {"typ": "a_21", "subjectids": ["a", "b"], "classids": ["ca"], "importance": "strict"},
        {"typ": "a_40", "subjectids": ["a", "b"], "classids": ["ca"], "importance": "strict"},
    ]
    out = solve(s)
    a_cells = {(c["day"], c["period"]) for c in of(out, "A")}
    b_cells = {(c["day"], c["period"]) for c in of(out, "B")}
    assert not (a_cells & b_cells)
    for d in range(3):
        pa = [p for dd, p in a_cells if dd == d]
        pb = [p for dd, p in b_cells if dd == d]
        if pa and pb:
            assert max(pa) < min(pb), (d, pa, pb)
    print("PASS R3b a_21+a_40")

    # R3b rooms: a_24 (<=1 room/day) + a_50 (<=1 period in r1).
    s = base_school()
    s["lessons"][0]["requiredRoomIds"] = ["r1", "r2", "r3"]
    s["relations"] = [
        {"typ": "a_24", "subjectids": ["a"], "classids": ["ca"], "param1": 1, "importance": "strict"},
        {"typ": "a_50", "subjectids": ["a"], "classids": ["ca"], "classroomids": ["r1"],
         "param1": 1, "importance": "strict"},
    ]
    out = solve(s)
    rooms_by_day = {}
    for c in of(out, "A"):
        rooms_by_day.setdefault(c["day"], set()).add(c["classroomId"])
    assert all(len(v) <= 1 for v in rooms_by_day.values()), rooms_by_day
    assert sum(1 for c in of(out, "A") if c["classroomId"] == "r1") <= 1
    print("PASS R3b a_24+a_50")

    # R3b multiweek: a_73 (max 1 free day between cards) + a_8 (same period <=2 days).
    s = base_school()
    s["lessons"][0]["periodsPerWeek"] = 2
    s["relations"] = [
        {"typ": "a_73", "subjectids": ["a"], "classids": ["ca"], "param1": 1, "importance": "strict"},
        {"typ": "a_8", "subjectids": ["a"], "classids": ["ca"], "param1": 2, "importance": "strict"},
    ]
    out = solve(s)
    used_days = sorted({c["day"] for c in of(out, "A")})
    for i in range(1, len(used_days)):
        assert used_days[i] - used_days[i - 1] - 1 <= 1, used_days
    per_period = Counter(c["period"] for c in of(out, "A"))
    assert all(v <= 2 for v in per_period.values())
    print("PASS R3b a_73+a_8")

    # R3b misc: a_54 (<=1 distinct subject per day for ca).
    s = base_school()
    s["lessons"][1]["classIds"] = ["ca"]
    s["relations"] = [
        {"typ": "a_54", "subjectids": ["a", "b"], "classids": ["ca"], "param1": 1, "importance": "strict"},
    ]
    out = solve(s)
    subj_by_day = {}
    les_subj = {L["id"]: L["subjectId"] for L in s["lessons"]}
    for c in out["assignment"]:
        subj_by_day.setdefault(c["day"], set()).add(les_subj[c["lessonId"]])
    assert all(len(v) <= 1 for v in subj_by_day.values()), subj_by_day
    print("PASS R3b a_54")

    # Group D: education block gapless (manual) + lunch window avoided.
    s = base_school()
    s["daysPerWeek"] = 5
    s["classes"][0]["constraints"] = {"m_nManualnyBlok": 2, "lunch_periodfrom": 4, "lunch_periodto": 4}
    s["lessons"][1]["classIds"] = ["ca"]
    s["lessons"][1]["periodsPerWeek"] = 2
    out = solve(s, soft=True, tl=30)
    by_day = {}
    for c in out["assignment"]:
        if c["lessonId"] in ("A", "B"):
            by_day.setdefault(c["day"], set()).add(c["period"])
    for ps in by_day.values():
        gaps = (max(ps) - min(ps) + 1) - len(ps) if len(ps) >= 2 else 0
        assert gaps == 0, ps
        assert 4 not in ps, ps
    print("PASS GroupD education block + lunch")

    # Group D: supervision duties generated (rooms x breaks x days demand).
    s = base_school()
    s["bell"]["periods"] = [
        {"index": 1}, {"index": 2},
        {"index": 3, "isTeaching": False, "start": "9:30", "end": "9:45"},
        {"index": 4}, {"index": 5},
    ]
    s["classrooms"] = [
        {"id": "floor1", "name": "Floor 1 Corridor", "needsSupervision": True},
        {"id": "yard", "name": "Yard", "needsSupervision": True},
        {"id": "r1", "name": "Room 1"},
    ]
    s["teachers"][0]["supervisionMaxCount"] = 4
    out = solve(s)
    sups = out.get("supervisions") or []
    demand = 2 * 3  # 2 rooms x 1 break x 3 days
    assert len(sups) + out["stats"].get("supervisionUnfilled", 0) >= demand - 2, out["stats"]
    assert len(sups) > 0
    counts = Counter(r["teacherid"] for r in sups)
    assert counts.get("ta", 0) <= 4
    assert all(r["period"] == 3 for r in sups)
    print("PASS GroupD supervision generation")

    # Gap #5: Week A / Week B lessons may co-place same slot (disjoint
    # slices), same-week teacher clash still enforced by placement count.
    s = base_school()
    s["weeks"] = [{"id": "0", "name": "Week A"}, {"id": "1", "name": "Week B"}]
    s["weeksDefs"] = [{"id": "WA", "bits": "10"}, {"id": "WB", "bits": "01"}]
    s["lessons"] = [
        {"id": "A", "subjectId": "a", "teacherIds": ["ta"], "classIds": ["ca"],
         "periodsPerWeek": 1, "weeksDefId": "WA", "fixedDay": 0, "fixedPeriod": 1},
        {"id": "B", "subjectId": "b", "teacherIds": ["tb"], "classIds": ["ca"],
         "periodsPerWeek": 1, "weeksDefId": "WB", "fixedDay": 0, "fixedPeriod": 1},
    ]
    s["relations"] = []
    out = solve(s)
    assert len(out["assignment"]) == 2, out["assignment"]
    print("PASS Gap5 WeekA/WeekB co-placement")

    # Gap #5: holidays keep the blocked weekday empty (all slices).
    s = base_school()
    s["lessons"][0]["periodsPerWeek"] = 2
    s["holidays"] = [{"id": "h1", "name": "Break", "day": 1}]
    s["relations"] = []
    out = solve(s)
    assert all(c["day"] != 1 for c in out["assignment"] if c["lessonId"] == "A"), out["assignment"]
    print("PASS Gap5 holiday weekday empty")

    # Gap #5: term-scoped holiday blocks only Term 1 Mondays.
    s = base_school()
    s["terms"] = [{"id": "0", "name": "Term 1"}, {"id": "1", "name": "Term 2"}]
    s["termsDefs"] = [{"id": "T1", "bits": "10"}, {"id": "T2", "bits": "01"}]
    s["lessons"][0]["termsDefId"] = "T1"
    s["lessons"][0]["periodsPerWeek"] = 2
    s["holidays"] = [{"id": "h1", "name": "Break", "day": 0, "termIndex": 0}]
    s["relations"] = []
    out = solve(s)
    assert all(c["day"] != 0 for c in out["assignment"] if c["lessonId"] == "A"), out["assignment"]
    print("PASS Gap5 term-scoped holiday")

    # Gap #16: 60-student elective fixture solved with zero student clashes.
    from solver_cpsat import _build_option_blocks_py, _student_clashes_py
    electives = ["phy", "chem", "bio", "cs", "acc", "geo"]
    combos = [["phy", "cs", "geo"], ["chem", "bio", "acc"], ["phy", "bio", "acc"],
              ["chem", "cs", "geo"], ["phy", "chem", "geo"], ["bio", "cs", "acc"],
              ["phy", "bio", "geo"], ["chem", "cs", "acc"]]
    s = {
        "daysPerWeek": 5, "periodsPerDay": 8,
        "bell": {"id": "b8", "periods": [{"index": i} for i in range(1, 9)]},
        "subjects": [{"id": "mat"}, {"id": "eng"}] + [{"id": e} for e in electives],
        "teachers": ([{"id": f"core{i}", "subjects": ["mat", "eng"]} for i in range(1, 5)]
                     + [{"id": f"{e}-{sfx}", "subjects": [e]} for e in electives for sfx in ("a", "b")]),
        "classes": [{"id": "c1"}, {"id": "c2"}],
        "classrooms": [{"id": "r1"}],
        "lessons": [], "students": [], "studentSubjects": [], "relations": [], "cards": [],
    }
    for ci, cid in enumerate(("c1", "c2")):
        s["lessons"].append({"id": f"{cid}-mat", "subjectId": "mat",
                             "teacherIds": [f"core{ci * 2 + 1}"], "classIds": [cid], "periodsPerWeek": 4})
        s["lessons"].append({"id": f"{cid}-eng", "subjectId": "eng",
                             "teacherIds": [f"core{ci * 2 + 2}"], "classIds": [cid], "periodsPerWeek": 4})
        for e in electives:
            s["lessons"].append({"id": f"{cid}-{e}", "subjectId": e,
                                 "teacherIds": [f"{e}-{'a' if ci == 0 else 'b'}"],
                                 "classIds": [cid], "periodsPerWeek": 2})
    for n in range(60):
        cid = "c1" if n < 30 else "c2"
        s["students"].append({"id": f"s{n + 1}", "firstName": f"Student{n + 1}", "classId": cid})
        for e in combos[n % len(combos)]:
            s["studentSubjects"].append({"id": f"e{n}-{e}", "studentId": f"s{n + 1}", "subjectId": e})
    s["optionBlocks"] = _build_option_blocks_py(s)
    assert s["optionBlocks"], "expected built blocks"
    out = solve(s, tl=60)
    total = sum(int(L["periodsPerWeek"]) for L in s["lessons"])
    assert out["stats"]["placed"] >= int(total * 0.95), out["stats"]
    assert _student_clashes_py(s, out["assignment"]) == []
    print("PASS Gap16 elective fixture zero clashes (python)")

    # Unsupported (seminar-only, unscored) type is reported, not silently ignored.
    s = base_school()
    s["relations"] = [{"typ": "a_2", "subjectids": ["a"], "classids": ["ca"], "param1": 2}]
    out = solve(s)
    assert out["stats"].get("unenforcedRelations") == ["a_2"], out["stats"]
    assert "Not enforced by Cloud mode" in out["stats"]["unenforcedNote"]
    print("PASS unenforced reporting")

    print("ALL PASS")


if __name__ == "__main__":
    main()
