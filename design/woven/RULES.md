# Woven: shared rules for every worker

Chronexa is a free, browser-only school timetable planner used by busy Indian school coordinators. The owner rejected the old look as "basic". He wants something modern, unmistakably its own, unlike aSc/Untis/EduPage, and very convenient. The chosen look is **Woven**: Indian handloom. Deep indigo frame, marigold for the one main action, madder red only for clashes, a thin handloom strip under the top bar, solid subject colours as "threads".

Read first: `css/woven.css` lines 1-130 (tokens, 11 subject families via `data-fam`), and `js/ui/woven/palette.js`.

## Look
- Font: Anek Latin (`var(--woven-font)`), including its width axis (`font-stretch: 75%..125%`) for big condensed titles. No other font. No italics, no serif.
- Colours only from tokens: `--ind --ind2 --ind3 --mar --mar-ink --mad --mad-ink --sheet --surface --surface-2 --ink --mut --line --free`. No teal, no green-grey, no raw greys. Marigold = the single main action on a screen. Madder = clash or delete only.
- The handloom pattern strip appears once per screen (the frame already has it). Do not use it as wallpaper.
- Avoid the generic look: no rows of identical shadowed cards, no gradient blobs, no glass, no emoji icons, no uppercase tracking labels, no boxes inside boxes. Structure comes from size, colour blocks and alignment. Text never sits in a white rectangle whose edge touches the letters: either padding of at least 16px or no box.
- Corners 8-12px for blocks, pills for buttons. One shadow at most, only for things that float.
- Plain short English in the interface. No jargon, no exclamation marks, no long dashes.
- Motion: 120-240ms, only to explain a change, off under prefers-reduced-motion.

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
