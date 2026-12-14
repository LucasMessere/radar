"""Polyomino pieces, grids and placements.

Coordinates are (row, col), 0-based. Rows are printed 1, 2, 3... and columns A, B, C...
A piece is written in ASCII: 'X' = plain cell, a symbol character (e.g. '^') = cell carrying
that symbol, '.' or ' ' = empty.
"""
from __future__ import annotations

from dataclasses import dataclass, field

# Default symbol characters used in piece drawings -> symbol names.
DEFAULT_SYMBOLS = {"^": "triangle", "o": "circle", "-": "dash", "+": "cross", "*": "star"}

# How each symbol is shown on cards and prints.
SYMBOL_GLYPHS = {"triangle": "▲", "circle": "●", "dash": "—", "cross": "✚", "star": "★"}
SYMBOL_FR = {"triangle": "le ▲", "circle": "le ●", "dash": "le —", "cross": "le ✚", "star": "l'★"}


def col_letter(c: int) -> str:
    return chr(ord("A") + c)


def cell_name(rc: tuple[int, int]) -> str:
    return f"{col_letter(rc[1])}{rc[0] + 1}"


def parse_cell_name(name: str) -> tuple[int, int]:
    name = name.strip().upper()
    return int(name[1:]) - 1, ord(name[0]) - ord("A")


@dataclass(frozen=True)
class Shape:
    """One orientation of a piece: cells + symbol positions, normalised to (0,0)."""
    cells: frozenset
    symbols: frozenset  # of (cell, symbol_name)

    @staticmethod
    def make(cells, symbols) -> "Shape":
        cells = list(cells)
        r0 = min(r for r, _ in cells)
        c0 = min(c for _, c in cells)
        norm = frozenset((r - r0, c - c0) for r, c in cells)
        syms = frozenset(((r - r0, c - c0), s) for (r, c), s in symbols)
        return Shape(norm, syms)

    def rotate(self) -> "Shape":  # 90 degrees clockwise: (r, c) -> (c, -r)
        return Shape.make([(c, -r) for r, c in self.cells],
                          [((c, -r), s) for (r, c), s in self.symbols])

    def flip(self) -> "Shape":  # mirror left-right
        return Shape.make([(r, -c) for r, c in self.cells],
                          [((r, -c), s) for (r, c), s in self.symbols])


@dataclass
class Piece:
    name: str
    shape: Shape
    label: str = ""

    @property
    def area(self) -> int:
        return len(self.shape.cells)

    def orientations(self, allow_flip: bool = False) -> list[Shape]:
        seen: list[Shape] = []
        bases = [self.shape] + ([self.shape.flip()] if allow_flip else [])
        for base in bases:
            s = base
            for _ in range(4):
                if s not in seen:
                    seen.append(s)
                s = s.rotate()
        return seen

    def signature(self, allow_flip: bool) -> frozenset:
        """Same signature = indistinguishable pieces (same shape and symbols)."""
        return frozenset(self.orientations(allow_flip))


def parse_piece(name: str, text: str, symbol_chars: dict | None = None, label: str = "") -> Piece:
    symbol_chars = symbol_chars or DEFAULT_SYMBOLS
    cells, symbols = [], []
    lines = [ln for ln in text.splitlines() if ln.strip()]
    for r, line in enumerate(lines):
        for c, ch in enumerate(line):
            if ch in (".", " "):
                continue
            cells.append((r, c))
            if ch in symbol_chars:
                symbols.append(((r, c), symbol_chars[ch]))
            elif ch not in ("X", "x", "#"):
                raise ValueError(f"piece {name}: unknown character {ch!r}")
    if not cells:
        raise ValueError(f"piece {name} is empty")
    return Piece(name, Shape.make(cells, symbols), label or name)


@dataclass
class Grid:
    """A grid shape: a set of cells inside a rows x cols box."""
    cells: frozenset
    rows: int = field(init=False)
    cols: int = field(init=False)

    def __post_init__(self):
        self.rows = max(r for r, _ in self.cells) + 1
        self.cols = max(c for _, c in self.cells) + 1

    @staticmethod
    def parse(text: str) -> "Grid":
        cells = []
        for r, line in enumerate(text.strip("\n").split("\n")):
            for c, ch in enumerate(line):
                if ch == "#":
                    cells.append((r, c))
        return Grid(frozenset(cells))

    @staticmethod
    def rectangle(rows: int, cols: int) -> "Grid":
        return Grid(frozenset((r, c) for r in range(rows) for c in range(cols)))

    def order(self) -> list[tuple[int, int]]:
        """Cells in reading order (left to right, top to bottom)."""
        return sorted(self.cells)

    def to_text(self) -> str:
        return "\n".join("".join("#" if (r, c) in self.cells else " " for c in range(self.cols))
                         for r in range(self.rows))

    def is_edge(self, rc) -> bool:
        r, c = rc
        return any((r + dr, c + dc) not in self.cells for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)))

    @property
    def area(self) -> int:
        return len(self.cells)


@dataclass(frozen=True)
class Placement:
    kind: int          # index of the piece kind (identical pieces share a kind)
    mask: int          # bit i set = i-th cell in reading order is covered
    cells: tuple       # (row, col) cells
    symbols: tuple     # ((row, col), symbol_name) pairs


def placements_for(grid: Grid, kind: int, shapes: list[Shape], index: dict) -> list[Placement]:
    out = []
    for shp in shapes:
        h = max(r for r, _ in shp.cells) + 1
        w = max(c for _, c in shp.cells) + 1
        for dr in range(grid.rows - h + 1):
            for dc in range(grid.cols - w + 1):
                cells = [(r + dr, c + dc) for r, c in shp.cells]
                if all(rc in grid.cells for rc in cells):
                    mask = 0
                    for rc in cells:
                        mask |= 1 << index[rc]
                    syms = tuple(sorted(((r + dr, c + dc), s) for (r, c), s in shp.symbols))
                    out.append(Placement(kind, mask, tuple(sorted(cells)), syms))
    return out
