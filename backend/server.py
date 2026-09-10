"""
server.py
=========

FastAPI app exposing the grid packer over HTTP, and serving the built React
frontend (../frontend/dist) as static files.

Run (from the backend/ folder): python server.py
Then open http://localhost:8000
"""
from __future__ import annotations

import json
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import List, Optional, Tuple

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from grid_packer import SearchCancelled
from packer_service import run_export, run_packing, run_packing_from_image

app = FastAPI(title="Grid Packer API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


#: Jobs currently being solved, by the id their client gave them. A request
#: with no id is not registered and cannot be cancelled, which is what every
#: client that predates this does.
#:
#: An Event rather than a flag because the two ends are different threads: the
#: solve runs in the threadpool FastAPI gives a synchronous endpoint, and the
#: cancel arrives on another request entirely.
_jobs: "dict[str, threading.Event]" = {}
_jobs_lock = threading.Lock()


@contextmanager
def _cancellable(job: Optional[str]):
    """Register `job` for the duration, and yield what the solver should ask.

    Yields None for an unnamed job, which is the same object the service
    defaults to, so an un-cancellable request takes exactly the path it took
    before this existed.

    The registry entry is dropped in a finally, so a finished or failed run
    leaves nothing to cancel and nothing to leak. A second request reusing a
    live id replaces the first's entry; cancelling then stops whichever is
    still registered, and the loser stops being cancellable rather than being
    stopped by someone else's button.
    """
    if job is None:
        yield None
        return

    event = threading.Event()
    with _jobs_lock:
        _jobs[job] = event
    try:
        yield event.is_set
    finally:
        with _jobs_lock:
            if _jobs.get(job) is event:
                del _jobs[job]


@app.post("/api/cancel/{job}")
def cancel_job(job: str):
    """Ask a running job to stop. Answers whether there was one.

    `cancelled: false` is not an error: the job may have finished on its own
    between the client giving up on it and this arriving, and a client that has
    already stopped waiting has nothing to do differently either way.
    """
    with _jobs_lock:
        event = _jobs.get(job)
    if event is None:
        return {"cancelled": False}
    event.set()
    return {"cancelled": True}


class PolygonRequest(BaseModel):
    shape: List[Tuple[float, float]]
    obstacles: List[List[Tuple[float, float]]] = []
    cell_width: float
    cell_height: float
    rotate: bool = False
    #: Prove the angle rather than vote for it. Adds the rotation_* statistics
    #: and costs tens of seconds, so it defaults off; see packer_service._solve.
    certify: bool = False
    #: A name the client picks so it can cancel this run. Optional: without one
    #: the request cannot be stopped, which is how every earlier client behaves.
    job: Optional[str] = None


@app.post("/api/pack/polygon")
def pack_polygon(req: PolygonRequest):
    try:
        with _cancellable(req.job) as cancel:
            return run_packing(
                req.shape, req.obstacles, req.cell_width, req.cell_height,
                req.rotate, req.certify, cancel,
            )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except SearchCancelled:
        # 409 rather than 4xx-generic: the request was fine and the server was
        # working on it, and the state that stopped it was a later request from
        # the same client. Not an error the caller should retry unchanged.
        raise HTTPException(status_code=409, detail="cancelled")


class ExportRequest(PolygonRequest):
    #: "csv" for a spreadsheet or a script, "dxf" for a drawing package.
    format: str = "csv"


@app.post("/api/export/polygon")
def export_polygon(req: ExportRequest):
    """The packed layout as a file, rather than as JSON to redraw from.

    Served as an attachment: inline it opens as a wall of text in the browser,
    and the point of it is a file that goes to CAD.
    """
    try:
        text, media_type, filename = run_export(
            req.shape, req.obstacles, req.cell_width, req.cell_height,
            req.rotate, req.format, req.certify,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return Response(
        content=text,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/pack/image")
async def pack_image(
    file: UploadFile = File(...),
    cell_width: float = Form(...),
    cell_height: float = Form(...),
    rotate: bool = Form(False),
    certify: bool = Form(False),
    obstacles: str = Form(""),
    job: str = Form(""),
):
    """Pack a traced image, plus any obstacles marked on it by hand.

    `obstacles` is JSON -- a list of rings -- because a multipart form has no
    way to carry nested arrays. Empty means "whatever tracing found", which is
    what every earlier client sends.
    """
    image_bytes = await file.read()
    try:
        drawn = json.loads(obstacles) if obstacles.strip() else []
    except json.JSONDecodeError as e:
        raise HTTPException(status_code=400,
                            detail=f"obstacles must be JSON: {e}")
    if not isinstance(drawn, list):
        raise HTTPException(status_code=400,
                            detail="obstacles must be a list of rings")

    try:
        with _cancellable(job or None) as cancel:
            return run_packing_from_image(image_bytes, cell_width, cell_height,
                                          rotate, certify, drawn, cancel)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except SearchCancelled:
        raise HTTPException(status_code=409, detail="cancelled")


FRONTEND_DIST = Path(__file__).parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
