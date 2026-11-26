"""Compare five consecutive editor requests to the original single-frame RGBA references."""
import argparse
import hashlib
import shutil
import time
import uuid
import zipfile
from pathlib import Path

from PIL import Image
from repeat_frame import difference, read, save, wait_for_report


FRAME = "live_009.050s.png"
STATES = (("original", "base"), ("repeat", "base"), ("edited", "green"),
          ("undo", "base"), ("redo", "green"))


def pixel_hash(path):
    with Image.open(path) as image:
        if image.format != "PNG" or image.mode != "RGBA":
            raise ValueError(f"Expected RGBA PNG in {path}")
        return hashlib.sha256(image.tobytes()).hexdigest()


def build_green(original, replacement, output):
    slot = "judgment/judgment.png"
    with zipfile.ZipFile(original) as source, zipfile.ZipFile(output, "w") as target:
        if source.namelist().count(slot) != 1:
            raise ValueError("Expected a single judgment sprite sheet")
        for entry in source.infolist():
            data = replacement.read_bytes() if entry.filename == slot else source.read(entry)
            target.writestr(entry, data)


def receipt(directory, request_id, digest):
    report = read(directory / "report.json")
    frame, = report["shots"]
    if (report.get("editorPreviewId") != request_id or report.get("materialPackDigest") != digest
            or not report.get("editorPreviewSession") or frame.get("ok") is not True or frame["kind"] != "live" or frame["time"] != 9.05
            or frame["file"] != FRAME or (frame["width"], frame["height"]) != (1920, 1080)
            or (report["screenWidth"], report["screenHeight"]) != (1920, 1080)):
        raise ValueError(f"Unexpected Unity receipt for {request_id}")
    return report["editorPreviewSession"]


def run(args):
    reference = {key: args.fixture / ("reference-" + key) for key in ("base", "green")}
    digest = {key: read(ref / "material-environment.json")["Digest"] for key, ref in reference.items()}
    job = args.fixture / "job"
    request = read(job / "request.json")
    request["quitWhenDone"] = False
    request["shots"][0]["times"] = [9.05]
    if (args.bridge / "opensekai-timeline.txt").read_text(encoding="utf-8-sig").strip() != "OpenSekai timeline v1":
        raise ValueError("Connect the Unity exchange folder first")
    args.out.mkdir(parents=True, exist_ok=False)
    session = args.bridge / ("atlas-session-" + str(uuid.uuid4()))
    session.mkdir()
    shutil.copytree(job / "song", session / "song")
    green = session / "green.zip"
    build_green(job / "pack.zip", args.fixture / "green-judgment.png", green)
    rows = {}
    play_session = None
    for state, material in STATES:
        request_id = str(uuid.uuid4())
        request["editorPreview"]["id"] = request_id
        print(f"{state}: {request_id}", flush=True)
        frames = session / "frames"
        if frames.exists():
            shutil.rmtree(frames)
        status = session / "request.status.json"
        status.unlink(missing_ok=True)
        shutil.copyfile(green if material == "green" else job / "pack.zip", session / "pack.zip")
        save(session / "request.json", request)
        started = time.monotonic()
        (session / f"shot-{request_id}.ready").touch(exist_ok=False)
        wait_for_report(session, args.timeout)
        seconds = time.monotonic() - started
        output = args.out / state
        shutil.copytree(frames, output)
        shutil.copyfile(session / "request.json", output / "request.json")
        shutil.copyfile(status, output / status.name)
        current_session = receipt(output, request_id, digest[material])
        if play_session is not None and current_session != play_session:
            raise ValueError(f"Unity changed Play Mode session before {state}")
        play_session = current_session
        row = difference(output / FRAME, reference[material] / FRAME)
        row.update(rgbaSha256=pixel_hash(output / FRAME), reference=material, publishToReceiptSeconds=seconds)
        if args.with_background:
            stem = output / (Path(FRAME).stem + "-background")
            probe = read(Path(str(stem) + ".json"))
            if not probe.get("bakes") or probe["requestId"] != request_id:
                raise ValueError(f"Missing background bake or mismatched request for {state}")
            row["backgroundRgbaSha256"] = pixel_hash(Path(str(stem) + ".png"))
        rows[state] = row
        save(args.out / "comparison.json", dict(playSession=play_session, frames=rows))
    shutil.rmtree(session)
    return all(row["differentPixels"] == 0 for row in rows.values())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bridge", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--fixture", type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument("--with-background", action="store_true", help="require the optional Unity background probe")
    parser.add_argument("--timeout", type=float, default=600, help="seconds per request")
    raise SystemExit(0 if run(parser.parse_args()) else 1)
