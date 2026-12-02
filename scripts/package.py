"""使用 AI Canvas 宿主的校验器打包 UI 切图再生插件。"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host_source", nargs="?", type=Path, help="已安装 Node.js 依赖的 AI Canvas 源码目录")
    arguments = parser.parse_args()
    configured_source = os.environ.get("AI_CANVAS_SOURCE")
    candidates = [Path.home() / "AI Canvas Tauri" / "source"]
    if os.name == "nt":
        candidates.extend(Path(f"{drive}:/AI Canvas Tauri/source") for drive in "CDEFGHIJKLMNOPQRSTUVWXYZ")
    host_source = arguments.host_source or (Path(configured_source) if configured_source else None)
    if host_source is None:
        host_source = next(
            (candidate for candidate in candidates if (candidate / "scripts" / "plugin-dev.mjs").is_file()),
            candidates[0],
        )
    validator = host_source.resolve() / "scripts" / "plugin-dev.mjs"
    if not validator.is_file() and arguments.host_source is None and sys.stdin.isatty():
        print(f"未在 {host_source} 找到 AI Canvas 宿主源码。")
        entered_source = input("请输入 AI Canvas 源码目录（直接回车取消）：").strip().strip('"')
        if entered_source:
            validator = Path(entered_source).resolve() / "scripts" / "plugin-dev.mjs"
    if not validator.is_file():
        parser.error(f"未找到宿主校验器：{validator}。请指定源码目录或设置 AI_CANVAS_SOURCE。")

    plugin = Path(__file__).resolve().parent.parent
    files = (
        ("main.js", plugin / "main.js"),
        ("ui.js", plugin / "ui.js"),
        ("manifest.json", plugin / "manifest.json"),
        ("使用说明.md", plugin / "docs" / "使用说明.md"),
        ("AI-Canvas-Tauri-LICENSE.txt", plugin / "docs" / "licenses" / "AI-Canvas-Tauri-LICENSE.txt"),
    )

    with TemporaryDirectory(dir=plugin) as temporary:
        stage = Path(temporary)
        for name, source in files:
            shutil.copyfile(source, stage / name)
        subprocess.run(["node", str(validator), "check", str(stage)], check=True)

        manifest = json.loads((stage / "manifest.json").read_text(encoding="utf-8"))
        version = manifest.get("version")
        if not isinstance(version, str) or not re.fullmatch(
            r"[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?", version
        ):
            parser.error("插件版本须为三段版本号，例如 0.6.16 或 0.6.16-rc.1。")

        archive = stage / "ui-slice.zip"
        with ZipFile(archive, "w") as package:
            for name, _source in files:
                entry = ZipInfo(f"ui-slice/{name}")
                package.writestr(entry, (stage / name).read_bytes(), compress_type=ZIP_DEFLATED)
        output_dir = plugin / "packages"
        output_dir.mkdir(exist_ok=True)
        output = output_dir / f"ui-slice-v{version}.zip"
        archive.replace(output)
        print(f"打包完成：{output}")


if __name__ == "__main__":
    main()
