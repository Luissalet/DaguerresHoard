"""Tools that changed name. Each one is listed once, by the name it has now; the earlier one still answers whoever kept it."""
from __future__ import annotations

from typing import Any

EARLIER = (('vectorcraft_', 'durer_'), ('craft_', 'image_'))


def listed(tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    names = {tool['name'] for tool in tools}
    return [tool for tool in tools
            if not any(tool['name'].startswith(old) and new + tool['name'][len(old):] in names for old, new in EARLIER)]
