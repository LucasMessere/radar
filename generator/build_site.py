"""`build-site`: the encrypted game file read by the website.

Nothing secret is stored in clear. Each day has its own block, encrypted with AES-256-GCM.
The key is derived with PBKDF2-SHA256 (200 000 iterations, random salt per day) from:
  - days 1-6: that day's radius as written in the grid, normalised ("12.4", "117.7");
  - day 7: all 7 radii joined with "|" ("24.6|71.3|...|2.0").
A wrong radius makes decryption fail (the site shows "SIGNAL BROUILLE").
Clear fields (not secret): dates, salts, nonces, iteration count, display settings.
"""
from __future__ import annotations

import base64
import datetime as dt
import json
import math
import os
import random
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from . import geo
from .radius import radius_key

ITERATIONS = 200_000


def norm_radius(km: float) -> str:
    """The lock's text for a radius (see radius.py): 1.35, 24.6, 310."""
    return radius_key(km)


def derive_key(password: str, salt: bytes, iterations: int = ITERATIONS) -> bytes:
    import hashlib
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations, 32)


def b64(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def encrypt_block(obj, password: str, iterations: int = ITERATIONS) -> dict:
    salt, iv = os.urandom(16), os.urandom(12)
    key = derive_key(password, salt, iterations)
    ct = AESGCM(key).encrypt(iv, json.dumps(obj, separators=(",", ":")).encode("utf-8"), None)
    return {"salt": b64(salt), "iv": b64(iv), "ct": b64(ct)}


def decrypt_block(block: dict, password: str, iterations: int = ITERATIONS):
    key = derive_key(password, base64.b64decode(block["salt"]), iterations)
    pt = AESGCM(key).decrypt(base64.b64decode(block["iv"]), base64.b64decode(block["ct"]), None)
    return json.loads(pt)


def norm_words(s: str) -> str:
    """Same as the website (js/words.js): no accents, lower case, only letters and digits."""
    import re
    import unicodedata
    s = unicodedata.normalize("NFD", str(s))
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower()
    s = re.sub(r"['’`]", " ", s)
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def words_block(text) -> dict:
    """Accepted words "station, gare" -> salted SHA-256 fingerprints (the words are never published)."""
    import hashlib
    words = sorted({norm_words(w) for w in str(text or "").split(",")} - {""})
    if not words:
        return {}
    salt = b64(os.urandom(12))
    return {"words_salt": salt,
            "words": [hashlib.sha256(f"{salt}|{w}".encode()).hexdigest()[:32] for w in words]}


def blob_for(point, blur_m: float, rng: random.Random) -> dict:
    """A blurred patch of radius blur_m that contains `point`, centre randomly offset."""
    off = blur_m * 0.75 * math.sqrt(rng.random())
    c = geo.dest(point, rng.uniform(0, 360), off)
    return {"lat": round(c[0], 6), "lon": round(c[1], 6), "r_m": blur_m}


def passwords(plan: dict) -> list[str]:
    radii = [norm_radius(d["radius_km"]) for d in plan["days"]]
    return radii[:-1] + ["|".join(radii)]


def game_data(plan: dict, rng: random.Random) -> tuple[dict, list]:
    """Clear content of each day's block (before encryption)."""
    s = plan["settings"]
    blur = float(s.get("blur_m", 300))
    days = plan["days"]
    order = [d["id"] for d in days]
    blocks = []
    xid = 0
    crossing_ids_for_box = {}
    for k, d in enumerate(days[:-1]):
        crossings = []
        for c in plan["crossings"]:
            a, b = c["days"]
            if max(order.index(a), order.index(b)) != k:
                continue  # revealed on the later of its two days
            xid += 1
            if c["box"]:
                crossing_ids_for_box[c["box"]] = xid
            crossings.append({"id": xid, "days": c["days"], "blob": blob_for((c["lat"], c["lon"]), blur, rng)})
        blocks.append({
            "id": d["id"], "name": d["name"], "lat": d["lat"], "lon": d["lon"],
            "match_km": d["match_km"], "radius_m": round(d["radius_m"], 4),
            "radius_km": d["radius_km"], "crossings": crossings, **words_block(d.get("words")),
        })
    h = days[-1]
    blocks.append({
        "id": h["id"], "name": h["name"], "lat": h["lat"], "lon": h["lon"],
        "match_km": h["match_km"], "radius_m": h["radius_m"], "radius_km": h["radius_km"],
        "crossings": [],
        "final": True,
        **words_block(h.get("words")),
        "boxes": [{"id": b["id"], "order": b["order"], "lat": round(b["lat"], 7),
                   "lon": round(b["lon"], 7), "hint": b.get("hint", ""),
                   "crossing": crossing_ids_for_box.get(b["id"])} for b in plan["boxes"]],
        "walk": [[round(p[0], 6), round(p[1], 6)] for p in (plan.get("walk") or [])],
        "final_message": s.get("final_message", "Bravo !"),
    })
    return blocks, passwords(plan)


def build(plan: dict, target: Path, date_lock=True, test=False, seed=None, iterations=ITERATIONS):
    rng = random.Random(seed)
    s = plan["settings"]
    blocks, pws = game_data(plan, rng)
    start = dt.date.fromisoformat(str(s.get("start_date", "2027-01-07")))
    out_days = []
    for k, (blk, pw) in enumerate(zip(blocks, pws)):
        enc = encrypt_block(blk, pw, iterations)
        out_days.append({"n": len(blocks) - 1 - k, "date": (start + dt.timedelta(days=k)).isoformat(), **enc})
    data = {
        "v": 1,
        "kdf": {"name": "PBKDF2", "hash": "SHA-256", "iterations": iterations},
        "date_lock": date_lock,
        "zoom_cap": s.get("zoom_cap", 13),
        "digits": plan["digits"],
        "test": test,
        "days": out_days,
        "unlock_hour": s.get("unlock_hour", 12),  # each envelope opens at this hour, local time
    }
    if test:
        # Fake example data only: show the answers so the owner can click through quickly.
        data["test_answers"] = [{"radius": norm_radius(d["radius_km"]), "place": d["name"]}
                                for d in plan["days"]]
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(data, indent=1), encoding="utf-8")
    return data
