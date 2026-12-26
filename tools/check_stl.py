"""Second opinion on the STL files of the settings page: python tools/check_stl.py <radar-pieces-stl.zip>
Each file must be closed (watertight), lie flat on z = 0, hold no loose crumb, and be 4.2 mm (pieces with an icon), 3.6 (without) or 3.8 (coloured edges) high."""
import io, sys, zipfile
import trimesh
ok = True
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None
    for n in z.namelist():
        m = trimesh.load(io.BytesIO(z.read(n)), file_type="stl")
        good = m.is_watertight and m.is_winding_consistent and m.volume > 0 and abs(m.bounds[0][2]) < 1e-3 and min(abs(m.extents[2] - h) for h in ((4.2, 3.6) if "piece" in n else (3.8,))) < 1e-3
        good &= all(p.volume > 25 for p in m.split())          # a crumb = a part that fell off
        ok &= good
        print(f"{'ok ' if good else 'BAD'} {n:20} {m.extents[0]:4.0f} x {m.extents[1]:3.0f} x {m.extents[2]:.1f} mm, {m.body_count} parts, {m.volume / 1000 * 1.24:.0f} g")
sys.exit(0 if ok else 1)
