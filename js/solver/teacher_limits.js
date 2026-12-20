// Shared by draft search, refinement via the draft model, and Verification.
// Keep zero as a valid gap target and legacy '*' and 'i' as inherited.
export function teacherLimits(teacher, school) {
  const constraints=teacher.constraints || {};
  const defaults=school.globals?.constraints || {};
  function resolve(field, key, globalKey) {
    const value=field ?? (constraints[key]==="" ? null : constraints[key]);
    for(const item of [value,defaults[globalKey]]) {
      if(item!=null && item!=="*" && item!=="i") return item|0;
    }
    return -1;
  }
  return {
    daily:resolve(teacher.maxGapsPerDay,"teachers_maxgapsday","teacherMaxGapsPerDay"),
    weekly:resolve(null,"teachers_maxgapsweek","teacherMaxGapsPerWeek"),
    consecutive:resolve(teacher.maxConsecutivePeriods,"teachers_maxconsecutiveperiods","teacherMaxConsecutive"),
  };
}

export function teacherLimitIssues(school,placed,lessonById,periodsOf,matches) {
  const teachers=new Map();
  for(const t of school.teachers || []) {
    const limits=teacherLimits(t,school);
    if(limits.daily>=0 || limits.weekly>=0 || limits.consecutive>0)
      teachers.set(t.id,{t,limits,days:new Map()});
  }
  if(!teachers.size) return [];
  for(const card of placed){
    const lesson=lessonById[card.lessonId];
    for(const id of lesson?.teacherIds || []){
      const data=teachers.get(id);
      if(!data) continue;
      if(!data.days.has(card.day)) data.days.set(card.day,new Map());
      const day=data.days.get(card.day);
      for(const p of periodsOf(lesson,card)) day.set(p,card);
    }
  }
  const out=[];
  for(const {t,limits,days} of teachers.values()){
    let week=0, example;
    function report(card,message){
      if(card) out.push({severity:"soft",type:"teacher load",card,lesson:lessonById[card.lessonId],entity:t.name||t.id,message});
    }
    for(const [day,busy] of days){
      const ps=[...busy.keys()].sort((a,b)=>a-b);
      if(!ps.length) continue;
      const gaps=ps.at(-1)-ps[0]+1-ps.length;
      const first=[...busy.values()].find(matches);
      const label=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][day] || "Day "+(day+1);
      let longest=1,run=1;
      for(let i=1;i<ps.length;i++){
        run=ps[i]===ps[i-1]+1 ? run+1 : 1;
        longest=Math.max(longest,run);
      }
      if(limits.daily>=0 && gaps>limits.daily) report(first,label+" · "+gaps+" internal idle periods · daily target "+limits.daily);
      if(limits.consecutive>0 && longest>limits.consecutive) report(first,label+" · "+longest+" consecutive periods · target "+limits.consecutive);
      if(gaps) example ||= first;
      week+=gaps;
    }
    if(limits.weekly>=0 && week>limits.weekly) report(example,week+" internal idle periods · weekly target "+limits.weekly);
  }
  return out;
}
