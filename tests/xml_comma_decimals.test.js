import { describe, it, expect } from "vitest";
import { parseTimetableXml } from "../js/xml/parse_timetable_xml.js";

const xml = (ppw) => `<?xml version="1.0" encoding="UTF-8"?>
<timetable importtype="database" options="idprefix:CHRONEXA,decimalseparatorcomma" displayname="Fixture">
  <periods options="canadd,export:silent" columns="period,name,short,starttime,endtime">
    <period name="1" short="1" period="1" starttime="8:00" endtime="8:40"/>
  </periods>
  <daysdefs options="canadd,export:silent" columns="id,days,name,short">
    <daysdef id="D0" name="Monday" short="Mo" days="100000"/>
  </daysdefs>
  <weeksdefs options="canadd,export:silent" columns="id,weeks,name,short">
    <weeksdef id="WA" name="Week A" short="A" weeks="1"/>
  </weeksdefs>
  <termsdefs options="canadd,export:silent" columns="id,terms,name,short">
    <termsdef id="T1" name="Term 1" short="T1" terms="1"/>
  </termsdefs>
  <subjects options="canadd,export:silent" columns="id,name,short,partner_id">
    <subject id="S1" name="Math" short="MA" partner_id=""/>
  </subjects>
  <teachers options="canadd,export:silent" columns="id,name,short,partner_id">
    <teacher id="T1" name="Mr. A" short="A" partner_id=""/>
  </teachers>
  <classes options="canadd,export:silent" columns="id,name,short,classroomids,teacherid,grade,partner_id">
    <class id="C1" name="I A" short="I A" teacherid="T1" classroomids="" grade="" partner_id=""/>
  </classes>
  <lessons options="canadd,export:silent" columns="id,subjectid,classids,groupids,teacherids,classroomids,periodspercard,periodsperweek,daysdefid,weeksdefid,termsdefid,seminargroup,capacity,partner_id">
    <lesson id="L1" classids="C1" subjectid="S1" periodspercard="1" periodsperweek="${ppw}" teacherids="T1" classroomids="" groupids="" seminargroup="" termsdefid="T1" weeksdefid="WA" daysdefid="D0" capacity="*" partner_id=""/>
  </lessons>
  <cards options="canadd,export:silent" columns="lessonid,period,days,weeks,terms">
    <card lessonid="L1" period="1" weeks="1" terms="1" days="100000"/>
  </cards>
</timetable>`;

describe("comma decimals in an XML file", () => {
  it("periodsperweek=\"2,5\" means two and a half periods, not two", () => {
    const withDot = parseTimetableXml.parseText(xml("2.5"), "dot.xml");
    expect(withDot.lessons.find((l) => l.id === "L1").periodsPerWeek).toBe(2.5);

    const withComma = parseTimetableXml.parseText(xml("2,5"), "comma.xml");
    expect(withComma.lessons.find((l) => l.id === "L1").periodsPerWeek).toBe(2.5);
  });
});

describe("comma decimals in other numeric fields", () => {
  it("periodspercard and durationperiods read 2,0 as two periods", () => {
    const lessonSpan = parseTimetableXml.parseText(xml("2.5").replace('periodspercard="1"', 'periodspercard="2,0"'), "a.xml");
    const lesson = lessonSpan.lessons.find((l) => l.id === "L1");
    expect(lesson.periodsPerCard).toBe(2);
    expect(lesson.lessonLength).toBe(2);

    const card = parseTimetableXml.parseText(xml("2.5").replace(
      '<card lessonid="L1" period="1" weeks="1" terms="1" days="100000"/>',
      '<card lessonid="L1" period="1" weeks="1" terms="1" days="100000" durationperiods="2,0"/>'), "b.xml");
    expect(card.cards.find((c) => c.lessonId === "L1").span).toBe(2);
  });

  it("a classroom capacity written with a comma decimal is a number", () => {
    const text = xml("2.5").replace("</classes>", "</classes><classrooms><classroom id=\"R1\" name=\"Room 1\" capacity=\"30,5\" short=\"R1\"/></classrooms>");
    const s = parseTimetableXml.parseText(text, "c.xml");
    expect(s.classrooms.find((r) => r.id === "R1").capacity).toBe(30.5);
  });
});
