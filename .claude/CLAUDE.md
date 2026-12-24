# CLAUDE.md

Project-specific guidance for AI coding agents.

<!-- ASTRYX:START -->
Astryx v0.1.4 · 149 components
CLI: run every command as `npx astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in your app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — discover, don't guess. Before writing UI:
1. `astryx build "<idea>"` — START HERE: returns a kit (closest [page] + [block]s + [component]s). No args = full playbook.
2. `astryx template <name> [--skeleton]` — scaffold the [page]/[block]s it named, or study their layout. Templates are reference code.
3. `astryx component <Name>` — props + examples for every component you use.

RULES:
- No <div> — components do all layout/spacing. Full page → AppShell; sidebar nav → SideNav.
- Frame first: pick the shell (AppShell / Layout+LayoutPanel) and budget regions in px BEFORE writing content (`astryx docs layout`).
- Dense data = rows (Table, List/Item) edge-to-edge — never Card-wrapped list items. Card = dashboard widgets, galleries, settings groups only.
- Status → StatusDot/Token; Badge only for counts and enumerated states, never decoration.
- Custom styling: component props first; else Tailwind utilities backed by tokens (bg-surface, text-primary, rounded-lg) via tailwind-theme.css. No raw hex/px.
- Tokens for every value (`astryx docs tokens`). Brand/accent via `astryx theme` — never override --color-* in :root.

MORE CLI:
  search "<query>"   find any component / hook / doc / template / block
  component --list   149 components by category
  template --list    page + block recipes
  docs <topic>       color, elevation, icons, illustrations, layout, migration, motion, principles, shape, spacing, styling, theme, tokens, typography
  swizzle <Name>     eject component source for deep customization
  upgrade --apply    run after any @astryxdesign/core bump
<!-- ASTRYX:END -->

## DeepSeek does the work, you check it
Standing instruction: to save Opus tokens, DeepSeek V4.1 Flash is the default worker, as Sonnet would be. You coordinate: plan, brief, check, finish.

- **Worker:** `python3 tools/deepseek_helper.py --work DIR "job" --minutes 20` works on real files in DIR (Word, Excel, PDF, code) and runs commands and tests there. Run it in the background; up to three at once. **Text only:** `python3 tools/deepseek_helper.py "task" --file x.txt --out y.txt`.
- **Give it** the producing work: drafting, editing, formatting, translating, summarising, data work, first audits, code and tests. **Do it yourself** only when briefing and checking would cost more than the job, or when DeepSeek has failed it twice.
- **Brief it well:** make a new folder with only the files it needs (source, template, the skill's rules and scripts). State the exact result, the limits and how it will be checked. It knows nothing else.
- **Always check, without redoing the work:** read the measured file list, open every changed file, run the real checks or tests yourself, look at rendered pages, and verify facts, answers, totals and syllabus. Send specific faults back once, then fix the rest yourself. Never pass on its report as fact.
- It cannot use the internet, keys or anything outside DIR. For code, give it a separate git worktree and review the diff. Never give it keys or real school, teacher or student data.
- Commits, merges and releases stay with you and follow the usual approval rules. If it is not set up or fails, do the work yourself and say so.
