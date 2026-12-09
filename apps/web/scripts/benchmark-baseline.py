#!/usr/bin/env python3
"""Offline process-tree benchmark for the existing PDF rendering pipeline."""

from __future__ import annotations

import argparse
import json
import os
import selectors
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any


SCRIPT_DIR = Path(__file__).resolve().parent
WEB_DIR = SCRIPT_DIR.parent
FIXTURE_FILE = WEB_DIR / "benchmarks" / "fixtures.json"
SAMPLE_INTERVAL_SECONDS = 0.25
WORKER_TIMEOUT_SECONDS = 120
PAGE_SIZE = os.sysconf("SC_PAGE_SIZE")
CLOCK_TICKS = os.sysconf("SC_CLK_TCK")


def memory_headroom_bytes() -> tuple[int, dict[str, int | str | None]]:
    available = 0
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            available = int(line.split()[1]) * 1024
            break
    if not available:
        raise RuntimeError("Unable to read MemAvailable from /proc/meminfo")

    limits: dict[str, int | str | None] = {"systemAvailableBytes": available}
    cgroup_path = None
    for line in Path("/proc/self/cgroup").read_text().splitlines():
        if line.startswith("0::"):
            cgroup_path = line[3:].lstrip("/")
            break
    if cgroup_path is not None:
        cgroup_dir = Path("/sys/fs/cgroup") / cgroup_path
        try:
            maximum = (cgroup_dir / "memory.max").read_text().strip()
            current = int((cgroup_dir / "memory.current").read_text().strip())
            if maximum != "max":
                cgroup_available = max(0, int(maximum) - current)
                limits["cgroupAvailableBytes"] = cgroup_available
                available = min(available, cgroup_available)
            else:
                limits["cgroupAvailableBytes"] = None
                limits["cgroupLimit"] = "max"
        except (OSError, ValueError):
            limits["cgroupAvailableBytes"] = None
    limits["effectiveAvailableBytes"] = available
    return available, limits


def process_stat(pid: int) -> dict[str, Any] | None:
    try:
        raw = Path(f"/proc/{pid}/stat").read_text()
        closing = raw.rfind(")")
        name = raw[raw.find("(") + 1 : closing]
        fields = raw[closing + 2 :].split()
        return {
            "pid": pid,
            "ppid": int(fields[1]),
            "name": name,
            "cpuTicks": int(fields[11]) + int(fields[12]),
            "startTime": int(fields[19]),
            "rssBytes": max(0, int(fields[21]) * PAGE_SIZE),
        }
    except (OSError, ValueError, IndexError):
        return None


def process_tree(root_pid: int) -> list[dict[str, Any]]:
    stats: dict[int, dict[str, Any]] = {}
    try:
        entries = os.scandir("/proc")
    except OSError:
        return []
    with entries:
        for entry in entries:
            if entry.name.isdigit():
                item = process_stat(int(entry.name))
                if item is not None:
                    stats[item["pid"]] = item

    descendants = {root_pid}
    changed = True
    while changed:
        changed = False
        for pid, item in stats.items():
            if pid not in descendants and item["ppid"] in descendants:
                descendants.add(pid)
                changed = True
    return [stats[pid] for pid in descendants if pid in stats]


def pss_bytes(pid: int) -> int | None:
    try:
        for line in Path(f"/proc/{pid}/smaps_rollup").read_text().splitlines():
            if line.startswith("Pss:"):
                return int(line.split()[1]) * 1024
    except (OSError, ValueError, IndexError):
        return None
    return None


