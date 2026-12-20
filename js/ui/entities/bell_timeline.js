import { clockText } from "../../solver/resource_clock.js";

export const bellGuide="Weekday times take priority, followed by class times and the school default. A break or missing teaching period in either active schedule closes that slot.";
export function bellTimeline(bell) {
  const line=document.createElement("div");
  line.className="cx-bells";
  line.setAttribute("aria-label",bell?.name || "School schedule");
  for (const [i,p] of (bell?.periods||[]).entries()) {
    const part=document.createElement("span");
    const minute=n=>Number.isFinite(n)?clockText(n):"?";
    const title=document.createElement("b");
    title.textContent=p.isTeaching===false?"Break":"P"+(p.index??i+1);
    part.append(title,(p.starttime||minute(p.startMin))+"–"+(p.endtime||minute(p.endMin)));
    if (p.isTeaching===false) part.className="is-break";
    line.append(part);
  }
  if (!line.children.length) line.textContent="No periods defined. Add teaching periods before assigning this schedule.";
  return line;
}
