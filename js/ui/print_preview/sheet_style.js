/* Sheet styles: how the printed paper looks.
 *
 * "classic" is the plain black-ruled sheet and is left exactly as the pivot
 * engine draws it. The other styles mark the page with data-sheet, take the
 * engine's fixed black lines and white fills off, and give every lesson box the
 * colours of its subject family. css/woven-print.css does the rest, on screen
 * and on paper. Anything the user chose (colours, sizes, fonts) stays inline,
 * so it wins over the style.
 */
import { subjectFamily } from "../woven/palette.js";
import { PAPER_MM } from "./sheet_engine.js";

export const SHEET_STYLES = [["colour", "Colour"], ["saver", "Ink saver"], ["classic", "Classic"], ["notice", "Notice board"]];

export function sheetStyle() {
  const chosen = window.APP?.printSettings?.sheetStyle;
  return SHEET_STYLES.some(([id]) => id === chosen) ? chosen : "colour";
}

/** How much larger than on the classic sheet the words in a lesson box are. */
export const TYPE_SCALE = { colour: [1.3, 1.25], saver: [1.2, 1.15], notice: [1.6, 1.4] };

/** Paper size in mm and how much bigger than A4 everything on it should be. */
export function paperFor(settings, orientation) {
  const base = PAPER_MM[settings?.pageSize] || PAPER_MM.A4;
  const [w, h] = orientation === "portrait" ? base : [base[1], base[0]];
  return { w, h, k: Math.round((base[0] / PAPER_MM.A4[0]) * 1000) / 1000 };
}

function el(tag, cls, ...kids) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const c of kids) if (c != null && c !== false) n.append(c);
  return n;
}

/** The top of a styled sheet: a big name with the facts beside it. */
export function masthead({ title, school, facts, logoUrl, compact, k }) {
  const name = el("div", "pp-title", title || school || "");
  if (title) name.setAttribute("data-chrx-scope", title);
  const len = name.textContent.length;
  name.dataset.len = compact || len > 28 ? "long" : len > 12 ? "mid" : "short";
  const lines = [title && school ? el("b", null, school) : null, ...facts.filter(Boolean).map((f) => el("span", null, f))];
  let logo = null;
  if (logoUrl) {
    logo = el("img", "pp-logo");
    logo.src = logoUrl;
    logo.alt = "";
    logo.setAttribute("style", `max-height:${16 * k}mm;max-width:${32 * k}mm;width:auto;height:auto;object-fit:contain`);
  }
  return el("div", "pp-mast", logo, name, el("div", "pp-facts", ...lines));
}

const WHITE = /^(#fff|#ffffff|white|rgb\(255, 255, 255\))$/i;

function colourBox(box, card, subjects) {
  const family = subjectFamily(subjects.get(card.subjectId));
  box.dataset.ppFam = family.key;
  box.classList.add("pp-lesson");
  box.style.setProperty("--pp-c", family.c);
  box.style.setProperty("--pp-l", family.l);
  box.style.setProperty("--pp-t", family.t);
}

/** Take the classic ruling off a freshly drawn page and colour its lessons. */
export function dressPage(page, { style, school, report, colours }) {
  page.dataset.sheet = style;
  page.dataset.colours = colours ? "on" : "off";
  page.classList.add("pp-sheet");
  const grid = page.querySelector("table.chrx-pivot-grid");
  if (!grid) return page;
  grid.style.removeProperty("border");
  grid.style.removeProperty("border-collapse");
  for (const node of grid.querySelectorAll("th, thead div, tbody > tr > td, .chrx-pivot-cell")) {
    const s = node.style;
    if (!node.classList.contains("chrx-pivot-cell")) {
      for (const side of ["top", "right", "bottom", "left"]) {
        for (const part of ["width", "style", "color"]) s.removeProperty(`border-${side}-${part}`);
      }
      // The engine's greys give way to the style; colours the user chose stay.
      if (/^(#333|#555|#4a463c|#7a7568|rgb\((51, 51, 51|85, 85, 85|74, 70, 60|122, 117, 104)\))$/.test(s.color)) s.removeProperty("color");
    }
    if (WHITE.test(s.backgroundColor) && !s.backgroundImage.includes("gradient")) s.removeProperty("background-color");
    if (/^'?system-ui'?$/.test(s.fontFamily) || /Fraunces/.test(s.fontFamily)) s.removeProperty("font-family");
  }
  const subjects = new Map((school.subjects || []).map((x) => [x.id, x]));
  for (const td of grid.querySelectorAll("td.chrx-pivot-datacell")) {
    const cards = td._cards || [];
    if (!cards.length) { td.classList.add("pp-free"); continue; }
    // A colour the user asked for in the Colours window stays as it is.
    if (report.colors?.cardOn) td.classList.add("pp-user");
    const cell = td.querySelector(".chrx-pivot-cell");
    if (cell?.dataset.multiCardMode === "split") {
      td.classList.add("pp-split");
      cell.querySelectorAll(":scope > .chrx-pivot-subcard").forEach((sub, i) => cards[i] && colourBox(sub, cards[i], subjects));
    } else {
      colourBox(td, cards[0], subjects);
    }
  }
  return page;
}
