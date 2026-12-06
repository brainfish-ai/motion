"""Headless auto-rig for a generated biped character GLB (Blender 4.x).

  blender -b -P backends/blender_autorig.py -- in.glb out.glb rig.json

Try backends/autorig-biped.example.json first and move the joints to fit your mesh.
Play the clips in Motion with model.animation; put gestures in additive layers
({"clip": "wave", "additive": true}) so they stack on the idle instead of replacing it.

rig.json places joints in the model's glTF space (x right, y up, z toward the viewer),
as fractions of its bounding box (0..1 on each axis), so it works for any scale:
  {"bones": {"spine": [[hx,hy,hz],[tx,ty,tz]], "head": ..., "ear.L": ..., "upper_arm.L": ..., ...},
   "parents": {"head": "neck", ...},
   "clips": {"idle": {...}, "wave": {...}, "ear_twitch": {...}},
   "rotate_y": 180,   # optional: turn the mesh about up first so it faces +Z
   "limit": {"ear.L": {"min": [...], "max": [...]}}}  # optional: keep a bone's weights inside a box
Bones: any names; parents form the tree, "root" is added at the floor.
Weights: Blender's automatic (bone heat) weights; vertices heat leaves unweighted
(common on generated, non-manifold meshes) fall back to nearest-bone distance weights.
Clips: per-bone rotation keys {"bone": [[frame, [rx,ry,rz] degrees], ...]}, plus optional
"root_loc": [[frame, [x,y,z] in bbox-height units]]. Exported as glTF animations by name.
"""
import bpy, json, sys, math
import numpy as np
from mathutils import Vector, Euler, Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
src, dst, cfg_path = argv[0], argv[1], argv[2]
cfg = json.load(open(cfg_path))
fps = cfg.get("fps", 30)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = fps
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
assert meshes, "no mesh in GLB"
# Join into one mesh, apply transforms so vertex coords are world coords.
for o in bpy.context.scene.objects: o.select_set(False)
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1: bpy.ops.object.join()
body = bpy.context.view_layer.objects.active
bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
ry = cfg.get("rotate_y", 0)  # turn the model (degrees about up) so it faces glTF +Z first
if ry: body.matrix_world = Matrix.Rotation(math.radians(ry), 4, "Z") @ body.matrix_world
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o in list(bpy.context.scene.objects):
    if o.type == "EMPTY": bpy.data.objects.remove(o)
body.name = cfg.get("mesh_name", "body")

co = np.array([v.co[:] for v in body.data.vertices])  # Blender space: x right, y back(-fwd), z up
lo, hi = co.min(0), co.max(0)
size = hi - lo
H = size[2]
def P(f):  # glTF-space fractions -> Blender world point
    fx, fy, fz = f
    return Vector((lo[0] + fx * size[0], lo[1] + (1 - fz) * size[1], lo[2] + fy * size[2]))

arm_data = bpy.data.armatures.new("rig")
rig = bpy.data.objects.new("rig", arm_data)
bpy.context.scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode="EDIT")
eb = arm_data.edit_bones
root = eb.new("root"); c = P([0.5, 0, 0.5]); root.head = c; root.tail = c + Vector((0, 0, 0.08 * H))
for name, (h, t) in cfg["bones"].items():
    b = eb.new(name); b.head = P(h); b.tail = P(t)
for name, parent in cfg.get("parents", {}).items():
    eb[name].parent = eb[parent]
    eb[name].use_connect = False
for b in eb:
    if b.name != "root" and b.parent is None: b.parent = root
bpy.ops.object.mode_set(mode="OBJECT")

# Skin: automatic weights, then distance fallback for unweighted vertices.
for o in bpy.context.scene.objects: o.select_set(False)
body.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
try:
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
except RuntimeError as e:
    print("[autorig] auto weights failed:", e)
    bpy.ops.object.parent_set(type="ARMATURE_NAME")
deform = [b for b in arm_data.bones if b.name != "root"]
groups = {g.name: g for g in body.vertex_groups}
for b in deform:
    if b.name not in groups: groups[b.name] = body.vertex_groups.new(name=b.name)
segs = np.array([[(rig.matrix_world @ b.head_local)[:], (rig.matrix_world @ b.tail_local)[:]] for b in deform])
def seg_dist(p):
    a, b = segs[:, 0], segs[:, 1]; ab = b - a
    t = np.clip(((p - a) * ab).sum(1) / np.maximum((ab * ab).sum(1), 1e-12), 0, 1)
    return np.linalg.norm(a + ab * t[:, None] - p, axis=1)
