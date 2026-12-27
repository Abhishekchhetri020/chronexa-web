/* The staff room screen: today's changes on a television, large enough to read
 * from across the room. Current period first; long days turn their own pages.
 * Esc or a tap leaves. It only reads, so it can stay open in its own tab. */
import "../../../css/subs/screen.css";
import { esc, longDate, clock, todayYmd, nextSchoolDay } from "../core/kit.js";
import { periodClockInterval } from "../../solver/weekday_bells.js";
import { read } from "./notice.js";

const TURN = 12000;
let ctx = null, root = null, pages = [], page = 0, turner = 0, ticker = 0, shown = "", pinned = false;

const minutesNow = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
const time = () => { const n = new Date(); return `${n.getHours()}:${String(n.getMinutes()).padStart(2, "0")}`; };

/** The period running now, or the next one. Null on another date or after school. */
function nowPeriod(d) {
  if (ctx.date !== todayYmd()) return null;
  const S = ctx.school, last = Math.max(0, ...d.periods);
  for (let p = 1; p <= last; p++) {
    const at = periodClockInterval(S, S.classes?.[0]?.id, d.day, p);
    if (at && minutesNow() < at[1]) return p;
  }
  return null;
}

/** What to show, in order: from the current period on, then the ones gone by. */
function lines() {
  const d = read(ctx), day = d.plan.day;
  const periods = [...new Set(d.rows.map(r => r.period))].sort((a, b) => a - b);
  const now = nowPeriod({ periods, day });
  const ordered = now ? [...periods.filter(p => p >= now), ...periods.filter(p => p < now)] : periods;
  return ordered.flatMap(p => {
    const rows = d.rows.filter(r => r.period === p);
    const head = { head: true, period: p, time: clock(ctx.school, rows[0].classId, day, p), now: p === now, past: !!now && p < now };
    return [head, ...rows.map(r => ({ ...r, past: head.past }))];
  });
}

const headHtml = (h, again) => `<h2 class="${h.now ? "is-now" : ""}${h.past ? " is-past" : ""}">Period ${h.period}<small>${esc(h.time)}${h.now ? ", now or next" : h.past ? ", over" : ""}${again ? ", continued" : ""}</small></h2>`;
function rowHtml(r) {
  const who = r.cancelled ? "Cancelled" : r.uncovered ? "Not yet given" : r.chosen ? r.chosen.teacher : r.said;
  const extra = [r.chosen && r.originalTeacher && !r.own ? `for ${r.originalTeacher}` : "", r.newRoom ? `in ${r.newRoom}` : r.roomChange ? "room to be told" : "", r.movedFrom != null ? `was period ${r.movedFrom}` : "", r.supervised ? "watching only" : ""].filter(Boolean).join(", ");
  return `<div class="tv-row${r.past ? " is-past" : ""}${r.uncovered ? " is-open" : ""}"><b class="tv-class">${esc(r.classSection)}</b><span class="tv-subject">${esc(r.subject)}</span><b class="tv-who">${esc(who)}</b><span class="tv-note">${esc(extra)}</span></div>`;
}

/** Fill pages by measuring: a period that runs over repeats its heading. */
function paginate(items) {
  const body = root.querySelector(".tv-body");
  body.innerHTML = "";
  const out = [];
  let head = null, html = "";
  const fits = next => { body.innerHTML = next; return body.scrollHeight <= body.clientHeight + 1; };
  for (const item of items) {
    if (item.head) head = item;
    const piece = item.head ? headHtml(item) : rowHtml(item);
    if (!html || fits(html + piece)) { html += piece; continue; }
    // A heading never ends a page on its own.
    const alone = head && html.endsWith(headHtml(head));
    out.push(alone ? html.slice(0, -headHtml(head).length) : html);
    html = item.head ? piece : headHtml(head, !alone) + piece;
  }
  if (html) out.push(html);
  return out.filter(Boolean);
}

function show(n) {
  page = pages.length ? n % pages.length : 0;
  root.querySelector(".tv-body").innerHTML = pages[page] || `<p class="tv-none">No changes ${ctx.date === todayYmd() ? "today" : "on this day"}.</p>`;
  root.querySelector(".tv-page").textContent = pages.length > 1 ? `Page ${page + 1} of ${pages.length}` : "";
}
function build() {
  const items = lines();
  root.querySelector(".tv-school").textContent = ctx.ws.name;
  root.querySelector(".tv-date").textContent = longDate(ctx.date);
  root.querySelector("h1").textContent = ctx.date === todayYmd() ? "Today's changes" : "Changes to lessons";
  root.querySelector(".tv-clock").textContent = time();
  pages = paginate(items);
  shown = stamp(items);
  show(0);
  clearInterval(turner);
  if (pages.length > 1) turner = setInterval(() => show(page + 1), TURN);
}
const stamp = items => JSON.stringify(items.map(i => (i.head ? [i.period, i.now, i.past] : [i.slotKey, i.said, i.classSection, i.newRoom, i.period])));

/** The clock, and once the period or the day moves on, the order. */
function tick() {
  if (!root?.isConnected) return;
  const today = todayYmd();
  // A screen left on overnight moves to the new morning by itself.
  if (!pinned && ctx.date < today) return ctx.setDate(nextSchoolDay(ctx.school, today) || today, "screen");
  root.querySelector(".tv-clock").textContent = time();
  if (stamp(lines()) !== shown) build();
}

const leave = () => ctx.go("notice", { date: ctx.date });
const onKey = e => { if (e.key === "Escape") { e.preventDefault(); leave(); } };
const onSize = () => build();
// Leaving the browser's full screen (Esc there) leaves this screen too.
const onFull = () => { if (!document.fullscreenElement) leave(); };

export const screenView = {
  render(host, context, params = {}) {
    ctx = context;
    pinned = !!params.pin;
    if (!root?.isConnected) {
      root = document.createElement("div");
      root.className = "tv";
      root.innerHTML = `<header><div><p class="tv-school"></p><h1 tabindex="-1">Today's changes</h1></div><p class="tv-date"></p><p class="tv-clock" role="timer"></p></header>
        <div class="tv-body"></div>
        <footer><button type="button" class="tv-leave">Leave the screen (Esc or tap)</button><p class="tv-page" role="status"></p></footer>`;
      root.addEventListener("click", leave);
      host.append(root);
      document.addEventListener("keydown", onKey);
      addEventListener("resize", onSize);
      document.addEventListener("fullscreenchange", onFull);
      ticker = setInterval(tick, 5000);
      build();
      // Heights depend on the typeface, which may still be on its way.
      document.fonts?.ready.then(() => { if (root?.isConnected) build(); });
    } else build();
  },
  leave() {
    clearInterval(turner); clearInterval(ticker);
    document.removeEventListener("keydown", onKey);
    removeEventListener("resize", onSize);
    document.removeEventListener("fullscreenchange", onFull);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    root = null;
  },
};
