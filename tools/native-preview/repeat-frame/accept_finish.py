"""Capture four isolated OpenSekai finish references and compare resident editor requests."""
import argparse
from pathlib import Path
import shutil
import subprocess
import time
import uuid

from repeat_frame import difference, pixel_hash, read, save, wait_for_report


MODES = ("clear", "fullcombo", "allperfect", "finish")
FRAME = "finish_001.500s.png"


def make_request(job, mode):
    request = read(job / "request.json")
    shot, = request["shots"]
    shot.update(kind="finish", times=[1.5], finishAnimation=mode)
    return request


def check_frame(directory, mode, preview_id=None, digest=None):
    request = read(directory / "request.json")
    shot, = request["shots"]
    report = read(directory / "report.json")
    record, = report["shots"]
    if (shot["finishAnimation"] != mode or shot["times"] != [1.5] or shot["kind"] != "finish"
            or shot["fps"] != 60 or not shot["fakePerfect"]
            or not record["ok"] or record["kind"] != "finish" or record["file"] != FRAME
            or abs(record["time"] - 1.5) > 0.00001 or record.get("note")
            or (record["width"], record["height"]) != (1920, 1080)
            or (report["screenWidth"], report["screenHeight"]) != (1920, 1080)):
        raise ValueError(f"Unexpected finish frame in {directory}")
    if preview_id is None:
        if request.get("editorPreview") or report.get("editorPreviewId") or report.get("materialPackDigest"):
            raise ValueError(f"Reference used preview settings in {directory}")
    elif (report.get("editorPreviewId") != preview_id or request["editorPreview"]["id"] != preview_id
          or report.get("materialPackDigest") != digest or not report.get("editorPreviewSession")):
        raise ValueError(f"Wrong preview receipt in {directory}")
    return report.get("editorPreviewSession")


def references(args, job):
    for mode in args.modes:
        dest = args.out / mode
        dest.mkdir()
        request = make_request(job, mode)
        del request["editorPreview"]
        request.update(outDir=str(dest.resolve()), quitWhenDone=True)
        request["shots"][0]["package"] = str((job / "song").resolve())
        save(dest / "request.json", request)
        print(f"Original Game View: {mode}", flush=True)
        subprocess.run([str(args.unity.resolve()), "-projectPath", str(args.project.resolve()),
                        "-force-glcore", "-logFile", str((dest / "Unity.log").resolve()),
                        "-executeMethod", "OpenSekai.EditorTools.Screenshots.ScreenshotSession.CaptureFromCommandLine",
                        "-shotRequest", str((dest / "request.json").resolve())], check=True, timeout=args.timeout)
        check_frame(dest, mode)
    return True


def timeline(args, job, *, glyphs=None):
    for mode in args.modes:
        check_frame(args.reference / mode, mode)
    if (args.bridge / "opensekai-timeline.txt").read_text(encoding="utf-8-sig").strip() != "OpenSekai timeline v1":
        raise ValueError("Connect the Unity exchange folder first")
    digest = read(args.fixture / "material-environment.json")["Digest"]
    session = args.bridge / ("atlas-session-" + str(uuid.uuid4()))
    session.mkdir()
    shutil.copytree(job / "song", session / "song")
    shutil.copy2(job / "pack.zip", session / "pack.zip")
    play_session = None
    rows = {}
    for mode in args.modes:
        request = make_request(job, mode)
        if glyphs is not None:
            request["shots"][0]["fullComboGlyphs"] = glyphs
        request_id = str(uuid.uuid4())
        request["quitWhenDone"] = False
        request["editorPreview"]["id"] = request_id
        status = session / "request.status.json"
        status.unlink(missing_ok=True)
        save(session / "request.json", request)
        print(f"Timeline: {mode} {request_id}", flush=True)
        started = time.monotonic()
        (session / f"shot-{request_id}.ready").touch(exist_ok=False)
        wait_for_report(session, args.timeout)
        elapsed = time.monotonic() - started
        dest = args.out / mode
        shutil.copytree(session / "frames", dest)
        shutil.rmtree(session / "frames")
        shutil.copy2(session / "request.json", dest / "request.json")
        shutil.copy2(status, dest / status.name)
        current = check_frame(dest, mode, request_id, digest)
        if play_session and current != play_session:
            raise ValueError(f"Play Mode session changed before {mode}")
        play_session = current
        reference = args.reference / mode / FRAME
        row = difference(dest / FRAME, reference)
        rows[mode] = {key: row[key] for key in ("differentPixels", "alphaDifferences", "bounds")}
        rows[mode].update(publishToReceiptSeconds=elapsed, rgbaSha256=pixel_hash(dest / FRAME),
                          referenceRgbaSha256=pixel_hash(reference))
        save(args.out / "comparison.json", dict(playSession=play_session, frames=rows))
    shutil.rmtree(session)
    return all(row["differentPixels"] == 0 for row in rows.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="action", required=True)
    original = subs.add_parser("reference")
    original.add_argument("--unity", type=Path, required=True)
    original.add_argument("--project", type=Path, required=True)
    editor = subs.add_parser("timeline")
    editor.add_argument("--bridge", type=Path, required=True)
    editor.add_argument("--reference", type=Path, required=True)
    for sub in (original, editor):
        sub.add_argument("--mode", dest="modes", choices=MODES, action="append", help="capture this mode (default: all four)")
        sub.add_argument("--out", type=Path, required=True)
        sub.add_argument("--fixture", type=Path, default=Path(__file__).resolve().parent)
        sub.add_argument("--timeout", type=float, default=1200, help="seconds per capture")
    args = parser.parse_args()
    args.modes = tuple(dict.fromkeys(args.modes or MODES))
    args.out.mkdir(parents=True, exist_ok=False)
    job = args.fixture / "job"
    return references(args, job) if args.action == "reference" else timeline(args, job)


if __name__ == "__main__":
    raise SystemExit(0 if main() else 1)
