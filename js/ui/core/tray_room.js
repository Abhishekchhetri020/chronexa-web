/* The room a raised tray takes from the timetable, in pixels. It is written only
 * on the parts that use it: on their parent it would be inherited by every lesson,
 * and all of them were restyled each time the tray moved. A rule, not inline
 * styles, because the grid is drawn again and again. */
const USERS = ".chrx-grid-scroll, .chrx-class-rail__list, #chrx-main::after";
let room = 0, sheet = null;
export const trayRoom = () => room;
export function setTrayRoom(px) {
  px = Math.max(0, Math.round(px) || 0);
  if (px === room) return;
  room = px;
  sheet ||= document.head.appendChild(Object.assign(document.createElement("style"), { id: "chrx-tray-room" }));
  sheet.textContent = px ? `${USERS} { --chrx-tray-space: ${px}px; }` : "";
}
