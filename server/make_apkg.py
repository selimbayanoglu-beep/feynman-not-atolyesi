#!/usr/bin/env python3
"""Generate a valid Anki 2.1 .apkg (ZIP containing SQLite collection.anki2 + media)."""
import base64
import hashlib
import html
import json
import os
import re
import sqlite3
import sys
import tempfile
import time
import zipfile


def field_checksum(text: str) -> int:
    plain = re.sub(r"<[^>]+>", "", text or "")
    return int(hashlib.sha1(plain.encode("utf-8")).hexdigest()[:8], 16)


def make_guid(seed: str) -> str:
    alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+,-./:;<=>?@[]^_`{|}~"
    num = int(hashlib.sha1(seed.encode("utf-8")).hexdigest()[:16], 16)
    chars = []
    while num:
        num, rem = divmod(num, len(alphabet))
        chars.append(alphabet[rem])
    return "".join(chars) or "0"


def esc(text: str) -> str:
    return html.escape(str(text or "")).replace("\n", "<br>")


COLOR_BG = {
    "yellow": "#fff7c2",
    "green": "#d7f7df",
    "red": "#ffdce0",
    "blue": "#dcecff",
}
COLOR_BAR = {
    "yellow": "#e6c200",
    "green": "#2fb858",
    "red": "#e04f58",
    "blue": "#3b82f6",
}


def build_apkg(payload: dict) -> bytes:
    deck_name = (payload.get("deckName") or "Feynman Notları").strip() or "Feynman Notları"
    cards = payload.get("cards") or []
    if not cards:
        raise ValueError("Aktarılacak kart bulunamadı.")

    now_sec = int(time.time())
    now_ms = int(time.time() * 1000)
    deck_id = int(hashlib.sha1(("deck:" + deck_name).encode("utf-8")).hexdigest()[:12], 16)
    model_id = 1712345678901  # Sabit model ID (Feynman Not Atölyesi)

    css = (
        ".card{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;"
        "font-size:19px;line-height:1.55;text-align:left;color:#18233b;background:#ffffff;padding:12px}"
        ".note-box{border:1px solid #d5deec;border-left:6px solid #2855dc;border-radius:10px;padding:12px 14px;background:#f8faff}"
        ".source{font-size:13px;color:#63708a;margin-top:14px}"
        "img{max-width:100%;height:auto;border-radius:6px;margin-top:8px}"
    )

    models = {
        str(model_id): {
            "id": model_id,
            "name": "Feynman Not Atölyesi",
            "type": 0,
            "mod": now_sec,
            "usn": -1,
            "sortf": 0,
            "did": deck_id,
            "tmpls": [
                {
                    "name": "Kart 1",
                    "ord": 0,
                    "qfmt": "{{Ön}}",
                    "afmt": "{{FrontSide}}<hr id=answer>{{Arka}}<div class=\"source\">{{Kaynak}}</div>",
                    "bqfmt": "",
                    "bafmt": "",
                    "did": None,
                    "bfont": "",
                    "bsize": 0,
                }
            ],
            "flds": [
                {"name": "Ön", "ord": 0, "sticky": False, "rtl": False, "font": "Arial", "size": 20, "media": []},
                {"name": "Arka", "ord": 1, "sticky": False, "rtl": False, "font": "Arial", "size": 20, "media": []},
                {"name": "Kaynak", "ord": 2, "sticky": False, "rtl": False, "font": "Arial", "size": 14, "media": []},
            ],
            "css": css,
            "latexPre": "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\begin{document}\n",
            "latexPost": "\\end{document}",
            "latexsvg": False,
            "req": [[0, "any", [0]]],
        }
    }

    decks = {
        "1": {
            "id": 1,
            "mod": now_sec,
            "name": "Default",
            "usn": 0,
            "lrnToday": [0, 0],
            "revToday": [0, 0],
            "newToday": [0, 0],
            "timeToday": [0, 0],
            "collapsed": False,
            "browserCollapsed": False,
            "desc": "",
            "dyn": 0,
            "conf": 1,
            "extendNew": 0,
            "extendRev": 0,
        },
        str(deck_id): {
            "id": deck_id,
            "mod": now_sec,
            "name": deck_name,
            "usn": -1,
            "lrnToday": [0, 0],
            "revToday": [0, 0],
            "newToday": [0, 0],
            "timeToday": [0, 0],
            "collapsed": False,
            "browserCollapsed": False,
            "desc": "Feynman Not Atölyesi dışa aktarımı",
            "dyn": 0,
            "conf": 1,
            "extendNew": 0,
            "extendRev": 0,
        },
    }

    dconf = {
        "1": {
            "id": 1,
            "mod": 0,
            "name": "Default",
            "usn": 0,
            "maxTaken": 60,
            "autoplay": True,
            "timer": 0,
            "replayq": True,
            "new": {"bury": False, "delays": [1, 10], "initialFactor": 2500, "ints": [1, 4, 0], "order": 1, "perDay": 20},
            "rev": {"bury": False, "ease4": 1.3, "ivlFct": 1, "maxIvl": 36500, "perDay": 200, "hardFactor": 1.2},
            "lapse": {"delays": [10], "leechAction": 1, "leechFails": 8, "minInt": 1, "mult": 0},
        }
    }

    conf = {
        "activeDecks": [deck_id],
        "curDeck": deck_id,
        "newSpread": 0,
        "collapseTime": 1200,
        "timeLim": 0,
        "estTimes": True,
        "dueCounts": True,
        "curModel": model_id,
        "nextPos": 1,
        "sortType": "noteFld",
        "sortBackwards": False,
        "addToCur": True,
    }

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = os.path.join(tmpdir, "collection.anki2")
        conn = sqlite3.connect(db_path)
        cur = conn.cursor()
        cur.executescript(
            """
            CREATE TABLE col (
                id integer primary key, crt integer not null, mod integer not null,
                scm integer not null, ver integer not null, dty integer not null,
                usn integer not null, ls integer not null, conf text not null,
                models text not null, decks text not null, dconf text not null, tags text not null
            );
            CREATE TABLE notes (
                id integer primary key, guid text not null, mid integer not null,
                mod integer not null, usn integer not null, tags text not null,
                flds text not null, sfld integer not null, csum integer not null,
                flags integer not null, data text not null
            );
            CREATE TABLE cards (
                id integer primary key, nid integer not null, did integer not null,
                ord integer not null, mod integer not null, usn integer not null,
                type integer not null, queue integer not null, due integer not null,
                ivl integer not null, factor integer not null, reps integer not null,
                lapses integer not null, left integer not null, odue integer not null,
                odid integer not null, flags integer not null, data text not null
            );
            CREATE TABLE revlog (
                id integer primary key, cid integer not null, usn integer not null,
                ease integer not null, ivl integer not null, lastIvl integer not null,
                factor integer not null, time integer not null, type integer not null
            );
            CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
            CREATE INDEX ix_notes_usn ON notes (usn);
            CREATE INDEX ix_cards_usn ON cards (usn);
            CREATE INDEX ix_revlog_usn ON revlog (usn);
            CREATE INDEX ix_cards_nid ON cards (nid);
            CREATE INDEX ix_cards_sched ON cards (did, queue, due);
            CREATE INDEX ix_revlog_cid ON revlog (cid);
            CREATE INDEX ix_notes_csum ON notes (csum);
            """
        )

        cur.execute(
            "INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')",
            (now_sec, now_ms, now_ms, json.dumps(conf), json.dumps(models), json.dumps(decks), json.dumps(dconf)),
        )

        media_map = {}
        media_files = []

        for idx, card in enumerate(cards):
            front_raw = (card.get("front") or "").strip()
            back_raw = (card.get("back") or "").strip()
            source_raw = (card.get("source") or "").strip()
            color = card.get("color") or "yellow"
            img_data = card.get("image") or ""

            img_html = ""
            if img_data:
                m = re.match(r"^data:image/(png|jpeg);base64,([A-Za-z0-9+/=\s]+)$", img_data)
                if m:
                    ext = "jpg" if m.group(1) == "jpeg" else "png"
                    media_idx = str(len(media_files))
                    fname = f"feynman_{idx}.{ext}"
                    media_map[media_idx] = fname
                    media_files.append((media_idx, base64.b64decode(m.group(2))))
                    img_html = f'<br><img src="{fname}">'

            front_html = esc(front_raw) or "Not"
            if color in COLOR_BG:
                back_html = (
                    f'<div class="note-box" style="background:{COLOR_BG[color]};border-left-color:{COLOR_BAR[color]}">'
                    f"{esc(back_raw)}{img_html}</div>"
                )
            else:
                back_html = f"{esc(back_raw)}{img_html}"
            source_html = esc(source_raw)

            nid = now_ms + idx * 2 + 1
            cid = now_ms + idx * 2 + 2
            guid = make_guid(str(card.get("id") or f"{deck_name}:{idx}:{front_raw[:40]}"))
            flds = "\x1f".join([front_html, back_html, source_html])
            sfld = front_raw[:120] or "Not"
            csum = field_checksum(front_html)

            cur.execute(
                "INSERT INTO notes VALUES (?, ?, ?, ?, -1, ' Feynman ', ?, ?, ?, 0, '')",
                (nid, guid, model_id, now_sec, flds, sfld, csum),
            )
            cur.execute(
                "INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, '')",
                (cid, nid, deck_id, now_sec, idx + 1),
            )

        conn.commit()
        conn.close()

        apkg_path = os.path.join(tmpdir, "out.apkg")
        with zipfile.ZipFile(apkg_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(db_path, "collection.anki2")
            zf.writestr("media", json.dumps(media_map))
            for media_idx, raw_bytes in media_files:
                zf.writestr(media_idx, raw_bytes)

        with open(apkg_path, "rb") as f:
            return f.read()


if __name__ == "__main__":
    data = json.loads(sys.stdin.read())
    sys.stdout.buffer.write(build_apkg(data))
