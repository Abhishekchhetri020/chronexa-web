"""
Chronexa solver backend (FastAPI + OR-Tools CP-SAT).

Implements the contract that js/ui/solver_ui/backend_client.js speaks:
  POST /solve/start   {school, options}            -> {jobId}
  GET  /solve/status/{jobId}                        -> {state, progress, result, error}
  POST /solve/cancel/{jobId}                        -> {ok}
  GET  /health                                      -> {ok}

Set window.CHRONEXA_BACKEND_URL in the app to this server's URL.

Run:  ./.venv/bin/uvicorn server:app --host 0.0.0.0 --port 8088
"""
import os
import hashlib
from pathlib import Path
import threading
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

import solver_cpsat

app = FastAPI(title="Chronexa CP-SAT backend")

# CORS: the static app is served from GitHub Pages (and localhost during dev).
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],          # tighten to the Pages origin in production
    allow_methods=["*"],
    allow_headers=["*"],
)

# jobId -> dict(state, progress, result, error, cancel_event)
_JOBS = {}
_LOCK = threading.Lock()
# One search at a time: two at once on this small machine starve each other and
# the web server, so new requests time out while abandoned searches run on.
_QUEUE = []   # job ids; the first one is searching
# A browser asks for progress about once a second, or once a minute from a
# hidden tab. After this long without a question nobody is waiting.
ABANDONED_SEC = float(os.environ.get("CHRONEXA_ABANDONED_SEC", 150))


def _run_job(job_id, school, options):
    job = _JOBS[job_id]

    def stopped():
        return job["cancel"].is_set() or time.time() - job["seen"] > ABANDONED_SEC

    _QUEUE.append(job_id)
    try:
        while _QUEUE[0] != job_id:
            if stopped():
                job["state"] = "cancelled"
                return
            time.sleep(0.2)
        job["queued"] = False
        _solve(job, school, options, stopped)
    finally:
        _QUEUE.remove(job_id)


def _solve(job, school, options, stopped):
    t0 = time.time()

    total_cards = None

    def progress_total_fn(total):
        nonlocal total_cards
        total_cards = total
        progress_fn(0, 0)

    def progress_fn(placed, ms):
        with _LOCK:
            job["progress"] = {
                "iter": placed, "placed": placed, "totalCards": total_cards, "softScore": 0, "hardConflicts": 0,
                "durationMs": int((time.time() - t0) * 1000),
            }

    # The client may have spent part of the budget on a local draft.
    # Never increase it to a server-wide minimum.
    try:
        time_limit = max(0.01, float(options.get("timeLimitSec", 60)))
        capacity = max(1, int(os.environ.get("CHRONEXA_WORKERS", os.cpu_count() or 4)))
        workers = 1 if options.get("deterministic") else min(
            capacity, max(1, int(options.get("numWorkers") or capacity)))
        result = solver_cpsat.build_and_solve(
            school,
            time_limit_sec=time_limit,
            num_workers=workers,
            seed=int(options.get("seed", 1)),
            progress_fn=progress_fn,
            progress_total_fn=progress_total_fn,
            cancel_check=stopped,
        )
        with _LOCK:
            if stopped():
                job["state"] = "cancelled"
            elif result["stats"]["cpStatus"] not in ("OPTIMAL", "FEASIBLE"):
                status = result["stats"]["cpStatus"]
                job["state"] = "error"
                job["error"] = (
                    "The model is infeasible. Review required rules and locked lessons."
                    if status == "INFEASIBLE" else
                    "Search incomplete. Try a longer time limit."
                    if status == "UNKNOWN" else
                    f"The solver could not process the model ({status})."
                )
            else:
                job["state"] = "done"
                job["result"] = result
                job["progress"] = {
                    "iter": result["stats"]["placed"],
                    "placed": result["stats"]["placed"],
                    "totalCards": result["stats"]["placed"] + result["stats"]["unplaced"],
                    "softScore": 0,
                    "hardConflicts": result["stats"]["unplaced"],
                    "durationMs": int((time.time() - t0) * 1000),
                }
    except Exception as e:  # noqa: BLE001 - surface any model error to the client
        with _LOCK:
            job["state"] = "error"
            job["error"] = f"{type(e).__name__}: {e}"


# A Space can be rebuilt without changing the Space repository revision.
# Identify the actual Python sources loaded by this process.
_BUILD = hashlib.sha256(Path(__file__).read_bytes() + Path(solver_cpsat.__file__).read_bytes()).hexdigest()[:16]


@app.get("/health")
def health():
    return {"ok": True, "jobs": len(_JOBS), "build": _BUILD, "cardPatternVersion": 1, "weekdayBells": True}


@app.post("/solve/start")
async def solve_start(req: Request):
    body = await req.json()
    school = body.get("school")
    options = body.get("options") or {}
    if not school or not school.get("lessons"):
        return {"error": "missing school.lessons"}
    job_id = uuid.uuid4().hex
    _JOBS[job_id] = {
        "state": "running",
        "progress": {"iter": 0, "softScore": 0, "hardConflicts": 0, "durationMs": 0},
        "result": None,
        "error": None,
        "cancel": threading.Event(),
        "queued": True,
        "seen": time.time(),
        # Started by the first status request, so the reply with the job id is
        # never held up by the search, and a browser that gave up starts nothing.
        "work": (school, options),
    }
    return {"jobId": job_id}


@app.get("/solve/status/{job_id}")
def solve_status(job_id: str):
    job = _JOBS.get(job_id)
    if not job:
        return {"state": "error", "error": "unknown jobId"}
    with _LOCK:
        job["seen"] = time.time()
        work, job["work"] = job["work"], None
        if work:
            threading.Thread(target=_run_job, args=(job_id, *work), daemon=True).start()
        return {
            "state": job["state"],
            "queued": job["queued"],
            "progress": job["progress"],
            "result": job["result"],
            "error": job["error"],
        }


@app.post("/solve/cancel/{job_id}")
def solve_cancel(job_id: str):
    job = _JOBS.get(job_id)
    if job:
        job["cancel"].set()
    return {"ok": True}
