import asyncio
import json
import threading
import traceback
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Response, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from ..eval.config import DATA_DIR, RUNS_DIR
from ..eval.generate import generate_all
from ..eval.metrics import calculate_all
from ..eval.report import generate_report
from ..eval.runner import run_all

router = APIRouter(prefix="/eval", tags=["evaluation"])

# run_id -> {"queue": asyncio.Queue, "result": dict | None}
_runs: dict[str, dict[str, Any]] = {}


# ── Models ────────────────────────────────────────────────────────────────────


class RunRequest(BaseModel):
    target_agent: str | None = None
    test_mode: str | None = None
    sample_size: int = 100
    metrics: list[str] = []
    skip_llm: bool = False
    custom_skeletons: list[dict] | None = None


# ── Pipeline ──────────────────────────────────────────────────────────────────


def _make_run_id() -> str:
    return "eval-" + datetime.now(UTC).strftime("%Y%m%d-%H%M%S")


def _strip_samples(metrics: dict) -> dict:
    """Remove large samples arrays — safe to omit from SSE/API responses."""
    return {
        key: {k: v for k, v in val.items() if k != "samples"}
        if isinstance(val, dict)
        else val
        for key, val in metrics.items()
    }


def _run_pipeline(
    run_id: str,
    request: RunRequest,
    loop: asyncio.AbstractEventLoop,
    q: asyncio.Queue,
) -> None:
    """Execute the full evaluation pipeline in a background thread."""

    def emit(event: dict) -> None:
        loop.call_soon_threadsafe(q.put_nowait, event)

    def sentinel() -> None:
        loop.call_soon_threadsafe(q.put_nowait, None)

    try:
        # ── Step 1: Generate ──────────────────────────────────────────────────
        emit(
            {
                "type": "step",
                "step": "generate",
                "message": "Generating conversations...",
            }
        )

        total_generated = [0]

        def gen_progress(msg: str, current: int, total: int) -> None:
            total_generated[0] = total
            emit(
                {
                    "type": "progress",
                    "step": "generate",
                    "current": current,
                    "total": total,
                    "message": msg,
                }
            )

        conversations = generate_all(
            run_id=run_id,
            target_agent=request.target_agent,
            skeletons_data=request.custom_skeletons,
            verbose=False,
            progress_fn=gen_progress,
        )
        emit({"type": "step_done", "step": "generate", "count": len(conversations)})

        # ── Step 2: Run ───────────────────────────────────────────────────────
        emit(
            {
                "type": "step",
                "step": "run",
                "message": "Running conversations against API...",
            }
        )

        def run_progress(msg: str, current: int, total: int) -> None:
            emit(
                {
                    "type": "progress",
                    "step": "run",
                    "current": current,
                    "total": total,
                    "message": msg,
                }
            )

        results = run_all(
            conversations=conversations,
            run_id=run_id,
            verbose=False,
            progress_fn=run_progress,
        )
        emit({"type": "step_done", "step": "run", "count": len(results)})

        # ── Step 3: Metrics ───────────────────────────────────────────────────
        emit({"type": "step", "step": "metrics", "message": "Computing metrics..."})

        def metrics_progress(name: str, pct: float) -> None:
            emit(
                {
                    "type": "progress",
                    "step": "metrics",
                    "metric": name,
                    "percentage": pct,
                }
            )

        skeletons = (
            request.custom_skeletons
            if request.custom_skeletons is not None
            else json.loads((DATA_DIR / "skeletons.json").read_text(encoding="utf-8"))
        )
        all_metrics = calculate_all(
            results=results,
            skeletons=skeletons,
            skip_llm=request.skip_llm,
            enabled_metrics=request.metrics or None,
            verbose=False,
            progress_fn=metrics_progress,
        )

        generate_report(metrics=all_metrics, run_id=run_id, results=results)

        result = {
            "run_id": run_id,
            "generated_at": datetime.now(UTC).isoformat(),
            "total_conversations": len(results),
            "metrics": all_metrics,
        }
        _runs[run_id]["result"] = result

        emit({"type": "done", "run_id": run_id, "metrics": _strip_samples(all_metrics)})

    except Exception as exc:
        emit({"type": "error", "message": str(exc), "detail": traceback.format_exc()})
    finally:
        sentinel()


# ── Routes ────────────────────────────────────────────────────────────────────


@router.post("/run")
async def start_run(request: RunRequest) -> dict:
    run_id = _make_run_id()
    loop = asyncio.get_event_loop()
    q: asyncio.Queue = asyncio.Queue()
    _runs[run_id] = {"queue": q, "result": None}

    thread = threading.Thread(
        target=_run_pipeline,
        args=(run_id, request, loop, q),
        daemon=True,
    )
    thread.start()
    return {"run_id": run_id}


@router.get("/stream/{run_id}")
async def stream_run(run_id: str) -> StreamingResponse:
    run = _runs.get(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")

    async def event_generator():
        q: asyncio.Queue = run["queue"]
        while True:
            item = await q.get()
            if item is None:
                break
            yield f"data: {json.dumps(item)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/results/{run_id}")
async def get_results(run_id: str) -> dict:
    run = _runs.get(run_id)
    if run and run.get("result"):
        return run["result"]
    metrics_path = RUNS_DIR / run_id / "metrics.json"
    if metrics_path.exists():
        return json.loads(metrics_path.read_text(encoding="utf-8"))
    raise HTTPException(status_code=404, detail="Results not found")


@router.get("/summary/{run_id}")
async def get_summary(run_id: str) -> Response:
    summary_path = RUNS_DIR / run_id / "summary.md"
    if not summary_path.exists():
        raise HTTPException(status_code=404, detail="Summary not found")
    return Response(
        content=summary_path.read_text(encoding="utf-8"),
        media_type="text/plain; charset=utf-8",
    )


@router.get("/runs")
async def list_runs() -> list:
    runs = []
    if not RUNS_DIR.exists():
        return runs
    for run_dir in sorted(RUNS_DIR.iterdir(), reverse=True):
        if not run_dir.is_dir():
            continue
        metrics_path = run_dir / "metrics.json"
        if not metrics_path.exists():
            continue
        try:
            data = json.loads(metrics_path.read_text(encoding="utf-8"))
            runs.append(
                {
                    "run_id": run_dir.name,
                    "generated_at": data.get("generated_at"),
                    "total_conversations": data.get("total_conversations"),
                    "metrics": _strip_samples(data.get("metrics", {})),
                }
            )
        except Exception:
            import logging

            logging.getLogger("uvicorn.error").warning(
                "Failed to load metrics for run %s", run_dir.name
            )
            continue
    return runs
