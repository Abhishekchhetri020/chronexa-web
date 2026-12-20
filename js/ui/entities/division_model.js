// Imported files store memberships in school.groups. Preserve the solver IDs
// and use embedded names for divisions that have no flat division record.
export function classDivisions(school, cls) {
  const divisions = structuredClone(cls.divisions || []);
  for (const group of school.groups || []) {
    if ((group.classId || group.classid) !== cls.id) continue;
    const tag = group.divisionTag ?? 0;
    const full = group.entireClass || group.entireclass;
    const flat = school.divisions?.find(d => (d.classId || d.classid) === cls.id && d.groupids?.includes(group.id));
    let division = divisions.find(d => d.groups?.some(g=>g.id===group.id)) ||
      divisions.find(d => full ? d.id === "d_full" : d.id !== "d_full" && String(d.divisionTag) === String(tag));
    if (!division) {
      division = {id:full ? "d_full" : flat?.id || cls.id+"-division-"+tag,
        name:full ? "Entire class" : flat?.name || "Division "+tag, divisionTag:tag,groups:[]};
      divisions.push(division);
    }
    division.divisionTag = tag;
    if (flat?.name) division.name = flat.name;
    let member = division.groups.find(g=>g.id===group.id);
    if (!member) {
      member = {id:group.id};
      division.groups.push(member);
    }
    member.name = group.name;
    member.studentsCount = group.studentCount ?? member.studentsCount ?? null;
  }
  return divisions;
}

export function saveDivisions(school,cls,draft) {
  const groups = school.groups ||= [];
  const current = groups.filter(g=>(g.classId || g.classid) === cls.id);
  let tag = Math.max(0,...current.map(g=>Number(g.divisionTag)||0),...draft.map(d=>Number(d.divisionTag)||0));
  for (const d of draft) {
    if (d.id === "d_full") continue;
    d.divisionTag ??= ++tag;
    for (const g of d.groups) {
      let record = current.find(x=>x.id===g.id);
      if (!record) {
        record = {id:g.id,classId:cls.id,divisionTag:d.divisionTag,entireClass:false};
        groups.push(record);
      }
      record.name = g.name;
      record.studentCount = g.studentsCount ?? undefined;
    }
    const flat = school.divisions?.find(x=>(x.classId || x.classid)===cls.id && x.groupids?.some(id=>d.groups.some(g=>g.id===id)));
    if (flat) {
      flat.name = d.name;
      flat.groupids = [...new Set([...flat.groupids,...d.groups.map(g=>g.id)])];
    }
  }
  // Groups taken out of the draft. Flat records would bring them back.
  const kept = new Set(draft.flatMap(d=>d.groups.map(g=>g.id)));
  const gone = new Set(current.filter(g=>!g.entireClass && !g.entireclass && !kept.has(g.id)).map(g=>g.id));
  if (gone.size) {
    school.groups = groups.filter(g=>!gone.has(g.id));
    for (const d of school.divisions || []) if ((d.classId || d.classid)===cls.id && d.groupids) d.groupids = d.groupids.filter(id=>!gone.has(id));
    if (school.divisions) school.divisions = school.divisions.filter(d=>(d.classId || d.classid)!==cls.id || !d.groupids || d.groupids.length);
  }
  cls.divisions = draft;
}
