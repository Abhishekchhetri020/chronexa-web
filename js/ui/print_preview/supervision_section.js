import { supervisionSlots } from "../editor/supervision_view.js";
import { entityFull, entityLabel } from "./entity_label.js";

const SCOPE_DIMENSIONS = ["class", "teacher", "classroom"];

export function supportsSupervisionSection(preset) {
  if (!preset || typeof preset.render === "function") return false;
  const axes = [preset.pages, preset.rows, preset.cols].flat();
  return axes.includes("day") && axes.includes("period") &&
    axes.some((dimension) => SCOPE_DIMENSIONS.includes(dimension));
}

export function homeRoomId(classRow) {
  return classRow?.homeRoomId || classRow?.classroomId || classRow?._classroomIds?.[0];
}

function selected(allowed, id) {
  return !allowed?.length || allowed.includes(id);
}

function matches(slot, bindings, classRooms) {
  const klass = bindings.get("class");
  const room = bindings.get("classroom");
  const teacher = bindings.get("teacher");
  const day = bindings.get("day");
  const period = bindings.get("period");
  const week = bindings.get("week");
  const term = bindings.get("term");
  return (!klass || slot.areaId === classRooms.get(klass.id)) &&
    (!room || slot.areaId === room.id) &&
    (!teacher || slot.teacherId === teacher.id) &&
    (!day || slot.day === day.id) &&
    (!period || slot.period === period.id) &&
    (!week || !slot.week || week.id === slot.week) &&
    (!term || !slot.term || term.id === slot.term);
}

export function supervisionForReport(report, school) {
  if (!report.printsubstduty || !supportsSupervisionSection(report)) return null;
  const filters = report.filters || {};
  const classRooms = new Map((school.classes || []).map((row) => [row.id, homeRoomId(row)]));
  const slots = supervisionSlots(school).filter((slot) =>
    slot.placed && selected(filters.teachers, slot.teacherId) &&
    selected(filters.rooms, slot.areaId) && selected(filters.days, slot.day) &&
    selected(filters.periods, slot.period));
  return { slots, classRooms };
}

export function hasSupervision(data, bindings) {
  return data?.slots.some((slot) => matches(slot, bindings, data.classRooms)) || false;
}

function namedScope(items, id) {
  if (!id) return "";
  const item = items?.find((row) => row.id === id);
  return item?.name || item?.short || id;
}

function displayAssignment(slot, school) {
  const week = namedScope(school.weeks, slot.week);
  const term = namedScope(school.terms, slot.term);
  const scope = [week, term].filter(Boolean).join(" · ");
  const names = [slot.areaId ? slot.areaName : "Location unassigned",
    slot.teacherId ? slot.teacherName : "Teacher unassigned"];
  return names.join(" — ") + (scope ? " (" + scope + ")" : "");
}

export function renderSupervisionSection(el, school, data, page, rows, columns, days, periods) {
  if (!data?.slots.length) return null;
  // Page bindings and visible axes keep summary pages and their duties aligned,
  // including filtered reports and summaries split across several sheets.
  const scoped = data.slots.filter((slot) =>
    matches(slot, page, data.classRooms) &&
    rows.some((row) => matches(slot, row, data.classRooms)) &&
    columns.some((column) => matches(slot, column, data.classRooms)));
  if (!scoped.length) return null;

  const dayIds = [...new Set(scoped.map((slot) => slot.day))].sort((a, b) => a - b);
  const byPeriod = new Map();
  for (const slot of scoped) {
    const sortKey = slot.period * 2 + Number(slot.break);
    if (!byPeriod.has(sortKey)) byPeriod.set(sortKey, []);
    byPeriod.get(sortKey).push(slot);
  }

  const headingStyle = "border:1px solid #9da6ad;padding:3px 5px;background:#f3f5f6;text-align:left";
  const cellStyle = "border:1px solid #bbb;padding:3px 5px;vertical-align:top;overflow-wrap:anywhere";
  const homeId = data.classRooms.get(page.get("class")?.id);
  const home = homeId && school.classrooms?.find((room) => room.id === homeId);
  const homeName = home && (entityFull(home) || entityLabel(home, "abbreviation"));
  const caption = homeName ? "Supervision duties — " + homeName : "Supervision duties";
  const table = el("table", {
    class: "chrx-supervision-section",
    style: "border-collapse:collapse;width:100%;font-size:10px;table-layout:fixed",
  }, el("caption", {
    style: "text-align:left;font-size:11px;font-weight:700;color:#333;padding:3px 0",
  }, caption));
  const heading = el("tr", null, el("th", { scope: "col", style: headingStyle + ";width:20%" }, "Slot"));
  for (const day of dayIds) {
    const label = school.days?.[day]?.name || days.find((item) => item.id === day)?.name || `Day ${day + 1}`;
    heading.appendChild(el("th", { scope: "col", style: headingStyle }, label));
  }
  table.appendChild(el("thead", null, heading));

  const body = el("tbody");
  for (const key of [...byPeriod.keys()].sort((a, b) => a - b)) {
    const slots = byPeriod.get(key);
    const { period, break: duringBreak } = slots[0];
    const periodLabel = periods.find((item) => item.id === period)?.name || `Period ${period}`;
    const row = el("tr", null, el("th", { scope: "row", style: headingStyle },
      duringBreak ? "Break after " + periodLabel : periodLabel));
    for (const day of dayIds) {
      const cell = el("td", { style: cellStyle });
      for (const slot of slots.filter((item) => item.day === day)) {
        cell.appendChild(el("div", null, displayAssignment(slot, school)));
      }
      row.appendChild(cell);
    }
    body.appendChild(row);
  }
  table.appendChild(body);
  return table;
}
