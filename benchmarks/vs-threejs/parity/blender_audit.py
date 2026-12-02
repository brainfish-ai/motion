"""Blender (manual + bpy enums: constraint_type_items, object_modifier_type_items,
fmodifier_type_items, beztriple_interpolation_mode_items, fetched to blender/*.html)
vs Motion SDK, focused on animation and rigging. Same evidence rules as audit.py.
Learn-only comparison: no Blender (GPL) code is copied."""
import csv, json, collections, os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
from audit import F, check, S, P, M, NA, ROOT
F.update(dict(svgspec="crates/motion-sdk-spec/src/svg.rs", wig="crates/motion-sdk-spec/src/wiggle.rs", expr="crates/motion-sdk-spec/src/expr.rs",
              mg="crates/motion-sdk-spec/src/shape.rs"))
R = []
def a(cat, items, st, eq, ev=""):
    for it in [x.strip() for x in items.split("|")]: R.append((cat, it, st, eq, ev))

C = "Armature & bones"
a(C, "Armature object / bone hierarchy", S, "nodes with parent as bones; mesh.skin {bones}; SVG `bones` by element id", "node::pub struct Skin")
a(C, "Bone roll / head-tail / envelope", P, "2D bones by pivot and `joints`; no roll or envelopes", "svgspec::joints")
a(C, "Weight painting / vertex groups", P, "automatic nearest-bone weights with `blend` (skin.weights); no painted weights", "node::weights")
a(C, "B-Bones (bendy bones)", P, "SVG bones with `joints` bend smoothly via a `bend` track (curl shared over joints)", "svgspec::(?i)bend")
a(C, "Pose mode / rest pose", S, "rest pose = node transforms; animation is the pose", "node::bind pose")
a(C, "Pose library / asset poses", P, "hand.pose(): 6 named hand poses (open, relaxed, fist, point, grip, pinch); no general pose library", "ts::export type HandPose")
a(C, "Bone collections / layers", M, "no bone grouping", "absent::(?i)bone_?collection")
a(C, "Custom bone shapes / widgets", NA, "editor-only display", "")
a(C, "IK/FK switching", P, "ik.mix (0..1, keyframable) blends IK over FK", "rig::mix")
a(C, "Rigify / auto-rig generator", P, "limb(), walk(), crowd(), boneChain() helpers; no generated full-body control rig", "ts::export function limb")
a(C, "glTF skinned import (skeleton + clips)", S, "geometry.model with skins and animation clips", "model::skins")
a(C, "Foot roll / reverse foot", M, "planted goals hold feet, but no heel/toe roll pivots", "absent::(?i)foot_?roll|\\bheel\\b")

C = "Bone constraints"
names = dict(COPY_LOCATION="Copy Location", COPY_ROTATION="Copy Rotation", COPY_SCALE="Copy Scale", COPY_TRANSFORMS="Copy Transforms",
  LIMIT_DISTANCE="Limit Distance", LIMIT_LOCATION="Limit Location", LIMIT_ROTATION="Limit Rotation", LIMIT_SCALE="Limit Scale",
  MAINTAIN_VOLUME="Maintain Volume", TRANSFORM="Transformation", TRANSFORM_CACHE="Transform Cache", CLAMP_TO="Clamp To",
  DAMPED_TRACK="Damped Track", IK="Inverse Kinematics", LOCKED_TRACK="Locked Track", SPLINE_IK="Spline IK", STRETCH_TO="Stretch To",
  TRACK_TO="Track To", ACTION="Action", ARMATURE="Armature", CHILD_OF="Child Of", FLOOR="Floor", FOLLOW_PATH="Follow Path",
  GEOMETRY_ATTRIBUTE="Geometry Attribute", PIVOT="Pivot", SHRINKWRAP="Shrinkwrap", CAMERA_SOLVER="Camera Solver",
  FOLLOW_TRACK="Follow Track", OBJECT_SOLVER="Object Solver")
