# Desk: shared rules for every worker

Chronexa is a free, browser-only school timetable planner used by busy Indian school coordinators. The owner rejected two looks: a plain white and teal one ("basic") and an indigo handloom one ("Woven": no blue, no patterned strip, no row of tabs under the bar). The chosen look is **Desk**: white and soft peach, deep plum, one coral main action, a labelled icon toolbar that keeps every tool one click away as in aSc, upright tabs beside the timetable, and the unplaced lessons tray at the bottom. File and class names still say "woven"; ignore that.

Read first: `css/woven.css` lines 1-105 (tokens, 11 subject families via `data-fam`), all of `css/desk.css` (the frame) and `js/ui/woven/palette.js`.

## Look
- Font: Anek Latin (`var(--woven-font)`), using its width axis (`font-stretch: 75%..125%`) for big condensed titles. No other font. No italics, no serif.
- Colours only from tokens: `--ind` plum (chosen, selected, headings bars), `--ind2 --ind3`, `--mar` coral with `--mar-ink` (THE one main action on a screen), `--mad` crimson (clash or delete only), `--sheet --surface --surface-2 --ink --mut --line --free`. No blue, indigo, teal, green-grey or raw greys as interface colours. Subject colours come from the families.
- No patterns, no gradient blobs, no glass, no emoji icons, no uppercase tracking labels, no boxes inside boxes, no rows of identical shadowed cards. Structure comes from size, colour blocks and alignment. Text never touches the edge of a box: at least 16px padding, or no box.
- Corners 8-14px, pills for buttons. One soft shadow at most, only for things that float.
- Plain short English. No jargon, no exclamation marks, no long dashes.
- Motion: 120-240ms, only to explain a change, off under prefers-reduced-motion.
- Everything that existed stays; new things are additions.

## Must hold
- Every function that exists today still exists and is reachable. Never remove a control, id, class, `data-*`, aria-label or visible label that a file in `e2e/` or `tests/` looks for: grep before renaming anything.
- Text contrast 4.5:1 or better in light and dark (`[data-theme="dark"]`). Focus visible. Click targets 32px desktop, 44px phone.
- Works at 1440x900, 1280x720, 1024x768 and 390x844 with no sideways page scroll.
- No `:has()` on page frames. No new packages. No web fonts from the internet. No change to `js/solver`, `js/xml`, `backend`, storage or file formats.
- Timetable data and names in the repo's sample are fictional. Never add real school data: the repository is public.
- Edit ONLY the files your job lists as yours. Need something elsewhere? Write it in your report.
- Do not push, do not change branches. Commit in your own folder only if your job says so.
- This server has 2 cores shared by three workers: one browser at a time, never the whole e2e suite. The coordinator runs that.

## Seeing your work
`npx vite build` then `npx vite preview --port PORT --strictPort &`, then
`node tools/ui/gallery.mjs PORT OUTDIR name,name [1440x900] [light|dark]` (names are in the script) and look at the PNGs. Build again after each change. Compare critically, fix, look again.
