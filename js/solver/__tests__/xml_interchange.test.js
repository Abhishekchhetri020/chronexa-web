import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import "../../ui/io/export_timetable_xml.js";

const XML = `<timetable importtype="database" options="idprefix:Example,groupstype1" displayname="aSc Timetables 2012 XML">
  <globals columns="name"><global name="R&amp;D School"/></globals>
  <periods columns="period,name,short,starttime,endtime">
    <period period="1" name="First period" short="A" starttime="8:00" endtime="8:40"/>
    <period period="2" name="Second period" short="B" starttime="8:40" endtime="9:20"/>
    <period period="3" name="Third period" short="C" starttime="9:20" endtime="10:00"/>
  </periods>
  <breaks columns="break,name,short,starttime,endtime"><break break="3" name="Recess" short="RE" starttime="9:15" endtime="9:20"/></breaks>
  <daysdefs columns="id,days,name,short">
    <daysdef id="DAYX" name="Any day" short="Any" days="10,01"/>
  </daysdefs>
  <weeksdefs columns="id,weeks,name,short"><weeksdef id="W" name="A only" short="A" weeks="10"/></weeksdefs>
  <termsdefs columns="id,terms,name,short"><termsdef id="Y" name="Term B" short="B" terms="01"/></termsdefs>
  <subjects columns="id,name,short,timeoff"><subject id="S&amp;1" name="Art" short="A" timeoff=".?11,.111"/></subjects>
  <teachers options="canadd,customfield1:Initials" columns="id,name,short,timeoff,customfield1">
    <teacher id="T&lt;1" name="A" short="AA" timeoff=".10?,.011" customfield1="A.B.">
      <constraints maxgapsweek="4"><maxgapsday>2</maxgapsday></constraints>
    </teacher>
    <teacher id="T2" name="B" short="BB"/>
  </teachers>
  <buildings columns="id,name"><building id="B" name="West"/></buildings>
  <classrooms columns="id,name,short,capacity,buildingid,timeoff">
    <classroom id="R1" name="Studio" short="ST" capacity="*" buildingid="B" timeoff=".011,.111"/>
    <classroom id="R2" name="Store" short="SR" capacity="20" buildingid="B"/>
  </classrooms>
  <grades columns="grade,name,short"><grade grade="7" name="VII" short="7"/></grades>
  <classes columns="id,name,short,grade,teacherid,timeoff"><class id="C&amp;1" name="VII A" short="7A" grade="7" teacherid="T&lt;1" timeoff=".111,.110"/></classes>
  <groups columns="id,classid,name,entireclass,divisiontag,studentids"><group id="G" classid="C&amp;1" name="A" entireclass="0" divisiontag="Art tracks" studentids="P"/></groups>
  <students columns="id,classid,name"><student id="P" classid="C&amp;1" name="Pupil"/></students>
  <studentsubjects columns="studentid,subjectid,seminargroup"><studentsubject studentid="P" subjectid="S&amp;1" seminargroup="2"/></studentsubjects>
  <lessons columns="id,subjectid,classids,teacherids,classroomids,groupids,periodspercard,periodsperweek,daysdefid,weeksdefid,termsdefid,capacity,seminargroup">
    <lesson id="L" subjectid="S&amp;1" classids="C&amp;1" teacherids="T&lt;1" classroomids="R1,R2" groupids="G" periodspercard="3" periodsperweek="3.0" daysdefid="DAYX" weeksdefid="W" termsdefid="Y" capacity="15" seminargroup="2"/>
    <lesson id="PL" subjectid="S&amp;1" classids="C&amp;1" teacherids="" classroomids="R1" groupids="G" periodspercard="1" periodsperweek="1.0" daysdefid="DAYX" weeksdefid="W" termsdefid="Y"/>
  </lessons>
  <cards columns="lessonid,period,days,weeks,terms,classroomids,locked">
    <card lessonid="L" period="1" days="11" weeks="10" terms="01" classroomids="R1,R2" locked="1"/>
    <card lessonid="PL" period="2" days="10" weeks="10" terms="01" classroomids=""/>
  </cards>
  <classroomsupervisions columns="classroomid,teacherid,period"><classroomsupervision classroomid="R1" teacherid="T&lt;1" period="2"/></classroomsupervisions>
</timetable>`;

const parse = (xml) => parseTimetableXml.parseText(xml, "fixture.xml");
const root = (xml) => new DOMParser().parseFromString(xml, "application/xml").documentElement;
const exportFile = (school) => window.APP.io.exportFromTemplate(school);
function model(school) {
  const { _idx, _meta, ...data } = school;
  return data;
}