class ProcessSampler:
    def __init__(self, root_pid: int):
        self.root_pid = root_pid
        self.last_ticks: dict[tuple[int, int], tuple[int, str]] = {}
        self.child_cpu_ticks = 0
        self.browser_cpu_ticks = 0
        self.peak_pss_bytes = 0
        self.peak_processes = 0
        self.peak_browser_processes = 0
        self.samples = 0
        self.active_phase: str | None = None
        self.phase_start_cpu_ticks: int | None = None
        self.phase_start_browser_ticks: int | None = None
        self.phase_peak_pss = 0
        self.phase_results: dict[str, dict[str, Any]] = {}

    def sample(self) -> None:
        tree = process_tree(self.root_pid)
        pss_total = 0
        browser_processes = 0
        for item in tree:
            key = (item["pid"], item["startTime"])
            ticks = item["cpuTicks"]
            previous = self.last_ticks.get(key)
            delta = ticks if previous is None else max(0, ticks - previous[0])
            self.last_ticks[key] = (ticks, item["name"])
            if item["pid"] != self.root_pid:
                self.child_cpu_ticks += delta
                if "chrome" in item["name"].lower() or "chromium" in item["name"].lower():
                    self.browser_cpu_ticks += delta
                    browser_processes += 1
            pss = pss_bytes(item["pid"])
            if pss is not None:
                pss_total += pss

        self.samples += 1
        self.peak_pss_bytes = max(self.peak_pss_bytes, pss_total)
        self.peak_processes = max(self.peak_processes, len(tree))
        self.peak_browser_processes = max(self.peak_browser_processes, browser_processes)
        if self.active_phase is not None:
            self.phase_peak_pss = max(self.phase_peak_pss, pss_total)

    def handle_phase(self, event: dict[str, Any]) -> None:
        self.sample()
        name = event["name"]
        if event["event"] == "start":
            self.active_phase = name
            self.phase_start_cpu_ticks = self.child_cpu_ticks
            self.phase_start_browser_ticks = self.browser_cpu_ticks
            self.phase_peak_pss = 0
        else:
            start_ticks = self.phase_start_cpu_ticks or 0
            ticks = max(0, self.child_cpu_ticks - start_ticks)
            start_browser_ticks = self.phase_start_browser_ticks or 0
            browser_ticks = max(0, self.browser_cpu_ticks - start_browser_ticks)
            self.phase_results[name] = {
                "sampledDescendantCpuMsLowerBound": ticks * 1000 / CLOCK_TICKS,
                "sampledBrowserProcessCpuMsLowerBound": browser_ticks * 1000 / CLOCK_TICKS,
                "sampledPeakProcessTreePssBytes": self.phase_peak_pss,
            }
            self.active_phase = None
            self.phase_start_cpu_ticks = None
            self.phase_start_browser_ticks = None

    def result(self) -> dict[str, Any]:
        return {
            "samplingIntervalMs": round(SAMPLE_INTERVAL_SECONDS * 1000),
            "sampleCount": self.samples,
            "nodeChildProcessCpuMsLowerBound": self.child_cpu_ticks * 1000 / CLOCK_TICKS,
            "browserProcessCpuMsLowerBound": self.browser_cpu_ticks * 1000 / CLOCK_TICKS,
            "sampledPeakProcessTreePssBytes": self.peak_pss_bytes,
            "peakProcessCount": self.peak_processes,
            "peakBrowserProcessCount": self.peak_browser_processes,
            "phaseMeasurements": self.phase_results,
            "limitations": [
                "Short-lived child processes can exit between /proc samples; descendant CPU is a lower bound.",
                "PSS is summed across the sampled process tree at 250 ms intervals and may miss brief peaks.",
                "Browser subprocess CPU is isolated by process name; other descendants are reported separately.",
            ],
        }


