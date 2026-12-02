#!/usr/bin/env python3
"""Fetches GitHub Next's Monaspace (SIL OFL 1.1) and writes the five families
the app sets its text in to client/fonts/monaspace/, one variable woff2 each.
Run once per upstream release; the files are committed. Standard library
only.

    python3 tools/fetch-monaspace.py

The files are upstream's variable web fonts byte for byte: weight 200 to 800,
width 100 to 125, slant 0 to -11 degrees (what `font-style: italic` draws),
every glyph and every layout feature. `calt`, the contextual alternates that
are texture healing, is the reason these fonts are here
(docs/resources/themes.md § Typefaces).

Unmodified on purpose. Pinning the width axis, which nothing in the app
sets, takes each file from about 450-800 KB to 280-460 KB, but the licence
reserves the name "Monaspace" for unmodified copies, so a slimmed file would
have to be renamed inside as well.

The @font-face rules are in client/css/style.css, written by hand: this
tool does not touch them.
"""

import io
import pathlib
import urllib.request
import zipfile

VERSION = "v1.400"
RELEASE = f"https://github.com/githubnext/monaspace/releases/download/{VERSION}"
ARCHIVE = f"{RELEASE}/monaspace-webfont-variable-{VERSION}.zip"
LICENSE = f"https://raw.githubusercontent.com/githubnext/monaspace/{VERSION}/LICENSE"
FAMILIES = ["Neon", "Argon", "Xenon", "Radon", "Krypton"]
OUT = pathlib.Path(__file__).resolve().parent.parent / "client" / "fonts" / "monaspace"


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(url) as response:
        return response.read()


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    archive = zipfile.ZipFile(io.BytesIO(fetch(ARCHIVE)))

    for family in FAMILIES:
        member = next(
            name
            for name in archive.namelist()
            if name.endswith(f"Monaspace {family} Var.woff2")
        )
        target = OUT / f"monaspace-{family.lower()}.woff2"
        target.write_bytes(archive.read(member))
        print(f"{target.name}: {target.stat().st_size // 1024} KB")

    (OUT / "OFL-Monaspace.txt").write_bytes(fetch(LICENSE))


if __name__ == "__main__":
    main()
