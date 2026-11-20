import os
import sys
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


@pytest.fixture
def require_native_cli():
    name = "durer-cli.exe" if os.name == "nt" else "durer-cli"
    binary = ROOT / "native" / "bin" / name
    if not binary.is_file():
        pytest.skip("Native vector CLI is missing. Run scripts/build_engine.py from the vector module directory.")
