// The 3D view of the pieces on the settings page: drag to turn, pinch or wheel to zoom.
import * as T from "../vendor/three/three.module.min.js";
import { OrbitControls } from "../vendor/three/OrbitControls.js";
import { COLORS } from "./puzzle/polyomino.js";
import { BASE } from "./pieces3d.js";

const INK = "#1b1f3a", CREAM = "#ece4cf", TABLE = "#cfc7b2";
let R, scene, camera, controls, group;

function setup(box) {
  R = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });   // throws when 3D is not available
  R.setPixelRatio(Math.min(devicePixelRatio, 2));
  R.shadowMap.enabled = true;
  R.domElement.setAttribute("role", "img");
  R.domElement.setAttribute("aria-label", "3D view of the pieces to print");
  box.replaceChildren(R.domElement);
  scene = new T.Scene(); scene.background = new T.Color(TABLE);
  scene.add(new T.HemisphereLight("#ffffff", "#999988", 1.6));
  const sun = new T.DirectionalLight("#ffffff", 2.4);
  sun.position.set(-90, 120, 160); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -170, right: 170, top: 170, bottom: -170, far: 500 });
  const table = new T.Mesh(new T.PlaneGeometry(3000, 3000), new T.MeshStandardMaterial({ color: TABLE }));
  table.receiveShadow = true;
  scene.add(sun, table);
  camera = new T.PerspectiveCamera(28, 1.5, 1, 3000); camera.up.set(0, 0, 1);
  controls = new OrbitControls(camera, R.domElement);
  controls.maxPolarAngle = 1.5; controls.minDistance = 40; controls.maxDistance = 900;
  controls.addEventListener("change", render);
  new ResizeObserver(() => { size(box); render(); }).observe(box);
  size(box);
}
function size(box) {
  if (!box.clientWidth) return;
  R.setSize(box.clientWidth, box.clientHeight); camera.aspect = box.clientWidth / box.clientHeight; camera.updateProjectionMatrix();
}
const render = () => R.render(scene, camera);

function mesh(tris, color) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(tris, 3)); g.computeVertexNormals();
  if (!color) {              // the body: the raised drawing in the second colour
    const cream = new T.Color(CREAM), ink = new T.Color(INK), c = new Float32Array(tris.length);
    for (let i = 0; i < tris.length; i += 9) {
      const up = Math.max(tris[i + 2], tris[i + 5], tris[i + 8]) > BASE + 0.01;
      for (let k = 0; k < 9; k += 3) (up ? ink : cream).toArray(c, i + k);
    }
    g.setAttribute("color", new T.BufferAttribute(c, 3));
  }
  const m = new T.Mesh(g, new T.MeshStandardMaterial(color ? { color, roughness: 0.7 } : { vertexColors: true, roughness: 0.8 }));
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** list: solids from pieceSolids(); apart: show the icons and sides above their slots. */
export function showPieces(box, list, { apart = false, keepCamera = false } = {}) {
  if (!R) setup(box);
  if (group) { scene.remove(group); group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); }
  group = new T.Group();
  const limit = list.length > 4 ? 200 : 150;
  let x = 0, y = 0, row = 0;
  for (const s of list) {
    const q = new T.Group();
    q.add(mesh(s.body, null));
    for (const p of s.parts) { const m = mesh(p.tris, p.color === "ink" ? INK : COLORS[p.color]); if (apart) m.position.z = 9; q.add(m); }
    const b = new T.Box3().setFromObject(q.children[0]), w = b.max.x - b.min.x;
    if (x && x + w > limit) { x = 0; y -= row + 8; row = 0; }
    q.position.set(x - b.min.x, y - b.max.y, 0);
    group.add(q); x += w + 8; row = Math.max(row, b.max.y - b.min.y);
  }
  const all = new T.Box3().setFromObject(group), c = all.getCenter(new T.Vector3()), s = all.getSize(new T.Vector3());
  group.position.set(-c.x, -c.y, 0);
  scene.add(group);
  if (!keepCamera) {
    const d = Math.max((s.x + 14) / camera.aspect, s.y + 14) * 2.1;
    camera.position.set(0, -d * 0.45, d * 0.9); controls.target.set(0, 0, 0); controls.update();
  }
  render();
}
