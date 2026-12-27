/* Shortcuts are written "⇧⌘S" in the code and shown the way this computer names them. */
const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "");
export const keyText = (text, onMac = mac) => onMac ? text
  : text.replace(/⇧⌘|⌘⇧/g, "Ctrl Shift ").replace(/⌘/g, "Ctrl ");
