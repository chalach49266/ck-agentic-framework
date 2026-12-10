"""Open a GDS/OASIS file in PhotonForge LiveViewer (browser). One viewer at a time.

`pf_open.py open <file>`: stops the previous viewer (pid file), starts a detached one, prints its URL.
`pf_open.py serve <file> <state_dir>`: the detached viewer itself; exits after IDLE_HOURS.
"""
import importlib
import json
import os
import re
from pathlib import Path
import signal
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

IDLE_HOURS = 4
EXTENSIONS = {".gds", ".gds2", ".oas"}
POWERSHELL = r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
PDK_REPOS = Path.home() / "PhD_local" / "Device Fabrication" / "Photonics_Ecosystem" / "repos"  # set PF_PDK_REPOS for another place
SCRIPT = Path(__file__).resolve()

# Layer names and colours (chalach 2026-12-08: "all pdk"). Each file gets the map that names most
# of its layers. On a tie the earlier source wins: the design's own folder first.
# Where the PhotonForge PDK source clones live (PF_PDK_REPOS overrides; missing PDKs are skipped).
REPOS = Path(os.environ.get("PF_PDK_REPOS") or PDK_REPOS)
FORGE_PDKS = [  # (label, source folder under REPOS, module, technology function)
    ("Luxtelligence LNOI400", "luxtelligence-forge/lnoi400", "luxtelligence_lnoi400_forge", "lnoi400"),
    ("Luxtelligence LTOI300", "luxtelligence-forge/ltoi300", "luxtelligence_ltoi300_forge", "ltoi300"),
    ("SiEPIC EBeam Si", "siepic-forge/si", "siepic_forge", "ebeam"),
    ("SiEPIC EBeam SiN", "siepic-forge/sin", "siepic_sin_forge", "ebeam"),
]
ALPHA = "18"  # the fill opacity PhotonForge's own PDK layers use (24 of 255)
LAYER_LINE = re.compile(
    r"^\s*([A-Za-z_]\w*)\s*(?::\s*([\w.\[\], ]+?))?\s*=\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)\s*,?\s*(?:#\s*(.*))?$")


def script_layers(folder):
    """`LAYER_CORE = (2, 0)  # comment` lines (or `WG: Layer = (1, 0)`) in the folder's .py files."""
    found = {}
    for script in sorted(folder.glob("*.py")):
        try:
            if script.stat().st_size > 2_000_000:
                continue
            text = script.read_text(errors="replace")
        except OSError:
            continue
        for line in text.splitlines():
            m = LAYER_LINE.match(line)
            if not m:
                continue
            name, annotation, layer, datatype, comment = m.groups()
            if "LAYER" not in name.upper() and "Layer" not in (annotation or ""):
                continue
            name = re.sub(r"^LAYER_|_LAYER$", "", name, flags=re.I) or name
            found.setdefault((int(layer), int(datatype)), (name, (comment or script.name).strip(), None))
    return found


def lyp_layers(path):
    """A KLayout .lyp file: name, layer/datatype and fill colour of each entry."""
    found = {}
    try:
        root = ET.parse(path).getroot()
    except (OSError, ET.ParseError):
        return found
    for props in root.iter("properties"):
        m = re.search(r"(\d+)/(\d+)", props.findtext("source") or "")
        if not m:
            continue
        colour = (props.findtext("fill-color") or props.findtext("frame-color") or "").strip()
        colour = colour + ALPHA if re.fullmatch(r"#[0-9a-fA-F]{6}", colour) else None
        name = (props.findtext("name") or "").strip() or f"{m[1]}/{m[2]}"
        found.setdefault((int(m[1]), int(m[2])), (name, name, colour))
    return found


def forge_layers(folder, module, function):
    sys.path.insert(0, str(REPOS / folder))
    try:
        tech = getattr(importlib.import_module(module), function)()
    finally:
        sys.path.pop(0)
    return {tuple(spec.layer): (name, spec.description, tuple(int(c) for c in spec.color)) for name, spec in tech.layers.items()}


def candidates(filename):
    """Layer maps in tie order: (label, {(layer, datatype): (name, description, colour)})."""
    folders = [filename.parent] + ([filename.parent.parent] if filename.parent.parent != filename.parent else [])
    for folder in folders:
        own = script_layers(folder)
        if own:
            yield f"your layer map ({folder.name}/*.py)", own
            break
    for lyp in sorted(filename.parent.glob("*.lyp")):
        yield f"{lyp.name}", lyp_layers(lyp)
    for label, folder, module, function in FORGE_PDKS:
        try:
            yield label, forge_layers(folder, module, function)
        except Exception as error:  # a PDK that fails to load is skipped, the rest still count
            print(f"skipped {label}: {error}", file=sys.stderr)
    import gdsfactory
    yield "gdsfactory generic", lyp_layers(Path(gdsfactory.__file__).parent / "generic_tech/klayout/layers.lyp")


