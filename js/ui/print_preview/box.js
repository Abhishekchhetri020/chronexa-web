/* The one window every print box opens in. Look: css/print-boxes.css. */
import { makeMovable } from "../core/movable.js";
import { ChrxIcons } from "../components/icons.js";

const make = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
};
let count = 0;

/**
 * openBox({ title, sub, note, width, cls, z, onClose }) → { scrim, body, foot, remove }
 *   sub      a few quiet words beside the title
 *   note     one line of explanation under it
 *   onClose  asked for by ×, Escape or a click beside the box; closes by default
 */
export function openBox({ title, sub, note, width = 640, cls = "", z = 9350, onClose }) {
  const scrim = make("div", `pb-scrim ${cls}`.trim());
  scrim.style.zIndex = z;
  const box = make("section", "pb"), head = make("header", "pb__head"), name = make("h2", "pb__title", title);
  const x = make("button", "pb__x"), body = make("div", "pb__body"), foot = make("footer", "pb__foot");
  const opener = document.activeElement;
  box.style.setProperty("--pb-w", width + "px");
  box.tabIndex = -1;
  name.id = `pb-title-${++count}`;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-labelledby", name.id);
  if (sub) name.append(" ", make("small", "", sub));
  x.type = "button";
  x.setAttribute("aria-label", "Close");
  x.innerHTML = ChrxIcons.svg("x", 18);
  head.append(name, x);
  box.append(head);
  if (note) box.append(make("p", "pb__note", note));
  box.append(body, foot);
  scrim.append(box);

  const remove = () => {
    scrim.remove();
    document.removeEventListener("keydown", onKey, true);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
  const ask = onClose || remove;
  // Only the box in front answers the keyboard.
  const isFront = () => !document.querySelector(".chrx-ask-scrim, .chrx-ent-subsheet-scrim") && [...document.querySelectorAll(".pb-scrim")]
    .reduce((top, s) => +s.style.zIndex >= +top.style.zIndex ? s : top) === scrim;
  function onKey(e) {
    if (e.defaultPrevented || !scrim.isConnected || !isFront()) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ask(); return; }
    if (e.key !== "Tab") return;
    const stops = [...box.querySelectorAll("button,input,select,textarea,a[href],[tabindex='0']")].filter(n => !n.disabled && n.offsetParent);
    const at = document.activeElement, end = e.shiftKey ? stops[0] : stops.at(-1);
    if (at === end || !box.contains(at) || (at === box && e.shiftKey)) { e.preventDefault(); (e.shiftKey ? stops.at(-1) : stops[0])?.focus(); }
  }
  document.addEventListener("keydown", onKey, true);
  x.addEventListener("click", () => ask());
  // A drag that ends beside the box is not a click beside it.
  let pressedBeside = false;
  scrim.addEventListener("pointerdown", e => { pressedBeside = e.target === scrim; });
  scrim.addEventListener("click", e => { if (e.target === scrim && pressedBeside) ask(); });
  document.body.append(scrim);
  makeMovable(box, head);
  box.focus({ preventScroll: true });
  return { scrim, body, foot, remove };
}
