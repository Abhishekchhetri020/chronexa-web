"""Cloud hard rules must match the browser's (findings C-01 to C-05, S-01, S-02)."""
import solver_cpsat


def school(lessons, periods=3, days=1, **extra):
    ids = lambda key: sorted({i for L in lessons for i in L.get(key) or []})
    base = {
        "daysPerWeek": days,
        "bell": {"periods": [{"index": i} for i in range(1, periods + 1)]},
        "teachers": [{"id": i, "name": i} for i in ids("teacherIds")],
        "classes": [{"id": i, "name": i} for i in ids("classIds")],
        "subjects": [{"id": i, "name": i} for i in sorted({L["subjectId"] for L in lessons})],
        "classrooms": [], "groups": [], "relations": [], "cards": [], "lessons": lessons,
    }
    base.update(extra)
    return base


def lesson(n, periods=1, span=1, **extra):
    return {"id": f"L{n}", "subjectId": f"S{n}", "classIds": [f"C{n}"], "teacherIds": [f"T{n}"],
            "periodsPerWeek": periods, "periodsPerCard": span, "lessonLength": span, **extra}


def solve(data):
    out = solver_cpsat.build_and_solve(data, time_limit_sec=10, num_workers=2, seed=1)
    return out["stats"]["placed"], out["assignment"]


def starts(rows, n):
    return sorted({r["period"] for r in rows if r["lessonId"] == f"L{n}"})


def test_daily_limits_count_periods():
    for owner, field in (("teachers", "T1"), ("classes", "C1")):
        data = school([lesson(1, 4, 2)], periods=6)
        assert solve(data)[0] == 2
        data[owner] = [{"id": field, "name": field, "maxPerDay": 2}]
        assert solve(data)[0] == 1
        data[owner][0]["maxPerDay"] = 4
        assert solve(data)[0] == 2
    data = school([lesson(1, 4, 2)], periods=6)
    assert solve({**data, "subjectDailyLimit": {"C1": {"S1": 2}}})[0] == 1
    assert solve({**data, "subjectDailyLimit": {"C1": {"S1": 4}}})[0] == 2
    # The school-wide default never forbids one whole double.
    assert solve({**data, "constraints": {"subjectDailyLimit": 1}})[0] == 1


def test_locks_over_a_limit_do_not_empty_the_run():
    data = school([lesson(1, 3), lesson(2, 1)], periods=4)
    data["teachers"][0]["maxPerDay"] = 2
    data["cards"] = [{"lessonId": "L1", "day": 0, "period": p, "locked": True} for p in (1, 2, 3)]
    assert solve(data)[0] == 4
    both = school([lesson(1, requiredRoomIds=["R"]), lesson(2, requiredRoomIds=["R"])],
                  classrooms=[{"id": "R", "name": "R"}])
    both["cards"] = [{"lessonId": f"L{n}", "day": 0, "period": 1, "classroomId": "R", "locked": True} for n in (1, 2)]
    assert solve(both)[0] == 2


def test_room_capacity_and_shared_rooms():
    def hall(sizes, **room):
        data = school([lesson(n, requiredRoomIds=["R"]) for n in range(1, len(sizes) + 1)], periods=1,
                      classrooms=[{"id": "R", "name": "R", **room}])
        for row, size in zip(data["classes"], sizes):
            row["studentCount"] = size
        return solve(data)[0]
    assert hall([30], capacity=20) == 0
    assert hall([30], capacity="*") == 1
    assert hall([30, 30]) == 1
    assert hall([30, 30], maxConcurrentLessons=2) == 2
    assert hall([30, 30, 30], maxConcurrentLessons=2) == 2
    assert hall([30, 30], maxConcurrentLessons=2, capacity=50) == 1
    assert hall([30, 30, 30], isShared=True, capacity=100) == 3


def test_room_type_and_preferred_room():
    rooms = [{"id": "R1", "name": "R1", "roomType": "Class"}, {"id": "R2", "name": "R2", "roomType": "Lab"}]
    lab = school([lesson(1, requiredRoomIds=["R1", "R2"], requiredRoomType="Lab")], classrooms=rooms)
    assert solve(lab)[1][0]["classroomId"] == "R2"
    lab["lessons"][0]["requiredRoomIds"] = ["R1"]
    assert solve(lab)[0] == 0
    del lab["lessons"][0]["requiredRoomIds"]
    assert solve(lab)[1][0]["classroomId"] == "R2"
    same = school([lesson(1, preferredRoomId="R1"), lesson(2, preferredRoomId="R1")], periods=1, classrooms=rooms)
    placed, rows = solve(same)
    assert placed == 1 and rows[0]["classroomId"] == "R1"
    locked = school([lesson(1)], classrooms=rooms,
                    cards=[{"lessonId": "L1", "day": 0, "period": 2, "classroomId": "R2", "locked": True}])
    assert solve(locked)[1][0]["classroomId"] == "R2"


