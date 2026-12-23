import json
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

from generator import build_site, plan

ROOT = Path(__file__).resolve().parent.parent
EX = ROOT / "examples"


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    cfg = yaml.safe_load(open(EX / "places.yaml", encoding="utf-8"))
    p = plan.compute(cfg, EX)
    target = tmp_path_factory.mktemp("site") / "game.json"
    data = build_site.build(p, target, seed=1, iterations=1000)
    return p, target, data


def test_python_roundtrip(built):
    p, _, data = built
    pws = build_site.passwords(p)
    for day, pw, d in zip(data["days"], pws, p["days"]):
        blk = build_site.decrypt_block(day, pw, 1000)
        assert blk["id"] == d["id"]
    last = build_site.decrypt_block(data["days"][-1], pws[-1], 1000)
    assert len(last["boxes"]) == 3 and "walk" not in last


def test_nothing_readable(built):
    p, target, _ = built
    text = target.read_text()
    for d in p["days"]:
        assert d["name"] not in text
        assert f"{d['lat']:.4f}" not in text and f"{d['radius_km']:.1f}" not in text.replace('"v": 1', "")
    for b in p["boxes"]:
        assert f"{b['lat']:.4f}" not in text


def test_blobs_contain_the_crossing(built):
    from generator import geo
    p, _, data = built
    pws = build_site.passwords(p)
    n = 0
    for day, pw in zip(data["days"][:-1], pws):
        blk = build_site.decrypt_block(day, pw, 1000)
        for x in blk["crossings"]:
            n += 1
    assert n == len(p["crossings"])


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_browser_code_decrypts(built, tmp_path):
    p, target, data = built
    radii = [build_site.norm_radius(d["radius_km"]) for d in p["days"]]
    ans = tmp_path / "r.json"
    ans.write_text(json.dumps(radii))
    out = subprocess.run(["node", str(ROOT / "tests" / "crypto_roundtrip.mjs"), str(target), str(ans)],
                         capture_output=True, text=True, check=True).stdout
    res = json.loads(out)
    assert all(d["ok"] and d["wrongRejected"] for d in res["days"])
    assert res["norm"] == ["12.4", "12.4", None, "2", "1.3", "1.35", "310", "309.6"]


def test_accepted_words_match_the_website(tmp_path):
    """Python and the website must turn the same words into the same fingerprints."""
    import hashlib
    from generator.build_site import norm_words, words_block
    assert norm_words("  Musée de l'Ours-Brun! ") == "musee de l ours brun"
    assert norm_words("l'Église") == "l eglise"
    blk = words_block("musée, ours,  , Ours-Brun")
    assert len(blk["words"]) == 3
    want = hashlib.sha256(f"{blk['words_salt']}|ours brun".encode()).hexdigest()[:32]
    assert want in blk["words"]
    js = (
        'import { wordHash, normWords } from "./site/js/words.js";'
        f'const h = await wordHash({json.dumps(blk["words_salt"])}, "OURS  brun!");'
        'console.log(JSON.stringify([h, normWords("l\'Église")]));'
    )
    root = Path(__file__).resolve().parent.parent
    r = subprocess.run(["node", "--input-type=module", "-e", js], cwd=root, capture_output=True, text=True, encoding="utf-8")
    h, n = json.loads(r.stdout)
    assert h in blk["words"] and n == "l eglise"