def file_layers(filename):
    import gdstk
    if filename.suffix.lower() == ".oas":
        lib = gdstk.read_oas(str(filename))
        used = set()
        for cell in lib.cells:
            used |= {(p.layer, p.datatype) for p in cell.polygons}
            for path in cell.paths:
                used |= set(zip(path.layers, path.datatypes))
            used |= {(label.layer, label.texttype) for label in cell.labels}
        return used
    info = gdstk.gds_info(str(filename))
    return set(info["layers_and_datatypes"]) | set(info["layers_and_texttypes"])


def pick_technology(filename):
    """The view technology for the file and a line saying which map it is and how much it names."""
    import photonforge as pf
    import tidy3d as td
    used = file_layers(filename)
    best_label, best, best_hits = None, {}, 0
    for label, layers in candidates(filename):
        hits = len(used & layers.keys())
        if hits > best_hits:
            best_label, best, best_hits = label, layers, hits
    specs, names = {}, set()
    for pair in sorted(used):
        name, description, colour = best.get(pair, (f"{pair[0]}/{pair[1]}", "not in the layer map", None))
        if name in names:
            name = f"{name} {pair[0]}/{pair[1]}"
        names.add(name)
        specs[name] = pf.LayerSpec(pair, description, colour)
    label = best_label or "no layer map matched"
    tech = pf.Technology(label, "view", specs, [], {}, td.Medium())
    return tech, f"PDK: {label} ({best_hits} of {len(used)} layers named)"


def serve(filename, state):
    # Keep this preview local and keep viewer edits out of the source project.
    os.environ["TIDY3D_PLUGINS__PHOTONFORGE__REMOTE_LOGGING"] = "false"
    os.environ["TIDY3D_PLUGINS__PHOTONFORGE__LIVE_VIEWER_AUTOSAVE"] = "false"
    import photonforge as pf
    from photonforge.live_viewer import LiveViewer

    tech, pdk = pick_technology(filename)
    cells = pf.load_layout(str(filename), technology=tech)
    if not cells:
        raise ValueError("The file has no cells")
    tops = pf.find_top_level(*cells.values()) or list(cells.values())
    # Largest top cell first, the way a layout viewer opens a file.
    def area(cell):
        (x0, y0), (x1, y1) = cell.bounds()
        return (x1 - x0) * (y1 - y0)
    top = max(tops, key=area)
    viewer = LiveViewer(port=0, host="127.0.0.1")
    viewer(top)
    (state / "viewer.json").write_text(json.dumps({"pid": os.getpid(), "url": f"http://localhost:{viewer.port}", "file": str(filename), "pdk": pdk}))
    print(pdk, flush=True)
    print(f"http://localhost:{viewer.port}", flush=True)
    # Nobody reads stdout after this: anything PhotonForge prints later must not block on a full pipe.
    sys.stdout = open(os.devnull, "w")
    try:
        time.sleep(IDLE_HOURS * 3600)
    finally:
        viewer.stop()


def stop_previous(state):
    info = state / "viewer.json"
    try:
        pid = json.loads(info.read_text())["pid"]
        if type(pid) is not int or pid <= 0:
            return
        # Only stop our own viewer: check the process still runs this script.
        query = (
            "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); "
            f"(Get-CimInstance Win32_Process -Filter 'ProcessId = {pid}').CommandLine"
        )
        command = subprocess.run(
            [POWERSHELL, "-NoProfile", "-NonInteractive", "-Command", query],
            capture_output=True, encoding="utf-8", errors="replace", timeout=5,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        script_arg = subprocess.list2cmdline([str(SCRIPT)])
        if command.returncode == 0 and f" {script_arg} serve ".casefold() in command.stdout.casefold():
            os.kill(pid, signal.SIGTERM)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        pass


def open_file(filename, state):
    if not filename.is_absolute() or filename.suffix.lower() not in EXTENSIONS or not filename.is_file():
        raise ValueError("Expected an existing local GDS or OASIS file")
    state.mkdir(parents=True, exist_ok=True)
    stop_previous(state)
    # Inherit SIMCLOUD_APIKEY when Windows supplied it. Tidy3D handles its own config.
    log_path = state / "viewer.log"
    with log_path.open("wb") as log:
        child = subprocess.Popen(
            [sys.executable, "-I", "-X", "utf8", str(SCRIPT), "serve", str(filename), str(state)],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=log,
            encoding="utf-8", errors="replace",
            creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP,
        )
    # LiveViewer prints its own "LiveViewer started at ..." line first: skip to our bare URL line.
    url = pdk = ""
    with child.stdout:
        for line in child.stdout:
            if line.startswith("PDK: "):
                pdk = line.strip()
            elif line.startswith("http://localhost:"):
                url = line.strip()
                break
    if not url:
        child.kill()
        child.wait()
        log = log_path.read_text(encoding="utf-8", errors="replace").strip().splitlines()
        raise RuntimeError(log[-1] if log else "PhotonForge could not open the file")
    if pdk:
        print(pdk, flush=True)
    print(url, flush=True)


def main():
    command, filename = sys.argv[1], Path(sys.argv[2])
    try:
        if command == "serve":
            serve(filename, Path(sys.argv[3]))
        else:
            open_file(filename, Path(sys.argv[3]))
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
