"""Check that the HTTP adapter honours caller budgets and deployment limits."""
from threading import Event
from unittest.mock import patch
import server


def test_budget():
    assert len(server.health()["build"]) == 16
    for deterministic, workers in [(False, 2), (True, 1)]:
        with patch.dict(server._JOBS, {"test": {"cancel": Event()}}), \
             patch.dict(server.os.environ, {"CHRONEXA_WORKERS": "2"}), \
             patch.object(server.solver_cpsat, "build_and_solve") as solve:
            solve.return_value = {"stats": {"cpStatus": "FEASIBLE", "placed": 1, "unplaced": 0}}
            server._run_job("test", {}, {"timeLimitSec": 4, "numWorkers": 12,
                                         "deterministic": deterministic})
            assert solve.call_args.kwargs["time_limit_sec"] == 4
            assert solve.call_args.kwargs["num_workers"] == workers
            assert server._JOBS["test"]["state"] == "done"


if __name__ == "__main__":
    test_budget()
