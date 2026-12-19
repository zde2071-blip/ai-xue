from pathlib import Path
import sys

_ROOT = Path(__file__).resolve().parent.parent
for _path in (str(_ROOT / 'backend'), str(_ROOT)):
    if _path not in sys.path:
        sys.path.insert(0, _path)
