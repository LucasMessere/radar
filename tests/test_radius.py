"""The radius in 5 squares: Python (generator/radius.py) and the website (site/js/radius.js)
must agree on every value, and the day-7 key / resume code must carry it without loss."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from generator.radius import radius_key, radius_text, round_radius

ROOT = Path(__file__).resolve().parent.parent
SAMPLES = [0.05, 0.9994, 0.9995, 1.3, 1.3044, 1.3045, 1.30449, 2.0, 7.3141, 9.9994, 9.9995, 9.9999, 10.0, 12.4,
           24.655, 43.144, 99.994, 99.995, 99.999, 117.66, 309.44, 309.45, 999.94, 999.95, 1234.5, 9999.4, 35000.4]


def test_four_squares():
    assert radius_text(1.3) == "1.300" and radius_key(1.3) == "1.3"
    assert radius_text(1.3044) == "1.304" and radius_text(1.3046) == "1.305"
    assert radius_text(24.655) == "24.66" and radius_key(24.65) == "24.65"
    assert radius_text(9.9995) == "10.00" and radius_text(99.995) == "100.0" and radius_text(999.95) == "01000"
    assert radius_text(309.44) == "309.4" and radius_key(309.44) == "309.4"
    for km in SAMPLES:
        assert len(radius_text(km)) == 5
        step = 0.0005 if km < 9.9995 else 0.005 if km < 99.995 else 0.05 if km < 999.95 else 0.5
        assert abs(round_radius(km) - km) <= step + 1e-9


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_website_agrees():
    js = (
        'import * as R from "./site/js/radius.js";'
        'import { encodeTrace, decodeTrace } from "./site/js/trace.js";'
        'import { encodeResume, decodeResume } from "./site/js/state.js";'
        f"const S = {json.dumps(SAMPLES)};"
        "const keys = S.map(R.radiusKey);"
        "const trace = []; for (let i = 0; i < S.length; i += 7) { const r = keys.slice(i, i + 7);"
        "  while (r.length < 7) r.push(keys[0]); trace.push(JSON.stringify(decodeTrace(encodeTrace(r), 7)) === JSON.stringify(r)); }"
        "const d = { radii: keys.slice(0, 7), found: [1,1,1,0,0,0,0].map(Boolean), boxes: [1], route: false };"
        "const back = decodeResume(encodeResume(d), 7);"
        "console.log(JSON.stringify({ text: S.map(R.radiusText), key: keys,"
        "  typed: ['1,35', '01.3', '0013', '0310', ' 24.6 ', 'x', '1,304', '309.4 km'].map(R.normRadius),"
        "  codes: keys.map((k) => R.radiusFromCode(R.radiusCode(k)) === k), trace,"
        "  resume: JSON.stringify(back.radii) === JSON.stringify(d.radii) }));"
    )
    out = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    res = json.loads(out)
    assert res["text"] == [radius_text(k) for k in SAMPLES]
    assert res["key"] == [radius_key(k) for k in SAMPLES]
    assert res["typed"] == ["1.35", "1.3", "13", "310", "24.6", None, "1.304", "309.4"]
    assert all(res["codes"]) and all(res["trace"]) and res["resume"]
