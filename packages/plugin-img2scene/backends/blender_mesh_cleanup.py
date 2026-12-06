"""Headless cleanup for a generated GLB (Blender 4.x): cut away stray parts and patch the hole.

  blender -b -P backends/blender_mesh_cleanup.py -- in.glb out.glb cleanup.json

Image-to-3D models sometimes invent an extra limb or tail where their input views disagree.
cleanup.json lists boxes to cut, as fractions of the model's bounding box in glTF space
(x right, y up, z toward the viewer, after the optional "rotate_y" turn):
  {"rotate_y": 180, "cut": [{"name": "stray_tail", "min": [0.34, 0, 0.56], "max": [0.64, 0.22, 1]}],
   "min_part": 0.02, "smooth": 6}
Steps: weld UV-seam splits, delete vertices inside each box, drop loose parts smaller than
min_part of the faces, fill the holes left behind, triangulate, smooth the patch and a ring
around it, and texture the patch with the boundary's average colour so it blends in. The
output faces +Z if rotate_y was given, so rig it without rotate_y."""
import bpy, bmesh, json, sys, math
import numpy as np
from mathutils import Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
src, dst, cfg = argv[0], argv[1], json.load(open(argv[2]))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
for o in bpy.context.scene.objects: o.select_set(False)
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1: bpy.ops.object.join()
body = bpy.context.view_layer.objects.active
bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
ry = cfg.get("rotate_y", 0)
if ry: body.matrix_world = Matrix.Rotation(math.radians(ry), 4, "Z") @ body.matrix_world
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o in list(bpy.context.scene.objects):
    if o.type == "EMPTY": bpy.data.objects.remove(o)

me = body.data
bm = bmesh.new(); bm.from_mesh(me)
co = np.array([v.co[:] for v in bm.verts]); lo, hi = co.min(0), co.max(0); size = hi - lo
bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=float(size.max()) * 1e-5)
bm.verts.ensure_lookup_table()
def frac(v):  # Blender (x, -z_gltf, y_gltf) -> glTF-space bbox fractions
    p = (np.array(v.co[:]) - lo) / size
    return np.array([p[0], p[2], 1 - p[1]])
uv = bm.loops.layers.uv.active
cut = set()
for box in cfg.get("cut", []):
    a, b = np.array(box["min"]), np.array(box["max"])
    n = 0
    for v in bm.verts:
        f = frac(v)
        if (f >= a).all() and (f <= b).all(): cut.add(v); n += 1
    print(f"[cleanup] {box.get('name', 'box')}: {n} verts")
bmesh.ops.delete(bm, geom=list(cut), context="VERTS")
# Drop small loose islands (bits the cut left floating, or generator noise).
bm.faces.ensure_lookup_table()
seen, islands = set(), []
for f0 in bm.faces:
    if f0.index in seen: continue
    stack, isl = [f0], []
    seen.add(f0.index)
    while stack:
        f = stack.pop(); isl.append(f)
        for e in f.edges:
            for g in e.link_faces:
                if g.index not in seen: seen.add(g.index); stack.append(g)
    islands.append(isl)
total = len(bm.faces); drop = [f for isl in islands if len(isl) < cfg.get("min_part", 0.02) * total for f in isl]
if drop:
    bmesh.ops.delete(bm, geom=drop, context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
print(f"[cleanup] {len(islands)} parts, dropped {len(islands) - 1 if drop else 0} small ones ({len(drop)} faces)")
# Fill the holes, then triangulate the new faces.
boundary = [e for e in bm.edges if e.is_boundary]
ring = {v for e in boundary for v in e.verts}
old = set(bm.faces)
res = bmesh.ops.holes_fill(bm, edges=boundary, sides=0)
new = [f for f in bm.faces if f not in old]
if new:
    tri = bmesh.ops.triangulate(bm, faces=new)
    new = [f for f in bm.faces if f not in old]
print(f"[cleanup] filled {len(boundary)} boundary edges with {len(new)} faces")
# Texture the patch: average boundary colour, mapped to the closest-coloured texel.
img = next((n.image for m in me.materials if m and m.use_nodes for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image), None)
if new and img and uv:
    W, Hh = img.size; px = np.array(img.pixels[:]).reshape(Hh, W, 4)[:, :, :3]
    cols = []
    for v in ring:
        for l in v.link_loops:
            if l.face in old:
                u, w = l[uv].uv; cols.append(px[min(int(w * Hh), Hh - 1), min(int(u * W), W - 1)])
    target = np.median(np.array(cols), 0)
    used = np.zeros((Hh, W), bool)
    for f in old:
        for l in f.loops:
            u, w = l[uv].uv; used[min(int(w * Hh), Hh - 1), min(int(u * W), W - 1)] = True
    d = np.linalg.norm(px - target, axis=2); d[~used] = 9
    yy, xx = np.unravel_index(np.argmin(d), d.shape)
    for f in new:
        for l in f.loops: l[uv].uv = ((xx + 0.5) / W, (yy + 0.5) / Hh)
    print(f"[cleanup] patch colour {np.round(target, 3).tolist()}")
# Smooth the patch and a ring around it.
patch = {v for f in new for v in f.verts}
for _ in range(2): patch |= {w for v in list(patch) for e in v.link_edges for w in e.verts}
for _ in range(cfg.get("smooth", 6) if patch else 0):
    bmesh.ops.smooth_vert(bm, verts=list(patch), factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
for f in new: f.smooth = True
bm.normal_update()
nb = sum(1 for e in bm.edges if e.is_boundary)
bm.to_mesh(me); bm.free(); me.update()
print(f"[cleanup] {len(me.vertices)} verts, {len(me.polygons)} faces, {nb} open edges left")
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_yup=True, export_apply=False, export_image_format="AUTO")
print("[cleanup] wrote", dst)
