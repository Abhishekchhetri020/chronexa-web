import { cardPeriodReader } from "../../solver/card_patterns.js";

let selectedId;
const dock = () => document.getElementById("related-timetables");
const roomOf = (card, lesson) => card.classroomId || lesson.preferredRoomId;
const classesOf = l => l.classIds?.length ? l.classIds : [l.classId];

function miniGrid(title, school, selected, matches) {
  const slots = new Map();
  const periodsOf = cardPeriodReader(school.cards);
  for (const card of school.cards) {
    const lesson = school._idx.lessonById[card.lessonId];
    if (!lesson || !matches(card, lesson)) continue;
    const subject = school._idx.subjectById[lesson.subjectId];
    for (const period of periodsOf(lesson,card)) {
      const key = card.day + "/" + period;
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
      cell.title = contents.map(({ card, subject }) => {
        const lesson = school._idx.lessonById[card.lessonId];
        return [subject?.name,...classesOf(lesson).map(id=>school._idx.classById[id]?.name),
          ...(lesson.teacherIds || []).map(id=>school._idx.teacherById[id]?.name),
          school._idx.classroomById[roomOf(card,lesson)]?.name].filter(Boolean).join(" · ");
      }).join(" / ");
      if (contents.length) {
        cell.tabIndex = 0;
        cell.setAttribute("aria-label",day+" "+period.label+" · "+cell.title);
        const detail = () => { table.caption.textContent = title+" — "+cell.title; };
        const reset = () => { table.caption.textContent = title; };
        cell.onfocus = cell.onmouseenter = detail;
        cell.onblur = cell.onmouseleave = reset;
      }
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
  const add=button("Add schedule",()=>{chosen.push(entries.find(e=>e.key===picker.value)); render();search.focus()});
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
    tiles.style.gridTemplateColumns=columns.value==="Auto"?"repeat(auto-fit,minmax(min(100%,420px),1fr))":"repeat("+columns.value+",minmax(340px,1fr))";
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
