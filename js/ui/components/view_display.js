// Applied view preferences are transient. Only named views travel with a school.
const active = new WeakMap();
export const displayFor = school => active.get(school);
export function setDisplay(school, display) {
  if (!school) return;
  if (display) active.set(school, display);
  else active.delete(school);
}
const axes = {class:"classes",teacher:"teachers",room:"classrooms",subject:"subjects"};

export function resolveDisplayRowIds(school, display, perspective) {
  if (!school || !display) return null;
  const plural = axes[perspective];
  const entities = (plural && Array.isArray(school[plural])) ? school[plural] : [];
  const rawIds = display.rows?.[perspective];
  const rawNames = display.rowNames?.[perspective];
  const hasIds = Array.isArray(rawIds) && rawIds.length > 0;
  const hasNames = Array.isArray(rawNames) && rawNames.length > 0;
  if (!hasIds && !hasNames) return null;

  const entityIdSet = new Set(entities.map(e => String(e.id)));
  const matched = [];
  const seen = new Set();
  if (hasIds) {
    for (const id of rawIds) {
      if (entityIdSet.has(String(id)) && !seen.has(String(id))) {
        seen.add(String(id));
        matched.push(id);
      }
    }
  }
  // Cross-file / cross-device fallback: when IDs were regenerated in another
  // timetable file, match saved entity names case-insensitively.
  if (!matched.length && hasNames) {
    const wanted = new Set(rawNames.map(n => String(n || "").trim().toLowerCase()).filter(Boolean));
    for (const e of entities) {
      const nm = String(e.name || "").trim().toLowerCase();
      const ab = String(e.abbr || "").trim().toLowerCase();
      if ((nm && wanted.has(nm)) || (ab && wanted.has(ab))) {
        if (!seen.has(String(e.id))) {
          seen.add(String(e.id));
          matched.push(e.id);
        }
      }
    }
  }
  return matched.length ? matched : null;
}