unweighted = 0
for v in body.data.vertices:
    if sum(g.weight for g in v.groups) > 1e-4: continue
    unweighted += 1
    d = seg_dist(np.array(v.co[:])); idx = np.argsort(d)[:2]
    w = 1.0 / np.maximum(d[idx], 1e-4) ** 4; w /= w.sum()
    for i, wi in zip(idx, w): groups[deform[i].name].add([v.index], float(wi), "REPLACE")
print(f"[autorig] {len(body.data.vertices)} verts, {unweighted} got distance-fallback weights")

# Generated meshes split vertices along UV seams; give coincident vertices identical weights
# (averaged) so seams can't tear open when bones move.
gi = {g.index: g.name for g in body.vertex_groups}
keyed = {}
for v in body.data.vertices:
    keyed.setdefault(tuple(np.round(np.array(v.co[:]) / (H * 1e-4)).astype(np.int64)), []).append(v)
welded = 0
for vs in keyed.values():
    if len(vs) < 2: continue
    acc = {}
    for v in vs:
        for g in v.groups: acc[g.group] = acc.get(g.group, 0.0) + g.weight / len(vs)
    for v in vs:
        for g in list(v.groups): body.vertex_groups[gi[g.group]].remove([v.index])
        for k, w in acc.items(): body.vertex_groups[gi[k]].add([v.index], w, "REPLACE")
    welded += 1
print(f"[autorig] averaged weights over {welded} seam vertex sets")

# Optional "limit": {"bone": {"min": [fx,fy,fz], "max": [...]}} in the same bbox fractions.
# Weight a bone holds outside its box passes to its parent (children first), so an ear
# can't drag the skull and a tail can't drag a backpack sitting next to it.
lim = cfg.get("limit", {})
if lim:
    def depth(b): return 0 if b.parent is None else 1 + depth(b.parent)
    vg = {g.name: g for g in body.vertex_groups}
    def F(co): return np.array([(co[0] - lo[0]) / size[0], (co[2] - lo[2]) / size[2], 1 - (co[1] - lo[1]) / size[1]])
    fr = np.array([F(v.co) for v in body.data.vertices])
    for b in sorted([arm_data.bones[n] for n in lim], key=depth, reverse=True):
        a, z = np.array(lim[b.name]["min"]), np.array(lim[b.name]["max"])
        par = b.parent.name if b.parent and b.parent.name != "root" else None
        g = vg[b.name]; moved = 0
        for v in body.data.vertices:
            if ((fr[v.index] >= a) & (fr[v.index] <= z)).all(): continue
            w = next((x.weight for x in v.groups if x.group == g.index), 0.0)
            if w <= 0: continue
            g.remove([v.index]); moved += 1
            if par:
                pw = next((x.weight for x in v.groups if x.group == vg[par].index), 0.0)
                vg[par].add([v.index], pw + w, "REPLACE")
        print(f"[autorig] limit {b.name}: moved weight on {moved} verts to {par}")

# Clips.
rig.animation_data_create()
for clip, spec in cfg["clips"].items():
    act = bpy.data.actions.new(clip)
    rig.animation_data.action = act
    for pb in rig.pose.bones:
        pb.rotation_mode = "XYZ"; pb.rotation_euler = (0, 0, 0); pb.location = (0, 0, 0)
    for bone, keys in spec.get("rot", {}).items():
        pb = rig.pose.bones[bone]
        for frame, deg in keys:
            pb.rotation_euler = Euler([math.radians(d) for d in deg], "XYZ")
            pb.keyframe_insert("rotation_euler", frame=frame)
    for frame, loc in spec.get("root_loc", []):
        pb = rig.pose.bones["root"]
        # root bone points +Z (world up): bone-local y is world z.
        pb.location = Vector((loc[0] * H, loc[1] * H, -loc[2] * H))
        pb.keyframe_insert("location", frame=frame)
    for fc in act.fcurves:
        for kp in fc.keyframe_points: kp.interpolation = "BEZIER"
    track = rig.animation_data.nla_tracks.new(); track.name = clip
    track.strips.new(clip, int(act.frame_range[0]), act)
    rig.animation_data.action = None

bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=True,
    export_animation_mode="ACTIONS", export_skins=True, export_yup=True, export_apply=False,
    export_image_format="AUTO", export_force_sampling=True)
print("[autorig] wrote", dst)
