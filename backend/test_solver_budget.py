"""Check that the HTTP adapter honours caller budgets, early stop, and warm-start hints."""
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
        with patch.dict(server._JOBS, {"test": {"cancel": Event()}}), \
             patch.dict(server.os.environ, {"CHRONEXA_WORKERS": "2"}), \
             patch.object(server.solver_cpsat, "build_and_solve") as solve:
            solve.return_value = {"stats": {"cpStatus": "FEASIBLE", "placed": 1, "unplaced": 0}}
            server._run_job("test", {}, {"timeLimitSec": 4, "numWorkers": 12,
                                         "deterministic": deterministic})
            assert solve.call_args.kwargs["time_limit_sec"] == 4
            assert solve.call_args.kwargs["num_workers"] == workers
            assert server._JOBS["test"]["state"] == "done"


def test_ignores_min_seconds_env():
    with patch.dict(server._JOBS, {"test": {"cancel": Event()}}), \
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


if __name__ == "__main__":
    test_compacts_a_gapped_draft_without_moving_the_lock()
    test_budget()
    test_ignores_min_seconds_env()
    test_early_stop_skips_phase2_on_zero_penalty()
    test_solver_draft_hints_applied()
    test_locked_card_in_closed_room_is_reported()
    print("PASS test_solver_budget")
