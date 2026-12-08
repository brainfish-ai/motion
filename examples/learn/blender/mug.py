"""Model a mug and saucer in Blender and export them as one glTF file.

Run it with Blender, or with the `bpy` Python module (pip install bpy):

    blender --background --python mug.py -- mug.glb
    python mug.py mug.glb

Every part is its own object (Mug, Handle, Coffee, Saucer), so a Motion SDK
scene can give each one a material by name.
"""
import math
import sys

import bpy  # import bpy before bmesh when running as a Python module
import bmesh


def lathe(name, profile, steps=96):
    """Spin a (radius, height) profile around Z into a smooth solid of revolution."""
    bm = bmesh.new()
    verts = [bm.verts.new((r, 0.0, z)) for r, z in profile]
    edges = [bm.edges.new((a, b)) for a, b in zip(verts, verts[1:])]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=2 * math.pi, steps=steps)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)  # point every face outward
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


bpy.ops.wm.read_factory_settings(use_empty=True)

# Outer wall up to a rounded lip, then the inner wall back down to a thick base.
lathe("Mug", [(0.0, 0.0), (0.40, 0.0), (0.44, 0.04), (0.45, 0.12), (0.46, 0.96), (0.445, 1.0),
              (0.42, 1.0), (0.405, 0.97), (0.40, 0.14), (0.36, 0.1), (0.0, 0.1)])
# A shallow dish with a raised ring where the mug sits.
lathe("Saucer", [(0.0, -0.06), (0.55, -0.06), (0.78, -0.01), (0.86, 0.04), (0.84, 0.05),
                 (0.74, 0.0), (0.5, -0.02), (0.47, 0.0), (0.0, 0.0)])
lathe("Coffee", [(0.0, 0.8), (0.402, 0.8)], steps=64)
for name in ("Mug", "Coffee"):
    bpy.data.objects[name].location.z = 0.01  # sit on the saucer, not in it

# The handle: a torus stood upright on the mug's side, squashed into a D.
bpy.ops.mesh.primitive_torus_add(major_radius=0.25, minor_radius=0.055, major_segments=64, minor_segments=24,
                                 location=(0.5, 0.0, 0.54), rotation=(math.pi / 2, 0.0, 0.0))
handle = bpy.context.active_object
handle.name = handle.data.name = "Handle"
handle.scale = (0.85, 1.0, 1.15)
bpy.ops.object.shade_smooth()

out = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else (sys.argv[1] if len(sys.argv) > 1 else "mug.glb")
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_apply=True, export_yup=True, export_materials="NONE")
print(f"wrote {out}: {[o.name for o in bpy.data.objects]}")
