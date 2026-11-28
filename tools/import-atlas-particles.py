"""Rebuild the browser's particle profiles from an OpenSekai Atlas checkout (requires PyYAML)."""
import json
import math
import re
import sys
from pathlib import Path

import yaml


def vector(value):
    return list(value.values())


def curve(data):
    mode = data["minMaxState"]
    if mode == 0:
        return data["scalar"]
    if mode == 3:
        lo, hi = data["minScalar"], data["scalar"]
        return lo if hi == lo else [lo, hi]

    def keys(name, gain):
        points = []
        for k in data[name]["m_Curve"]:
            point = [k["time"], float(k["value"]) * gain, float(k["inSlope"]) * gain, float(k["outSlope"]) * gain]
            mode = k.get("weightedMode", 0)
            if mode:
                point.extend([k["inWeight"] if mode & 1 else None, k["outWeight"] if mode & 2 else None])
            points.append(point)
        if not points:
            return 0
        if all(k[1] == points[0][1] and k[2] == k[3] == 0 for k in points):
            return points[0][1]
        return {"keys": points}
    high = keys("maxCurve", data["scalar"])
    return high if mode == 1 else [keys("minCurve", data["minScalar"]), high]


def gradient(data):
    g = data["maxGradient"]
    def channel(prefix, count, components):
        return [[g[f"{prefix}time{i}"] / 65535, *[g[f"key{i}"][c] for c in components]]
                for i in range(g[count])]
    return {"rgb": channel("c", "m_NumColorKeys", "rgb"), "alpha": channel("a", "m_NumAlphaKeys", "a")}


def prefab(path):
    docs = {}
    for kind, ident, body in re.findall(r"^--- !u!(\d+) &(-?\d+).*?\n(.*?)(?=^--- |\Z)",
                                        path.read_text(), re.M | re.S):
        data = next(iter(yaml.load(body, Loader=yaml.CSafeLoader).values()))
        docs.setdefault(int(kind), {})[int(ident)] = data
    poses = {p["m_GameObject"]["fileID"]: p for p in docs[4].values()}
    renderers = {r["m_GameObject"]["fileID"]: r for r in docs[199].values()}
    layers = []
    for ps in docs[198].values():
        go = ps["m_GameObject"]["fileID"]
        r, pose = renderers[go], poses[go]
        emission, main, shape = (ps[k] for k in ("EmissionModule", "InitialModule", "ShapeModule"))
        if not (emission["enabled"] and r["m_Enabled"] and r["m_Materials"][0]["fileID"]):
            continue
        transforms = []
        active = True
        while pose:
            active &= bool(docs[1][pose["m_GameObject"]["fileID"]]["m_IsActive"])
            transforms.append([vector(pose["m_LocalPosition"]), vector(pose["m_LocalRotation"]),
                               vector(pose["m_LocalScale"])])
            pose = docs[4].get(pose["m_Father"]["fileID"])
        if not active:
            continue
        uv, color = ps["UVModule"], main["startColor"]
        e = dict(name=docs[1][go]["m_Name"], pose=transforms,
                 mode=r["m_RenderMode"], local=r["m_RenderAlignment"] == 2, order=r["m_SortingOrder"],
                 additive=bool(ps["CustomDataModule"]["vector0_0"]["scalar"]),
                 pivot=vector(r["m_Pivot"]), hierarchy=ps["scalingMode"] == 0, world=ps["moveWithTransform"] == 1,
                 duration=ps["lengthInSec"], loop=bool(ps["looping"]), delay=curve(ps["startDelay"]),
                 life=curve(main["startLifetime"]), speed=curve(main["startSpeed"]),
                 size=curve(main["startSize"]), spin=curve(main["startRotation"]),
                 tint=vector(color["maxColor"]), limit=main["maxNumParticles"],
                 rate=curve(emission["rateOverTime"]),
                 bursts=[[b["time"] + i * b["repeatInterval"], curve(b["countCurve"])]
                         for b in emission["m_Bursts"] for i in range(b["cycleCount"])])
        if ps["looping"] and ps["prewarm"]:
            e["prewarm"] = True
        material = r["m_Materials"][0].get("guid")
        if material in ("216617df789967d4cb2ded1e061b5234", "0dba10415afc0ed4bb324ffd1aa5c3c9"):
            e["trail"] = True
        if r["m_RenderMode"] == 1:
            e["stretch"] = [r["m_LengthScale"], r["m_VelocityScale"]]
        if main["size3D"]:
            e["height"] = curve(main["startSizeY"])
        if main["rotation3D"]:
            e["tilt"] = [curve(main[k]) for k in ("startRotationX", "startRotationY")]
        if color["minMaxState"] == 4:
            e["randomGradient"] = gradient(color)
        elif color["minMaxState"] == 2:
            e["minTint"] = vector(color["minColor"])
        if not ps["autoRandomSeed"]:
            e["seed"] = ps["randomSeed"]
        if uv["enabled"]:
            e["sheet"] = [uv["tilesX"], uv["tilesY"], curve(uv["startFrame"]),
                          curve(uv["frameOverTime"]), uv["cycles"]]
        if shape["enabled"]:
            e["shape"] = dict(type=shape["type"], pos=vector(shape["m_Position"]),
                              rotation=vector(shape["m_Rotation"]), scale=vector(shape["m_Scale"]),
                              radius=shape["radius"]["value"], thickness=shape["radiusThickness"],
                              arc=shape["arc"]["value"], angle=shape["angle"], length=shape["length"])
            if shape["arc"]["mode"] == 3:
                e["shape"]["burstSpread"] = True
            if shape["randomDirectionAmount"]:
                e["shape"]["randomDirection"] = shape["randomDirectionAmount"]
        size = ps["SizeModule"]
        if size["enabled"]:
            e["grow"] = curve(size["curve"])
            if size["separateAxes"]:
                e["growY"] = curve(size["y"])
        if ps["ColorModule"]["enabled"]:
            e["fade"] = gradient(ps["ColorModule"]["gradient"])
        for key, module in (("velocity", "VelocityModule"), ("force", "ForceModule")):
            m = ps[module]
            if m["enabled"]:
                e[key] = [curve(m[k]) for k in "xyz"]
                e[key + "World"] = bool(m["inWorldSpace"])
        motion = ps["VelocityModule"]
        if motion["enabled"]:
            orbital = [curve(motion["orbital" + axis]) for axis in "XYZ"]
            if any(orbital):
                e["orbital"] = orbital
            multiplier = curve(motion["speedModifier"])
            if multiplier != 1:
                e["speedModifier"] = multiplier
        clamp = ps["ClampVelocityModule"]
        if clamp["enabled"]:
            e["clamp"] = [curve(clamp["magnitude"]), clamp["dampen"]]
        if ps["RotationModule"]["enabled"]:
            e["angular"] = curve(ps["RotationModule"]["curve"])
        layers.append(e)
    return layers