cmap = {
 "IK": (S, "ik {chain, target, pole, bend, soft, iterations, mix}; analytic 2-bone + longer chains", "rig::pub struct Ik"),
 "CHILD_OF": (S, "constrain: attach {to, keep offset|snap, influence} (parent without re-parenting)", "rig::pub struct Attach"),
 "COPY_TRANSFORMS": (P, "attach keep=snap copies the whole transform; no per-channel mixing", "rig::Snap"),
 "COPY_LOCATION": (P, "attach (all channels together); no axis/offset/space options", "rig::pub struct Attach"),
 "COPY_ROTATION": (P, "attach (all channels together)", "rig::pub struct Attach"),
 "COPY_SCALE": (P, "attach (all channels together)", "rig::pub struct Attach"),
 "DAMPED_TRACK": (S, "constrain: aim {at, axis, offset, influence}", "rig::pub struct Aim"),
 "TRACK_TO": (P, "aim (2D, about Z); camera look_at/target for cameras; no up-axis option", "rig::pub enum AimAxis"),
 "LOCKED_TRACK": (P, "aim turns about Z only (an implicitly locked axis in 2D)", "rig::pub struct Aim"),
 "LIMIT_ROTATION": (P, "constrain: limit {rotation [min,max] about Z, influence}; 2D only", "rig::pub struct Limit"),
 "FLOOR": (S, "ground {y} for planted goals: keys never go below the floor", "rig::pub struct Ground"),
 "FOLLOW_PATH": (S, "node.follow {path, speed|duration, orient, offset, stops}", "path::pub struct Follow"),
 "STRETCH_TO": (P, "ik `soft` lets chains stretch slightly near full reach; no stretch-to target", "rig::soft"),
 "ACTION": (P, "state machines map inputs (scroll, hover) to clips; ScrubSource scrubs a clip 0..1; not bone-driven", "sm::(?i)scrub"),
 "ARMATURE": (S, "mesh.skin / SVG bones deform by bones", "node::pub struct Skin"),
 "TRANSFORM": (M, "no remap of one transform channel to another", "absent::(?i)transform_?remap|map_from"),
 "MAINTAIN_VOLUME": (M, "no volume preservation", "absent::(?i)maintain_?volume|squash_?stretch"),
 "LIMIT_DISTANCE": (M, "no distance limit", "absent::(?i)limit_?distance"),
 "LIMIT_LOCATION": (M, "no location limit", "absent::(?i)limit_?location"),
 "LIMIT_SCALE": (M, "no scale limit", "absent::(?i)limit_?scale"),
 "CLAMP_TO": (P, "follow clamps a node to a path (driven by time, not by position)", "path::pub struct Follow"),
 "SPLINE_IK": (M, "no spline IK (bone chains along a curve)", "absent::(?i)spline_?ik"),
 "PIVOT": (P, "data-pivot / SVG bone pivots set rotation centres; no dynamic pivot constraint", "svgspec::(?i)pivot"),
 "SHRINKWRAP": (P, "instances/scatter on_terrain snap to terrain; no general shrinkwrap", "inst::(?i)terrain"),
 "TRANSFORM_CACHE": (NA, "Alembic/USD cache playback", ""),
 "GEOMETRY_ATTRIBUTE": (M, "no geometry attributes", "absent::(?i)geometry_?attribute"),
 "CAMERA_SOLVER": (NA, "motion tracking (VFX)", ""), "FOLLOW_TRACK": (NA, "motion tracking (VFX)", ""), "OBJECT_SOLVER": (NA, "motion tracking (VFX)", ""),
}
for k, v in cmap.items(): a(C, f"{names[k]} ({k})", *v)
a(C, "Constraint influence / stack order", S, "influence per constraint; `constrain` list applies in order after IK", "rig::influence")

C = "Animation: keyframes & F-curves"
interp = {"CONSTANT": (S, "steps easing / hold wiggle", "easing::(?i)steps"), "LINEAR": (S, "easing linear", "easing::(?i)linear"),
 "BEZIER": (S, "cubic_bezier easing + curve smooth (Catmull-Rom between keys)", "easing::(?i)cubic_?bezier"),
 "SINE": (S, "ease_*_sine", "easing::(?i)sine"), "QUAD": (S, "ease_*_quad", "easing::(?i)quad"), "CUBIC": (S, "ease_*_cubic", "easing::(?i)cubic"),
 "QUART": (S, "ease_*_quart", "easing::(?i)quart"), "QUINT": (M, "no quint easing", "absent::(?i)ease_\\w*quint"), "EXPO": (S, "ease_*_expo", "easing::(?i)expo"),
 "CIRC": (M, "no circ easing", "absent::(?i)ease_in_circ|EaseInCirc"), "BACK": (S, "ease_*_back", "easing::(?i)back"),
 "BOUNCE": (P, "ease_out_bounce only", "easing::(?i)bounce"), "ELASTIC": (P, "ease_out_elastic only", "easing::(?i)elastic")}
