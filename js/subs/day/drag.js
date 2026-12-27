/* Drag a teacher onto a lesson. Mouse: move and drop. Touch: hold, then move. Escape lets go. */
export function dragging(root, { label, drop }) {
  let from = null, ghost = null, over = null, hold = 0, swallow = false;
  const touchStop = e => e.preventDefault();
  function start() {
    ghost = document.createElement("div");
    ghost.className = "dy-ghost"; ghost.textContent = label(from.what);
    document.body.append(ghost);
    root.classList.add("is-dragging");
    move(from.x, from.y);
    addEventListener("touchmove", touchStop, { passive: false });
  }
  function move(x, y) {
    ghost.style.transform = `translate(${x + 12}px, ${y - 18}px)`;
    const at = document.elementFromPoint(x, y)?.closest("[data-slot]") || null;
    if (at === over) return;
    over?.classList.remove("is-target");
    over = at; over?.classList.add("is-target");
  }
  function end() {
    clearTimeout(hold);
    ghost?.remove(); over?.classList.remove("is-target"); root.classList.remove("is-dragging");
    removeEventListener("touchmove", touchStop);
    removeEventListener("pointermove", onMove); removeEventListener("pointerup", onUp);
    removeEventListener("pointercancel", end); removeEventListener("keydown", onKey, true);
    ghost = over = from = null;
  }
  function onMove(e) {
    if (!from || e.pointerId !== from.id) return;
    const far = Math.hypot(e.clientX - from.x, e.clientY - from.y);
    if (!ghost) {
      if (from.touch) { if (far > 10) end(); return; }
      if (far < 6) return;
      start();
    }
    e.preventDefault();
    move(e.clientX, e.clientY);
  }
  function onUp() {
    if (ghost) {
      const what = from.what, key = over?.dataset.slot;
      swallow = true; setTimeout(() => { swallow = false; }, 60);
      end();
      if (key) drop(what, key);
    } else end();
  }
  function onKey(e) {
    if (e.key !== "Escape" || !ghost) return;
    e.preventDefault(); e.stopPropagation();
    swallow = true; setTimeout(() => { swallow = false; }, 400);
    end();
  }
  root.addEventListener("pointerdown", e => {
    const el = e.target.closest("[data-drag]");
    if (!el || e.button > 0 || e.target.closest("[data-act]")?.dataset.act === "give") return;
    end();
    from = { what: el.dataset.drag, x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType === "touch" };
    if (from.touch) hold = setTimeout(start, 320);
    addEventListener("pointermove", onMove); addEventListener("pointerup", onUp);
    addEventListener("pointercancel", end); addEventListener("keydown", onKey, true);
  });
  root.addEventListener("click", e => { if (swallow) { e.preventDefault(); e.stopPropagation(); swallow = false; } }, true);
  root.addEventListener("contextmenu", e => { if (from?.touch) e.preventDefault(); });
  return end;
}
