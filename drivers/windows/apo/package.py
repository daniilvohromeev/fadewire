"""Prepare device-specific INF inputs for WDK validation and signing. No installation."""
import argparse
import pathlib
import re
import shutil

def prepare(hardware, topology, dll, output):
    if not re.fullmatch(r"[A-Za-z0-9_]+\\[A-Za-z0-9_&.\-]{5,160}",hardware):
        raise ValueError("An exact PnP hardware ID is required")
    if not re.fullmatch(r"[A-Za-z0-9_ .\-]{1,120}",topology):
        raise ValueError("Use the capture topology reference string from the device INF")
    root=pathlib.Path(__file__).parent
    template=(root/"capture.inx").read_text()
    extension=template.replace("@HARDWARE@",hardware).replace("@TOPOLOGY@",topology)
    output.mkdir(parents=True,exist_ok=False)
    (output/"capture.inf").write_text(extension,encoding="ascii",newline="\r\n")
    (output/"fadewire_mic.inf").write_text((root/"fadewire_mic.inf").read_text(),encoding="ascii",newline="\r\n")
    shutil.copyfile(dll,output/"fadewire_mic.dll")

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--hardware",required=True)
    p.add_argument("--topology",required=True)
    p.add_argument("--dll",type=pathlib.Path,required=True)
    p.add_argument("--output",type=pathlib.Path,required=True)
    prepare(**vars(p.parse_args()))
