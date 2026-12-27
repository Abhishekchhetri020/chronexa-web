// One rule for "this name is already used", shared by the entity dialogs for
// adding and renaming. Case and runs of spaces do not matter; a record never
// conflicts with itself, so renaming "Maths" to "MATHS" is allowed.

export function nameKey(name) {
  return String(name == null ? "" : name).trim().replace(/\s+/g, " ").toLowerCase();
}

/** Is `name` used by another record in `list`? `selfId` is the record being renamed. */
export function nameTaken(list, name, selfId) {
  const key = nameKey(name);
  if (!key) return false;
  return (list || []).some(x => x && x.id !== selfId && nameKey(x.name) === key);
}
