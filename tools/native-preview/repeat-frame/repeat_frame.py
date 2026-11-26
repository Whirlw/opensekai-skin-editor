"""Capture the same 9.050s frame twice through a connected OpenSekai PackEditorTimeline."""
import argparse
import hashlib
import json
import shutil
import time
import uuid
from pathlib import Path

from PIL import Image, ImageChops


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding="utf-8")


def pixel_hash(path):
    with Image.open(path) as image:
        if image.format != "PNG" or image.mode != "RGBA":
            raise ValueError(f"Expected RGBA PNG in {path}")
        return hashlib.sha256(image.tobytes()).hexdigest()


def difference(first, second):
    with Image.open(first) as left, Image.open(second) as right:
        for image in (left, right):
            if image.format != "PNG" or image.mode != "RGBA" or image.size != (1920, 1080):
                raise ValueError(f"Expected a 1920×1080 RGBA PNG in {image.filename}")
        bands = ImageChops.difference(left, right).split()
        mask = bands[0]
        for band in bands[1:]:
            mask = ImageChops.lighter(mask, band)
        total = sum(mask.histogram()[1:])
        # Exact bounding rectangles of the two differences in the original timeline results.
        score = sum(mask.crop((430, 95, 523, 130)).histogram()[1:])
        lane = sum(mask.crop((169, 815, 1752, 896)).histogram()[1:])
        return dict(differentPixels=total, alphaDifferences=sum(bands[3].histogram()[1:]),
                    scoreRegion=score, laneRegion=lane, outsideRegions=total-score-lane, bounds=mask.getbbox())


def trace_sections(trace):
    events = trace["events"]
    sample, = [event for event in events if event["kind"] == "sample"]
    if sample["musicMs"] != 9050:
        raise ValueError("Trace sample did not occur at 9050 ms")
    setup = [event["state"] for event in events if event["kind"] == "laneSetup"]
    motion = [{**event, "frame": event["frame"] - sample["frame"]}
              for event in events if event["kind"] not in ("laneSetup", "sample")]
    return dict(laneSetup=setup, motion=motion, **sample["state"])


def wait_for_report(session, timeout):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            state = read(session / "request.status.json")
        except (FileNotFoundError, json.JSONDecodeError, PermissionError):
            state = {}
        if state.get("status") == "done":
            return
        if state.get("status") == "failed":
            raise RuntimeError(state.get("message") or "Unity capture failed")
        time.sleep(0.25)
    raise TimeoutError(f"No terminal receipt. Check Unity and the request in {session}")


def capture(session, request, output, digest, timeout):
    request_id = str(uuid.uuid4())
    request["editorPreview"]["id"] = request_id
    save(session / "request.json", request)
    (session / f"shot-{request_id}.ready").touch(exist_ok=False)
    started = time.monotonic()
    wait_for_report(session, timeout)
    seconds = time.monotonic() - started
    frames = session / "frames"
    report = read(frames / "report.json")
    trace = read(frames / "trace.json")
    record, = report["shots"]
    if (report.get("editorPreviewId") != request_id or trace.get("requestId") != request_id
            or report.get("materialPackDigest") != digest or not record.get("ok") or record["kind"] != "live"
            or record["time"] != 9.05 or record["file"] != "live_009.050s.png"
            or (record["width"], record["height"]) != (1920, 1080)):
        raise ValueError(f"Unexpected capture receipt for {request_id}")
    trace_sections(trace)
    shutil.copytree(frames, output)
    for name in ("request.json", "request.status.json"):
        shutil.copyfile(session / name, output / name)
    return seconds


