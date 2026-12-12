"""Verify the downloaded release against the public key in this checkout."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from sign_update import ROOT, SETUP, VERSION


def verify(dist):
    info = json.loads((dist / "update.json").read_text(encoding="utf-8"))
    setup = dist / SETUP
    size = setup.stat().st_size
    if info["version"] != VERSION or not 0 < size <= 128 * 1024 * 1024 or info["size"] != size:
        raise ValueError("Unexpected version or installer size")
    digest = hashlib.sha256(setup.read_bytes()).hexdigest()
    if digest != info["sha256"]:
        raise ValueError("Installer SHA-256 mismatch")
    with tempfile.TemporaryDirectory() as temp:
        message = Path(temp) / "manifest"
        signature = Path(temp) / "signature"
        pub = Path(temp) / "public.der"
        pinned = bytes.fromhex((ROOT / "assets/update-key.hex").read_text().strip())
        pub.write_bytes(bytes.fromhex("302a300506032b6570032100") + pinned)
        message.write_bytes(f"fadewire.windows.x86_64\n{VERSION}\n{size}\n{digest}\n".encode("ascii"))
        signature.write_bytes(bytes.fromhex(info["signature"]))
        subprocess.run(["openssl", "pkeyutl", "-verify", "-rawin", "-pubin",
                        "-inkey", str(pub), "-keyform", "DER", "-in", str(message),
                        "-sigfile", str(signature)], check=True)
    print(f"Verified Fadewire {VERSION} for Windows x64")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