def read_worker(
    process: subprocess.Popen[bytes],
    sampler: ProcessSampler,
    timeout_seconds: int,
) -> tuple[dict[str, Any] | None, list[str], int]:
    assert process.stdout is not None
    selector = selectors.DefaultSelector()
    selector.register(process.stdout, selectors.EVENT_READ)
    pending = b""
    output_lines: list[str] = []
    result: dict[str, Any] | None = None
    deadline = time.monotonic() + timeout_seconds
    next_sample = time.monotonic()
    stream_open = True

    while stream_open or process.poll() is None:
        now = time.monotonic()
        if now >= deadline:
            try:
                os.killpg(process.pid, signal.SIGTERM)
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=5)
            raise TimeoutError(f"Benchmark worker exceeded {timeout_seconds}s; its process group was stopped")

        if now >= next_sample:
            sampler.sample()
            next_sample = now + SAMPLE_INTERVAL_SECONDS

        events = selector.select(min(0.1, max(0.0, next_sample - time.monotonic())))
        for key, _ in events:
            chunk = os.read(key.fd, 8192)
            if not chunk:
                selector.unregister(key.fileobj)
                stream_open = False
                continue
            pending += chunk
            while b"\n" in pending:
                raw_line, pending = pending.split(b"\n", 1)
                line = raw_line.decode("utf-8", errors="replace")
                if line.startswith("@@PHASE "):
                    try:
                        sampler.handle_phase(json.loads(line[8:]))
                    except (KeyError, json.JSONDecodeError):
                        output_lines.append(line)
                elif line.startswith("@@RESULT "):
                    try:
                        result = json.loads(line[9:])
                    except json.JSONDecodeError:
                        output_lines.append(line)
                elif line.strip():
                    output_lines.append(line)

    if pending.strip():
        output_lines.append(pending.decode("utf-8", errors="replace"))
    exit_code = process.wait()
    sampler.sample()
    selector.close()
    return result, output_lines[-30:], exit_code


def validate_pdf(
    pdf_path: Path,
    expected_markers: list[str],
    expected_marker_counts: dict[str, int],
    rasterize: bool,
) -> dict[str, Any]:
    if not pdf_path.is_file():
        return {"passed": False, "reason": "PDF output file was not created"}

    info = subprocess.run(
        ["pdfinfo", str(pdf_path)],
        check=False,
        capture_output=True,
        text=True,
    )
    extracted = subprocess.run(
        ["pdftotext", "-layout", str(pdf_path), "-"],
        check=False,
        capture_output=True,
        text=True,
    )
    if info.returncode != 0 or extracted.returncode != 0:
        return {
            "passed": False,
            "reason": "pdfinfo or pdftotext failed",
            "pdfinfoError": info.stderr[-1000:],
            "textError": extracted.stderr[-1000:],
        }

    page_line = next((line for line in info.stdout.splitlines() if line.startswith("Pages:")), "")
    try:
        page_count = int(page_line.split(":", 1)[1].strip())
    except (ValueError, IndexError):
        page_count = 0

    text = extracted.stdout
    normalized_text = " ".join(text.casefold().split())
    marker_occurrences = {
        marker: normalized_text.count(marker.casefold())
        for marker in expected_markers
    }
    missing = [marker for marker, count in marker_occurrences.items() if count == 0]
    occurrence_failures = {
        marker: {
            "expectedAtLeast": expected_marker_counts.get(marker, 1),
            "actual": count,
        }
        for marker, count in marker_occurrences.items()
        if count < expected_marker_counts.get(marker, 1)
    }
    positions: list[int] = []
    search_start = 0
    reading_order = True
    for marker in expected_markers:
        position = normalized_text.find(marker.casefold(), search_start)
        if position < 0:
            reading_order = False
            positions.append(-1)
            break
        positions.append(position)
        search_start = position + len(marker)

    raster = None
    if rasterize and shutil.which("pdftoppm"):
        prefix = pdf_path.with_suffix("")
        result = subprocess.run(
            ["pdftoppm", "-png", "-scale-to", "1200", str(pdf_path), str(prefix)],
            check=False,
            capture_output=True,
            text=True,
        )
        raster = {
            "passed": result.returncode == 0,
            "pages": len(list(prefix.parent.glob(f"{prefix.name}-*.png"))),
            "error": result.stderr[-1000:] if result.returncode else None,
        }

    return {
        "passed": (
            page_count > 0
            and not missing
            and not occurrence_failures
            and reading_order
            and raster is not None
            and raster["passed"]
            and raster["pages"] == page_count
        ),
        "pageCount": page_count,
        "pageSize": next((line.split(":", 1)[1].strip() for line in info.stdout.splitlines() if line.startswith("Page size:")), None),
        "textBytes": len(text.encode("utf-8")),
        "expectedMarkerCount": len(expected_markers),
        "expectedMarkerOccurrences": sum(expected_marker_counts.get(marker, 1) for marker in expected_markers),
        "markerOccurrences": marker_occurrences,
        "missingMarkers": missing,
        "markerOccurrenceFailures": occurrence_failures,
        "expectedMarkerReadingOrder": reading_order,
        "rasterization": raster,
        "manualVisualReviewRequired": True,
    }


