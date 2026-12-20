import { cardPeriodReader } from "../../solver/card_patterns.js";

let selectedId;
let relatedMode = "weekly"; // "weekly" | "aligned-day" | "aligned-week"
const DAYS = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const dock = () => document.getElementById("related-timetables");
const roomOf = (card, lesson) => card.classroomId || lesson.preferredRoomId;
const classesOf = l => l.classIds?.length ? l.classIds : [l.classId];

function cellDetail(school, card, subject) {
  const lesson = school._idx.lessonById[card.lessonId];
  return [
    subject?.name,
    ...classesOf(lesson).map(id => school._idx.classById[id]?.name),
    ...(lesson.teacherIds || []).map(id => school._idx.teacherById[id]?.name),
    school._idx.classroomById[roomOf(card, lesson)]?.name,
  ].filter(Boolean).join(" · ");
}

function wireGridKeys(table) {
  table.addEventListener("keydown", e => {
    const cell = e.target.closest?.("td");
    if (!cell || !table.contains(cell)) return;
    const row = cell.parentElement;
    const rows = [...table.tBodies[0].rows];
    const r = rows.indexOf(row);
    const c = cell.cellIndex;
    let next = null;
    if (e.key === "ArrowRight") next = row.cells[c + 1];
    else if (e.key === "ArrowLeft") next = c > 1 ? row.cells[c - 1] : null;
    else if (e.key === "ArrowDown") next = rows[r + 1]?.cells[c];
    else if (e.key === "ArrowUp") next = rows[r - 1]?.cells[c];
    if (next && next.tagName === "TD") {
      e.preventDefault();
      if (next.tabIndex < 0) next.tabIndex = 0;
      next.focus();
    }
  });
}

function buildSlotMap(school, matches) {
  const slots = new Map();
  const periodsOf = cardPeriodReader(school.cards);
  for (const card of school.cards) {
    const lesson = school._idx.lessonById[card.lessonId];
    if (!lesson || !matches(card, lesson)) continue;
    const subject = school._idx.subjectById[lesson.subjectId];
    for (const period of periodsOf(lesson, card)) {
      const key = card.day + "/" + period;
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key).push({ card, subject });
    }
  }
  return slots;
}

function miniGrid(title, school, selected, matches) {
  const slots = buildSlotMap(school, matches);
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
  DAYS.slice(0, school.daysPerWeek || 6).forEach((day, d) => {
    const row = body.insertRow();
    const th = document.createElement("th");
    th.textContent = day;
    row.append(th);
    for (const period of periods) {
      const cell = row.insertCell();
      const contents = slots.get(d + "/" + period.index) || [];
      cell.textContent = contents.map(({ subject }) => subject?.abbr || subject?.name || "?").join("/");
      cell.title = contents.map(({ card, subject }) => cellDetail(school, card, subject)).join(" / ");
      if (contents.length) {
        cell.tabIndex = 0;
        cell.setAttribute("aria-label", day + " " + period.label + " · " + cell.title);
        const detail = () => { table.caption.textContent = title + " — " + cell.title; };
        const reset = () => { table.caption.textContent = title; };
        cell.onfocus = cell.onmouseenter = detail;
        cell.onblur = cell.onmouseleave = reset;
      }
      if (contents.some(item => item.card === selected)) cell.setAttribute("aria-current", "true");
    }
  });
  wireGridKeys(table);
  return table;
}

