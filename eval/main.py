#!/usr/bin/env python3
"""
Botim AI Functional Evaluation Framework — CLI entry point.

Commands:
  generate   Render natural conversation texts from skeletons using the Claude API.
  run        Execute rendered conversations against the live AOP API.
  metrics    Calculate evaluation metrics from a completed run.
  full       Run all steps: generate → run → metrics → report.

Usage examples:
  # Full evaluation with a new run ID
  python main.py full --run-id eval-20260429

  # Step by step
  python main.py generate --run-id eval-20260429
  python main.py run      --run-id eval-20260429
  python main.py metrics  --run-id eval-20260429

  # Use custom skeletons
  python main.py generate --skeletons data/custom_skeletons.json --run-id my-run

  # Skip LLM-based metrics (faster, no API cost)
  python main.py metrics --run-id eval-20260429 --no-llm
"""

from datetime import datetime
import json
from pathlib import Path
import sys

import click
from config import DATA_DIR, RUNS_DIR

# ── Helpers ───────────────────────────────────────────────────────────────────


def _make_run_id() -> str:
    return "eval-" + datetime.utcnow().strftime("%Y%m%d-%H%M%S")


def _load_json(path: Path, label: str) -> list | dict:
    if not path.exists():
        click.echo(f"ERROR: {label} not found: {path}", err=True)
        sys.exit(1)
    return json.loads(path.read_text(encoding="utf-8"))


def _run_dir(run_id: str) -> Path:
    p = RUNS_DIR / run_id
    p.mkdir(parents=True, exist_ok=True)
    return p


# ── Commands ──────────────────────────────────────────────────────────────────


@click.group()
def cli():
    """Botim AI Functional Evaluation Framework."""


@cli.command()
@click.option(
    "--skeletons",
    "skeletons_path",
    type=click.Path(),
    default=None,
    help="Path to skeletons.json (default: data/skeletons.json)",
)
@click.option("--run-id", default=None, help="Run ID for output directory")
@click.option("--output", "output_path", type=click.Path(), default=None, help="Output path for conversations.json")
def generate(skeletons_path, run_id, output_path):
    """Render natural conversation texts from skeletons using the Claude API."""
    from generate import generate_all

    if run_id is None:
        run_id = _make_run_id()
        click.echo(f"Auto-generated run ID: {run_id}")

    sk_path = Path(skeletons_path) if skeletons_path else None
    out_path = Path(output_path) if output_path else None

    click.echo(f"\n[generate] Run ID: {run_id}")
    click.echo("Rendering conversations ...\n")

    conversations = generate_all(
        skeletons_path=sk_path,
        output_path=out_path,
        run_id=run_id,
        verbose=True,
    )
    click.echo(f"\nDone. Generated {len(conversations)} conversations.")
    click.echo(f"Run ID for next step: {run_id}")


@cli.command()
@click.option(
    "--conversations",
    "conv_path",
    type=click.Path(),
    default=None,
    help="Path to conversations.json (default: data/runs/<run-id>/conversations.json)",
)
@click.option("--run-id", default=None, help="Run ID (used to locate conversations.json if --conversations not set)")
def run(conv_path, run_id):
    """Execute rendered conversations against the live AOP API."""
    from runner import run_all

    if conv_path:
        src = Path(conv_path)
    elif run_id:
        src = _run_dir(run_id) / "conversations.json"
    else:
        src = DATA_DIR / "conversations.json"

    conversations = _load_json(src, "conversations.json")
    if not isinstance(conversations, list):
        conversations = [conversations]

    if run_id is None:
        run_id = _make_run_id()
        click.echo(f"Auto-generated run ID: {run_id}")

    click.echo(f"\n[run] Run ID: {run_id}")
    click.echo(f"Loaded {len(conversations)} conversations from {src}")
    click.echo("Sending to AOP API ...\n")

    results = run_all(conversations=conversations, run_id=run_id, verbose=True)
    click.echo(f"\nDone. Ran {len(results)} conversations.")