for k, v in interp.items(): a(C, f"Interpolation {k.title()}", *v)
fm = {"GENERATOR": (M, "no polynomial generator", "absent::(?i)polynomial"), "FNGENERATOR": (P, "pulse/beats drive periodic motion; wiggle noise; no sin/cos generator", "tl::pulse"),
 "ENVELOPE": (M, "no envelope modifier", "absent::(?i)envelope"), "CYCLES": (S, "timeline loop / ping_pong", "tl::(?i)PingPong"),
 "NOISE": (S, "track wiggle {amount, frequency, seed}", "wig::(?i)seed"), "LIMITS": (M, "no value clamping modifier", "absent::(?i)fcurve_?limits"),
 "STEPPED": (S, "steps easing / wiggle hold", "easing::(?i)steps"), "SMOOTH": (P, "curve smooth / spring on tracks", "tl::spring")}
for k, v in fm.items(): a(C, f"F-curve modifier {k.title()}", *v)
a(C, "Keyframe tracks per property", S, "timeline.tracks {target, property, keyframes} (position, rotation, scale, opacity, color, fov, bend, morph, trim, ik_mix, ...)", "tl::pub struct Track")
a(C, "Graph editor handles (per-key tangents)", P, "per-key easing + cubic_bezier; no per-key free tangents", "tl::easing")
a(C, "Springs / dynamic follow-through", S, "track spring {stiffness, damping, mass}; lag() for delayed overshoot", "ts::export function lag")
a(C, "Beat-synced keys", S, "timeline.beats + in_beats / pulse (beyond Blender's built-ins)", "tl::in_beats")

C = "Actions, NLA & drivers"
a(C, "Action (reusable clip)", S, "clips (named timelines) and state-machine states; glTF clips", "sm::(?i)clip")
a(C, "NLA strips / layering / blending", P, "state-machine transitions crossfade between clips; no layered additive strips", "sm::(?i)transition")
a(C, "NLA time offset / scale / repeat", P, "model.animation {speed, offset, loop}; timeline loop", "node::pub struct ModelAnimation")
a(C, "Drivers (property linked to another)", P, "expressions (`=`-strings) evaluate at prefab expansion only; signals/scroll/state machines drive state; no per-frame property drivers", "expr::(?i)expression")
a(C, "Driver variables / Python expressions", M, "no runtime driver expressions (by design: deterministic JSON)", "absent::(?i)driver_?var|driver_expression")
a(C, "Markers / timeline events", P, "state-machine `after` triggers, beats; no named markers", "sm::(?i)after")
a(C, "Dope sheet / timeline editor", NA, "Motion has no editor UI; agents author JSON/TS", "")

C = "Shape keys & morphs"
a(C, "Shape keys on meshes (3D morph targets)", M, "glTF morph targets are ignored; no 3D blend shapes", "model::morph targets are")
a(C, "2D shape morphs", S, "svg.morph + morph track; shape.morph outlines (auto resampled)", "svgspec::morph")
a(C, "Relative vs absolute keys", P, "morph track blends sequentially through targets (0,1,2..)", "svgspec::morph")
a(C, "Corrective shape keys (driven)", M, "no driven correctives", "absent::(?i)corrective")