export function alignedTable(school, selected, rowsSpec, { allDays = false } = {}) {
  const periods = window.Editor.displayPeriods(school);
  const dayIndices = allDays
    ? Array.from({ length: school.daysPerWeek || 6 }, (_, i) => i)
    : [selected?.day ?? 0];
  const table = document.createElement("table");
  table.className = "cx-related-aligned";
  const baseCaption = allDays
    ? "Time-aligned related schedules (full week)"
    : `Time-aligned related schedules · ${DAYS[dayIndices[0]] || ("Day " + (dayIndices[0] + 1))}`;
  table.createCaption().textContent = baseCaption;
  const header = table.createTHead().insertRow();
  const corner = document.createElement("th");
  corner.textContent = "Related";
  header.append(corner);
  const columns = [];
  for (const d of dayIndices) {
    for (const period of periods) {
      columns.push({ d, period });
      const th = document.createElement("th");
      th.textContent = allDays ? `${DAYS[d] || ("D" + (d + 1))} ${period.label}` : period.label;
      if (selected && selected.day === d && Number(selected.period) === Number(period.index)) {
        th.setAttribute("aria-current", "true");
      }
      header.append(th);
    }
  }
  const body = table.createTBody();
  for (const spec of rowsSpec) {
    const slots = buildSlotMap(school, spec.matches);
    const row = body.insertRow();
    const th = document.createElement("th");
    th.textContent = spec.title;
    row.append(th);
    for (const { d, period } of columns) {
      const cell = row.insertCell();
      const contents = slots.get(d + "/" + period.index) || [];
      cell.textContent = contents.map(({ subject }) => subject?.abbr || subject?.name || "?").join("/");
      cell.title = contents.length
        ? contents.map(({ card, subject }) => cellDetail(school, card, subject)).join(" / ")
        : "Free";
      cell.tabIndex = 0;
      const dayLbl = DAYS[d] || ("D" + (d + 1));
      cell.setAttribute("aria-label", `${spec.title} · ${dayLbl} ${period.label} · ${cell.title}`);
      const detail = () => { table.caption.textContent = `${spec.title} · ${dayLbl} ${period.label} — ${cell.title}`; };
      const reset = () => { table.caption.textContent = baseCaption; };
      cell.onfocus = cell.onmouseenter = detail;
      cell.onblur = cell.onmouseleave = reset;
      if (contents.some(item => item.card === selected)) cell.setAttribute("aria-current", "true");
    }
  }
  wireGridKeys(table);
  return table;
}

function refresh() {
  const panel = dock();
  if (!panel || panel.hidden) return;
  const school = window.APP.school;
  const card = school?.cards.find(c => window.CardSelection.cardKey(c) === selectedId);
  const lesson = card && school._idx.lessonById[card.lessonId];
  panel.replaceChildren();
  const bar = document.createElement("div");
  bar.className = "cx-tile-actions";
  bar.style.cssText = "display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap";
  const modeSel = document.createElement("select");
  modeSel.setAttribute("aria-label", "Related view layout");
  for (const [val, txt] of [["weekly", "Weekly grids"], ["aligned-day", "Aligned day"], ["aligned-week", "Aligned week"]]) {
    modeSel.append(new Option(txt, val, false, relatedMode === val));
  }
  modeSel.onchange = () => { relatedMode = modeSel.value; refresh(); };
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close related timetables");
  close.onclick = toggleRelated;
  bar.append(modeSel, close);
  panel.append(bar);
  if (!lesson) {
    panel.append("Select a card to see related timetables.");
    return;
  }
  const rowsSpec = [];
  for (const id of lesson.teacherIds || []) {
    const entity = school._idx.teacherById[id];
    if (entity) rowsSpec.push({ title: "Teacher · " + entity.name, matches: (_, l) => l.teacherIds?.includes(id) });
  }
  for (const id of classesOf(lesson)) {
    const entity = school._idx.classById[id];
    if (entity) rowsSpec.push({ title: "Class · " + entity.name, matches: (_, l) => classesOf(l).includes(id) });
  }
  const room = roomOf(card, lesson);
  if (school._idx.classroomById[room]) {
    rowsSpec.push({ title: "Room · " + school._idx.classroomById[room].name, matches: (c, l) => roomOf(c, l) === room });
  }
  if (relatedMode === "weekly") {
    for (const spec of rowsSpec) panel.append(miniGrid(spec.title, school, card, spec.matches));
  } else {
    const wrap = document.createElement("div");
    wrap.style.overflowX = "auto";
    wrap.append(alignedTable(school, card, rowsSpec, { allDays: relatedMode === "aligned-week" }));
    panel.append(wrap);
  }
}

