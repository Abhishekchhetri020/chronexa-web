/* The way back to the front page: the Home button, the logo and the browser's
 * own Back. The open timetable stays saved and waits there under Continue. */
const OPEN = ".chrx-ent-standalone, .chrx-ent-dialog, body > .chrx-ent-sheet-scrim, .chrx-adv-root, .chrx-export-modal-scrim, .chrx-bulk-root, .chrx-tpl-modal, .chrx-dlg-scrim.is-open, #chrx-palette, dialog[open], .csu-backdrop.is-open, .chrx-copilot-drawer";
const away = () => (window.APP?.step || 1) !== 1;
const inside = () => !!history.state?.chrxInside;

export function goHome() {
  window.dispatchEvent(new CustomEvent("app:close"));
  if (away()) window.showStep(1);
  scrollTo(0, 0);
}

/** Back closes what lies on top of the timetable first. True when something was open. */
function closeTop() {
  const preview = document.querySelector(".chrx-preview-overlay.is-open .chrx-pp-close");
  if (preview) { preview.click(); return true; }
  const top = [...document.querySelectorAll(OPEN)].pop();
  if (top) {
    // Said from inside the box: some listen for Escape on themselves, and it still reaches the document.
    const from = top.contains(document.activeElement) ? document.activeElement : top.querySelector("[role=dialog], button") || top;
    from.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    return true;
  }
  if (window.ChrxPages?.isOpen()) { window.ChrxPages.close(); return true; }
  return false;
}

document.addEventListener("step:changed", () => {
  if (away() && !inside()) history.pushState({ chrxInside: true }, "");
  else if (!away() && inside()) history.replaceState(null, "");
});
window.addEventListener("popstate", () => {
  if (inside()) { if (!away() && window.APP?.school) window.showStep(6); return; }
  if (!away()) return;
  if (closeTop()) history.pushState({ chrxInside: true }, "");
  else goHome();
});
if (!away() && inside()) history.replaceState(null, "");
