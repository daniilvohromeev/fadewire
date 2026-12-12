"""Sign a finished x64 setup with the offline Ed25519 key. Requires OpenSSL 3."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "tauri.conf.json").read_text(encoding="utf-8"))["version"]
SETUP = f"Fadewire-{VERSION}-Setup-x64.exe"


def sign(dist, key):
    if ROOT in key.resolve().parents:
        raise ValueError("Keep the signing key outside the repository")
    # Sign the final bytes after any optional Windows publisher signing.
    path = dist / SETUP
    size = path.stat().st_size
    if not 0 < size <= 128 * 1024 * 1024:
        raise ValueError("Invalid installer size")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    public = subprocess.check_output([
        "openssl", "pkey", "-in", str(key), "-pubout", "-outform", "DER",
    ])
    pinned = bytes.fromhex((ROOT / "assets/update-key.hex").read_text().strip())
    if public != bytes.fromhex("302a300506032b6570032100") + pinned:
        raise ValueError("Signing key does not match the public key in this release")
    with tempfile.TemporaryDirectory() as temp:
        message = Path(temp) / "manifest"
        signature = Path(temp) / "signature"
        message.write_bytes(f"fadewire.windows.x86_64\n{VERSION}\n{size}\n{digest}\n".encode("ascii"))
        subprocess.run(["openssl", "pkeyutl", "-sign", "-rawin", "-inkey", str(key),
                        "-in", str(message), "-out", str(signature)], check=True)
        pub = Path(temp) / "public.der"
        pub.write_bytes(public)
        subprocess.run(["openssl", "pkeyutl", "-verify", "-rawin", "-pubin",
                        "-inkey", str(pub), "-keyform", "DER", "-in", str(message),
                        "-sigfile", str(signature)], check=True)
        manifest = {"version": VERSION, "size": size, "sha256": digest,
                    "signature": signature.read_bytes().hex()}
    (dist / "update.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    (dist / "SHA256SUMS").write_text(f"{digest}  {SETUP}\n", encoding="ascii")
    print(f"Signed {SETUP}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--key", required=True, type=Path)
    args = parser.parse_args()
    sign(args.dist, args.key)
