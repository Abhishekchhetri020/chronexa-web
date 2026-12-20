// Safari does not focus a button when it is clicked; Chrome and Firefox do.
// Windows here remember the focused element so they can return to it, so give
// Safari the same behaviour. Elsewhere the button already has focus by now.
let wanted = null;
window.addEventListener("mousedown", e => {
  const button = e.button === 0 && e.target.closest?.("button");
  // A control that cancels mousedown keeps focus where it was on purpose.
  wanted = button && !e.defaultPrevented ? button : null;
});
window.addEventListener("click", e => {
  const button = wanted;
  wanted = null;
  if (!button || button.disabled || !button.contains(e.target)) return;
  const active = document.activeElement;
  if (active !== button && (!active || active.contains(button))) button.focus({ preventScroll: true });
}, true);
