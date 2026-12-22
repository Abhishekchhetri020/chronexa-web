"""Check that the HTTP adapter honours caller budgets, early stop, and warm-start hints."""
import time
from threading import Event
from unittest.mock import patch
import server
import solver_cpsat


def _tiny_school(with_draft=False):
    lessons = [
        {"id": "l1", "subjectId": "s1", "classIds": ["c1"], "teacherIds": ["t1"],
         "periodsPerWeek": 3, "duration": 1},
        {"id": "l2", "subjectId": "s2", "classIds": ["c1"], "teacherIds": ["t2"],
         "periodsPerWeek": 3, "duration": 1},
    ]
    school = {
        "days": [{"id": str(i), "name": d} for i, d in enumerate(["Mon", "Tue", "Wed", "Thu", "Fri"])],
        "periods": [{"id": str(i), "period": i, "name": str(i)} for i in range(1, 5)],
        "classes": [{"id": "c1", "name": "C1"}],
        "teachers": [{"id": "t1", "name": "T1"}, {"id": "t2", "name": "T2"}],
        "subjects": [{"id": "s1", "name": "S1"}, {"id": "s2", "name": "S2"}],
        "classrooms": [],
        "lessons": lessons,
        "cards": [],
        "relations": [],
    }
    if with_draft:
        # Include a #1 suffix on one lessonId to verify base-ID stripping works.
        school["solverDraft"] = [
            {"lessonId": "l1#1", "day": 0, "period": 1},
            {"lessonId": "l1#2", "day": 1, "period": 1},
            {"lessonId": "l1#3", "day": 2, "period": 1},
            {"lessonId": "l2", "day": 0, "period": 2},
            {"lessonId": "l2", "day": 1, "period": 2},
            {"lessonId": "l2", "day": 2, "period": 2},
        ]
    return school


def test_budget():
    assert len(server.health()["build"]) == 16
    for deterministic, workers in [(False, 2), (True, 1)]:
        with patch.dict(server._JOBS, {"test": {"cancel": Event(), "seen": time.time()}}), \
             patch.dict(server.os.environ, {"CHRONEXA_WORKERS": "2"}), \
             patch.object(server.solver_cpsat, "build_and_solve") as solve:
            solve.return_value = {"stats": {"cpStatus": "FEASIBLE", "placed": 1, "unplaced": 0}}
            server._run_job("test", {}, {"timeLimitSec": 4, "numWorkers": 12,
                                         "deterministic": deterministic})
            assert solve.call_args.kwargs["time_limit_sec"] == 4
            assert solve.call_args.kwargs["num_workers"] == workers
            assert server._JOBS["test"]["state"] == "done"


def test_ignores_min_seconds_env():
    with patch.dict(server._JOBS, {"test": {"cancel": Event(), "seen": time.time()}}), \
         patch.dict(server.os.environ, {"CHRONEXA_WORKERS": "2", "CHRONEXA_MIN_SECONDS": "180"}), \
         patch.object(server.solver_cpsat, "build_and_solve") as solve:
        solve.return_value = {"stats": {"cpStatus": "OPTIMAL", "placed": 1, "unplaced": 0}}
        server._run_job("test", {}, {"timeLimitSec": 4})
        assert solve.call_args.kwargs["time_limit_sec"] == 4
        assert server._JOBS["test"]["state"] == "done"


def test_early_stop_skips_phase2_on_zero_penalty():
    out = solver_cpsat.build_and_solve(
        _tiny_school(with_draft=False),
        time_limit_sec=30,
        num_workers=2,
        seed=1,
        soft=True,
    )
    st = out["stats"]
    assert st["cpStatus"] == "OPTIMAL", st
    assert st["placed"] == 6 and st["unplaced"] == 0, st
    assert st["softScore"] == 0, st
    assert st["wallSec"] < 5.0, st
    assert "p2:skipped_zero_penalty" in st.get("earlyStop", []), st