const curtainSize = typeof ResizeObserver !== "undefined"
  ? new ResizeObserver(([entry]) => { if (dock()) dock().style.marginBottom = entry.target.offsetHeight + "px"; })
  : { observe() {}, disconnect() {} };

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

// A read-only comparison uses the same week and occurrence semantics as
// Related timetables. It deliberately has no card pickup or drop handlers.
export function compareTimetables() {
  const school=window.APP.school;
  const {el,openSheet,closeSheet}=window.EntityDialog;
  const sources=[
    ["Class",school.classes, (id,c,l)=>classesOf(l).includes(id)],
    ["Teacher",school.teachers,(id,c,l)=>l.teacherIds?.includes(id)],
    ["Room",school.classrooms,(id,c,l)=>roomOf(c,l)===id]
  ];
  const entries=sources.flatMap(([kind,entities,match])=>
    [...entities].sort((a,b)=>String(a.name).localeCompare(b.name,undefined,{numeric:true})).map(e=>({
      label:kind+" · "+e.name, key:kind+":"+e.id, kind, matches:(c,l)=>match(e.id,c,l)
    })));
  const chosen=[];
  const button=(label,onclick)=>el("button",{type:"button",class:"chrx-btn",onclick},label);
  const search=el("input",{type:"search","aria-label":"Search schedules",placeholder:"Find a class, teacher or room",oninput:refreshPicker});
  const picker=el("select",{"aria-label":"Schedule to add"});
  const add=button("Add schedule",()=>{const item=entries.find(e=>e.key===picker.value); if(item){chosen.push(item); render();} search.focus()});
  const columns=el("select",{"aria-label":"Columns",onchange:render},...["Auto","1","2","3","4"].map(n=>el("option",null,n)));
  const rows=el("select",{"aria-label":"Rows",onchange:render},...["1","2","3","4"].map(n=>el("option",null,n)));
  rows.value="2";
  const tiles=el("div",{class:"cx-tiles"});
  const summary=el("p",{role:"status"});
  function refreshPicker(){
    const options=entries.filter(e=>!chosen.includes(e) && e.label.toLowerCase().includes(search.value.toLowerCase().trim()));
    picker.replaceChildren(...options.map(e=>new Option(e.label,e.key)));
    picker.disabled=add.disabled=!options.length;
    summary.textContent=chosen.length+" selected · "+options.length+" available · Inspection only";
  }
  function render(){
    refreshPicker();
    tiles.style.gridTemplateColumns=columns.value==="Auto"
      ?"repeat(auto-fit,minmax(min(100%,420px),1fr))"
      :"repeat("+columns.value+",minmax(min(100%,300px),1fr))";
    tiles.style.gridAutoRows="minmax(205px,"+(64/Number(rows.value))+"vh)";
    tiles.replaceChildren();
    chosen.forEach((entry,i)=>{
      const cycle=delta=>{
        const candidates=entries.filter(e=>e.kind===entry.kind && (e===entry || !chosen.includes(e)));
        chosen[i]=candidates[(candidates.indexOf(entry)+candidates.length+delta)%candidates.length];
        render();
        tiles.children[i].querySelectorAll("button")[delta>0?1:0].focus();
      };
      const remove=button("Remove",()=>{chosen.splice(i,1);render();search.focus()});
      const tile=el("section",{"aria-label":entry.label},
        el("div",{class:"cx-tile-actions"},button("Previous",()=>cycle(-1)),button("Next",()=>cycle(1)),remove),
        miniGrid(entry.label,school,null,entry.matches));
      tiles.append(tile);
    });
  }
  search.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();add.click()}};
  const root=el("div",{class:"cx-comparison"},el("div",{class:"cx-tile-actions"},search,picker,add,
    el("label",null,"Columns ",columns),el("label",null,"Rows ",rows),button("Done",closeSheet)),summary,tiles);
  openSheet(root,{title:"Compare timetables"});
  render();
  search.focus();
}
