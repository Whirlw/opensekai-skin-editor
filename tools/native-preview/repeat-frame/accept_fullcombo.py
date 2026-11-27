"""Compare the resident FULL COMBO draw-order fix to the archived original Game View frames."""
import argparse
from pathlib import Path

from accept_finish import MODES, timeline
from fullcombo_probe import validate
from repeat_frame import read, save


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bridge", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--fixture", type=Path, default=Path(__file__).resolve().parent)
    parser.add_argument("--after-restart", type=Path, metavar="FIRST_RUN_DIRECTORY")
    parser.add_argument("--timeout", type=float, default=1200)
    args = parser.parse_args()
    previous_session = None
    if args.after_restart:
        first = read(args.after_restart / "comparison.json")
        if set(first["frames"]) != {*MODES, "even", "odd"}:
            raise ValueError("The first pass must include all six frames")
        previous_session = first["playSession"]

    args.out.mkdir(parents=True, exist_ok=False)
    first_session = None
    rows = {}
    for case in (("fullcombo",) if args.after_restart else (*MODES, "even", "odd")):
        glyphs = case if case in ("even", "odd") else None
        mode = "fullcombo" if glyphs else case
        reference = args.fixture / "reference" / (glyphs or "normal")
        dest = args.out / case
        dest.mkdir()
        capture = argparse.Namespace(fixture=args.fixture, reference=reference, out=dest,
                                     bridge=args.bridge, timeout=args.timeout, modes=[mode])
        matched = timeline(capture, args.fixture / "job", glyphs=glyphs)
        comparison = read(dest / "comparison.json")
        current = comparison["playSession"]
        if current == previous_session or (first_session is not None and current != first_session):
            raise ValueError("Unexpected Play Mode session. Check the restart and the capture receipts.")
        first_session = current
        if glyphs:
            validate(reference / mode, glyphs)
            validate(dest / mode, glyphs)
        rows[case] = comparison["frames"][mode]
        save(args.out / "comparison.json", dict(playSession=current, frames=rows))
        if case == "clear" and not matched:
            return False
    return all(row["differentPixels"] == 0 for row in rows.values())


if __name__ == "__main__":
    raise SystemExit(0 if main() else 1)
