#!/usr/bin/env python3
"""
Собирает треки Bandcamp для альбомов из _albums/ в _data/bandcamp-tracks.yml.

Берёт альбомы с bandcamp_id, запрашивает bandcamp.com/api/mobile/24/tralbum_details
и сохраняет список треков: id, номер, название, длительность и прямую ссылку на стрим.

Важно: ссылки Bandcamp подписаны и через какое-то время протухают.
Запускайте скрипт периодически (раз в 2–3 недели), чтобы плеер не ушёл в фолбэк на iframe.

Использование:
    python3 tools/fetch_bandcamp_tracks.py            # обновить всё
    python3 tools/fetch_bandcamp_tracks.py --only 2026-brat-manslayer
"""
import argparse
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALBUMS = ROOT / "_albums"
OUT = ROOT / "_data" / "bandcamp-tracks.yml"

API = "https://bandcamp.com/api/mobile/24/tralbum_details?tralbum_id={id}&tralbum_type=a"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"


def album_meta():
    rows = []
    for path in sorted(ALBUMS.glob("*.md")):
        text = path.read_text(encoding="utf-8")
        m = re.search(r'^bandcamp_id:\s*"?(\d+)"?\s*$', text, re.M)
        if not m:
            continue
        artist = re.search(r'^artist:\s*"?(.*?)"?\s*$', text, re.M)
        title = re.search(r'^title:\s*"?(.*?)"?\s*$', text, re.M)
        rows.append({
            "key": path.stem,
            "bandcamp_id": m.group(1),
            "artist": artist.group(1) if artist else "",
            "title": title.group(1) if title else "",
        })
    return rows


def fetch_json(url, attempts=3):
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.5 * (i + 1))
    raise RuntimeError(f"не удалось получить {url}: {last}")


def to_https(url):
    url = (url or "").strip()
    return "https://" + url[7:] if url.startswith("http://") else url


def fetch_tracks_html(album):
    """Фолбэк: вытащить треки из data-tralbum на странице альбома (API из CI может отдавать 403)."""
    url = "https://bandcamp.com/album/" + album["bandcamp_id"]
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as resp:
        html = resp.read().decode("utf-8", "replace")
    m = re.search(r'data-tralbum="([^"]+)"', html)
    if not m:
        return []
    import html as htmllib
    blob = json.loads(htmllib.unescape(m.group(1)))
    out = []
    for i, t in enumerate(blob.get("trackinfo") or [], 1):
        title = (t.get("title") or "").strip()
        dur = t.get("duration") or 0
        out.append({
            "id": str(t.get("id") or t.get("track_id") or ""),
            "track_num": t.get("track_num") or i,
            "title": title,
            "duration": round(float(dur or 0), 1) if isinstance(dur, (int, float)) else 0.0,
            "url": "",
        })
    return out


def fetch_tracks(album):
    try:
        data = fetch_json(API.format(id=album["bandcamp_id"]))
        tracks = data.get("tracks") or []
    except RuntimeError:
        tracks = []
    if not tracks:
        return fetch_tracks_html(album)
    out = []
    for i, t in enumerate(tracks, 1):
        title = (t.get("title") or "").strip()
        out.append({
            "id": str(t.get("track_id") or t.get("id") or ""),
            "track_num": t.get("track_num") or i,
            "title": title,
            "duration": round(float(t.get("duration") or 0), 1),
            "url": "",
        })
    return out


def q(s):
    return json.dumps(s, ensure_ascii=False)


def write_yaml(rows):
    lines = [
        "# Треки Bandcamp для конструктора плейлиста.",
        "# Генерируется скриптом tools/fetch_bandcamp_tracks.py — руками не править.",
        "# Ссылки (url) подписаны и протухают: перезапускайте скрипт раз в 2–3 недели.",
    ]
    for row in rows:
        lines += [
            q(row["key"]) + ":",
            "  artist: " + q(row["artist"]),
            "  title: " + q(row["title"]),
            "  bandcamp_id: " + q(row["bandcamp_id"]),
        ]
        if not row["tracks"]:
            lines.append("  tracks: []")
            continue
        lines.append("  tracks:")
        for t in row["tracks"]:
            lines += [
                "    - id: " + q(t["id"]),
                "      track_num: " + str(t["track_num"]),
                "      title: " + q(t["title"]),
                "      duration: " + str(t["duration"]),
                "      url: " + q(t["url"]),
            ]
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", help="обновить один альбом (ключ = имя файла без .md)")
    args = ap.parse_args()

    albums = album_meta()
    if args.only:
        albums = [a for a in albums if a["key"] == args.only]
    if not albums:
        print("Нет альбомов с bandcamp_id", file=sys.stderr)
        return 1

    rows, failed = [], 0
    for a in albums:
        try:
            tracks = fetch_tracks(a)
            print(f"ok  {a['key']}: {len(tracks)} трек(ов)")
        except Exception as e:  # noqa: BLE001
            failed += 1
            tracks = []
            print(f"err {a['key']}: {e}", file=sys.stderr)
        rows.append({**a, "tracks": tracks})
        time.sleep(0.4)

    write_yaml(rows)
    print(f"Записано в {OUT.relative_to(ROOT)}: {len(rows)} альбомов, ошибок: {failed}")
    return 0 if failed == 0 else 2


if __name__ == "__main__":
    sys.exit(main())
