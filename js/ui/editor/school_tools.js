import {openScopedMoves} from "./scoped_moves.js";
import { cardsByLesson, occurrenceSpan, unplacedCardCount } from "../../solver/card_patterns.js";
import { groupBlocks } from "./bulk_ops.js";
import "../../../css/school-tools.css";

const placed = card => card.day != null && card.period != null;

// Pending cards are demand, not placements. Preserve all scheduled occurrences.
export function deleteUnplaced(school) {
  school.cards = school.cards.filter(placed);
  const byLesson = cardsByLesson(school.cards);
  school.lessons = school.lessons.filter(lesson => {
    const cards = byLesson.get(lesson.id) || [];
    if (!unplacedCardCount(lesson, cards)) return true;
    if (!cards.length) return false;
    const spans = cards.map(card => occurrenceSpan(lesson, card));
    lesson.periodsPerWeek = spans.reduce((a, b) => a + b, 0);
    if (lesson.cardPatterns?.length) lesson.cardPatterns = [spans.sort((a, b) => a - b)];
    return true;
  });
}

export function swapSchool(school, axis, a, b) {
  const swap = n => n === a ? b : n === b ? a : n;
  const cards = school.cards.filter(placed);
  if (axis === "day") {
    for (const card of cards) card.day = swap(card.day);
  } else {
    // Refuse the entire permutation if it would tear a multi-period lesson apart.
    const lessons = new Map(school.lessons.map(l => [l.id, l]));
    const moves = groupBlocks(cards, lessons).map(block => {
      const span = Math.max(block.span, occurrenceSpan(block.lesson, block.rows[0]));
      const slots = Array.from({ length: span }, (_, i) => swap(block.start + i)).sort((x, y) => x - y);
      if (slots.at(-1) - slots[0] !== span - 1) {
        throw new Error("These periods would split a multi-period card. Choose another pair.");
      }
      return { block, start: slots[0] };
    });
    for (const { block, start } of moves) {
      block.rows.forEach((card, i) => { card.period = start + i; });
    }
  }
  const fixed = axis === "day" ? "fixedDay" : "fixedPeriod";
  for (const lesson of school.lessons) {
    if (lesson[fixed] != null) lesson[fixed] = swap(lesson[fixed]);
  }
}

function lockAll(school, lock) {
  for (const card of school.cards) {
    if (lock && placed(card)) card.locked = true;
    if (!lock) delete card.locked;
  }
  if (!lock) for (const lesson of school.lessons) {
    if (lesson.fixedDay != null) delete lesson.fixedDay;
    if (lesson.fixedPeriod != null) delete lesson.fixedPeriod;
  }
}

function confirmTool(label, description, run, axis) {
  const school = window.APP.school;
  const dialog = document.createElement("dialog");
  dialog.className = "chrx-school-dialog";
  dialog.innerHTML = `<form>
    <h2></h2><p></p><div class="school-pair"></div>
    <p role="alert"></p>
    <footer><button type="button">Cancel</button><button class="chrx-btn chrx-btn--primary">Apply</button></footer>
  </form>`;
  dialog.querySelector("h2").textContent = label;
  dialog.querySelector("p").textContent = description + " This affects the whole school.";
  const pair = dialog.querySelector(".school-pair");
  if (axis) {
    const choices = axis === "day"
      ? ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"].slice(0, school.daysPerWeek || 6).map((name, i) => [name, i])
      : window.Editor.displayPeriods(school).map(p => [p.label, p.index]);
    for (const side of ["First", "Second"]) {
      const select = document.createElement("select");
      select.setAttribute("aria-label", side + " " + axis);
      for (const [name, value] of choices) select.add(new Option(name, value));
      select.selectedIndex = side === "First" ? 0 : 1;
      pair.append(select);
    }
  }
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    const [a, b] = Array.from(pair.children, s => Number(s.value));
    try {
      if (axis && (a === b || pair.lastChild.selectedIndex < 0)) throw new Error("Choose two different values.");
      window.APP.mutate(label, s => run(s, a, b));
      dialog.close();
      window.APP.audit.append({ entity: "school", op: label });
    } catch (error) {
      dialog.querySelector('[role="alert"]').textContent = error.message;
    }
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

export function schoolTools() {
  const tool = (label, description, run, axis) => ({
    label, run: () => confirmTool(label, description, run, axis),
  });
  return [
    {label:"Move lessons by class",run:openScopedMoves},
    tool("Swap two days", "Exchange all cards, including locks.", (s,a,b) => swapSchool(s,"day",a,b), "day"),
    tool("Swap two periods", "Exchange all cards across every day, including locks.", (s,a,b) => swapSchool(s,"period",a,b), "period"),
    tool("Delete all unplaced cards", "Remove entirely unplaced lessons and reduce weekly periods to those already placed.", deleteUnplaced),
    tool("Lock all", "Lock every placed card.", s => lockAll(s,true)),
    tool("Unlock all", "Remove card locks and fixed lesson days and periods.", s => lockAll(s,false)),
  ];
}

/** Lock all / Unlock all: the same command from every menu. */
export const runLockAll = lock => schoolTools().find(t => t.label === (lock ? "Lock all" : "Unlock all")).run();

// History replay rebuilds indexes but does not emit entity:changed.
const labels = new Set([...schoolTools().map(tool => tool.label), "Change classroom"]);
document.addEventListener("app:school-changed", ({ detail }) => {
  if (detail.source !== "mutate" && labels.has(detail.label)) {
    document.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "school" } }));
  }
});
