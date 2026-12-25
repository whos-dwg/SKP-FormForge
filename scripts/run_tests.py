"""Run each Ruby test in its own process; the SketchUp stubs are intentionally isolated."""
import os
from pathlib import Path
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
ruby = os.environ.get("FURNITURE_STUDIO_RUBY") or shutil.which("ruby")
if not ruby:
    sys.exit("Install a development Ruby runtime or set FURNITURE_STUDIO_RUBY. SketchUp native tests are separate.")

failed = False
for path in sorted((root / "tests").glob("test_*.rb")):
    print(path.name, flush=True)
    completed = subprocess.run([ruby, str(path)], cwd=root)
    failed = failed or completed.returncode != 0
sys.exit(1 if failed else 0)