C = "Grease Pencil 2D"
a(C, "Strokes (pressure, thickness, caps)", S, "shape.line/bezier with stroke width, pressure, taper, round caps, wobble", "shape::pressure")
a(C, "Fills and holes", S, "shape fills with contours and evenodd", "shape::evenodd")
a(C, "Layers and draw order", P, "node.layer for 2D draw order; no layer opacity/blend stack", "node::layer")
a(C, "Brushes / textured strokes", P, "brush(), paper(), watercolor(), bristle() helpers", "ts::export function brush")
a(C, "Onion skinning / frame-by-frame drawing", P, "svg swap / morph between drawings; no onion-skin editor", "svgspec::(?i)swap|morph")
a(C, "Grease Pencil armature deform", S, "SVG bones deform drawings by id (bones, joints, IK)", "svgspec::pub struct SvgBone")
gpm = {"GREASE_PENCIL_BUILD": (S, "shape.trim track draws strokes on (build-on)", "shape::trim"), "GREASE_PENCIL_LENGTH": (S, "trim [start, end]", "shape::trim"),
 "GREASE_PENCIL_NOISE": (S, "wobble + stylise boil", "shape::wobble"), "GREASE_PENCIL_THICKNESS": (S, "stroke width / pressure", "shape::pressure"),
 "GREASE_PENCIL_SMOOTH": (S, "smooth polygons/lines", "shape::smooth"), "GREASE_PENCIL_TINT": (P, "color tracks on nodes", "tl::(?i)color"),
 "GREASE_PENCIL_COLOR": (P, "color tracks, grade", "tl::(?i)color"), "GREASE_PENCIL_OPACITY": (S, "opacity tracks", "tl::(?i)opacity"),
 "GREASE_PENCIL_ARRAY": (S, "repeat / instances array", "inst::(?i)Array"), "GREASE_PENCIL_MIRROR": (M, "no mirror modifier", "absent::(?i)mirror_?modifier|\"mirror\"\\s*:"),
 "GREASE_PENCIL_OFFSET": (P, "transform tracks per part", "tl::pub struct Track"), "GREASE_PENCIL_DASH": (M, "no dashed strokes", "absent::(?i)dash_?array|\"dash\"\\s*:"),
 "GREASE_PENCIL_OUTLINE": (S, "material.outline / stroke", "mat::pub struct Outline"), "GREASE_PENCIL_SIMPLIFY": (M, "no simplify", "absent::(?i)simplify"),
 "GREASE_PENCIL_SUBDIV": (P, "smooth subdivides via Catmull-Rom", "shape::smooth"), "GREASE_PENCIL_MULTIPLY": (M, "no stroke multiply", "absent::(?i)multiply_?strokes"),
 "GREASE_PENCIL_ENVELOPE": (M, "no envelope", "absent::(?i)envelope"), "GREASE_PENCIL_TIME": (P, "clip offsets / speed", "node::offset"),
 "GREASE_PENCIL_TEXTURE": (P, "image layers on shapes", "shape::grid"), "GREASE_PENCIL_HOOK": (P, "attach/IK goals move parts", "rig::pub struct Attach"),
 "GREASE_PENCIL_LATTICE": (P, "image mesh grid deform (shape.grid)", "shape::grid"), "GREASE_PENCIL_ARMATURE": (S, "SVG bones", "svgspec::pub struct SvgBone"),
 "GREASE_PENCIL_SHRINKWRAP": (M, "no shrinkwrap", "absent::(?i)shrinkwrap"), "GREASE_PENCIL_VERTEX_WEIGHT_PROXIMITY": (NA, "weight tooling", ""),
 "GREASE_PENCIL_VERTEX_WEIGHT_ANGLE": (NA, "weight tooling", ""), "LINEART": (P, "stylise ink edges (screen-space line art)", "sty::ink")}
for k, v in gpm.items(): a(C, f"GP modifier {k.replace('GREASE_PENCIL_', '').title()} ({k})", *v)

C = "Deform modifiers (real-time)"
dm = {"ARMATURE": (S, "skin / SVG bones", "node::pub struct Skin"), "LATTICE": (P, "2D image-mesh grid deform only", "shape::grid"),
 "CURVE": (P, "path instances / follow move along curves; no mesh bending along a curve", "inst::(?i)path"),
 "SIMPLE_DEFORM": (P, "bend tracks on SVG chains; no twist/taper/stretch modifier for meshes", "svgspec::(?i)bend"),
 "HOOK": (P, "attach constraints move whole nodes, not vertices", "rig::pub struct Attach"), "WAVE": (P, "water material waves", "mat::waves"),
 "DISPLACE": (P, "terrain height noise", "noise::octaves"), "CAST": (M, "", "absent::(?i)\\bcast_modifier"), "SMOOTH": (M, "", "absent::(?i)laplacian"),
 "CORRECTIVE_SMOOTH": (M, "", "absent::(?i)corrective"), "LAPLACIANSMOOTH": (M, "", "absent::(?i)laplacian"), "LAPLACIANDEFORM": (M, "", "absent::(?i)laplacian"),
 "MESH_DEFORM": (M, "", "absent::(?i)mesh_?deform"), "SURFACE_DEFORM": (M, "", "absent::(?i)surface_?deform"), "WARP": (M, "", "absent::(?i)warp_modifier"),
 "SHRINKWRAP": (P, "terrain scatter snapping", "inst::(?i)terrain"), "VOLUME_DISPLACE": (NA, "volumes", "")}
