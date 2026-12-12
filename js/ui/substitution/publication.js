import { getPublication, publicationContent, publicationIsCurrent } from "./lifecycle_model.js";

function publicationTable(el, published) {
  return el("table", { class: "chrx-sub-table" },
    el("thead", null, el("tr", null,
      ...["Period", "Class", "Subject", "Original teacher", "Change"].map((name) => el("th", null, name)))),
    el("tbody", null, ...published.rows.map((row) => el("tr", null,
      ...[row.period, row.className, row.subject, row.original, row.action].map((name) => el("td", null, name || "—"))))),
  );
}

function publicationHtml(published, { el, esc }) {
  const acting = published.acting.map((row) => el("li", null, `${row.className} — ${row.teacher}`));
  const table = publicationTable(el, published).outerHTML;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Substitutions · ${esc(published.date)}</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;color:#172033;max-width:56rem;margin:auto;padding:1rem}
table{border-collapse:collapse;width:100%;text-align:left}
th,td{padding:.5rem;border-bottom:1px solid #b9c1cc;vertical-align:top}
h1{line-height:1.2} .table{overflow:auto}
@page{size:A4 portrait;margin:12mm 10mm}
@media print{body{padding:0}tr{break-inside:avoid} .table{overflow:visible}}
</style></head><body><h1>Daily substitutions</h1>
<p><strong>${esc(published.schoolName)}</strong> · ${esc(published.date)}</p>
<p>Staff copy. Tell the coordinator whether you can cover your assignments.</p>
<div class="table">${table}</div>
${acting.length ? `<h2>Acting class teachers</h2><ul>${acting.map((li) => li.outerHTML).join("")}</ul>` : ""}
</body></html>`;
}

function download(published, ui) {
  const url = URL.createObjectURL(new Blob([publicationHtml(published, ui)], { type: "text/html;charset=utf-8" }));
  const link = ui.el("a", { href: url, download: `substitutions-${published.date}.html` });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const RESPONSES = { pending: "Awaiting response", confirmed: "Confirmed", declined: "Declined" };

export function renderPublication(host, school, plan, ui) {
  const { el } = ui;
  const content = publicationContent(school, plan);
  const published = getPublication(school, plan.date);
  const current = publicationIsCurrent(published, content);
  const confirmed = current && !!published.confirmedAt;
  const section = el("section", { class: "chrx-sub-lifecycle" },
    el("h3", null, `Publish substitutions for ${plan.date}`),
    el("p", null, "Published copies and teacher responses are saved with this timetable in this browser. Share the HTML file or a printout yourself, then record each teacher’s reply here. Responses are not sent or synced to other devices."),
  );
  const publish = el("button", { type: "button", class: "chrx-sub-btn chrx-sub-btn--primary",
    onclick: () => { ui.publishDay(plan.date); ui.renderTab("publish"); },
  }, published ? "Publish updated day" : "Publish day");
  const empty = !content.rows.length && !content.acting.length;
  publish.disabled = current || empty;
  const confirm = el("button", { type: "button", class: "chrx-sub-btn",
    onclick: () => { ui.publishDay(plan.date, { confirm: true }); ui.renderTab("publish"); },
  }, "Confirm day");
  confirm.disabled = confirmed || empty;
  const open = plan.slots.filter((slot) => slot.status === "PENDING" || slot.status === "RESCHEDULE").length;
  section.appendChild(el("div", { class: "chrx-sub-row", role: "status" },
    el("span", { class: "chrx-sub-day-state", "data-confirmed": String(confirmed) },
      confirmed ? "Confirmed" : "Draft"),
    confirm, publish,
    el("span", null, current ? "Published in this browser." : published
      ? "The plan has changed. Publishing again starts a new set of responses."
      : open ? `${open} ${open === 1 ? "lesson still needs" : "lessons still need"} a substitute.` : "Ready to review before sharing."),
  ));
  if (!confirmed && !empty) {
    section.appendChild(el("p", null, "Confirm day publishes the current plan and marks it confirmed. Changes return the day to Draft."));
  }
  if (published) {
    section.appendChild(el("div", { class: "chrx-sub-row" },
      el("button", { type: "button", class: "chrx-sub-btn", onclick: () => download(published, ui) }, "Download staff HTML"),
      el("button", { type: "button", class: "chrx-sub-btn", onclick: () => window.print() }, "Print published copy"),
    ));
    const memo = el("div", { class: "chrx-sub-memo", id: "chrx-sub-memo-print" },
      el("header", { class: "chrx-sub-memo__head" },
        el("h1", null, "DAILY SUBSTITUTIONS"),
        el("div", { class: "chrx-sub-memo__meta" }, published.schoolName, " · ", published.date)),
      el("div", { class: "chrx-sub-publication-table chrx-sub-scroll-region",
        role: "region", "aria-label": "Published substitution changes" }, publicationTable(el, published)),
    );
    if (published.acting.length) memo.appendChild(el("div", null,
      el("h2", { class: "chrx-sub-memo__h2" }, "Acting class teachers"),
      el("ul", null, ...published.acting.map((row) => el("li", null, `${row.className} — ${row.teacher}`))),
    ));
    section.appendChild(memo);
    section.appendChild(el("h3", null, "Teacher responses"));
    if (!published.teachers.length) section.appendChild(el("p", null, "No teachers need to reply for this copy."));
    for (const teacher of published.teachers) {
      const group = el("fieldset", { class: "chrx-sub-response" }, el("legend", null, teacher.name));
      group.disabled = !current;
      for (const [value, label] of Object.entries(RESPONSES)) {
        const input = el("input", { type: "radio", name: `response-${teacher.id}`, value,
          onchange: () => {
            if (!ui.respondToDay(plan.date, teacher.id, value)) ui.renderTab("publish");
          },
        });
        input.checked = value === (published.responses[teacher.id] || "pending");
        group.appendChild(el("label", null, input, label));
      }
      section.appendChild(group);
    }
  } else if (content.rows.length || content.acting.length) {
    section.appendChild(el("div", { class: "chrx-sub-tablewrap chrx-sub-publication-table chrx-sub-scroll-region",
      role: "region", "aria-label": "Substitution changes" }, publicationTable(el, content)));
  } else {
    section.appendChild(el("p", null, "Add an absence or change a lesson for this date before publishing."));
  }
  host.appendChild(section);
}
