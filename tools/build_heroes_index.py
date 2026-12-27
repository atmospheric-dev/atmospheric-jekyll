#!/usr/bin/env python3
"""
Собирает covers/heroes/heroes.json — список картинок для шапок подборок.

Запускать после tools/optimize_heroes.py (когда в covers/heroes/ появились jpg).
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HEROES = ROOT / "covers" / "heroes"
EXTS = {".jpg", ".jpeg", ".webp", ".png"}


def main() -> None:
    HEROES.mkdir(parents=True, exist_ok=True)
    files = sorted(
        p.name for p in HEROES.iterdir()
        if p.is_file() and p.suffix.lower() in EXTS
    )
    out = HEROES / "heroes.json"
    out.write_text(json.dumps(files, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{out.relative_to(ROOT)}: {len(files)} картинок")


if __name__ == "__main__":
    main()