def percentile95(values: list[float]) -> float | None:
    if len(values) < 20:
        return None
    ordered = sorted(values)
    index = max(0, int(0.95 * len(ordered) + 0.999999) - 1)
    return ordered[index]


def summarize(samples: list[dict[str, Any]]) -> dict[str, Any]:
    summaries: dict[str, Any] = {}
    rows = []
    phase_names = {
        "cold_process_browser": "cold_generate",
        "warm_browser": "warm_generate",
        "bounded_concurrent_two": "concurrent_two",
    }
    for sample in samples:
        for generated in sample.get("generated", []):
            phase = phase_names[generated["mode"]]
            measurements = sample.get("monitor", {}).get("phaseMeasurements", {}).get(phase, {})
            rows.append({
                **generated,
                "monitor": measurements,
            })
    for mode in ("cold_process_browser", "warm_browser", "bounded_concurrent_two"):
        mode_rows = [sample for sample in rows if sample.get("mode") == mode and sample.get("success")]
        if not mode_rows:
            continue
        wall = []
        node_cpu = []
        browser_cpu = []
        peak_pss = []
        for row in mode_rows:
            phase = row.get("phase", {})
            if phase.get("wallMs") is not None:
                wall.append(float(phase["wallMs"]))
                node_cpu.append(float(phase["nodeCpuMs"]))
            monitor = row.get("monitor", {})
            if monitor.get("sampledBrowserProcessCpuMsLowerBound") is not None:
                browser_cpu.append(float(monitor["sampledBrowserProcessCpuMsLowerBound"]))
            if monitor.get("sampledPeakProcessTreePssBytes"):
                peak_pss.append(float(monitor["sampledPeakProcessTreePssBytes"]))
        summaries[mode] = {
            "samples": len(mode_rows),
            "wallMsMin": min(wall) if wall else None,
            "wallMsMedian": statistics.median(wall) if wall else None,
            "wallMsMean": statistics.fmean(wall) if wall else None,
            "wallMsP95": percentile95(wall),
            "nodeCpuMsMean": statistics.fmean(node_cpu) if node_cpu else None,
            "browserCpuMsSampledLowerBoundMean": statistics.fmean(browser_cpu) if browser_cpu else None,
            "peakProcessTreePssBytesMax": max(peak_pss) if peak_pss else None,
            "p95Note": "P95 omitted until at least 20 samples are collected.",
        }
    return summaries


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture", action="append", help="Fixture id; repeat to select multiple")
    parser.add_argument("--runs", type=int, default=1, help="Sequential fresh-process repetitions (default: 1)")
    parser.add_argument("--concurrency", type=int, choices=(1, 2), default=1, help="Maximum PDF jobs in a bounded batch")
    parser.add_argument("--artifacts-dir", type=Path, help="Keep synthetic PDFs and raster images in this directory")
    parser.add_argument("--timeout-seconds", type=int, default=WORKER_TIMEOUT_SECONDS)
    args = parser.parse_args()

    if not sys.platform.startswith("linux"):
        raise RuntimeError("This sampler requires Linux /proc process accounting")
    if args.runs < 1:
        raise ValueError("--runs must be at least one")
    if shutil.which("pdfinfo") is None or shutil.which("pdftotext") is None:
        raise RuntimeError("pdfinfo and pdftotext are required for text-fidelity checks")

    corpus = json.loads(FIXTURE_FILE.read_text(encoding="utf-8"))["fixtures"]
    selected = [fixture for fixture in corpus if not args.fixture or fixture["id"] in args.fixture]
    unknown = set(args.fixture or []) - {fixture["id"] for fixture in selected}
    if unknown:
        raise ValueError(f"Unknown fixtures: {', '.join(sorted(unknown))}")
    if not selected:
        raise ValueError("No fixtures selected")

    minimum_available = (1.5 if args.concurrency == 2 else 1.0) * 1024**3
    available, memory_limits = memory_headroom_bytes()
    if available < minimum_available:
        raise RuntimeError(
            f"Only {available / 1024**3:.2f} GiB effective memory headroom; "
            f"{minimum_available / 1024**3:.1f} GiB is required for concurrency {args.concurrency}"
        )

    node = shutil.which("node")
    if node is None:
        raise RuntimeError("Node.js is not available on PATH")
    node_version = subprocess.run([node, "--version"], check=True, capture_output=True, text=True).stdout.strip()

    artifact_context: Any
    if args.artifacts_dir:
        args.artifacts_dir.mkdir(parents=True, exist_ok=True)
        artifact_dir = Path(tempfile.mkdtemp(prefix="phase0-", dir=args.artifacts_dir))
        artifact_context = None
    else:
        artifact_context = tempfile.TemporaryDirectory(prefix="gptpdf-phase0-")
        artifact_dir = Path(artifact_context.name)

    memory_at_start = memory_limits
    all_results: list[dict[str, Any]] = []
    try:
        for fixture in selected:
            fixture_samples: list[dict[str, Any]] = []
            for run_number in range(1, args.runs + 1):
                available, memory_limits = memory_headroom_bytes()
                if available < minimum_available:
                    raise RuntimeError(
                        f"Memory headroom fell to {available / 1024**3:.2f} GiB before the next worker"
                    )

                pdf_path = artifact_dir / f"{fixture['id']}-run-{run_number}-cold.pdf"
                command = [
                    node,
                    "--import",
                    "tsx",
                    str(SCRIPT_DIR / "benchmark-worker.ts"),
                    "--worker",
                    "--fixture",
                    fixture["id"],
                    "--concurrency",
                    str(args.concurrency),
                    "--pdf-output",
                    str(pdf_path),
                ]
                process = subprocess.Popen(
                    command,
                    cwd=WEB_DIR,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
                sampler = ProcessSampler(process.pid)
                try:
                    worker_result, logs, exit_code = read_worker(process, sampler, args.timeout_seconds)
                except BaseException:
                    if process.poll() is None:
                        os.killpg(process.pid, signal.SIGTERM)
                        try:
                            process.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            os.killpg(process.pid, signal.SIGKILL)
                            process.wait(timeout=5)
                    raise

                if worker_result is None or exit_code != 0:
                    fixture_samples.append({
                        "run": run_number,
                        "success": False,
                        "workerExitCode": exit_code,
                        "workerOutputTail": logs,
                        "monitor": sampler.result(),
                    })
                    continue

                pdf_validation = validate_pdf(
                    pdf_path,
                    fixture["expectedMarkers"],
                    fixture.get("expectedMarkerCounts", {}),
                    rasterize=True,
                )
                worker_result["run"] = run_number
                worker_result["success"] = pdf_validation["passed"]
                worker_result["pdfFidelity"] = pdf_validation
                worker_result["monitor"] = sampler.result()
                worker_result["monitor"]["phaseMeasurements"] = {
                    **worker_result["monitor"]["phaseMeasurements"],
                    **sampler.phase_results,
                }
                fixture_samples.append(worker_result)

            all_results.append({
                "fixture": fixture["id"],
                "category": fixture["category"],
                "samples": fixture_samples,
                "summary": summarize([
                    sample for sample in fixture_samples if sample.get("success")
                ]),
            })
    finally:
        if artifact_context is not None:
            artifact_context.cleanup()

    output = {
        "environment": {
            "platform": sys.platform,
            "machine": os.uname().machine,
            "logicalCpuCount": os.cpu_count(),
            "nodeVersion": node_version,
            "sampleIntervalMs": round(SAMPLE_INTERVAL_SECONDS * 1000),
            "memoryAtStart": memory_at_start,
            "concurrency": args.concurrency,
            "runsPerFixture": args.runs,
            "fixturesExecutedSequentially": True,
            "networkAccess": "mocked; no upstream request issued",
            "databaseRedis": "not accessed by the offline runner",
        },
        "fixtures": all_results,
    }
    print(json.dumps(output, indent=2, ensure_ascii=False))
    return 0 if all(sample.get("success") for fixture in all_results for sample in fixture["samples"]) else 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        print(f"benchmark-baseline: {error}", file=sys.stderr)
        raise SystemExit(2)
