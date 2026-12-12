"""Check the exact solid LZMA NSIS payload produced by packaging/windows.nsi."""
import lzma
from pathlib import Path
import struct
import sys
import zlib
from sign_update import SETUP

dist = Path(sys.argv[1])
setup = (dist / SETUP).read_bytes()
offset = setup.index(b"NullsoftInst") - 8
end = offset + struct.unpack_from("<I", setup, offset + 24)[0]
if zlib.crc32(setup[512:end-4]) != struct.unpack_from("<I", setup, end-4)[0]:
    raise ValueError("Invalid installer CRC")
data = setup[offset+28:end-4]
props = data[0]
options = dict(id=lzma.FILTER_LZMA1, lc=props % 9, lp=(props // 9) % 5,
               pb=props // 45, dict_size=int.from_bytes(data[1:5], "little"))
contents = lzma.decompress(data[5:], format=lzma.FORMAT_RAW, filters=[options])
for name in ("Fadewire.exe", "START-RU.txt", "START-EN.txt", "THIRD-PARTY-NOTICES.txt"):
    if contents.count((dist / name).read_bytes()) != 1:
        raise ValueError(f"Incorrect payload for {name}")
from usbip_package import NAME, verify
package=(dist/NAME).read_bytes()
verify(package)
if contents.count(package) != 1:
    raise ValueError("Missing or modified USB/IP installer")
print("Installer CRC, mixer, notices and pinned USB/IP package verified")
