/* The little pictures on the Print page: one per sheet style, and one per page
 * of the job so a page can be found by name. Both are drawn with plain boxes,
 * not by copying the sheet, so a school with sixty pages stays quick. */
import { SHEET_STYLES } from "./sheet_style.js";

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/** Four tiny sheets to choose a style from. */
export function sheetPicker(current, onPick) {
  const group = el("div", "chrx-pp-group chrx-pp-styles");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Sheet style");
  const row = el("div", "chrx-pp-minis");
  for (const [id, label] of SHEET_STYLES) {
    const button = el("button", "chrx-pp-mini");
    button.type = "button";
    button.dataset.style = id;
    button.setAttribute("aria-pressed", String(id === current));
    button.onclick = () => onPick(id);
    const art = el("span", "chrx-pp-mini-art");
    art.setAttribute("aria-hidden", "true");
    art.append(el("i", "is-title"));
    for (let n = 0; n < 12; n++) art.append(el("i", "is-box"));
    button.append(art, el("span", "chrx-pp-mini-name", label));
    row.append(button);
  }
  group.append(el("h2", null, "Sheet style"), row);
  return group;
}

export function pageName(page) {
  return page?.querySelector("[data-chrx-scope]")?.getAttribute("data-chrx-scope")
    || page?.querySelector("h2")?.textContent.trim() || "";
}

/** A rough picture of the page's grid, taken from its own colours. */
function drawArt(art, page) {
  // With Colours off the page has no colours; its picture has none either.
  const plain = page?.dataset?.colours === "off";
  const rows = [...page.querySelectorAll("table tbody tr")].slice(0, 9);
  for (const tr of rows) {
    const line = el("span");
    for (const td of [...tr.children].slice(0, 14)) {
      const box = el("i");
      const lesson = td.classList.contains("pp-lesson") ? td : td.querySelector(".pp-lesson");
      const own = td.style.backgroundColor;
      if (plain) box.classList.add("is-plain");
      else if (own && own !== "rgb(255, 255, 255)") box.style.background = own;
      else if (lesson) box.style.setProperty("--pp-c", lesson.style.getPropertyValue("--pp-c"));
      if (lesson) box.className = "is-lesson";
      else if (td.textContent.trim()) box.className = "is-word";
      box.style.flexGrow = String(td.classList.contains("pp-break") ? 0.3 : td.colSpan || 1);
      line.append(box);
    }
    art.append(line);
  }
}

export function makeStrip(onJump) {
  const node = el("nav", "chrx-pp-strip");
  node.setAttribute("aria-label", "All pages");
  let seen = null;

  function draw(pages) {
    seen?.disconnect();
    const Watch = window.IntersectionObserver;
    seen = Watch ? new Watch((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        seen.unobserve(e.target);
        drawArt(e.target.firstChild, pages[Number(e.target.dataset.index)]);
      }
    }, { root: node, rootMargin: "200px" }) : null;
    node.replaceChildren(...pages.map((page, i) => {
      const tile = el("button", "chrx-pp-tile");
      tile.type = "button";
      tile.dataset.index = String(i);
      tile.dataset.sheet = page.dataset.sheet || "";
      tile.dataset.colours = page.dataset.colours || "";
      const name = pageName(page) || `Page ${i + 1}`;
      tile.setAttribute("aria-label", `Go to ${name}, page ${i + 1}`);
      tile.onclick = () => onJump(i);
      const art = el("span", "chrx-pp-tile-art");
      art.setAttribute("aria-hidden", "true");
      tile.append(art, el("span", "chrx-pp-tile-name", name));
      return tile;
    }));
    node.hidden = pages.length < 2;
    for (const tile of node.children) {
      if (seen) seen.observe(tile);
      else drawArt(tile.firstChild, pages[Number(tile.dataset.index)]);
    }
  }

  function mark(index) {
    for (const tile of node.children) {
      const on = Number(tile.dataset.index) === index;
      if (on) tile.setAttribute("aria-current", "page");
      else tile.removeAttribute("aria-current");
      if (!on || !node.clientHeight) continue;
      // Keep the current tile in sight without moving anything but the strip.
      const box = node.getBoundingClientRect(), at = tile.getBoundingClientRect();
      if (at.top < box.top || at.bottom > box.bottom) node.scrollTop += at.top - box.top - (box.height - at.height) / 2;
      if (at.left < box.left || at.right > box.right) node.scrollLeft += at.left - box.left - (box.width - at.width) / 2;
    }
  }

  return { node, draw, mark };
}