for k, v in dm.items(): a(C, f"{k.title().replace('_', ' ')} ({k})", *v)

C = "Generate modifiers"
gm = {"ARRAY": (S, "instances grid/array/ring + repeat", "inst::(?i)Grid"), "MIRROR": (M, "", "absent::(?i)mirror_?modifier"),
 "BEVEL": (P, "rounded_box radius, shape corner radius", "node::RoundedBox"), "BOOLEAN": (M, "", "absent::(?i)boolean_?op|csg"),
 "BUILD": (P, "appear/animate_in, trim build-on for 2D", "shape::trim"), "SUBSURF": (M, "", "absent::(?i)subdivision_?surface|subsurf"),
 "SCREW": (M, "", "absent::(?i)screw"), "SOLIDIFY": (P, "text depth extrusion only", "node::depth"), "WIREFRAME": (S, "material.wireframe", "mat::wireframe"),
 "SKIN": (M, "", "absent::(?i)skin_modifier"), "TRIANGULATE": (NA, "internal", ""), "WELD": (NA, "mesh cleanup", ""), "DECIMATE": (M, "", "absent::(?i)decimate"),
 "REMESH": (NA, "modelling", ""), "MULTIRES": (NA, "sculpting", ""), "EDGE_SPLIT": (P, "shading flat gives faceted normals", "mat::Flat"),
 "MASK": (P, "2D clip regions", "node::clip"), "NODES": (M, "no geometry nodes (procedural prefabs/expressions instead)", "absent::(?i)geometry_?nodes"),
 "MESH_TO_VOLUME": (NA, "volumes", ""), "VOLUME_TO_MESH": (NA, "volumes", "")}
for k, v in gm.items(): a(C, f"{k.title().replace('_', ' ')} ({k})", *v)
for k in "DATA_TRANSFER MESH_CACHE MESH_SEQUENCE_CACHE NORMAL_EDIT WEIGHTED_NORMAL UV_PROJECT UV_WARP VERTEX_WEIGHT_EDIT VERTEX_WEIGHT_MIX VERTEX_WEIGHT_PROXIMITY".split():
    a("Edit modifiers", f"{k.title().replace('_', ' ')} ({k})", NA, "mesh-data tooling (offline authoring)", "")

C = "Physics & dynamics"
a(C, "Rigid body", S, "node.body {type, mass, bounce, friction, shape}; deterministic solver", "phys::pub struct Body")
a(C, "Fracture / explode", S, "node.shatter", "node::shatter")
a(C, "Fluid (FLUID)", P, "node.flood (rising water with buoyancy); no fluid sim", "node::flood")
a(C, "Ocean (OCEAN)", P, "water material waves", "mat::pub struct Water")
a(C, "Particle system (PARTICLE_SYSTEM)", S, "particles {preset, emitter, count, gravity, drag, trail}", "node::pub struct Particles")
a(C, "Particle instance (PARTICLE_INSTANCE)", P, "scatter/instances; particles are sprites, not meshes", "inst::(?i)Scatter")
a(C, "Cloth (CLOTH)", M, "no cloth", "absent::(?i)\\bcloth\\b")
a(C, "Soft body (SOFT_BODY)", M, "no soft bodies", "absent::(?i)soft_?body")
a(C, "Jiggle / spring bones", P, "lag() follow-through and track springs (keyed, not simulated)", "ts::export function lag")
a(C, "Collision (COLLISION)", P, "rigid-body colliders only", "phys::pub enum BodyShape")
a(C, "Dynamic paint (DYNAMIC_PAINT)", M, "", "absent::(?i)dynamic_?paint")
a(C, "Force fields (wind, vortex)", P, "particle gravity/drag/direction; physics.gravity", "phys::gravity")
a(C, "Hair / curves simulation", M, "", "absent::(?i)hair_?(sim|strand|curve)")

