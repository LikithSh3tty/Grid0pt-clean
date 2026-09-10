"""Tests for stopping a run that is already under way.

A proof over angles is opt-in and slow by construction, and how slow depends on
the cell: tens of seconds at a coarse grid, hours at a fine one on the same
outline. Without a way out, the only remedy is killing the server -- so the
searches take a cancel callable, the service passes one down, and the endpoint
wires it to a job id the client can name.

What is NOT tested here is how long cancelling takes. The check sits between
angle windows, so the wait is one window, and a test that pinned a number would
be pinning the speed of the machine it runs on.
"""
import concurrent.futures
import math
import time

import pytest
from fastapi.testclient import TestClient

from grid_packer import GridPacker, SearchCancelled
from packer_service import _cache_info, run_packing
from server import app
from shapely.geometry import Polygon

client = TestClient(app)

ROOM = [(0, 0), (12, 0), (12, 9), (0, 9)]
#: A polygonised disc: the boundary curves, so the count barely varies with the
#: angle, nothing prunes on quality and the search runs long enough to be worth
#: interrupting.
DISC = [(6 * math.cos(2 * math.pi * i / 32), 6 * math.sin(2 * math.pi * i / 32))
        for i in range(32)]


def cancel_after(n):
    """A cancel callable that says stop from its nth call onwards."""
    state = {"calls": 0}

    def cancelled():
        state["calls"] += 1
        return state["calls"] > n

    return cancelled


def test_a_rotation_proof_stops_when_the_caller_asks():
    # A fine cell on a curved outline: the bound is weak, so the search cannot
    # close in a single window and there is genuinely something to interrupt.
    packer = GridPacker(Polygon(DISC), [], cell_width=1.0, cell_height=1.0)

    with pytest.raises(SearchCancelled):
        packer.certify_rotation(cancel=cancel_after(1))


def test_a_partial_proof_stops_when_the_caller_asks():
    packer = GridPacker(Polygon(DISC), [], cell_width=2.0, cell_height=2.0)

    with pytest.raises(SearchCancelled):
        packer.certify_partials(cancel=cancel_after(1))


def test_a_search_nobody_cancels_is_unaffected():
    """The default path must not change: no callable, no behaviour change."""
    packer = GridPacker(Polygon(ROOM), [], cell_width=3.0, cell_height=3.0)

    best, certificate = packer.certify_rotation(cancel=lambda: False)

    assert best.complete == 12
    assert certificate.exhausted is True


def test_the_service_passes_the_cancel_down():
    with pytest.raises(SearchCancelled):
        run_packing(DISC, [], 1.0, 1.0, True, True, cancel=cancel_after(1))


def test_a_cancelled_run_is_not_remembered_as_an_answer():
    """A half-finished search must not reach the cache: the next caller would
    be handed a placement nobody ever certified."""
    before = _cache_info().currsize

    with pytest.raises(SearchCancelled):
        run_packing(DISC, [], 1.25, 1.25, True, True, cancel=cancel_after(1))

    assert _cache_info().currsize == before


# --------------------------------------------------------------------- #
# over HTTP
# --------------------------------------------------------------------- #
def test_cancelling_a_job_stops_it_and_reports_409():
    job = "test-job-1"
    body = {"shape": DISC, "obstacles": [], "cell_width": 2.0,
            "cell_height": 2.0, "rotate": True, "certify": True, "job": job}

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        running = pool.submit(client.post, "/api/pack/polygon", json=body)

        deadline = time.time() + 30
        while time.time() < deadline:
            answer = client.post(f"/api/cancel/{job}").json()
            if answer["cancelled"]:
                break
            time.sleep(0.05)
        else:                                   # pragma: no cover - watchdog
            pytest.fail("the job never registered itself as cancellable")

        resp = running.result(timeout=60)

    assert resp.status_code == 409
    assert resp.json()["detail"] == "cancelled"


def test_cancelling_something_that_is_not_running_says_so():
    resp = client.post("/api/cancel/nothing-by-that-name")

    assert resp.status_code == 200
    assert resp.json() == {"cancelled": False}


def test_a_job_id_is_optional():
    """Every existing client sends no job, and must keep working."""
    resp = client.post("/api/pack/polygon", json={
        "shape": ROOM, "obstacles": [], "cell_width": 3.0,
        "cell_height": 3.0, "rotate": False,
    })

    assert resp.status_code == 200
    assert resp.json()["stats"]["complete"] == 12


def test_a_finished_job_leaves_nothing_behind_to_cancel():
    """The registry is cleared when the request ends, so a job id cannot be
    cancelled after the fact -- and cannot leak."""
    job = "test-job-2"
    resp = client.post("/api/pack/polygon", json={
        "shape": ROOM, "obstacles": [], "cell_width": 3.0, "cell_height": 3.0,
        "rotate": False, "job": job,
    })
    assert resp.status_code == 200

    assert client.post(f"/api/cancel/{job}").json() == {"cancelled": False}
