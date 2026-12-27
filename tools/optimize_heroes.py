#!/usr/bin/env python3
"""
Уменьшает hero-картинки для шапок плейлистов.

Кладёте исходники в covers/heroes/src/ (можно любые размеры и форматы:
jpg, png, webp, heic — heic требует pillow-heif), скрипт сохраняет
оптимизированные копии в covers/heroes/ шириной до 1920px, весом ~150–300 КБ.

Оригиналы в covers/heroes/src/ на сайт не попадают (папка исключена из сборки).

Использование:
    python3 tools/optimize_heroes.py            # взять всё из covers/heroes/src/
    python3 tools/optimize_heroes.py photo.jpg  # один файл (или папку)
"""
import argparse
import sys
from pathlib import Path

try:
    from PIL import Image, ImageOps
except ImportError:
    print("Нужен Pillow: pip install Pillow", file=sys.stderr)
    raise SystemExit(1)

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "covers" / "heroes" / "src"
DST = ROOT / "covers" / "heroes"
MAX_W = 1920
QUALITY = 82
EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".heic", ".heif"}

try:
    import pillow_heif  # type: ignore
    pillow_heif.register_heif_opener()
except ImportError:
    pass


def out_name(path: Path) -> str:
    return path.stem.lower().replace(" ", "-") + ".jpg"


def process(path: Path) -> None:
    dst = DST / out_name(path)
    DST.mkdir(parents=True, exist_ok=True)
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)
        im = im.convert("RGB")
        if im.width > MAX_W:
            h = round(im.height * MAX_W / im.width)
            im = im.resize((MAX_W, h), Image.LANCZOS)
        im.save(dst, "JPEG", quality=QUALITY, optimize=True, progressive=True)
    size = dst.stat().st_size / 1024
    print(f"{path.name} → {dst.relative_to(ROOT)} ({im.width}×{im.height}, {size:.0f} КБ)")


def collect(target: Path):
    if target.is_file():
        return [target]
    out = []
    for p in sorted(target.rglob("*")):
        if p.is_file() and p.suffix.lower() in EXTS and p.parent.name != "heroes":
            out.append(p)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("target", nargs="?", default=str(SRC), help="файл или папка с исходниками")
    args = ap.parse_args()

    target = Path(args.target)
    if not target.is_absolute():
        target = (ROOT / target).resolve() if (ROOT / target).exists() else Path.cwd() / target
    if not target.exists():
        print(f"Нет такого пути: {target}\nПоложите картинки в {SRC.relative_to(ROOT)}/", file=sys.stderr)
        return 1

    files = [p for p in collect(target) if p.suffix.lower() in EXTS]
    if not files:
        print(f"Картинок не найдено в {target}", file=sys.stderr)
        return 1

    failed = 0
    for p in files:
        try:
            process(p)
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"ошибка {p.name}: {e}", file=sys.stderr)
    print(f"Готово: {len(files) - failed} из {len(files)} в {DST.relative_to(ROOT)}/")

    # обновляем список картинок для конструктора (covers/heroes/heroes.json)
    index = DST / "heroes.json"
    names = sorted(p.name for p in DST.iterdir() if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg", ".webp", ".png"})
    import json
    index.write_text(json.dumps(names, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{index.relative_to(ROOT)}: {len(names)} картинок")
    return 0 if failed == 0 else 2


if __name__ == "__main__":
    sys.exit(main())
