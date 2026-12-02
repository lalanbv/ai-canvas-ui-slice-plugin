"""使用 AI Canvas 宿主的校验器打包 UI 切图再生插件。"""

import argparse
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("host_source", type=Path, help="已安装 Node.js 依赖的 AI Canvas 源码目录")
    arguments = parser.parse_args()
    validator = arguments.host_source.resolve() / "scripts" / "plugin-dev.mjs"
    if not validator.is_file():
        parser.error(f"未找到宿主校验器：{validator}")

    plugin = Path(__file__).resolve().parent
    files = ("main.js", "ui.js", "manifest.json", "使用说明.md")

    with TemporaryDirectory(dir=plugin) as temporary:
        stage = Path(temporary)
        for name in files:
            shutil.copyfile(plugin / name, stage / name)
        subprocess.run(["node", str(validator), "check", str(stage)], check=True)

        archive = stage / "ui-slice.zip"
        with ZipFile(archive, "w") as package:
            for name in files:
                entry = ZipInfo(f"ui-slice/{name}")
                package.writestr(entry, (stage / name).read_bytes(), compress_type=ZIP_DEFLATED)
        archive.replace(plugin / archive.name)


if __name__ == "__main__":
    main()
