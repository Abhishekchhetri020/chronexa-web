import { assignSeminars, sectionCapacity, seminarViolations, studentName } from "../../solver/seminars.js";

export function openSeminars(D) {
  const school = window.APP.school;
  const { el } = D;
  const body = el("form", { style: "width:min(700px,78vw);max-width:100%;font-size:13px" });
  const choices = new Set((school.studentSubjects || []).map(e => e.subjectId));
  const names = rows => new Map((rows || []).map(r => [r.id, r.name || r.abbr || r.id]));
  const subjects = names(school.subjects), teachers = names(school.teachers), classes = names(school.classes);
  const students = new Map(school.students.map(s => [s.id, studentName(s)]));
  const title = l => (subjects.get(l.subjectId) || l.subjectId) + " · " + l.seminarGroup;
  const number = (label, value, min) => el("input", { type: "number", min, value, placeholder: "No limit",
    style: "width:90px;padding:5px", "aria-label": label });
  const gaps = number("Max gaps per day", school.seminarMaxGaps ?? "", 0);
  const results = el("div", { "aria-live": "polite" });
  const setup = el("details", { open: "" }, el("summary", { style: "cursor:pointer;font-weight:600" }, "Section settings"));
  setup.append(el("p", null, "Enter a group name or number for each seminar lesson. Leave ordinary lessons blank. All occurrences of a lesson share one roster."));
  const grid = el("div", { style: "display:grid;grid-template-columns:minmax(120px,1fr) 84px 94px;align-items:center;gap:8px;max-height:34vh;overflow:auto" },
    el("b", null, "Lesson"), el("b", null, "Group"), el("b", null, "Capacity"));
  const rows = [];
  for (const l of school.lessons || []) {
    if (!choices.has(l.subjectId) && !l.seminarGroup) continue;
    const group = el("input", { "aria-label": "Group " + l.id, value: l.seminarGroup || "", maxlength: 30, style: "width:78px;padding:5px" });
    const cap = sectionCapacity(l);
    const capacity = number("Capacity " + l.id, Number.isFinite(cap) ? cap : "", 1);
    const label = [subjects.get(l.subjectId) || l.subjectId, ...(l.classIds || []).map(id => classes.get(id)),
      ...(l.teacherIds || []).map(id => teachers.get(id)), l.id].filter(Boolean).join(" · ");
    grid.append(el("span", { style: "overflow-wrap:anywhere" }, label), group, capacity);
    rows.push({ l, group, capacity });
  }
  setup.append(grid, el("p", null, el("label", null, "Max gaps per day ", gaps)));
  const run = el("button", { class: "chrx-btn chrx-btn--primary", type: "submit" }, "Assign sections");
  body.append(el("p", null, "Run after generation and again after editing choices, cards or seminar relations. Assignment keeps lesson times fixed."),
    setup, run, results);
  if (!choices.size) {
    run.disabled = true;
    results.append(el("p", null, "Add subject choices in Elective enrollment or import a Students CSV."));
  }

  function show(result) {
    const sections = rows.map(r => r.l).filter(l => l.seminarGroup);
    results.replaceChildren();
    const list = (heading, lines) => {
      results.append(el("h4", null, heading), el("ul", { style: "padding-left:18px;line-height:1.6" },
        ...lines.map(line => el("li", null, line))));
    };
    if (result?.limited) results.append(el("p", null, "Search limit reached. Some combinations were not checked."));
    if (result) {
      list("Unassigned choices (" + result.unassigned.length + ")", result.unassigned.map(u =>
        [students.get(u.studentId), subjects.get(u.subjectId) || u.subjectId, u.reason].join(" · ")));
    }
    const errors = seminarViolations(school, { reviewBalance: true }).filter(v => !result || v.typ !== "missing");
    if (errors.length) list("Verification", errors.map(v => v.message));
    list("By section", sections.map(l => {
      const ids = l.seminarStudentIds || [];
      return title(l) + " (" + ids.length + "/" + (Number.isFinite(sectionCapacity(l)) ? sectionCapacity(l) : "∞") +
        ") — " + (ids.map(id => students.get(id) || id).join(", ") || "Empty");
    }));
    const enrolled = new Set((school.studentSubjects || []).map(e => e.studentId));
    list("By student", [...students].filter(([id]) => enrolled.has(id)).map(([id, name]) =>
      name + " — " + (sections.filter(l => l.seminarStudentIds?.includes(id)).map(title).join(", ") || "Unassigned")));
  }
  if (choices.size && rows.some(r => r.l.seminarStudentIds)) show();
  body.onsubmit = event => {
    event.preventDefault();
    const result = window.APP.mutate("Assign seminar sections", s => {
      s.seminarMaxGaps = gaps.value === "" ? null : Number(gaps.value);
      for (const { l, group, capacity } of rows) {
        l.seminarGroup = group.value.trim() || undefined;
        if (l.seminarGroup) {
          l.maxstudents = capacity.value ? Number(capacity.value) : undefined;
          l._capacityRaw = capacity.value || "*";
        }
        delete l.seminarStudentIds;
      }
      const allocation = assignSeminars(s);
      for (const l of s.lessons) if (l.seminarGroup) l.seminarStudentIds = allocation.rosters.get(l.id);
      return allocation;
    });
    setup.open = false;
    show(result);
  };
  D.openSheet(body, { title: "Seminar sections" });
}
