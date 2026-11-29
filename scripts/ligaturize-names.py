#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools==4.69.1"]
# ///
"""Name ligaturized fonts after their originals, with a Liga prefix.

Ligaturizer mangles the names: a double space in the family, and the full
name left as the original's, so the result clashes with the font it came
from. For each ORIGINAL OUTPUT pair, this copies the original's names onto
the output, family (1), full (4), typographic family (16) and PostScript (6)
names prefixed with "Liga", and writes it to DEST as <PostScript name>.<ext>:
SF-Mono-Bold.otf becomes LigaSFMono-Bold.otf, family "Liga SF Mono".

    ligaturize-names.py --dest DIR ORIGINAL OUTPUT [ORIGINAL OUTPUT ...]
"""

import argparse
import sys
from pathlib import Path

from fontTools.ttLib import TTFont

PREFIX = "Liga"
WINDOWS = (3, 1, 0x409)  # platform, encoding, language: Windows, Unicode, en-US


def rename(original: Path, output: Path, dest: Path) -> Path:
    orig, font = TTFont(original), TTFont(output)
    old, new = orig["name"], font["name"]

    def put(name_id: int, value: str | None) -> None:
        new.removeNames(nameID=name_id)
        if value:
            new.setName(value, name_id, *WINDOWS)

    def prefixed(name_id: int, sep: str = " ") -> str | None:
        value = old.getDebugName(name_id)
        return f"{PREFIX}{sep}{value}" if value else None

    family, full = prefixed(1), prefixed(4)
    postscript = prefixed(6, sep="")
    if not (family and full and postscript):
        sys.exit(f"{original}: no family, full or PostScript name")
    put(1, family)
    put(2, old.getDebugName(2))
    put(3, f"{full}; Ligaturized")
    put(4, full)
    put(6, postscript)
    put(16, prefixed(16))
    put(17, old.getDebugName(17))
    # OpenType/CFF fonts repeat the names in the CFF table.
    if "CFF " in font:
        cff = font["CFF "].cff
        cff.fontNames = [postscript]
        top = cff.topDictIndex[0]
        top.FamilyName, top.FullName = family, full

    path = dest / f"{postscript}{output.suffix}"
    font.save(path)
    return path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dest", type=Path, required=True)
    parser.add_argument("pairs", nargs="+", type=Path, metavar="ORIGINAL OUTPUT")
    args = parser.parse_args()
    if len(args.pairs) % 2:
        parser.error("fonts come in ORIGINAL OUTPUT pairs")
    args.dest.mkdir(parents=True, exist_ok=True)
    for original, output in zip(args.pairs[::2], args.pairs[1::2]):
        print(rename(original, output, args.dest))


if __name__ == "__main__":
    main()
