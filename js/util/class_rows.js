// aSc files store floor duty and supervision areas ("1st Floor", "2nd Floor",
// "3rd Floor") as classes. They are rows to show, but they are not real
// classes, so visible class counts leave them out.

const DUTY_CLASS = /floor|duty|dozor|supervis/i;

/** A class row (or a name) that is really a floor duty / supervision area. */
export function isDutyClass(cls) {
  return DUTY_CLASS.test(typeof cls === "string" ? cls : (cls?.name || ""));
}

/** The real classes of a school, floor duty rows left out. */
export function realClasses(school) {
  return (school?.classes || []).filter(c => !isDutyClass(c));
}

/** How many real classes the school has. */
export function realClassCount(school) {
  return realClasses(school).length;
}