@cli.command()
@click.option("--run-id", required=True, help="Run ID to compute metrics for")
@click.option(
    "--skeletons",
    "skeletons_path",
    type=click.Path(),
    default=None,
    help="Path to skeletons.json (default: data/skeletons.json)",
)
@click.option(
    "--no-llm",
    "skip_llm",
    is_flag=True,
    default=False,
    help="Skip LLM-based metrics (SOP Compliance, False Escalation Rate)",
)
@click.option("--with-traces", is_flag=True, default=False, help="Fetch Langfuse traces for SOP compliance context")
def metrics(run_id, skeletons_path, skip_llm, with_traces):
    """Calculate evaluation metrics from a completed run."""
    from metrics import calculate_all
    from report import generate_report, print_summary
    from trace_collector import fetch_traces_for_results

    run_path = RUNS_DIR / run_id
    results_path = run_path / "raw_results.json"
    results = _load_json(results_path, "raw_results.json")

    sk_path = Path(skeletons_path) if skeletons_path else DATA_DIR / "skeletons.json"
    skeletons = _load_json(sk_path, "skeletons.json")

    traces = None
    if with_traces:
        click.echo("Fetching Langfuse traces ...")
        traces = fetch_traces_for_results(results)

    click.echo(f"\n[metrics] Run ID: {run_id}")
    click.echo("Computing metrics ...\n")

    all_metrics = calculate_all(
        results=results,
        skeletons=skeletons,
        traces=traces,
        skip_llm=skip_llm,
        verbose=True,
    )

    paths = generate_report(
        metrics=all_metrics,
        run_id=run_id,
        results=results,
    )

    print_summary(all_metrics)
    click.echo(f"JSON report → {paths['json']}")
    click.echo(f"Markdown report → {paths['markdown']}")


@cli.command()
@click.option("--run-id", default=None, help="Run ID (auto-generated if not set)")
@click.option(
    "--skeletons",
    "skeletons_path",
    type=click.Path(),
    default=None,
    help="Path to skeletons.json (default: data/skeletons.json)",
)
@click.option("--no-llm", "skip_llm", is_flag=True, default=False, help="Skip LLM-based metrics (faster)")
def full(run_id, skeletons_path, skip_llm):
    """Run all steps: generate → run → metrics → report."""
    from generate import generate_all
    from metrics import calculate_all
    from report import generate_report, print_summary
    from runner import run_all

    if run_id is None:
        run_id = _make_run_id()
        click.echo(f"Run ID: {run_id}")

    sk_path = Path(skeletons_path) if skeletons_path else None

    # Step 1: Generate
    click.echo(f"\n{'=' * 50}")
    click.echo("STEP 1: Generating conversations")
    click.echo("=" * 50)
    conversations = generate_all(skeletons_path=sk_path, run_id=run_id, verbose=True)

    # Step 2: Run
    click.echo(f"\n{'=' * 50}")
    click.echo("STEP 2: Running conversations against AOP API")
    click.echo("=" * 50)
    results = run_all(conversations=conversations, run_id=run_id, verbose=True)

    # Step 3: Metrics
    click.echo(f"\n{'=' * 50}")
    click.echo("STEP 3: Computing metrics")
    click.echo("=" * 50)
    sk_load_path = sk_path or DATA_DIR / "skeletons.json"
    skeletons = json.loads(sk_load_path.read_text(encoding="utf-8"))

    all_metrics = calculate_all(
        results=results,
        skeletons=skeletons,
        skip_llm=skip_llm,
        verbose=True,
    )

    # Step 4: Report
    click.echo(f"\n{'=' * 50}")
    click.echo("STEP 4: Generating report")
    click.echo("=" * 50)
    paths = generate_report(metrics=all_metrics, run_id=run_id, results=results)

    print_summary(all_metrics)
    click.echo(f"\nReports saved in: {RUNS_DIR / run_id}/")
    click.echo(f"  JSON:     {paths['json']}")
    click.echo(f"  Markdown: {paths['markdown']}")


if __name__ == "__main__":
    cli()