def compare_lane_orders(output, fixture, play_session):
    name = "live_009.050s.png"
    baselines = {"reference": fixture / "reference-base" / name, "priorB": fixture / "prior-warm" / name}
    result = {}
    for key, top in (("C", "dividers"), ("D", "judgeLine")):
        trace = read(output / key / "trace.json")
        if trace["playSession"] != play_session:
            raise ValueError(f"{key} was taken in a different Play Mode session")
        state = trace_sections(trace)
        other = "judgeLine" if top == "dividers" else "dividers"
        if not state["laneSetup"]:
            raise ValueError(f"{key} lacks lane setup evidence")
        for lane in [*state["laneSetup"], state["lane"]]:
            if lane[top]["sortingOrder"] != -99 or lane[other]["sortingOrder"] != -100:
                raise ValueError(f"{key} did not apply the requested sorting order")
        for label, frame in baselines.items():
            result[f"{key}_vs_{label}"] = difference(output / key / name, frame)
    result["C_vs_D"] = difference(output / "C" / name, output / "D" / name)
    return result


def compare(output, reference):
    name = "live_009.050s.png"
    a, b = [output / key for key in ("A", "B")]
    traces = [read(folder / "trace.json") for folder in (a, b)]
    if not traces[0]["playSession"] or traces[0]["playSession"] != traces[1]["playSession"]:
        raise ValueError("Captures were taken in different Play Mode sessions")
    first, second = map(trace_sections, traces)
    return dict(
        A_vs_B=difference(a / name, b / name),
        A_vs_reference=difference(a / name, reference / name),
        B_vs_reference=difference(b / name, reference / name),
        changedTraceSections=[key for key in first if first[key] != second[key]],
        playSession=traces[0]["playSession"],
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bridge", type=Path, required=True, help="connected Unity exchange folder")
    parser.add_argument("--out", type=Path, required=True, help="new result directory")
    parser.add_argument("--fixture", type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument("--lane-orders", action="store_true",
                        help="also capture C with dividers in front and D with the judge line in front")
    parser.add_argument("--timeout", type=float, default=600, help="seconds per shot")
    args = parser.parse_args()
    if (args.bridge / "opensekai-timeline.txt").read_text(encoding="utf-8-sig").strip() != "OpenSekai timeline v1":
        parser.error("Connect the exchange folder to Unity first")
    job, reference = args.fixture / "job", args.fixture / "reference-base"
    request = read(job / "request.json")
    request["quitWhenDone"] = False
    request["editorPreview"]["traceFrameState"] = True
    request["shots"][0]["times"] = [9.05]
    digest = read(reference / "material-environment.json")["Digest"]
    args.out.mkdir(parents=True, exist_ok=False)
    session = args.bridge / ("atlas-session-" + str(uuid.uuid4()))
    session.mkdir()
    print(f"Unity exchange: {session}", flush=True)
    # Leave the isolated exchange folder available for diagnosis on failure or timeout.
    shutil.copytree(job / "song", session / "song")
    shutil.copyfile(job / "pack.zip", session / "pack.zip")
    elapsed = {}
    probes = {"A": None, "B": None}
    if args.lane_orders:
        probes.update(C="dividers", D="judgeLine")
    for key, probe in probes.items():
        if probe is not None:
            request["editorPreview"]["laneOrderProbe"] = probe
        if key != "A":
            (session / "request.status.json").unlink()
            shutil.rmtree(session / "frames")
        elapsed[key] = capture(session, request, args.out / key, digest, args.timeout)
        print(f"{key} captured in {elapsed[key]:.1f}s", flush=True)
    summary = compare(args.out, reference)
    if args.lane_orders:
        summary["laneOrderProbes"] = compare_lane_orders(args.out, args.fixture, summary["playSession"])
        cold = trace_sections(read(args.fixture / "prior-cold" / "trace.json"))
        summary["scoreTraceDifferencesVsCold"] = {}
        for key in probes:
            state = trace_sections(read(args.out / key / "trace.json"))
            summary["scoreTraceDifferencesVsCold"][key] = [
                field for field in ("motion", "scoreWorld", "glyphs") if state[field] != cold[field]
            ]
    summary.update(packSha256=hashlib.sha256((session / "pack.zip").read_bytes()).hexdigest(),
                   publishToReceiptSeconds=elapsed)
    save(args.out / "comparison.json", summary)
    shutil.rmtree(session)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