def test_class_in_one_building():
    rooms = [{"id": "R1", "name": "R1", "buildingId": "A"}, {"id": "R2", "name": "R2", "buildingId": "B"}]
    data = school([lesson(1, requiredRoomIds=["R1"]), lesson(2, requiredRoomIds=["R2"], classIds=["C1"])],
                  classrooms=rooms)
    assert solve(data)[0] == 2
    assert solve({**data, "settings": {"classInOneBuildingPerDay": True}})[0] == 1
    assert solve({**data, "settings": {"classInOneBuildingPerDay": True, "buildingsAffectSolver": False}})[0] == 2
    assert solve({**data, "daysPerWeek": 2, "settings": {"classInOneBuildingPerDay": True}})[0] == 2


def test_class_bell():
    data = school([lesson(1, 3), lesson(2, 3)], classes=[{"id": "C1", "bellId": "short"}, {"id": "C2"}],
                  bells=[{"id": "short", "periods": [{"index": 1}, {"index": 2}, {"index": 3, "isTeaching": False}]}])
    _placed, rows = solve(data)
    assert starts(rows, 1) == [1, 2] and starts(rows, 2) == [1, 2, 3]


def test_adjacency_rules_see_whole_doubles():
    def pair(typ, first, second, **rel):
        rows = [lesson(1, 2, 2, fixedDay=0, fixedPeriod=first), lesson(2, fixedDay=0, fixedPeriod=second)]
        return solve(school(rows, periods=5, relations=[{"typ": typ, "subjectids": ["S1", "S2"], **rel}]))[0]
    assert [pair("n_5", *at) for at in ((1, 3), (2, 1), (1, 4))] == [2, 2, 0]
    assert [pair("n_0", *at) for at in ((1, 3), (2, 1), (1, 4))] == [1, 1, 2]
    ordered = {"subjectids": ["S1"], "subject2ids": ["S2"]}
    assert pair("n_6", 1, 3, **ordered) == 2
    assert pair("n_6", 2, 1, **ordered) < 2


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)


def test_follow_rules_split_by_side():
    two_a = school([lesson(1), lesson(2), lesson(3)],
                   relations=[{"typ": "n_5", "subjectids": ["S1", "S3"], "subject2ids": ["S2"]}])
    assert solve(two_a)[0] == 3
    for typ, gap in (("n_5", 0), ("n_6", 1)):
        for period, want in ((2, 2), (3, gap)):
            shared = {"subjectId": "S1", "classIds": ["C1"], "fixedDay": 0}
            data = school([lesson(1, **shared, fixedPeriod=1), lesson(2, **shared, fixedPeriod=period)],
                          relations=[{"typ": typ, "subjectids": ["S1"], "teacherids": ["T1"],
                                      "subject2ids": ["S1"], "teacher2ids": ["T2"]}])
            assert solve(data)[0] == want, (typ, period)
    unfinished = school([lesson(1), lesson(2)], relations=[{"typ": "n_6", "subjectids": ["S1"]}])
    assert solve(unfinished)[0] == 2


def test_school_wide_and_subject_daily_limits():
    data = school([lesson(1, 4)], periods=6)
    for key in ("teacherMaxPerDay", "classMaxPerDay", "subjectDailyLimit"):
        assert solve({**data, "globals": {"constraints": {key: 2}}})[0] == 2, key
    own = {**data, "globals": {"constraints": {"teacherMaxPerDay": 2, "subjectDailyLimit": 1}},
           "teachers": [{"id": "T1", "maxPerDay": 3}], "subjects": [{"id": "S1", "constraints": {"maxPerDay": "3"}}]}
    assert solve(own)[0] == 3
    double = school([lesson(1, 4, 2)], periods=6, subjects=[{"id": "S1", "constraints": {"maxPerDay": "1"}}])
    assert solve(double)[0] == 1


def test_rooms_per_card():
    data = school([lesson(1, 2, classroomIdsByCard=[["R1"], ["R2"]]),
                   lesson(2, requiredRoomIds=["R1"], fixedDay=0, fixedPeriod=1)],
                  periods=2, classrooms=[{"id": r, "name": r} for r in ("R1", "R2")])
    placed, rows = solve(data)
    assert placed == 3
    assert sorted((r["period"], r["classroomId"]) for r in rows if r["lessonId"] == "L1") == [(1, "R2"), (2, "R1")]
