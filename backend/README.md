# Chronexa CP-SAT backend

Server-side timetable solver using **OR-Tools CP-SAT**. Drop-in for the app's
existing cloud path (`js/ui/solver_ui/backend_client.js`) — no app code changes,
just point `window.CHRONEXA_BACKEND_URL` at this server.

## Why
The in-browser JS solver is ~5× environment-sensitive and lands at 16-21 unplaced
on the demo (path-dependent local search across V8 environments). CP-SAT runs
natively, server-side, and reaches **950/951 (1 unplaced) in 60s** on the same
file — and can prove a bound. Measured on the bundled demo (951 cards):

| solver | unplaced |
|---|---|
| browser JS (worker) | 16-21 |
| node JS | 3 |
| **CP-SAT backend @60s** | **1** |
| **CP-SAT backend @120s** | **1** (bound still improving) |

## Run (local dev)
```bash
cd backend
python3.13 -m venv .venv
./.venv/bin/pip install -r requirements.txt
./.venv/bin/uvicorn server:app --host 127.0.0.1 --port 8088
```

Then in the app (browser console, or inject in index.html before the bundle):
```js
window.CHRONEXA_BACKEND_URL = "http://127.0.0.1:8088";
```
and pick **Run on cloud** in the Generate pre-launch dialog. The app POSTs
`{school, options}` to `/solve/start`, polls `/solve/status/{jobId}`, and applies
the returned assignment.

## API (what backend_client.js speaks)
- `POST /solve/start`  `{school, options}` → `{jobId}`
- `GET  /solve/status/{jobId}` → `{state: running|done|error|cancelled, progress:{iter,softScore,hardConflicts,durationMs}, result, error}`
- `POST /solve/cancel/{jobId}` → `{ok}`
- `GET  /health`
- `result` = `{status, assignment:[{lessonId,day,period,classroomId}], stats:{placed,unplaced,hardConflicts,softScore,...}, violations}`

### Options & solve behaviour
- `options.timeLimitSec` includes model construction and search. The client subtracts the time spent building a draft. Model construction and result extraction can still run beyond this target.
- `options.deterministic` selects one worker. `options.numWorkers` is bounded by `CHRONEXA_WORKERS` or the CPU count.
- `options.seed` sets the search seed. Wall-clock limits can change the outcome even with a fixed seed.
- The `build` value on `/health` is the first 16 hex digits of SHA-256 over the bytes of `server.py` followed by `solver_cpsat.py`. Compare it after a Space rebuild.

## Model (solver_cpsat.py)
- Each lesson expanded into `periodsPerWeek` cards; each card placed in ≤1 (day,period)
  slot — and one room for room-requiring lessons. Objective: maximize placed.
- Hard constraints mirror the JS FAIL semantics: teacher no-overlap; **group-aware**
  class no-overlap (two cards on a class conflict iff either is whole-class, or
  different divisions, or same group in a division); room no-overlap; fixed slots.
- **Warm-start hint** from `school.cards` (the saved/known solution) + **symmetry
  breaking** on interchangeable same-lesson cards — these two together take the 30s
  result from 921 → 948.

## Deploy (required for the GitHub Pages link to use cloud)
The deployed app is HTTPS; browsers **block** an HTTPS page from calling a local
`http://127.0.0.1` backend (Mixed-Content + Private Network Access). So `localhost`
testing works, but the GitHub link needs the backend on a **public HTTPS** URL.
Tunnels (cloudflared/localtunnel) are unreliable here (DNS-blocked / interstitial),
so deploy it:

```bash
# Fly.io (free tier). Dockerfile + fly.toml are in this dir.
fly launch --copy-config --now      # creates the app + first deploy
fly deploy                          # subsequent deploys
fly status                          # -> https://chronexa-solver.fly.dev
```
or Render: New → Web Service → this repo, root `backend/`, it auto-detects the
Dockerfile. Either gives an HTTPS URL.

Then point the app at it (works from the GitHub link too):
`https://abhishekchhetri020.github.io/chronexa-web/?backend=https://chronexa-solver.fly.dev`
(the `?backend=` param persists to localStorage). Tighten CORS in `server.py`
(`allow_origins`) to your Pages origin for production.

## Not yet modeled (incremental — add as needed)
Soft objectives (teacher gaps, subject spread), card relations (same-day / cannot-follow /
etc.), lab-doubles, per-class bell restrictions, max-per-day, subject daily limits.
The demo file doesn't exercise most of these; add them by mirroring `constraints.js`.
