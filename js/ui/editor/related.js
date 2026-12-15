import { occurrenceSpan } from "../../solver/card_patterns.js";

let selectedId;
const dock = () => document.getElementById("related-timetables");
const roomOf = (card, lesson) => card.classroomId || lesson.preferredRoomId;
const classesOf = l => l.classIds?.length ? l.classIds : [l.classId];

function miniGrid(title, school, selected, matches) {
  const slots = new Map();
  for (const card of school.cards) {
    const lesson = school._idx.lessonById[card.lessonId];
    if (!lesson || !matches(card, lesson)) continue;
    const subject = school._idx.subjectById[lesson.subjectId];
    for (let i = 0; i < occurrenceSpan(lesson, card); i++) {
      const key = card.day + "/" + (card.period + i);
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key).push({ card, subject });
    }
  }
  const table = document.createElement("table");
  table.createCaption().textContent = title;
  const periods = window.Editor.displayPeriods(school);
  const header = table.createTHead().insertRow();
  for (const label of ["", ...periods.map(p => p.label)]) {
    const th = document.createElement("th");
    th.textContent = label;
    header.append(th);
  }
  const body = table.createTBody();
  ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].slice(0, school.daysPerWeek || 6).forEach((day, d) => {
    const row = body.insertRow();
    const th = document.createElement("th");
    th.textContent = day;
    row.append(th);
    for (const period of periods) {
      const cell = row.insertCell();
      const contents = slots.get(d + "/" + period.index) || [];
      cell.textContent = contents.map(({ subject }) => subject?.abbr || subject?.name || "?").join("/");
      cell.title = contents.map(({ subject }) => subject?.name).join(", ");
      if (contents.some(item => item.card === selected)) cell.setAttribute("aria-current", "true");
    }
  });
  return table;
}

function refresh() {
  const panel = dock();
  if (!panel || panel.hidden) return;
  const school = window.APP.school;
  const card = school?.cards.find(c => window.CardSelection.cardKey(c) === selectedId);
  const lesson = card && school._idx.lessonById[card.lessonId];
  panel.replaceChildren();
  const close = document.createElement("button");
  close.textContent = "×";
  close.setAttribute("aria-label", "Close related timetables");
  close.onclick = toggleRelated;
  panel.append(close);
  if (!lesson) {
    panel.append("Select a card to see related timetables.");
    return;
  }
  const add = (kind, entity, matches) => {
    if (entity) panel.append(miniGrid(kind + " · " + entity.name, school, card, matches));
  };
  for (const id of lesson.teacherIds || []) {
    add("Teacher", school._idx.teacherById[id], (_, l) => l.teacherIds?.includes(id));
  }
  for (const id of classesOf(lesson)) {
    add("Class", school._idx.classById[id], (_, l) => classesOf(l).includes(id));
  }
  const room = roomOf(card, lesson);
  add("Room", school._idx.classroomById[room], (c, l) => roomOf(c,l) === room);
}

const curtainSize = new ResizeObserver(([entry]) => {
  if (dock()) dock().style.marginBottom = entry.target.offsetHeight + "px";
});

export function toggleRelated() {
  const panel = dock();
  panel.hidden = !panel.hidden;
  curtainSize.disconnect();
  const curtain = document.getElementById("chrx-curtain");
  if (!panel.hidden && curtain) curtainSize.observe(curtain);
  refresh();
}

document.addEventListener("editor:selection", e => {
  selectedId = e.detail.cardId;
  refresh();
});
document.addEventListener("pointerdown", e => {
  const card = e.target.closest?.("#editor-root .chrx-vkarta");
  if (card) {
    selectedId = card.dataset.cardId;
    refresh();
  }
}, true);
document.addEventListener("app:school-changed", refresh);