C = "Materials & shading (light pass)"
a(C, "Principled BSDF", S, "PBR material: color, metalness, roughness, clearcoat, transmission, ior, iridescence, emissive", "mat::iridescence")
a(C, "Shader node editor (custom node graphs)", M, "no node graphs; presets + surface patterns", "absent::(?i)shader_?node|node_?graph")
a(C, "Procedural textures (noise, voronoi, wave)", P, "surface patterns (noise, gravel, rock, rust, stucco)", "mat::pub struct Surface")
a(C, "Image textures + mapping", S, "textures + map {repeat, offset, rotation}", "mat::pub struct TextureMap")
a(C, "Toon / NPR shading", S, "shading toon + bands, outline, stylise (ink, hatch, halftone, paper)", "sty::hatch")
a(C, "Emission / bloom", S, "emissive + post.bloom", "mat::emissive")
a(C, "Volumetrics", P, "fog with scatter, god rays", "light::scatter")
a(C, "Displacement / normal maps", M, "", "absent::(?i)normal_?map|displacement_?map")

C = "Cameras & lights (light pass)"
a(C, "Perspective / orthographic camera", S, "camera.projection", "cam::Orthographic")
a(C, "Depth of field", S, "post.dof", "light::pub struct Dof")
a(C, "Camera shots / switching (markers)", S, "shots with transitions", "shot::pub struct Shot")
a(C, "Camera moves (orbit, dolly, crane)", S, "camera.move presets", "cam::DollyZoom")
a(C, "Point / Sun / Spot lights", S, "lights point/directional/spot", "light::Spot \\{")
a(C, "Area light", M, "", "absent::(?i)rect_?area|area_light")
a(C, "World / sky / HDRI", P, "sky model + built-in env maps; no HDRI files", "light::pub struct Sky")
a(C, "Light linking", M, "", "absent::(?i)light_?link")

C = "Geometry & procedural (light pass)"
a(C, "Geometry Nodes", P, "prefabs + repeat + `=` expressions + scatter cover simple procedural layouts; no node graph", "prefab::pub struct Repeat")
a(C, "Curves / text objects", S, "paths, shapes, extruded text", "node::pub struct Text")
a(C, "Instancing on points", S, "instances scatter/on_terrain/path", "inst::pub enum Instances")
a(C, "Primitive meshes", S, "box, sphere, cylinder, cone, capsule, torus, torus_knot, icosahedron, plane, terrain", "node::Icosahedron")

C = "Offline-only (not applicable)"
for it in ["Cycles path tracing", "EEVEE render settings", "Sculpt mode", "UV editing / unwrapping", "Texture painting", "Retopology", "Compositor nodes (offline)", "Video sequencer", "Motion tracking", "Baking"]:
    a(C, it, NA, "offline DCC tooling; Motion renders real time and exports MP4/GIF/PNG", "")

out = [dict(category=c, blender_feature=i, status=s, motion_equivalent=e,
            evidence=(F[ev.split("::")[0]] if ev and not ev.startswith("absent") else ("search crates/ packages/: " + ev.split("::", 1)[1]) if ev else ""),
            check=check(ev)) for c, i, s, e, ev in R]
with open(os.path.join(ROOT, "results", "blender-parity.csv"), "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(out[0].keys())); w.writeheader(); w.writerows(out)
summ = collections.OrderedDict()
for o in out: summ.setdefault(o["category"], collections.Counter())[o["status"]] += 1
res = {}
for c, s in summ.items():
    app = s[S] + s[P] + s[M]
    res[c] = dict(total=sum(s.values()), supported=s[S], partial=s[P], missing=s[M], na=s[NA], coverage=round(100 * (s[S] + 0.5 * s[P]) / app, 1) if app else None)
tot = collections.Counter(o["status"] for o in out); app = tot[S] + tot[P] + tot[M]
json.dump(dict(categories=res, totals=dict(tot), coverage=round(100 * (tot[S] + 0.5 * tot[P]) / app, 1)), open(os.path.join(ROOT, "results", "blender-parity-summary.json"), "w"), indent=1)
print(len(out), dict(tot), round(100 * (tot[S] + 0.5 * tot[P]) / app, 1))
for c, v in res.items(): print(c, v)
for o in out:
    if not o["check"].startswith(("verified", "n/a")): print("!!", o["blender_feature"], o["status"], o["check"])