def test_solver_draft_hints_applied():
    out = solver_cpsat.build_and_solve(
        _tiny_school(with_draft=True),
        time_limit_sec=30,
        num_workers=2,
        seed=1,
        soft=True,
    )
    st = out["stats"]
    assert st["cpStatus"] == "OPTIMAL", st
    assert st["placed"] == 6 and st["unplaced"] == 0, st
    assert st.get("draftHints") == 6, st
    assert st.get("draftAccepted") is True, st
    assert st["wallSec"] < 5.0, st


def test_locked_card_in_closed_room_is_reported():
    school = {
        "daysPerWeek": 5,
        "bell": {"periods": [{"index": i, "isTeaching": True} for i in range(1, 5)]},
        "classes": [{"id": "c1", "name": "C1"}], "teachers": [{"id": "t1", "name": "T1"}],
        "subjects": [{"id": "s1", "name": "S1"}],
        "classrooms": [{"id": "r1", "name": "R1", "timeOff": {"0_1": "unavailable"}}, {"id": "r2", "name": "R2"}],
        "lessons": [{"id": "l1", "subjectId": "s1", "classIds": ["c1"], "teacherIds": ["t1"],
                     "periodsPerWeek": 3, "requiredRoomIds": ["r1", "r2"]}],
        "cards": [{"lessonId": "l1", "day": 0, "period": 1, "classroomId": "r1", "locked": True}],
        "relations": [],
    }
    out = solver_cpsat.build_and_solve(school, time_limit_sec=10, num_workers=1)
    assert out["stats"]["placed"] == 3, out["stats"]
    assert out["stats"]["movedLockedRooms"] == [
        {"lessonId": "l1", "day": 0, "period": 1, "lockedRoomId": "r1", "classroomId": "r2"}], out["stats"]
    # The same lock in an open room is kept, with nothing to report.
    school["classrooms"][0].pop("timeOff")
    out = solver_cpsat.build_and_solve(school, time_limit_sec=10, num_workers=1)
    kept = [a for a in out["assignment"] if (a["day"], a["period"]) == (0, 1)]
    assert kept and kept[0]["classroomId"] == "r1", out["assignment"]
    assert "movedLockedRooms" not in out["stats"], out["stats"]


def test_compacts_a_gapped_draft_without_moving_the_lock():
    school = _tiny_school()
    school["settings"] = {"classesNoGaps": True}
    school["days"] = school["days"][:1]
    school["daysPerWeek"] = 1
    for lesson in school["lessons"]:
        lesson["periodsPerWeek"] = 1
    school["cards"] = [{"lessonId": "l1", "day": 0, "period": 1, "locked": True}]
    school["solverDraft"] = school["cards"] + [{"lessonId": "l2", "day": 0, "period": 4}]
    result = solver_cpsat.build_and_solve(school, time_limit_sec=15, num_workers=1)
    assert {a["lessonId"]: a["period"] for a in result["assignment"]} == {"l1": 1, "l2": 2}, result


