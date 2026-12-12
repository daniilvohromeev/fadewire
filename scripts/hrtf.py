"""Pack horizontal MIT KEMAR HRIRs at the 48 kHz internal mix rate."""
import io
import math
from pathlib import Path
import struct
import sys
import wave
import zipfile

def kernel(x):
    if x == 0:
        return 1.0
    return math.sin(math.pi*x)/(math.pi*x) * (0.5+0.5*math.cos(math.pi*x/12)) if abs(x)<12 else 0.

with zipfile.ZipFile(sys.argv[1]) as archive, Path("assets/kemar.bin").open("wb") as file:
    for azimuth in range(0,181,5):
        with wave.open(io.BytesIO(archive.read(f"elev0/H0e{azimuth:03}a.wav"))) as w:
            assert (w.getframerate(), w.getnchannels(), w.getsampwidth(), w.getnframes()) == (44100,2,2,128)
            data = struct.unpack("<256h",w.readframes(128))
            for ear in range(2):
                for i in range(144):
                    x=i*44100/48000
                    y=sum(sample * kernel(x-n) for n,sample in enumerate(data[ear::2])) * 44100 / (48000*32768)
                    file.write(struct.pack("<f",y))
