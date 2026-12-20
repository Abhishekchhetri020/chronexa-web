export function staggered(resource="teacher",period=2) {
  const periods=(first)=>[1,2].map(index=>({index,startMin:first+60*(index-1),endMin:first+60*index,isTeaching:true}));
  const s={daysPerWeek:1,periodsPerDay:2,bell:{name:"Early",periods:periods(480)},
    bells:[{id:"late",name:"Late",periods:periods(540)}],
    teachers:[{id:"t"},{id:"u"}],classes:[{id:"a"},{id:"b",bellId:"late"}],
    subjects:[{id:"s"}],classrooms:[{id:"r",name:"Lab"}],cards:[],groups:[],relations:[]};
  s.lessons=["a","b"].map((id,i)=>({id,subjectId:"s",classIds:[id],
    teacherIds:[i && resource==="room"?"u":"t"],requiredRoomIds:resource==="room"?["r"]:[],
    fixedDay:0,fixedPeriod:i?1:period,periodsPerWeek:1,periodsPerCard:1}));
  return s;
}

export function reversePair(typ,dividedOnly=false) {
  const s=staggered("teacher",2);
  delete s.classes[1].bellId;
  s.subjects.push({id:"second"});
  s.lessons[1].subjectId="second";
  s.relations=[{typ,subjectids:["s"],subject2ids:["second"],importance:"strict",dividedOnly}];
  return s;
}
