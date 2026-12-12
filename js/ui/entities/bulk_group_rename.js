// Names are editable labels. Keep group/division IDs and memberships intact.
function renameTargets(school, kind) {
  const targets = [];
  const classNames = new Map((school.classes || []).map(cls => [cls.id, cls.name]));
  const divisionByGroup = new Map();
  for (const div of school.divisions || []) {
    for (const id of div.groupids || []) {
      divisionByGroup.set(`${div.classId || div.classid}|${id}`, div.name || div.divisionTag);
    }
  }
  const add = (ref, key, cls, division, entity, scope) => targets.push({
    ref, key, cls, className: classNames.get(cls) || cls || "Unassigned",
    division, entity, scope: `${cls}|${scope}`, name: String(ref[key] ?? ""),
  });
  if (kind === "group") {
    for (const g of school.groups || []) {
      const cls = g.classId || g.classid;
      const tag = g.divisionTag || 0;
      const division = divisionByGroup.get(`${cls}|${g.id}`) || `Division ${tag}`;
      add(g, "name", cls, division, "groups", `flat:${tag}`);
    }
  } else {
    for (const div of school.divisions || []) {
      add(div, div.name == null ? "divisionTag" : "name", div.classId || div.classid,
        "", "divisions", "flat");
    }
  }
  for (const cls of school.classes || []) {
    for (const div of cls.divisions || []) {
      if (kind === "division") add(div, "name", cls.id, "", "classes", "embedded");
      else for (const g of div.groups || []) add(g, "name", cls.id, div.name, "classes", div.id);
    }
  }
  return targets;
}

export function openBulkGroupRename(kind, refresh) {
  const D = window.EntityDialog;
  const app = window.APP;
  const noun = kind === "group" ? "group" : "division";
  const source = D.el("input", { type:"text", "aria-label":"Current name", required:"required" });
  const destination = D.el("input", { type:"text", required:"required" });
  const filter = D.el("input", { type:"text", "aria-label":"Limit to division", placeholder:"All divisions" });
  const preview = D.el("div", { "aria-live":"polite", "aria-label":"Rename preview", role:"region", tabindex:"0" });
  preview.style.cssText = "max-height:16rem;overflow:auto";
  let changes = [];

  function updatePreview() {
    const from = source.value.trim();
    const to = destination.value.trim();
    const scope = filter.value.trim().toLowerCase();
    const all = renameTargets(app.school, kind);
    changes = from && to && from !== to ? all.filter(row =>
      row.name === from && (!scope || String(row.division).toLowerCase() === scope ||
        (row.entity === "groups" && `division ${row.ref.divisionTag || 0}` === scope))) : [];
    destination.setCustomValidity("");
    const conflict = changes.find(row => all.some(other =>
      row.scope === other.scope && other.name.toLowerCase() === to.toLowerCase() &&
      other.ref !== row.ref && !changes.includes(other)));
    preview.replaceChildren();
    if (conflict) {
      const message = `${to} already exists in ${conflict.className}${conflict.division ? ` · ${conflict.division}` : ""}.`;
      preview.appendChild(D.el("p", {}, message));
      destination.setCustomValidity(message);
      return;
    }
    if (!changes.length) {
      preview.appendChild(D.el("p", {}, from && to ? "No matching names to change." : "Enter both names to preview changes."));
      return;
    }
    const classes = new Set(changes.map(row => row.cls));
    preview.appendChild(D.el("p", {}, `${changes.length} ${noun}${changes.length === 1 ? "" : "s"} in ${classes.size} class${classes.size === 1 ? "" : "es"}`));
    const list = D.el("ul", {});
    for (const row of changes) {
      list.appendChild(D.el("li", {}, [row.className, row.division, `${row.name} → ${to}`].filter(Boolean).join(" · ")));
    }
    preview.appendChild(list);
  }

  for (const input of [source, destination, filter]) input.addEventListener("input", updatePreview);
  updatePreview();
  D.buildEditSheet({
    title: `Bulk rename ${noun}s`,
    fields: [
      { label:"Current name", control:source, helpText:"Matches the complete name across classes." },
      { label:"New name", control:destination },
      ...(kind === "group" ? [{ label:"Limit to division", control:filter, helpText:"Optional. Enter a division name or a tag such as Division 2." }] : []),
      { label:null, control:preview },
    ],
    onSave: () => {
      updatePreview();
      if (!destination.reportValidity() || !changes.length) return false;
      const to = destination.value.trim();
      app.mutate(`Bulk rename ${noun}s`, () => {
        for (const row of changes) {
          const before = { ...row.ref };
          row.ref[row.key] = to;
          app.audit.append({ entity:row.entity, op:"update", before, after:{ ...row.ref } });
        }
      });
      D.closeSheet();
      refresh();
      for (const entity of new Set(changes.map(row => row.entity))) {
        document.dispatchEvent(new CustomEvent("entity:changed", { detail:{ entity } }));
      }
    },
  });
}
