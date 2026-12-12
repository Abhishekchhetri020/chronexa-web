"""Cross-solver parity (Python side): solve tests/fixtures/parity-school.json
with the Cloud CP-SAT solver and verify the Strict relations directly from
the assignment. Gates: >=95% of periods placed, zero Strict violations.
Normal-importance violation counts are reported (not gated).
Run: python backend/test_parity.py
"""
import json
from collections import Counter, defaultdict
from pathlib import Path

from solver_cpsat import build_and_solve

FIXTURE = Path(__file__).resolve().parents[1] / "tests/fixtures/parity-school.json"


def main():
    school = json.loads(FIXTURE.read_text())
    lesson_subj = {L["id"]: L["subjectId"] for L in school["lessons"]}
    lesson_classes = {L["id"]: L["classIds"] for L in school["lessons"]}
    lesson_teacher = {L["id"]: L["teacherIds"][0] for L in school["lessons"]}
    total_periods = sum(int(L["periodsPerWeek"]) for L in school["lessons"])

    out = build_and_solve(school, time_limit_sec=60, num_workers=2, soft=True)
    assignment = out["assignment"]
    placed_ratio = len(assignment) / total_periods
    print(f"[parity] PYTHON-CLOUD: placed_periods={len(assignment)}/{total_periods} "
          f"({placed_ratio:.1%}) stats={out['stats']}")
    assert out["stats"]["cpStatus"] in ("OPTIMAL", "FEASIBLE"), out["stats"]
    assert placed_ratio >= 0.95, placed_ratio

    def rows(lid=None, subj=None, cid=None):
        return [c for c in assignment
                if (lid is None or c["lessonId"] == lid)
                and (subj is None or lesson_subj[c["lessonId"]] == subj)
                and (cid is None or cid in lesson_classes[c["lessonId"]])]

    strict_failures = []

    def check(name, ok, detail=""):
        print(f"[parity]   {name} (strict): {'OK' if ok else 'FAIL ' + detail}")
        if not ok:
            strict_failures.append(name)

    # a_10: mat periods per class-day <= 3
    c = Counter((cid, r["day"]) for r in rows(subj="mat") for cid in lesson_classes[r["lessonId"]])
    check("a_10", all(v <= 3 for v in c.values()), str([k for k, v in c.items() if v > 3][:3]))
    # a_7: mat per class-period distinct days <= 4
    per = defaultdict(set)
    for r in rows(subj="mat"):
        for cid in lesson_classes[r["lessonId"]]:
            per[(cid, r["period"])].add(r["day"])
    check("a_7", all(len(v) <= 4 for v in per.values()))
    # a_22 (p1=0): no eng period immediately after a mat period, same class-day (c01-c03)
    bad22 = 0
    for cid in ("c01", "c02", "c03"):
        mat_p = {(r["day"], r["period"]) for r in rows(subj="mat", cid=cid)}
        for r in rows(subj="eng", cid=cid):
            if (r["day"], r["period"] - 1) in mat_p:
                bad22 += 1
    check("a_22", bad22 == 0, f"bad={bad22}")
    # a_32: no mat starts at period 8 (singles/doubles starts = min period that day)
    starts = defaultdict(list)
    for r in rows(subj="mat"):
        starts[(r["lessonId"], r["day"])].append(r["period"])
    check("a_32", all(min(v) != 8 for v in starts.values()))
    # a_84: teacher runs <= 3 consecutive periods per day (mat teachers)
    bad84 = 0
    tday = defaultdict(set)
    for r in rows(subj="mat"):
        tday[(lesson_teacher[r["lessonId"]], r["day"])].add(r["period"])
    for ps in tday.values():
        for p in ps:
            if p + 1 in ps and p + 2 in ps and p + 3 in ps:
                bad84 += 1
    check("a_84", bad84 == 0, f"bad={bad84}")
    # a_71: sci periods in emergency room r12 per class <= 1
    c71 = Counter(cid for r in rows(subj="sci") if r["classroomId"] == "r12"
                  for cid in lesson_classes[r["lessonId"]])
    check("a_71", all(v <= 1 for v in c71.values()), str(c71))
    # a_24 (applyto classes): distinct rooms per class-day <= 2
    per_day = defaultdict(set)
    for r in assignment:
        for cid in lesson_classes[r["lessonId"]]:
            if r["classroomId"]:
                per_day[(cid, r["day"])].add(r["classroomId"])
    check("a_24", all(len(v) <= 2 for v in per_day.values()),
          str([(k, v) for k, v in per_day.items() if len(v) > 2][:2]))
    # a_63: week-end mat counts c01 vs c02 differ by <= 1
    n1 = len(rows(subj="mat", cid="c01"))
    n2 = len(rows(subj="mat", cid="c02"))
    check("a_63", abs(n1 - n2) <= 1, f"c01={n1} c02={n2}")
    # n_0: mat/eng adjacency same day in c04/c05
    badn0 = 0
    for cid in ("c04", "c05"):
        mp = {(r["day"], r["period"]) for r in rows(subj="mat", cid=cid)}
        ep = {(r["day"], r["period"]) for r in rows(subj="eng", cid=cid)}
        badn0 += sum(1 for (d, p) in mp if (d, p + 1) in ep or (d, p - 1) in ep)
    check("n_0", badn0 == 0, f"bad={badn0}")
    # a_1 (p1=1): days with both mat and art in c06 <= 1
    mat_days = {r["day"] for r in rows(subj="mat", cid="c06")}
    art_days = {r["day"] for r in rows(subj="art", cid="c06")}
    check("a_1", len(mat_days & art_days) <= 1, f"both={mat_days & art_days}")

    # Normal-importance report (not gated)
    def cnt(name, n):
        print(f"[parity]   {name} (normal): {n}")

    cnt("a_13", sum(1 for cid in [c["id"] for c in school["classes"]]
                    if len(rows(subj="mat", cid=cid)) > 4))
    slot_counts = Counter((r["day"], r["period"]) for r in assignment)
    cnt("a_36_shortfall", max(0, 2 - (max(slot_counts.values()) if slot_counts else 0)))
    cnt("a_72_classes_short", sum(
        1 for cid in [c["id"] for c in school["classes"]]
        if sum(1 for r in rows(subj="sci", cid=cid) if r["classroomId"] == "r11") < 2))
    gaps_bad = 0
    for cid in [c["id"] for c in school["classes"]]:
        by_day = defaultdict(set)
        for r in rows(subj="mat", cid=cid):
            by_day[r["day"]].add(r["period"])
        total = sum((max(ps) - min(ps) + 1 - len(ps)) if len(ps) >= 2 else 0
                    for ps in by_day.values())
        if total > 6:
            gaps_bad += 1
    cnt("a_5_classes_over", gaps_bad)

    assert not strict_failures, f"strict failures: {strict_failures}"
    print("PASS parity (python): placed>=95%, strict=0")


if __name__ == "__main__":
    main()