def _large_school():
    """120 lessons with a complete but poor draft: each subject in one run."""
    days, periods, classes = 5, 8, 3
    subjects = [f"s{i}" for i in range(8)]
    lessons, draft = [], []
    for c in range(classes):
        for i, subject in enumerate(subjects):
            lesson = {"id": f"l{c}_{i}", "subjectId": subject, "classIds": [f"c{c}"],
                      "teacherIds": [f"t{c}_{i}"], "periodsPerWeek": 5}
            lessons.append(lesson)
            # All five periods of a subject in a row, instead of one a day.
            for k in range(5):
                slot = i * 5 + k
                draft.append({"lessonId": lesson["id"], "day": slot // periods, "period": slot % periods + 1})
    school = {
        "daysPerWeek": days, "bell": {"periods": [{"index": p} for p in range(1, periods + 1)]},
        "classes": [{"id": f"c{c}", "name": f"C{c}"} for c in range(classes)],
        "teachers": [{"id": L["teacherIds"][0], "name": L["teacherIds"][0]} for L in lessons],
        "subjects": [{"id": s, "name": s} for s in subjects], "classrooms": [], "cards": [], "relations": [],
        "lessons": lessons, "solverDraft": draft,
    }
    return school, draft


def test_repairs_a_draft_that_breaks_the_class_teacher_rule():
    """The draft predates the rule. It has to be repaired and used, not dropped.

    Before the repair, a large school on the cloud's two workers searched from
    nothing and came back with fewer lessons than the draft it was given.
    """
    school, draft = _large_school()
    for c, cls in enumerate(school["classes"]):
        cls["teacherId"] = f"t{c}_0"
        cls["constraints"] = {"teacherPositionMode": "mandatory", "classTeacherPos": [[["10000000"] * 5]]}
    hints = []
    solve = solver_cpsat.cp_model.CpSolver.Solve

    def recorded(self, model, callback=None):
        proto = model.Proto()
        hints.append(len(proto.solution_hint.vars) == len(proto.variables))
        return solve(self, model, callback)

    with patch.object(solver_cpsat.cp_model.CpSolver, "Solve", recorded):
        out = solver_cpsat.build_and_solve(school, time_limit_sec=20, num_workers=2, seed=1)
    stats = out["stats"]
    assert stats["draftAccepted"] is False and stats["draftRepaired"] > 80, stats
    # Probe, repair, then a placement search that starts from a whole timetable.
    assert hints[2], hints
    assert stats["unplaced"] == 0, stats
    first = {(a["lessonId"], a["day"]) for a in out["assignment"] if a["period"] == 1}
    assert {(f"l{c}_0", d) for c in range(3) for d in range(5)} <= first, sorted(first)
    # A lesson missing from the draft does not throw the rest away.
    school, draft = _large_school()
    school["solverDraft"] = draft[1:]
    stats = solver_cpsat.build_and_solve(school, time_limit_sec=20, num_workers=2, seed=1)["stats"]
    assert stats["draftRepaired"] > 110 and stats["unplaced"] == 0, stats


def test_quality_search_improves_a_large_draft():
    """The search has to start from the draft."""
    school, draft = _large_school()

    def stacked(rows):
        seen = {}
        for row in rows:
            key = (row["lessonId"], row["day"])
            seen[key] = seen.get(key, 0) + 1
        return sum(n - 1 for n in seen.values())

    solves = []
    solve = solver_cpsat.cp_model.CpSolver.Solve

    def recorded(self, model, callback=None):
        proto = model.Proto()
        solves.append((len(proto.solution_hint.vars), len(proto.variables)))
        return solve(self, model, callback)

    with patch.object(solver_cpsat.cp_model.CpSolver, "Solve", recorded):
        out = solver_cpsat.build_and_solve(school, time_limit_sec=15, num_workers=2, seed=1)
    stats = out["stats"]
    # The quality search gets a complete solution. With only the placements
    # hinted, a large school never got as far as improving anything.
    hinted, variables = solves[-1]
    assert len(solves) == 2 and hinted == variables, solves
    assert stats["draftAccepted"] is True and stats["unplaced"] == 0, stats
    assert "phase2Note" not in stats, stats
    assert stacked(out["assignment"]) < stacked(draft) / 4, (stacked(draft), stacked(out["assignment"]), stats)
    assert len({(r["lessonId"][:2], r["day"], r["period"]) for r in out["assignment"]}) == 120


if __name__ == "__main__":
    test_repairs_a_draft_that_breaks_the_class_teacher_rule()
    test_quality_search_improves_a_large_draft()
    test_compacts_a_gapped_draft_without_moving_the_lock()
    test_budget()
    test_ignores_min_seconds_env()
    test_early_stop_skips_phase2_on_zero_penalty()
    test_solver_draft_hints_applied()
    test_locked_card_in_closed_room_is_reported()
    print("PASS test_solver_budget")
