// Names are editable labels. Keep group/division IDs and memberships intact.
const normalized = value => String(value ?? "").trim().toLowerCase();

function divisionAliases(name, tag) {
  const aliases = [normalized(name)];
  if (tag != null && tag !== "") {
    const key = normalized(tag);
    aliases.push(/^\d+$/.test(key) ? `division ${key}` : key);
  }
  return aliases.filter(Boolean);
}

function renameTargets(school, kind) {
  const targets = [];
  const flatDivisions = school.divisions || [];
  const classNames = new Map((school.classes || []).map(cls => [cls.id, cls.name]));
  const divisionByGroup = new Map();
  for (const div of flatDivisions) {
    for (const id of div.groupids || []) {
      divisionByGroup.set(`${div.classId || div.classid}|${id}`, div);
    }
  }
  const add = (ref, key, classId, entity, division = "", aliases = []) => targets.push({
    ref, key, classId, className: classNames.get(classId) || classId || "Unassigned",
    division, aliases, entity, name: String(ref[key] ?? ""),
  });

  if (kind === "group") {
    for (const g of school.groups || []) {
      const classId = g.classId || g.classid;
      const tag = g.divisionTag ?? 0;
      const div = divisionByGroup.get(`${classId}|${g.id}`);
      const label = div?.name || div?.divisionTag || `Division ${tag}`;
      add(g, "name", classId, "groups", String(label),
        [...divisionAliases(label, tag), ...divisionAliases(div?.name, div?.divisionTag)]);
    }
  } else {
    for (const div of flatDivisions) {
      add(div, div.name == null ? "divisionTag" : "name", div.classId || div.classid, "divisions");
    }
  }

  for (const cls of school.classes || []) {
    for (const [index, div] of (cls.divisions || []).entries()) {
      if (kind === "division") {
        add(div, "name", cls.id, "classes");
        continue;
      }
      // Embedded divisions can lack a tag. Match by label, position, or a
      // linked flat division that contains one of the same group IDs.
      const tag = div.divisionTag ?? (div.id === "d_full" ? 0 : index + 1);
      const linked = (div.groups || []).map(g => divisionByGroup.get(`${cls.id}|${g.id}`)).filter(Boolean);
      const aliases = [...divisionAliases(div.name, tag),
        ...linked.flatMap(flat => divisionAliases(flat.name, flat.divisionTag))];
      for (const g of div.groups || []) {
        const flat = targets.find(row=>row.entity==="groups" && row.classId===cls.id && row.ref.id===g.id);
        if (flat) {
          flat.mirror = g;
          flat.aliases.push(...aliases);
          flat.division = div.name || flat.division;
        } else add(g, "name", cls.id, "classes", div.name || `Division ${tag}`, aliases);
      }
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
    const filterText = normalized(filter.value);
    const scope = /^\d+$/.test(filterText) ? `division ${filterText}` : filterText;
    const all = renameTargets(app.school, kind);
    changes = from && to && from !== to ? all.filter(row =>
      row.name === from && (!scope || row.aliases.includes(scope))) : [];
    destination.setCustomValidity("");
    const conflict = changes.find(row => all.some(other =>
      row.classId === other.classId &&
      (kind === "division" || row.aliases.some(alias => other.aliases.includes(alias))) &&
      normalized(other.name) === normalized(to) && other.ref !== row.ref && !changes.includes(other)));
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
    const classes = new Set(changes.map(row => row.classId));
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
          if (row.mirror) row.mirror.name = to;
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
