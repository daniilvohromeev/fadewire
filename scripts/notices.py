"""Generate third-party notices for the portable Windows build."""
import json
import sys
import subprocess
from collections import defaultdict
from pathlib import Path

if len(sys.argv)>1:
    sys.stdout = open(sys.argv[1], "w", encoding="utf-8")
print(Path("assets/NOTICE.txt").read_text())
print("FadewireBus, adapted from Cableloom, commit 58f72a6abc0aec3672561c4c81c6618344f64643")
print(Path("drivers/windows/LICENSE").read_text())
metadata = json.loads(subprocess.check_output([
    "cargo", "metadata", "--locked", "--format-version", "1",
    "--filter-platform", "x86_64-pc-windows-msvc",
]))
texts = defaultdict(list)
print("Fadewire | Third-party software, including build tools")
print("Unmodified Rust packages are available from the source links below.\n")
for package in sorted(metadata["packages"], key=lambda p: p["name"]):
    if not package["source"]:
        continue
    label = package["name"] + " " + package["version"]
    root = Path(package["manifest_path"]).parent
    url = f'https://crates.io/crates/{package["name"]}/{package["version"]}'
    print(label, "|", package["license"] or "See license file", "|", url)
    files = [p for p in root.iterdir()
             if p.is_file() and p.name.lower().startswith(("license", "copying", "notice", "copyright", "licence"))]
    for path in sorted(files):
        if path.suffix not in (".pdf", ".png"):
            texts[path.read_text(errors="replace").strip()].append(label)
for text, packages in texts.items():
    print("\n" + "=" * 72 + "\n" + ", ".join(packages) + "\n\n" + text)
