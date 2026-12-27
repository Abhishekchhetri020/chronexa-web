/* The timetable editor's way into Substitution: leave a copy of the open
 * timetable there, then go to that page. The editor's own file is not changed. */
export async function openSubstitution(school = window.APP?.school) {
  const { handOff } = await import("./core/store.js");
  if (!(school?.cards || []).some(c => c.day != null && c.period)) throw new Error("Put some lessons on the timetable first. Then Substitution can cover them.");
  await handOff(school);
  location.href = "./substitution.html?from=timetable";
}
