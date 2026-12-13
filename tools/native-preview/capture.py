"""Run the OpenSekai Game View capture for an unpacked editor job and verify straight RGBA8 pixels.

A job is the editor's request (editorPreview), or the player's reference for it (playerPack: the same ZIP imported
and its own preset applied), which the editor's frames are compared against with --reference.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import shutil

from PIL import Image, ImageChops


def read(directory, name):
    return json.loads((directory / name).read_text(encoding="utf-8-sig"))


def frames(directory, request, check_id):
    report = read(directory, "report.json")
    editor = request.get("editorPreview")
    if check_id and (not report.get("materialPackDigest")
                     or editor and report.get("editorPreviewId") != editor["id"]):
        raise ValueError(f"{directory}: missing receipt for the requested material pack")
    shot, = request["shots"]
    sizes = (request["width"], request["height"])
    if (report["width"], report["height"]) != sizes or len(report["shots"]) != len(shot["times"]):
        raise ValueError(f"{directory}: unexpected report resolution or frame count")
    results = []
    for record, time in zip(report["shots"], shot["times"]):
        if not record["ok"] or record["kind"] != shot["kind"] or record.get("time") is None:
            raise ValueError(f"{directory}: {record}")
        # FinishShot advances whole animation frames. LiveShot trims its final step to one millisecond.
        tolerance = 0.5 / shot["fps"] + 0.00001 if shot["kind"] == "finish" else 0.00051
        if abs(record["time"] - time) > tolerance:
            raise ValueError(f"{directory}: expected {time}s, captured {record['time']}s")
        name = record["file"]
        if Path(name).name != name or not name.lower().endswith(".png"):
            raise ValueError(f"Invalid frame filename: {name}")
        with Image.open(directory / name) as png:
            if png.format != "PNG" or png.size != sizes or (record["width"], record["height"]) != sizes:
                raise ValueError(f"{name}: unexpected image resolution or format")
        results.append(directory / name)
    return results


def verify(job, directory, reference=None, check_id=True):
    request = read(job, "request.json")
    images = frames(directory, request, check_id)
    refs = frames(reference, request, False) if reference else []
    equal = True
    for index, path in enumerate(images):
        with Image.open(path) as png:
            rgba = png.convert("RGBA")
        row = dict(frame=path.name, rgbaSha256=hashlib.sha256(rgba.tobytes()).hexdigest())
        if refs:
            with Image.open(refs[index]) as png:
                channels = ImageChops.difference(rgba, png.convert("RGBA")).split()
            maximum = channels[0]
            for channel in channels[1:]:
                maximum = ImageChops.lighter(maximum, channel)
            row["differentPixels"] = sum(maximum.histogram()[1:])
            equal &= row["differentPixels"] == 0
        print(json.dumps(row))
    return equal


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", type=Path, help="unpacked editor job directory")
    parser.add_argument("--unity", type=Path, help="Unity Editor executable")
    parser.add_argument("--project", type=Path, help="OpenSekai checkout with the accompanying patch")
    parser.add_argument("--out", type=Path, help="new output folder (default: frames in the job directory)")
    parser.add_argument("--reference", type=Path, help="compare against the original run's report.json and PNGs")
    parser.add_argument("--verify-references", type=Path, help="check an existing upstream run without starting Unity")
    parser.add_argument("--glcore", action="store_true", help="request OpenGL Core, as used by the reference capture")
    args = parser.parse_args()
    job = args.job.resolve()
    if args.verify_references:
        return verify(job, args.verify_references, args.reference, False)
    if not (args.unity and args.project):
        parser.error("--unity and --project are required for capture")
    out = (args.out or job / "frames").resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    if out.exists():
        raise ValueError(f"Output already exists: {out}")
    with tempfile.TemporaryDirectory(dir=out.parent, prefix="atlas-preview-") as scratch:
        run = Path(scratch)
        shutil.copy2(job / "pack.zip", run)
        shutil.copy2(job / "request.json", run)
        shutil.copytree(job / "song", run / "song")
        entry = "CaptureMaterialPreviewFromCommandLine" if read(run, "request.json").get("editorPreview") \
            else "CaptureFromCommandLine"
        command = [str(args.unity.resolve()), "-projectPath", str(args.project.resolve()),
                   "-executeMethod", "OpenSekai.EditorTools.Screenshots.ScreenshotSession." + entry,
                   "-shotRequest", str(run / "request.json")]
        if args.glcore:
            command.append("-force-glcore")
        subprocess.run(command, check=True)
        # Publish validated captures even if the optional pixel comparison finds a difference.
        frames(run / "frames", read(run, "request.json"), True)
        (run / "frames").rename(out)
    return verify(job, out, args.reference)


if __name__ == "__main__":
    try:
        sys.exit(0 if main() else 1)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
