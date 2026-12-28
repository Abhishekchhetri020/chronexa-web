/* Lets a box be moved by its header, like a window: mouse, finger, pen or
 * arrow keys. The whole header always stays on screen, so a box is never lost. */
const SMALL = 720; // boxes fill a phone's width, so there is nowhere to move to

export function makeMovable(box, handle) {
  let x = 0, y = 0;
  const place = (nx, ny) => {
    const r = box.getBoundingClientRect(), h = handle.getBoundingClientRect();
    // Where the box would sit if it had not been moved.
    const left = r.left - x, top = h.top - y;
    const keep = Math.min(160, r.width);
    x = Math.round(Math.max(keep - r.width - left, Math.min(innerWidth - keep - left, nx)));
    y = Math.round(Math.max(-top, Math.min(innerHeight - h.height - top, ny)));
    box.style.translate = x || y ? `${x}px ${y}px` : "";
  };
  handle.classList.add("is-handle");
  handle.tabIndex = 0;
  handle.setAttribute("role", "group");
  handle.setAttribute("aria-label", "Move this box: drag, or use the arrow keys");

  handle.addEventListener("pointerdown", ev => {
    if (ev.button !== 0 || innerWidth <= SMALL || ev.target.closest("button,input,select,textarea,a,label")) return;
    ev.preventDefault();
    handle.focus({ preventScroll: true });
    const from = { px: ev.clientX, py: ev.clientY, x, y };
    handle.setPointerCapture?.(ev.pointerId);
    handle.classList.add("is-moving");
    const move = e => { if (e.pointerId === ev.pointerId) place(from.x + e.clientX - from.px, from.y + e.clientY - from.py); };
    const stop = e => {
      if (e.pointerId !== ev.pointerId) return;
      handle.classList.remove("is-moving");
      for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) handle.removeEventListener(t, stop);
      handle.removeEventListener("pointermove", move);
    };
    handle.addEventListener("pointermove", move);
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(t, stop);
  });
  handle.addEventListener("dblclick", ev => { if (!ev.target.closest("button")) place(0, 0); });
  handle.addEventListener("keydown", ev => {
    const step = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[ev.key];
    if (!step || ev.target !== handle || innerWidth <= SMALL) return;
    ev.preventDefault();
    place(x + step[0], y + step[1]);
  });
  const refit = () => {
    if (!box.isConnected) return window.removeEventListener("resize", refit);
    if (innerWidth <= SMALL) { x = y = 0; box.style.translate = ""; } else place(x, y);
  };
  window.addEventListener("resize", refit);
}
