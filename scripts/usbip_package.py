"""Fetch the original, version-locked x64 setup. Never run it on the build host."""
import hashlib
from pathlib import Path
import shutil
import sys
import urllib.request

NAME = "USBip-0.9.8.1-x64.exe"
URL = "https://github.com/vadimgrn/usbip-win2/releases/download/v.0.9.8.1/" + NAME
SHA256 = "38cad6d4432b52d5bb9409d9ad03b72fdffc4ada4cd3a48fbeca1a2752a8518a"

def verify(data):
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("USB/IP installer digest mismatched, aborting")

if __name__ == "__main__":
    folder = Path(sys.argv[1])
    folder.mkdir(exist_ok=True, parents=True)
    file = folder / NAME
    if len(sys.argv)>2:
        source=Path(sys.argv[2])
        verify(source.read_bytes())
        shutil.copyfile(source,file)
    elif not file.exists():
        with urllib.request.urlopen(URL, timeout=90) as response:
            payload = response.read(27_000_000)
        verify(payload)
        file.write_bytes(payload)
    verify(file.read_bytes())
