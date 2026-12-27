/* When no free teacher is a good choice: two teachers changing places in a
 * chain, or a way that needs nobody. Each line says what happens to whom. */
import { tidyName } from "../../ui/editor/card_labels.js";
import { esc } from "../core/kit.js";

const Sub = () => window.Substitution;

export function ways(d, slot) {
  const chains = Sub().chainOptions(d.school, d.plan, slot), ideas = Sub().moveIdeas(d.school, d.plan, slot);
  const item = (act, i, title, line, kind) => `<li><div><b>${esc(title)}</b><small>${esc(line)}</small></div><button type="button" class="sb-btn" data-act="${act}" data-id="${i}" data-k="${act}:${i}" aria-label="${esc(`Use this: ${title}`)}">${kind}</button></li>`;
  const chain = chains.map((c, i) => item("chain", i, `${c.teacher} takes this`,
    `${c.otherTeacher} takes ${c.teacher}'s ${d.brief(c.lesson.classIds)} ${tidyName(c.lesson.subject)}.`, "Use this"));
  const idea = ideas.map((m, i) => m.kind === "bring"
    ? item("idea", i, `Bring ${tidyName(m.subject)} from period ${m.fromPeriod}`, `${m.teacher} teaches ${m.classSection} now, so period ${m.fromPeriod} is left free. This lesson is dropped.`, "Use this")
    : item("idea", i, m.kind === "end" ? `Let ${m.classSection} finish early` : `Let ${m.classSection} start late`,
      m.kind === "end" ? `This lesson is cancelled and ${m.classSection} leaves before period ${m.period}.` : `This lesson is cancelled and ${m.classSection} comes in after period ${m.period}.`, "Use this"));
  return `${chain.length ? `<h3>Two teachers in a chain</h3><ul class="dy-ways">${chain.join("")}</ul>` : ""}${idea.length ? `<h3>No one needed</h3><ul class="dy-ways">${idea.join("")}</ul>` : ""}`;
}

/** The buttons of those lines. `h` is the day screen: { ctx, state, onSlot, toast, focus }. */
export function actions(h) {
  const use = (label, i, list, apply, say) => {
    const key = h.state().open.key;
    let said = null, done = false;
    h.onSlot(label, key, (plan, slot) => {
      const choice = list(plan, slot)[Number(i)];
      const result = choice ? apply(plan, slot, choice) : { ok: false, reason: "That choice is no longer there." };
      if (!result.ok) { said = result.reason; return false; }
      done = say(choice);
    });
    h.toast(said || done, said ? { tone: "bad" } : { undo: true });
    h.focus("ptitle");
  };
  return {
    chain: i => use("Chain cover", i, (plan, slot) => Sub().chainOptions(h.ctx().school, plan, slot),
      (plan, slot, c) => Sub().applyChain(h.ctx().school, plan, slot.slotKey, c), c => `${c.teacher} takes this, and ${c.otherTeacher} takes their lesson.`),
    idea: i => use("Cover without a teacher", i, (plan, slot) => Sub().moveIdeas(h.ctx().school, plan, slot),
      (plan, slot, m) => Sub().applyMove(h.ctx().school, plan, slot.slotKey, m), m => m.kind === "bring" ? `${tidyName(m.subject)} moved to period ${m.period}.` : `${m.classSection} ${m.kind === "end" ? "finishes early" : "starts late"}.`),
    unchain: () => {
      h.onSlot("Take back the chain", h.state().open.key, (plan, slot) => Sub().undoChain(plan, slot.slotKey));
      h.toast("The chain is taken back.", { undo: true });
      h.focus("ptitle");
    },
  };
}
