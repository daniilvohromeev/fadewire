"""Generate third-party notices for the portable Windows build."""
import json
import sys
import subprocess
from collections import defaultdict
from pathlib import Path

if len(sys.argv)>1:
    sys.stdout = open(sys.argv[1], "w", encoding="utf-8")
print(Path("assets/NOTICE.txt").read_text())
print("USB/IP for Windows 0.9.8.1, original installer by Vadym Hrynchyshyn")
print("https://github.com/vadimgrn/usbip-win2/releases/tag/v.0.9.8.1")
print(Path("licenses/usbip-win2.txt").read_text())
print("UAC1 and protocol reference, Virtual Cables (Tarek Wasfy, 8a819c29971d30a73955178ac8a3aac00b1a5230)")
print("https://github.com/tarekwasfy01/Virtual-Cables")
print(Path("licenses/virtual-cables.txt").read_text())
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
