import { expect, test } from "vitest";
import { keyText } from "../js/ui/core/keys.js";

test("shortcuts read the way the computer names them", () => {
  expect(["⌘K", "⇧⌘S", "⌘⇧Z", "Esc"].map(k => keyText(k, false))).toEqual(["Ctrl K", "Ctrl Shift S", "Ctrl Shift Z", "Esc"]);
  expect(keyText("⇧⌘S", true)).toBe("⇧⌘S");
});
