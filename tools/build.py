"""Build store-ready packages.

    python3 tools/build.py

dist/ext_aze-chromium-<version>.zip  Chrome, Edge, Brave, Opera, Vivaldi, Arc, Yandex
dist/ext_aze-firefox-<version>.zip   Firefox 128+ (desktop)
dist/firefox/                       unpacked Firefox build for about:debugging
"""
import copy
import json
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
INCLUDE = ["manifest.json", "background.js", "lib", "ui", "popup", "inspector", "offscreen", "content", "icons"]
SKIP_FILES = {"icon512.png"}
GECKO_ID = "ext_aze@goshgarhasanov.github.io"


def files_for(target):
    for name in INCLUDE:
        if target == "firefox" and name == "offscreen":
            continue  # Firefox builds packages in its background page
        path = ROOT / name
        if path.is_file():
            yield path
        else:
            for f in sorted(path.rglob("*")):
                if f.is_file() and f.name not in SKIP_FILES and not f.name.startswith("."):
                    yield f


def firefox_manifest(m):
    m = copy.deepcopy(m)
    m["background"] = {"scripts": ["background.js"], "type": "module"}
    m["permissions"] = [p for p in m["permissions"] if p != "offscreen"]
    m.pop("minimum_chrome_version", None)
    m["options_ui"].pop("open_in_tab", None)
    for war in m.get("web_accessible_resources", []):
        war.pop("use_dynamic_url", None)
    m["browser_specific_settings"] = {
        "gecko": {
            "id": GECKO_ID,
            "strict_min_version": "128.0",
            "data_collection_permissions": {"required": ["none"]},
        }
    }
    return m


def build(target, manifest):
    version = manifest["version"]
    out = DIST / f"ext_aze-{target}-{version}.zip"
    unpacked = DIST / target
    shutil.rmtree(unpacked, ignore_errors=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in files_for(target):
            rel = f.relative_to(ROOT).as_posix()
            data = f.read_bytes()
            if rel == "manifest.json":
                m = firefox_manifest(manifest) if target == "firefox" else manifest
                data = (json.dumps(m, indent=2, ensure_ascii=False) + "\n").encode()
            z.writestr(rel, data)
            dest = unpacked / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
    print(f"{out.relative_to(ROOT)}  {out.stat().st_size / 1024:.0f} KB")


def main():
    DIST.mkdir(exist_ok=True)
    manifest = json.loads((ROOT / "manifest.json").read_text())
    build("chromium", manifest)
    build("firefox", manifest)


if __name__ == "__main__":
    main()
