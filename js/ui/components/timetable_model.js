// Decorative layers only. The timetable walkthrough uses LandingDemo.
export function mountTimetableModel() {
  const field = document.getElementById("lx-field");
  if (!field || field.childElementCount) return;
  const hero = field.closest(".lx-hero");
  const library = document.querySelector(".lx-library");
  const rand = i => {
    const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  field.innerHTML = Array.from({ length: 32 }, (_, i) =>
    `<i style="left:${rand(i)*100}%;top:${rand(i+60)*54}%;animation-delay:-${rand(i+120)*6}s"></i>`
  ).join("");

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) entry.target.classList.toggle("in-view", entry.isIntersecting);
    });
    observer.observe(hero);
    observer.observe(library);
  }
}
