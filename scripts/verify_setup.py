"""Check the exact solid LZMA NSIS payload produced by packaging/windows.nsi."""
import lzma
from pathlib import Path
import struct
import sys
import zlib

dist = Path(sys.argv[1])
setup = (dist / "Fadewire-0.3.1-alpha.5-Setup-x64.exe").read_bytes()
offset = setup.index(b"NullsoftInst") - 8
end = offset + struct.unpack_from("<I", setup, offset + 24)[0]
if zlib.crc32(setup[512:end-4]) != struct.unpack_from("<I", setup, end-4)[0]:
    raise ValueError("Invalid installer CRC")
data = setup[offset+28:end-4]
props = data[0]
options = dict(id=lzma.FILTER_LZMA1, lc=props % 9, lp=(props // 9) % 5,
               pb=props // 45, dict_size=int.from_bytes(data[1:5], "little"))
contents = lzma.decompress(data[5:], format=lzma.FORMAT_RAW, filters=[options])
for name in ("Fadewire.exe", "START-RU.txt", "THIRD-PARTY-NOTICES.txt"):
    if contents.count((dist / name).read_bytes()) != 1:
        raise ValueError(f"Incorrect payload for {name}")
if len(sys.argv) > 2:
    driver = Path(sys.argv[2]).read_bytes()
    if not driver.startswith(b"MZ") or (dist / "Fadewire.exe").read_bytes().count(driver) != 1:
        raise ValueError("Embedded driver mismatch")
if len(sys.argv)>3:
    apo = Path(sys.argv[3]).read_bytes()
    if not apo.startswith(b"MZ") or (dist / "Fadewire.exe").read_bytes().count(apo) != 1:
        raise ValueError("Embedded microphone effect mismatch")
print("Installer CRC and embedded files verified")