describe("aSc timetable round-trip", () => {
  it("preserves every original XML row and all 951 demo placements", () => {
    const xml = readFileSync("docs/demo_sample-school.xml", "utf8");
    const first = parse(xml);
    const output = exportFile(first);
    const exported = root(output);
    const relations = [...exported.children].find(node => node.localName === "relations");
    expect(relations?.children).toHaveLength(first._meta.parallelSubgroups.created);
    relations.remove();
    expect(exported.isEqualNode(root(xml))).toBe(true);
    const reopened = parse(output);
    expect(reopened.cards).toHaveLength(951);
    expect(model(reopened)).toEqual(model(first));
  });

  it("keeps availability, opaque tables, configuration and multi-day card data", () => {
    const original = parse(XML);
    expect(original.schoolName).toBe("R&D School");
    expect(original.teachers[0].timeOff).toEqual({ "0_2": "unavailable", "0_3": "preferred", "1_1": "unavailable" });
    expect(original.subjects[0].timeOff).toEqual({ "0_1": "preferred" });
    expect(original.classrooms[0].timeOff).toEqual({ "0_1": "unavailable" });
    expect(original.classes[0].timeOff).toEqual({ "1_3": "unavailable" });
    expect(original.cards).toHaveLength(3);
    expect(original.cards[0]).toMatchObject({ weeks: "10", terms: "01", locked: true });
    const output = exportFile(original);
    expect(root(output).isEqualNode(root(XML))).toBe(true);
    expect(model(parse(output))).toEqual(model(original));
  });

  it("overlays current entity edits and preserves aSc attributes on edited rows", () => {
    const school = parse(XML);
    school.teachers[0].name = 'A & "B" $&';
    school.teachers[0].constraints.maxgapsday = 5;
    school.teachers[0].timeOff = [[0, 1, 2], [2, 0, 0]];
    school.teachers.pop();
    school.teachers.push({ id: "T+3", name: "New & Ready" });
    school.classes[0].classroomIds = ["R2"];
    school.classes[0].teacherId = "T+3";
    school.lessons[0].lessonLength = 2;
    const out = exportFile(school);
    const document = root(out);
    expect(document.tagName).toBe("timetable");
    expect(document.querySelector("teacher").getAttribute("customfield1")).toBe("A.B.");
    expect(document.querySelector("teacher").getAttribute("timeoff")).toMatch(/^\.1\?0,\.011/);
    const roundTrip = parse(out);
    expect(roundTrip.teachers.map((teacher) => teacher.id)).toEqual(["T<1", "T+3"]);
    expect(roundTrip.teachers[0].name).toBe('A & "B" $&');
    expect(roundTrip.teachers[0].constraints).toEqual({ maxgapsweek: 4, maxgapsday: 5 });
    expect(roundTrip.teachers[0].timeOff).toEqual({ "0_2": "preferred", "0_3": "unavailable", "1_1": "unavailable" });
    expect(roundTrip.classes[0]).toMatchObject({ _classroomIds: ["R2"], _teacherId: "T+3", _grade: "7" });
    expect(roundTrip.lessons[0]).toMatchObject({ periodsPerCard: 2, seminarGroup: "2", _capacityRaw: "15" });
    expect(document.querySelector("students").isEqualNode(root(XML).querySelector("students"))).toBe(true);
  });

  it("splits a changed multi-day card and keeps its unedited day, cycle and room choices", () => {
    const school = parse(XML);
    const first = school.cards[0];
    first.period = 2;
    delete first.locked;
    const out = root(exportFile(school));
    const cards = [...out.querySelectorAll("card")];
    expect(cards.map((c) => c.getAttribute("days"))).toEqual(["10", "01", "10"]);
    expect(cards.map((c) => c.getAttribute("classroomids"))).toEqual(["R1,R2", "R1,R2", ""]);
    expect(cards[1].getAttribute("locked")).toBe("1");
    expect(cards[0].getAttribute("locked")).toBe("0");
    expect(cards[1].getAttribute("weeks")).toBe("10");
    expect(cards[1].getAttribute("terms")).toBe("01");
  });

  it("synthesizes a named aSc database with valid definitions, breaks, locks and time-off", () => {
    const school = {
      schoolName: "School & Studio", daysPerWeek: 5, bell: { periods: [{ index: 1, label: "First", startMin: 480, endMin: 520 }] },
      breaks: [{ name: "Recess", index: "2", starttime: "8:40", endtime: "9:00" }],
      classes: [{ id: "C<1", name: "VII A" }], subjects: [{ id: "S", name: "Music" }],
      teachers: [{ id: "T&1", name: "Teacher", timeOff: { "4_1": "unavailable" } }],
      lessons: [{ id: "L", classIds: ["C<1"], subjectId: "S", teacherIds: ["T&1"], periodsPerWeek: 1 }],
      cards: [{ lessonId: "L", day: 1, period: 1, locked: true }],
    };
    const xml = exportFile(school);
    const doc = root(xml);
    expect(doc.tagName).toBe("timetable");
    expect(doc.getAttribute("options")).toContain("idprefix:Chronexa");
    expect(doc.querySelector("teachers").getAttribute("columns").split(",")).toContain("timeoff");
    expect(doc.querySelector("card").getAttribute("days")).toBe("01000");
    const reimported = parse(xml);
    expect(reimported.schoolName).toBe("School & Studio");
    expect(reimported.breaks[0]).toMatchObject({ index: "2", name: "Recess" });
    expect(reimported.teachers[0].timeOff).toEqual({ "4_1": "unavailable" });
    expect(reimported.cards[0].locked).toBe(true);
    for (const [unit, table] of [["days", "daysdef"], ["weeks", "weeksdef"], ["terms", "termsdef"]]) {
      const id = doc.querySelector("lesson").getAttribute(unit + "defid");
      expect(doc.querySelector(`${table}[id="${id}"]`)).not.toBeNull();
    }
  });

  it("keeps existing Chronexa relation XML well-formed and removes relations deleted in the editor", () => {
    const school = parse(XML);
    school.relations = [{ typ: "n_1", subjectids: ["S&1"] }];
    const out = exportFile(school);
    expect(root(out).tagName).toBe("timetable");
    const reimported = parse(out);
    expect(reimported.relations[0]).toMatchObject(school.relations[0]);
    reimported.relations = [];
    expect(parse(exportFile(reimported)).relations).toEqual([]);
  });
});
