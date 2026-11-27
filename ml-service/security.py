"""Small shared security helpers for the ML service.

`secrets.compare_digest` only accepts ASCII-only ``str`` values. Encoding both
sides as UTF-8 bytes keeps the comparison constant-time for non-ASCII secrets
and avoids the TypeError raised by the str overload.
"""

import secrets
from typing import Any


def constant_time_text_compare(left: Any, right: Any) -> bool:
    """Compare two text values in constant time without echoing either one."""
    if not isinstance(left, str) or not isinstance(right, str):
        return False
    return secrets.compare_digest(left.encode("utf-8"), right.encode("utf-8"))
