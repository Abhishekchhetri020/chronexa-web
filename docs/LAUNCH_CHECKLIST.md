# Public launch checks

Run against the production Vite build with the bundled demo only. Use a fresh Chrome profile for the first visit.

| Check | Result | Evidence |
| --- | --- | --- |
| First load, demo, dialogs and Quick generation | Zero warnings, errors or exceptions | `e2e/launch.spec.js` records every page exception, console warning and error from before navigation through the solver result. Service workers are enabled so the initial install and reload are exercised. |
| Accessibility ≥ 95 | 100/100 | Lighthouse 12.8.2, local Chrome, mobile navigation on the landing page at baseline `570d605` before the CTA wording update |
| Best practices ≥ 95 | 100/100 | Same audit. No failing scored audits. |
| Metadata and manifest | Present on main | Description and theme color in `index.html`, 192 and 512 px PNGs in `dist/assets`, manifest at the build root. See M2-3 in `e2e/block-m2-ship-polish.spec.js`. |
| Start without a file | Passed in Chrome | New timetable offers a blank school or template. Open timetable invokes the file picker. Try demo opens All classes. |
| Missing link | Passed in Chrome | The launch test serves the built 404 document at a nested missing path as GitHub Pages does. The static test server alone has no custom error handler. |
| Density and Codes | Existing behavior | `e2e/editor-range.spec.js` changes zoom and opens the legend at 1440, 900 and 390 px. Use More on small screens. Focus keeps Codes and omits the grid-only zoom control. |

The tour opens Subjects, Classes, Classrooms (Rooms), Teachers, Lessons, Relations, Verification, Print preview, Substitutions, Statistics and Generate. It runs Quick in the browser and waits for the result.

## Verification record

On 13 December 2026 the production build and both launch tests passed locally in Chrome on port 17543 (1.5 minutes). The [first CI run](https://github.com/Abhishekchhetri020/chronexa-web/actions/runs/49038132864) also passed the build and Vitest steps. Check [PR 61](https://github.com/Abhishekchhetri020/chronexa-web/pull/61/checks) for the latest full-suite result.

## Reproduce

Run `npx vitest run` and `npx vite build`. With the built app served on localhost, use the installed Lighthouse CLI with `--only-categories=accessibility,best-practices --chrome-flags="--headless"`. The scores cover the landing page only. The full CI gate is the pull request's `static-check` job, including `npx playwright test`.
