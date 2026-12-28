/** A CSV has only text: a spreadsheet reads a cell starting = + - @ (or tab/CR) as a formula.
 * An apostrophe stops that. An .xlsx file marks its text as text, so it must not have one:
 * the apostrophe would show. A dash alone is only a dash. */
export function safeCell(value) {
  return typeof value === "string" && /^[=+\-@\t\r]./s.test(value) ? `'${value}` : value;
}
