"""Untrusted-text hygiene: strip HTML/control chars, collapse whitespace, cap length."""
from __future__ import annotations

import html
import re

_TAG = re.compile(r"<[^>]*>")
_CTRL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean(text: str, max_len: int) -> str:
    t = html.unescape(text or "")
    t = _TAG.sub(" ", t)
    t = _CTRL.sub("", t)
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r"\n{3,}", "\n\n", t).strip()
    return t[:max_len]