def clean(value, exact=False):
    if isinstance(value, dict):
        # Sheet coordinates sit exactly on tile boundaries (e.g. 65/256). Rounding
        # before the runtime floors the frame selects the preceding artwork.
        return {k: clean(v, exact or k == "sheet") for k, v in value.items()}
    if isinstance(value, list):
        return [clean(v, exact) for v in value]
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        return value if exact else round(value, 7)
    return value


game = Path(sys.argv[1]) / "Assets/Game"
slots = re.findall(r'\["(fx_[^"]+)"\] = "(hitFx[^"]+)"',
                   (game / "Runtime/OpenSekai.Core/Packaging/MaterialHitFxSlots.cs").read_text())
sets = []
for style in ("0", "1"):
    folder = game / "AssetBundles/resources/tutorial/effect_asset/live/tap_effect" / style
    sets.append({slot: prefab(folder / (name + ".prefab")) for name, slot in slots})
with (Path(__file__).resolve().parents[1] / "src/atlas/particles.js").open("w") as out:
    out.write("// Generated by tools/import-atlas-particles.py from the two OpenSekai tap_effect prefab sets.\n")
    out.write("const atlasParticleSets = [\n")
    for idx, profiles in enumerate(sets):
        out.write("{\n")
        for i, (name, layers) in enumerate(profiles.items()):
            out.write(json.dumps(name) + ": [\n")
            out.write(",\n".join(json.dumps(clean(e), separators=(",", ":")) for e in layers))
            out.write("\n]" + ("," if i + 1 < len(profiles) else "") + "\n")
        out.write("}" + ("," if idx == 0 else "") + "\n")
    out.write("];\n")
