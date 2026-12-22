"""One search at a time, started only when the browser asks for progress."""
import asyncio
import time
from unittest.mock import patch
import server


class _Req:
    async def json(self):
        return {"school": {"lessons": [{}]}, "options": {}}


def _start():
    return asyncio.run(server.solve_start(_Req()))["jobId"]


def _wait(check, sec=5):
    end = time.time() + sec
    while not check() and time.time() < end:
        time.sleep(0.02)
    assert check()


def _search(calls):
    def solve(*_, cancel_check, **__):
        calls.append(1)
        while not cancel_check():
            time.sleep(0.01)
        return {"stats": {"cpStatus": "FEASIBLE", "placed": 1, "unplaced": 0}}
    return solve


def test_jobs_take_turns_and_unasked_jobs_never_run():
    calls = []
    with patch.object(server.solver_cpsat, "build_and_solve", side_effect=_search(calls)):
        dropped, first, second, third = (_start() for _ in range(4))
        server.solve_status(first)
        _wait(lambda: len(calls) == 1)
        server.solve_status(second)
        time.sleep(0.1)
        server.solve_status(third)
        time.sleep(0.5)
        assert len(calls) == 1
        assert not server.solve_status(first)["queued"] and server.solve_status(second)["queued"]
        server.solve_cancel(first)
        _wait(lambda: len(calls) == 2)
        assert server.solve_status(first)["state"] == "cancelled"
        assert not server.solve_status(second)["queued"] and server.solve_status(third)["queued"]
        server.solve_cancel(third)
        _wait(lambda: server.solve_status(third)["state"] == "cancelled")
        server.solve_cancel(second)
        _wait(lambda: server.solve_status(second)["state"] == "cancelled")
        assert len(calls) == 2 and server._JOBS[dropped]["work"]


def test_a_search_nobody_watches_stops():
    calls = []
    with patch.object(server.solver_cpsat, "build_and_solve", side_effect=_search(calls)), \
         patch.object(server, "ABANDONED_SEC", 0.3):
        job = _start()
        server.solve_status(job)
        _wait(lambda: server._JOBS[job]["state"] == "cancelled")
