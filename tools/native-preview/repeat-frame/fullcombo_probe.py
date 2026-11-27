"""Run the FULL COMBO glyph controls with the standard finish capture and receipt checks."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from repeat_frame import difference, read, save
from accept_finish import FRAME


def capture(fixture, out, action, modes, options):
    cmd = [sys.executable, str(Path(__file__).with_name("accept_finish.py")), action,
           "--fixture", str(fixture), "--out", str(out)]
    for mode in modes:
        cmd.extend(("--mode", mode))
    return subprocess.run(cmd + options, check=False).returncode


def validate(directory, variant):
    receipt = read(directory / "fullcombo-glyphs.json")
    glyphs = receipt["glyphs"]
    if receipt["probe"] != variant or [g["name"] for g in glyphs] != ["F", "U", "L1", "L2", "C", "O1", "M", "B", "O2", "!"]:
        raise ValueError(f"Incorrect glyph receipt in {directory}")
    for i, glyph in enumerate(glyphs):
        off = variant != "all" and i % 2 != (0 if variant == "even" else 1)
        if glyph["forceRenderingOff"] != off:
            raise ValueError(f"Incorrect visibility in {directory}: {glyph['name']}")
    return glyphs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--unity", type=Path, required=True)
    parser.add_argument("--project", type=Path, required=True, help="original project with the diagnostic patch")
    parser.add_argument("--bridge", type=Path, required=True, help="already connected resident project")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    kit = Path(__file__).resolve().parent
    args.out.mkdir(parents=True, exist_ok=False)
    unity = ["--unity", str(args.unity), "--project", str(args.project)]
    bridge = ["--bridge", str(args.bridge)]
    warm = args.out / "clear-before-fullcombo"
    if capture(kit, warm, "timeline", ["clear"], bridge + ["--reference", str(kit / "previous/reference")]):
        raise RuntimeError("CLEAR control failed")
    play = read(warm / "comparison.json")["playSession"]
    summary = {}
    with tempfile.TemporaryDirectory() as tmp:
        fixture = Path(tmp)
        shutil.copytree(kit / "job", fixture / "job")
        shutil.copy2(kit / "material-environment.json", fixture)
        request = read(kit / "job/request.json")
        for variant in ("all", "even", "odd"):
            request["shots"][0]["fullComboGlyphs"] = variant
            save(fixture / "job/request.json", request)
            ref = args.out / variant / "reference"
            editor = ref.parent / "timeline"
            if capture(fixture, ref, "reference", ["fullcombo"], unity):
                raise RuntimeError(f"Original capture failed for {variant}")
            states = validate(ref / "fullcombo", variant)
            # Mismatching pixels are expected diagnostic data. A completed comparison
            # and a valid receipt distinguish that outcome from a failed capture.
            status = capture(fixture, editor, "timeline", ["fullcombo"], bridge + ["--reference", str(ref)])
            comparison = read(editor / "comparison.json")
            if comparison["playSession"] != play:
                raise RuntimeError("Resident Play Mode session changed during the experiment")
            row = comparison["frames"]["fullcombo"]
            if status != int(row["differentPixels"] != 0):
                raise RuntimeError(f"Timeline capture failed for {variant}")
            actual = validate(editor / "fullcombo", variant)
            summary[variant] = dict(row, changedGlyphFields={
                left["name"]: [k for k in left if left[k] != right[k]]
                for left, right in zip(states, actual) if left != right})
            if variant == "all":
                for side, folder in (("reference", ref), ("timeline", editor)):
                    summary[variant][side + "VsPrior"] = difference(
                        folder / "fullcombo" / FRAME, kit / "previous" / side / "fullcombo" / FRAME)["differentPixels"]
            save(args.out / "glyph-comparison.json", summary)


if __name__ == "__main__":
    main()
