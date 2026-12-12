"""Run with an OR-Tools-enabled Python: python backend/test_parallel_subgroups.py."""
from pathlib import Path
from xml.etree import ElementTree

from solver_cpsat import build_and_solve


def fixture(classes, relations):
    xml = ElementTree.parse(Path(__file__).resolve().parents[1] / "tests/fixtures/parallel-subgroups.xml")

    def entities(kind):
        return [{"id": row.attrib["id"], "name": row.attrib["name"]} for row in xml.findall(f"./{kind}/*")]

    return {
        "daysPerWeek": 6,
        "bell": {"periods": [{"index": int(row.attrib["period"])} for row in xml.findall("./periods/period")]},
        "breaks": [{"index": row.attrib["break"]} for row in xml.findall("./breaks/break")],
        "classes": entities("classes"),
        "teachers": entities("teachers"),
        "subjects": entities("subjects"),
        "classrooms": entities("classrooms"),
        "groups": [
            {"id": g["id"], "classId": g["classid"], "divisionTag": int(g["divisiontag"]),
             "entireClass": g["entireclass"] == "1"}
            for g in (row.attrib for row in xml.findall("./groups/group"))
        ],
        "lessons": [
            {"id": l["id"], "subjectId": l["subjectid"], "teacherIds": l["teacherids"].split(","),
             "classIds": l["classids"].split(","), "periodsPerCard": int(l["periodspercard"]),
             "periodsPerWeek": int(l["periodsperweek"]), "groupIds": l["groupids"].split(","),
             "_lessonRoomIds": l["classroomids"].split(",")}
            for l in (row.attrib for row in xml.findall("./lessons/lesson"))
            if set(l["classids"].split(",")) & set(classes)
        ],
        "cards": [],
        "relations": [{"typ": "n_18", "classids": [cid], "lessonids": ids} for cid, ids in relations.items()],
    }


def solve(school):
    out = build_and_solve(school, time_limit_sec=5, num_workers=2, soft=False)
    assert out["stats"]["cpStatus"] in ("OPTIMAL", "FEASIBLE"), out["stats"]
    return out["assignment"]


def check_full(school):
    assignment = solve(school)
    slots = {}
    occupied = set()
    for lesson in school["lessons"]:
        cards = [card for card in assignment if card["lessonId"] == lesson["id"]]
        assert len(cards) == lesson["periodsPerWeek"], (lesson, cards)
        slots[lesson["id"]] = {(c["day"], c["period"]) for c in cards}
        for card in cards:
            for kind, ids in (("teacher", lesson["teacherIds"]), ("group", lesson["groupIds"]),
                              ("room", [card["classroomId"]] if card["classroomId"] else [])):
                for entity_id in ids:
                    key = (kind, entity_id, card["day"], card["period"])
                    assert key not in occupied, key
                    occupied.add(key)
    for rel in school["relations"]:
        members = rel["lessonids"]
        assert all(slots[id] == slots[members[0]] for id in members[1:]), (rel, slots)
    return slots


def main():
    school = fixture(["ixa", "ixb", "ixc"], {
        "ixa": ["ixa-hin", "ixa-urd", "ix-san"], "ixb": ["ixb-hin", "ix-san"], "ixc": ["ixc-hin", "ix-san"],
    })
    check_full(school)
    print("PASS F-B: IX A triple and shared IX Sanskrit")

    school = fixture(["x"], {"x": ["x-hin", "x-urd"]})
    slots = check_full(school)["x-hin"]
    for day in range(6):
        periods = sorted(period for d, period in slots if d == day)
        assert len(periods) % 2 == 0
        for start, end in zip(periods[::2], periods[1::2]):
            assert end == start + 1 and end not in (5, 7), (start, end)
    print("PASS F-C: X A doubles align and avoid breaks")

    collisions = [
        (["vi-san"], ["vi-san"]), (["vi-san", "vi-urd"], ["vi-san"]),
        ([], ["vi-san"]), (["vi-san"], ["vi-extra"]), (["vi-san", "vi-extra"], ["vi-urd"]),
    ]
    for left, right in collisions:
        school = fixture(["vi"], {})
        school["daysPerWeek"] = 1
        school["bell"]["periods"] = [{"index": 1}]
        school["groups"].append({"id": "vi-extra", "classId": "vi", "divisionTag": 4})
        for lesson, groups in zip(school["lessons"], [left, right]):
            lesson.update(groupIds=groups, periodsPerWeek=1)
        assert len(solve(school)) == 1, (left, right)
    print("PASS F-D: all five conflicting group combinations are refused")

    school = fixture(["vi"], {"vi": ["vi-san", "vi-urd"]})
    school["lessons"][0]["periodsPerWeek"] = school["lessons"][1]["periodsPerWeek"] = 1
    school["lessons"][0].update(fixedDay=3, fixedPeriod=5)
    assert check_full(school)["vi-urd"] == {(3, 5)}
    print("PASS F-E: an explicit relation without cards fixes both languages to the same slot")

    # No available Urdu starts, while Sanskrit keeps all of its occurrences.
    school["lessons"][0]["periodsPerWeek"] = school["lessons"][1]["periodsPerWeek"] = 3
    school["lessons"][0].pop("fixedDay")
    school["lessons"][0].pop("fixedPeriod")
    next(t for t in school["teachers"] if t["id"] == "tu")["timeOff"] = [[2] * 8 for _ in range(6)]
    assert [card["lessonId"] for card in solve(school)] == ["vi-san"] * 3
    print("PASS F-G: an unavailable member does not block its partner")


if __name__ == "__main__":
    main()
