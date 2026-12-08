"""Build the Windows setup .exe from the portable ZIP with NSIS (makensis runs on macOS, Linux or Windows)."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
NAME = "趋势判断工作台"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", type=Path, required=True, help="Output of package_windows.py")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--makensis", default=shutil.which("makensis") or "makensis")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="trend-win-setup-") as tmp:
        with zipfile.ZipFile(args.zip) as archive:
            if archive.testzip():
                raise ValueError("ZIP integrity check failed")
            archive.extractall(tmp)
        source = Path(tmp) / NAME
        if not (source / "runtime/node.exe").is_file() or not (source / "启动工作台.vbs").is_file():
            raise ValueError("The ZIP does not contain the Windows workbench")
        version = json.loads((source / "build-info.json").read_text(encoding="utf-8"))["version"]
        output = args.output.resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run([args.makensis, "-V2", "-INPUTCHARSET", "UTF8", f"-DSRC={source}", f"-DOUTFILE={output}",
                        f"-DVERSION={version}", str(HERE / "installer.nsi")], check=True)
    print(f"{output} ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
