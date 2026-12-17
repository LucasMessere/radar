import random

import pytest

from generator import constraints as C
from generator.gridgen import assign_chars, format_message, generate_day, make_shape
from generator.polyomino import Grid, parse_piece
from generator.solver import Problem, message_pattern

PENTOMINOES = {
    'F': ".XX\nXX.\n.X.", 'I': "XXXXX", 'L': "XXXX\nX...", 'N': "XX..\n.XXX", 'P': "XX\nXX\nX.",
    'T': "XXX\n.X.\n.X.", 'U': "X.X\nXXX", 'V': "X..\nX..\nXXX", 'W': "X..\nXX.\n.XX",
    'X': ".X.\nXXX\n.X.", 'Y': ".X..\nXXXX", 'Z': "XX.\n.X.\n.XX"}


def test_known_pentomino_count():
    # 12 pentominoes in a 3x20 box: 2 solutions up to symmetry = 8 counted here (known result)
    pieces = [parse_piece(k, v) for k, v in PENTOMINOES.items()]
    assert Problem(Grid.rectangle(20, 3), pieces, 0, allow_flip=True).solve(cap=100).count == 8


def test_orientations_no_flip():
    L = parse_piece("L", "XXX\nX..")
    assert len(L.orientations(False)) == 4
    assert len(L.orientations(True)) == 8
    sq = parse_piece("O", "XX\nXX")
    assert len(sq.orientations(False)) == 1
    sq_sym = parse_piece("O", "X^\nXX")  # symbol breaks the symmetry
    assert len(sq_sym.orientations(False)) == 4


def test_identical_pieces_counted_once():
    a, b = parse_piece("A", "XX"), parse_piece("B", "XX")
    # 2x2 box, two dominoes: 2 tilings (horizontal or vertical), not 4
    assert Problem(Grid.rectangle(2, 2), [a, b], 0).solve(cap=100).count == 2


def test_holes_and_pattern():
    a = parse_piece("A", "XX")
    g = Grid.rectangle(1, 4)
    # one domino + 2 visible cells in a 1x4 strip: 3 positions
    assert Problem(g, [a], 2).solve(cap=100).count == 3
    chars = {(0, 0): "J", (0, 1): "-", (0, 2): "J", (0, 3): "-"}
    pat = [{"J"}, {"-"}]
    r = Problem(g, [a], 2, chars=chars, pattern=pat).solve(cap=100)
    # visible must read "J-": domino at C-D (visible A,B) or A-B (visible C,D); not B-C (J,- ok too!)
    vis = sorted(tuple(s.holes) for s in r.solutions)
    assert vis == [((0, 0), (0, 1)), ((0, 0), (0, 3)), ((0, 2), (0, 3))]


def test_constraints_filter():
    t = parse_piece("T", "X^")
    g = Grid.rectangle(1, 3)
    cs = [{"type": "col_has", "symbol": "triangle", "col": "C"}]
    r = Problem(g, [t], 1, constraints=cs).solve(cap=100)
    assert r.count == 1 and r.solutions[0].holes == [(0, 0)]
    cs = [{"type": "cell_visible", "cell": "B1"}]
    assert Problem(g, [t], 1, constraints=cs).solve(cap=100).count == 0


def test_message_format():
    # always 10 squares: J, -, n, pin (@), the distance in 5 squares, km (k)
    assert format_message(4, 12.4) == "J-4@12.40k"
    assert format_message(4, 7.3141) == "J-4@7.314k"
    assert format_message(0, 1.3) == "J-0@1.300k"
    assert format_message(2, 117.66) == "J-2@117.7k"
    assert format_message(6, 309.44) == "J-6@309.4k"
    with pytest.raises(ValueError):
        format_message(1, 123456.0)
    pat = message_pattern("J-4@12.40k")
    assert pat[2] == {"4"} and pat[3] == {"@"} and "7" in pat[4] and pat[6] == {"."} and pat[9] == {"k"}


def test_shapes_have_exact_area():
    rng = random.Random(3)
    for area in (19, 26, 33, 42):
        for style in ("rectangle", "holes", "irregular"):
            g = make_shape(area, style, rng)
            if g is not None:
                assert g.area == area


def test_generated_day_is_unique_and_reads_message():
    rng = random.Random(7)
    pieces = [parse_piece("P1", "^X\nX.\nX."), parse_piece("P2", "XoX\n.X."),
              parse_piece("P3", ".X-\nXX.")]
    msg = format_message(6, 12.4)
    d = generate_day("j6", pieces, msg, 6, [], rng, log=lambda *_: None)
    # re-check uniqueness independently with the day's rules
    pr = Problem(d.grid, pieces, len(msg), False, d.all_constraints, d.chars, message_pattern(msg))
    r = pr.solve(cap=10)
    assert r.count == 1
    assert "".join(d.chars[h] for h in r.solutions[0].holes) == msg
    # decoys: at least 3 J, 3 -, 2 . in the grid
    allc = list(d.chars.values())
    assert allc.count("J") >= 3 and allc.count("-") >= 3 and allc.count(".") >= 2
    # without the day's rule there were several solutions
    assert d.solutions_before >= 2


def test_rule_texts():
    for c in [{"type": "col_has", "symbol": "triangle", "col": "B"},
              {"type": "adjacent", "symbol": "triangle", "symbol2": "circle"},
              {"type": "piece_not_edge", "piece": "P1"}]:
        assert C.text_fr(c)


def test_custom_message_format():
    from generator.gridgen import format_message_pattern
    msg, pat = format_message_pattern(3, 8.25, 2, "{r}J{n}")
    assert msg == "8.250J3"
    assert pat[0] == set("0123456789") and pat[1] == {"."} and pat[5] == {"J"} and pat[6] == {"3"}
    with pytest.raises(ValueError):
        format_message_pattern(3, 8.2, 2, "J-{n}")          # no radius
    with pytest.raises(ValueError):
        format_message_pattern(3, 8.2, 2, "J-{n} {r}")      # space = no square


def _three_pieces():
    return [parse_piece("P1", "^X\nX.\nX."), parse_piece("P2", "XoX\n.X."), parse_piece("P3", ".X-\nXX.")]


def test_imposed_rule_not_enough_then_auto():
    from generator.gridgen import RuleError
    pieces, msg = _three_pieces(), format_message(6, 12.4)
    weak = {"type": "piece_touches_edge", "piece": "P1"}
    with pytest.raises(RuleError, match="not enough"):
        generate_day("j6", pieces, msg, 6, [], random.Random(7), imposed=weak, log=lambda *_: None)
    d = generate_day("j6", pieces, msg, 6, [], random.Random(7), imposed=weak, auto=True, log=lambda *_: None)
    assert d.constraint == weak and len(d.extra_rules) == 1
    pr = Problem(d.grid, pieces, len(msg), False, d.all_constraints, d.chars, message_pattern(msg))
    assert pr.solve(cap=10).count == 1


def test_zero_solutions_names_the_blocking_rule():
    from generator.gridgen import RuleError
    pieces, msg = _three_pieces(), format_message(5, 12.4)
    earlier = [{"type": "col_has", "symbol": "triangle", "col": "A"}]
    bad = {"type": "col_not", "symbol": "triangle", "col": "A"}
    with pytest.raises(RuleError, match="clashes with the earlier rule"):
        generate_day("j5", pieces, msg, 5, earlier, random.Random(7), imposed=bad, log=lambda *_: None)