export function cardDisplay(school, lesson, card, display) {
  const entities = {
    subject:[lesson.subjectId], class:lesson.classIds || [], teacher:lesson.teacherIds || [],
    room:[card?.classroomId || lesson.preferredRoomId], group:lesson.groupIds || [lesson.groupId],
  };
  function records(axis) {
    return (entities[axis] || []).filter(Boolean).map(id =>
      school._idx?.[(axis==="room"?"classroom":axis)+"ById"]?.[id] ||
      (school[axes[axis] || "groups"] || []).find(x=>x.id===id)).filter(Boolean);
  }
  function field(key) {
    if (key==="building") return records("room").map(r=>school.buildings?.find(b=>b.id===r.buildingId)?.name || r.building).filter(Boolean).join(", ");
    if (key==="periods") return lesson.periodsPerWeek ? lesson.periodsPerWeek+" / wk" : "";
    if (key==="section") {
      const sec = lesson.seminarSection ?? lesson.sectionNumber ?? lesson.section;
      return sec != null && sec !== "" ? "Sec " + sec : "";
    }
    if (key==="students") {
      const grpCount = records("group").reduce((sum, g) => sum + (Number(g.studentCount || g.count) || 0), 0);
      const n = Array.isArray(lesson.studentIds) && lesson.studentIds.length
        ? lesson.studentIds.length
        : (Number(lesson.studentCount || lesson.studentsCount) || grpCount || Number(lesson.capacity) || 0);
      return n > 0 ? n + " students" : "";
    }
    return records(key).map(x=>x.abbr || x.name).filter(Boolean).join(", ");
  }
  const fields = Array.isArray(display.fields) ? display.fields.slice(0,3) : [];
  const colors = Array.isArray(display.colors) ? display.colors.slice(0,2) : [];
  const palette = colors.map(k=>records(k)[0]?.color).filter(c=>/^#[a-f0-9]{6}$/i.test(c));
  const background = palette.length ? 'linear-gradient(120deg,'+palette[0]+'99 65%,'+palette.at(-1)+'99 65%),white' : "";
  return {lines:fields.map(field).filter(Boolean),background};
}

export function displayEditor(school, initial) {
  const details=document.createElement("details");
  details.className="cx-view-display";
  details.innerHTML=`<summary>Choose rows, card text and colors</summary>
    <p>Applies to timetable rows and placed cards only. Empty lists show all rows. Saving keeps these choices with this school. Apply a view to see it.</p>
    <div class="cx-view-fields"></div><output></output>
    <div class="flex gap-2"><select aria-label="Row type"></select><input type="search" aria-label="Find rows" placeholder="Find rows"></div>
    <div class="flex gap-2 items-center"><button type="button">Select matches</button><button type="button">Clear this list</button><span aria-live="polite"></span></div>
    <div class="cx-view-rows"></div>`;
  const axis=details.querySelector("select"), search=details.querySelector("input");
  const list=details.querySelector(".cx-view-rows"), count=details.querySelector("span");
  const selected={};
  for (const [key,plural] of Object.entries(axes)) {
    axis.add(new Option(plural[0].toUpperCase()+plural.slice(1),key));
    const resolved = resolveDisplayRowIds(school, initial, key) || [];
    selected[key]=new Set(resolved);
  }
  const choices={subject:"Subject",teacher:"Teacher",class:"Class",room:"Classroom",group:"Group"};
  function controls(group,n,label,options) {
    return Array.from({length:n},(_,i)=>{
      const wrap=document.createElement("label"), sel=document.createElement("select");
      wrap.textContent=label+" "+(i+1);
      sel.add(new Option(i?"None":"Automatic",""));
      for(const [k,name] of Object.entries(options)) sel.add(new Option(name,k));
      sel.value=initial?.[group]?.[i] || "";
      wrap.append(sel);
      details.querySelector(".cx-view-fields").append(wrap);
      sel.onchange=preview;
      return sel;
    });
  }
  const fields=controls("fields",3,"Text",{...choices,building:"Building",section:"Section number",students:"Student count",periods:"Weekly periods"});
  const colors=controls("colors",2,"Color",choices);
  function read(){
    const rows=Object.fromEntries(Object.entries(selected).filter(([,set])=>set.size).map(([key,set])=>[key,[...set]]));
    const rowNames={};
    for (const [key, ids] of Object.entries(rows)) {
      const plural = axes[key];
      const listForAxis = school[plural] || [];
      const names = ids.map(id => listForAxis.find(x => x.id === id)?.name).filter(Boolean);
      if (names.length) rowNames[key] = names;
    }
    if(!Object.keys(rows).length && ![...fields,...colors].some(s=>s.value)) return undefined;
    return {rows, rowNames, fields:fields.map(s=>s.value), colors:colors.map(s=>s.value)};
  }
  function preview(){
    const out=details.querySelector("output");
    const card=school.cards?.[0], lesson=school.lessons?.find(l=>l.id===card?.lessonId) || school.lessons?.[0];
    if(!lesson){out.textContent="Add a lesson to preview cards";return;}
    const {lines,background}=cardDisplay(school,lesson,card,read()||{});
    out.style.background=background || "#e1edf2";
    out.textContent=lines.join(" · ") || "Automatic card text";
  }
  let matches=[];
  function render(){
    const set=selected[axis.value];
    matches=(school[axes[axis.value]]||[]).filter(x=>(x.name+" "+(x.abbr||"")).toLowerCase().includes(search.value.trim().toLowerCase()));
    function update(){count.textContent=(set.size?set.size+" selected":"All rows")+" · "+matches.length+" matches";}
    list.replaceChildren(...matches.map(x=>{
      const label=document.createElement("label"), box=document.createElement("input");
      box.type="checkbox";box.checked=set.has(x.id);
      box.onchange=()=>{if(box.checked)set.add(x.id);else set.delete(x.id);update();};
      label.append(box, " "+x.name);
      return label;
    }));
    update();
  }
  axis.onchange=()=>{search.value="";render();};
  search.oninput=render;
  const [all,clear]=details.querySelectorAll("button");
  all.onclick=()=>{matches.forEach(x=>selected[axis.value].add(x.id));render();};
  clear.onclick=()=>{selected[axis.value].clear();render();};
  render();preview();
  return {details,read};
}
