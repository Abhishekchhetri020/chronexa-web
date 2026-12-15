"""Run with python backend/test_weekday_bells.py."""
from solver_cpsat import build_and_solve


def test_weekday_bells():
    school = {
        "daysPerWeek": 2, "periodsPerDay": 3,
        "bell": {"periods": [{"index": i} for i in (1, 2, 3)]},
        "bells": [{"id": "half", "periods": [{"index": 1}, {"index": 2, "isTeaching": False}]}],
        "weekdayBellIds": {"1": "half"},
        "subjects": [{"id": "s"}], "teachers": [{"id": "t"}], "classes": [{"id": "c"}],
        "lessons": [{"id": "L", "subjectId": "s", "teacherIds": ["t"], "classIds": ["c"],
                     "periodsPerWeek": 2, "periodsPerCard": 2}],
        "cards": [], "relations": [], "groups": [], "classrooms": [],
    }
    result = build_and_solve(school, time_limit_sec=5, num_workers=1)
    assert [card["day"] for card in result["assignment"]] == [0, 0], result
    school["weekdayBellIds"]["0"] = "half"
    assert not build_and_solve(school, time_limit_sec=5, num_workers=1)["assignment"]

    # An older file uses an ID for the default day and omits period indices.
    school["bell"] = "default"
    school["bells"] = [
        {"id": "half", "periods": [{"label": "1"}, {"label": "Break"}]},
        {"id": "default", "periods": [{"label": "1"}, {"label": "2"}, {"index": 4}]},
    ]
    school["weekdayBellIds"] = {"1": "half"}
    result = build_and_solve(school, time_limit_sec=5, num_workers=1)
    assert [(c["day"], c["period"]) for c in result["assignment"]] == [(0, 1), (0, 2)]
    assert "index" not in school["bells"][1]["periods"][0]
    school["weekdayBellIds"]["0"] = "half"
    assert not build_and_solve(school, time_limit_sec=5, num_workers=1)["assignment"]


if __name__ == "__main__":
    test_weekday_bells()
