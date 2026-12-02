"""Three.js docs class list (three-classes.json, parsed from threejs.org/docs r187 index)
vs Motion SDK. Every Supported/Partial row cites file::regex evidence that is
checked against the repo; every Missing row cites a search that must come back
empty across crates/ and packages/. Writes parity.csv and parity-summary.json."""
import csv, json, re, subprocess, collections, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
REPO = os.path.abspath(os.path.join(ROOT, "..", ".."))
S, P, M, NA = "Supported", "Partial", "Missing", "Not applicable"
F = dict(node="crates/motion-sdk-spec/src/node.rs", light="crates/motion-sdk-spec/src/light.rs", mat="crates/motion-sdk-spec/src/material.rs",
  cam="crates/motion-sdk-spec/src/camera.rs", tl="crates/motion-sdk-spec/src/timeline.rs", rig="crates/motion-sdk-spec/src/rig.rs",
  svg="crates/motion-sdk-spec/src/svg.rs", shape="crates/motion-sdk-spec/src/shape.rs", path="crates/motion-sdk-spec/src/path.rs",
  phys="crates/motion-sdk-spec/src/physics.rs", audio="crates/motion-sdk-spec/src/audio.rs", export="crates/motion-sdk-spec/src/export.rs",
  model="crates/motion-sdk-render/src/model.rs", ts="packages/scene/src/index.ts", core="packages/core/src/index.ts",
  sm="crates/motion-sdk-spec/src/state_machine.rs", inst="crates/motion-sdk-spec/src/instancing.rs", sty="crates/motion-sdk-spec/src/stylise.rs",
  geo="crates/motion-sdk-render/src/geometry.rs", mp="crates/motion-sdk-render/src/mesh_pass.rs", noise="crates/motion-sdk-spec/src/noise.rs",
  easing="crates/motion-sdk-spec/src/easing.rs", scene="crates/motion-sdk-spec/src/scene.rs", input="crates/motion-sdk-wasm/src/input.rs",
  core_rig="crates/motion-sdk-core/src/rig.rs", eval="crates/motion-sdk-core/src/eval.rs", prefab="crates/motion-sdk-spec/src/prefab.rs",
  text="crates/motion-sdk-render/src/text.rs", tex="crates/motion-sdk-render/src/texture.rs", cli="crates/motion-sdk-cli/src/main.rs",
  verify="crates/motion-sdk-verify/src/checks.rs", shot="crates/motion-sdk-spec/src/shot.rs", web="crates/motion-sdk-wasm/src/web.rs",
  renderer="crates/motion-sdk-render/src/renderer.rs", physcore="crates/motion-sdk-core/src/physics.rs", camcore="crates/motion-sdk-core/src/camera.rs",
  spr="crates/motion-sdk-render/src/sprites.rs", bloom="crates/motion-sdk-render/src/bloom.rs", dof="crates/motion-sdk-render/src/dof.rs",
  exp="crates/motion-sdk-export/src/lib.rs", patch="crates/motion-sdk-spec/src/patch.rs", validate="crates/motion-sdk-spec/src/validate.rs", td="crates/motion-sdk-spec/src/text_dynamic.rs")

# cls -> (status, motion equivalent, evidence). Evidence: "key::regex" (must match), "absent::regex" (must not match anywhere).
X = {}
def m(names, status, eq, ev):
    for n in names.split(): X[n] = (status, eq, ev)

# ---- Core / Animation
m("AnimationClip", S, "timeline.tracks + clips (named clips per state)", "tl::pub struct Track")
m("AnimationMixer", P, "timeline evaluation + state-machine clips; model.animation plays one glTF clip (no weighted blending of many actions)", "node::pub struct ModelAnimation")
m("AnimationAction", P, "state_machines states play clips; model.animation {clip,speed,offset,loop}; no crossfade weights per action", "sm::pub struct StateMachine")
m("KeyframeTrack NumberKeyframeTrack VectorKeyframeTrack ColorKeyframeTrack", S, "timeline track {target, property, keyframes} (position/rotation/scale/opacity/color/...)", "tl::pub struct Keyframe")
m("QuaternionKeyframeTrack", P, "rotation tracks are Euler degrees with easing (no quaternion slerp tracks)", "tl::pub struct Track")
m("BooleanKeyframeTrack StringKeyframeTrack", P, "visible / show_when and dynamic text content; not generic bool/string tracks", "node::show_when")
m("PropertyBinding PropertyMixer", P, "track target paths like `soldier#arm-l` bind to SVG parts and bones", "tl::target")
m("AnimationObjectGroup", P, "prefabs/repeat share one definition; tracks target one node each", "prefab::pub struct Repeat")
m("AnimationUtils", NA, "utility functions", "")
# ---- Audio
m("Audio AudioLoader", P, "scene `audio` WAV clips, synced to playback and muxed into MP4 exports", "audio::\\.wav")
m("AudioContext", P, "player uses Web Audio internally (AudioSync)", "core::AudioSync")
m("AudioListener PositionalAudio", M, "no 3D positional audio", "absent::(?i)positional_audio|PannerNode")
m("AudioAnalyser", P, "beat grid (`timeline.beats`, `pulse`) drives motion from music; no FFT analyser", "tl::beats")
# ---- Cameras
m("Camera PerspectiveCamera", S, "camera {position,target,fov,near,far}, keyframable, move presets, shots", "cam::pub struct Camera")
m("OrthographicCamera", S, "camera.projection = orthographic + ortho_height", "cam::Orthographic")
m("ArrayCamera StereoCamera", M, "no multi-view / stereo cameras", "absent::(?i)stereo_?camera|array_?camera")
m("CubeCamera", M, "no dynamic cube-map capture (built-in env maps only)", "absent::(?i)cube_?camera")
# ---- Core / Core
m("Object3D Group", S, "nodes with transform and parent; a node without mesh is a group", "node::pub struct Node")
m("Scene", S, "the scene document (typed JSON spec)", "scene::pub struct Scene")
m("BufferGeometry", P, "procedural geometry, glTF meshes, hand-made 2D meshes (shape.vertices/triangles); no raw 3D vertex buffers", "shape::triangles")
m("BufferAttribute Float16BufferAttribute Float32BufferAttribute Int16BufferAttribute Int32BufferAttribute Int8BufferAttribute Uint16BufferAttribute Uint32BufferAttribute Uint8BufferAttribute Uint8ClampedBufferAttribute InterleavedBuffer InterleavedBufferAttribute GLBufferAttribute InstancedBufferAttribute InstancedInterleavedBuffer InstancedBufferGeometry", NA, "low-level buffer classes; Motion exposes no vertex-buffer API by design", "")
m("Raycaster", P, "pointer hover/click picking feeds state machines (hover_enter, click); no general ray-query API", "sm::hover_enter")
m("Clock Timer", S, "player.time / seek / play / pause; deterministic scene time", "core::seek\\(t")
m("EventDispatcher", P, "onFrame/onError callbacks, state-machine events (player.event)", "core::event\\(name")
m("Layers", M, "no render layers / camera masks", "absent::(?i)render_?layers|layer_mask")
m("RenderTarget RenderTarget3D", NA, "renderer-internal targets; no user render-to-texture API", "")
m("Uniform UniformsGroup", NA, "shader uniforms; no user shaders", "")
# ---- Extras / Curves
m("Curve CurvePath Path", S, "`paths` (polyline with corner_radius, bezier) + follow; Shape bezier chains", "path::pub enum Path")
m("CatmullRomCurve3 SplineCurve", P, "`smooth` polygons/lines and `curve: smooth` tracks use Catmull-Rom; not a general curve object", "shape::smooth")
m("CubicBezierCurve CubicBezierCurve3 QuadraticBezierCurve QuadraticBezierCurve3 LineCurve LineCurve3", S, "shape.bezier / paths bezier / shape.line", "shape::bezier")
m("ArcCurve EllipseCurve", P, "shape.circle / shape.ellipse (+ trim for arcs)", "shape::ellipse")
m("Shape ShapePath ShapeUtils Earcut", S, "geometry.shape (rect/circle/polygon/bezier, contours, evenodd holes) triangulated in shape2d", "shape::evenodd")
m("Controls", M, "no interactive camera controls", "absent::(?i)orbit_?controls|pointer_?lock")
m("PMREMGenerator", P, "built-in prefiltered environment maps (studio/sunset/city/night); no user HDRI", "light::pub enum EnvironmentMap")
m("DataUtils ImageUtils TextureUtils Interpolations", NA, "utility functions", "")
# ---- Geometries
m("BoxGeometry", S, "geometry.box / rounded_box", "node::Box \\{")
m("CapsuleGeometry", S, "geometry.capsule", "node::Capsule \\{")
m("CircleGeometry", S, "shape.circle", "shape::circle")
m("ConeGeometry", S, "geometry.cone", "node::Cone \\{")
m("CylinderGeometry", S, "geometry.cylinder", "node::Cylinder \\{")
m("IcosahedronGeometry", S, "geometry.icosahedron", "node::Icosahedron")
m("PlaneGeometry", S, "geometry.plane (XY, normal +Z)", "node::Plane \\{")
m("SphereGeometry", S, "geometry.sphere {radius, segments}", "node::Sphere \\{")
m("TorusGeometry", S, "geometry.torus", "node::Torus \\{")
m("TorusKnotGeometry", S, "geometry.torus_knot", "node::TorusKnot")
m("ShapeGeometry", S, "geometry.shape", "node::Shape\\(")
m("ExtrudeGeometry", P, "extruded 3D text (`text.depth`); no general shape extrusion", "node::depth")
m("RingGeometry", P, "shape.circle with stroke (ring outline)", "shape::stroke")
m("WireframeGeometry", P, "material.wireframe", "mat::wireframe")
m("EdgesGeometry", P, "material.outline / stylise ink edges (screen-space), not edge geometry", "mat::pub struct Outline")
m("DodecahedronGeometry OctahedronGeometry TetrahedronGeometry PolyhedronGeometry", M, "only icosahedron of the platonic solids", "absent::(?i)dodecahedron|octahedron|tetrahedron")
m("LatheGeometry", M, "no user lathe profile (lathe is internal for cylinders/cones)", "absent::(?i)\"lathe\"")
m("TubeGeometry", M, "no tube along a path", "absent::(?i)TubeGeometry|\"tube_path\"")
# ---- Helpers (debug visualisers)
m("ArrowHelper AxesHelper Box3Helper BoxHelper CameraHelper DirectionalLightHelper GridHelper HemisphereLightHelper PlaneHelper PointLightHelper PolarGridHelper SpotLightHelper", M, "no debug helpers in the renderer; agents debug through `verify` checks and traces instead", "absent::(?i)axes_?helper|grid_?helper")
m("SkeletonHelper", P, "verify traces of bone/joint positions (motion-sdk verify), not a drawn skeleton", "verify::reaches")
# ---- Lights
m("AmbientLight", S, "lighting.lights {ambient}", "light::Ambient \\{")
m("DirectionalLight DirectionalLightShadow", S, "lights {directional, cast_shadows}; cascades", "light::Directional \\{")
m("PointLight", S, "lights {point, range, parent}", "light::Point \\{")
m("PointLightShadow", M, "point lights do not cast shadows", "absent::(?i)point_shadow|cube_shadow")
m("SpotLight SpotLightShadow", S, "lights {spot, angle, penumbra, cast_shadows, parent}", "light::Spot \\{")
m("Light LightShadow", S, "Light enum + lighting.shadows {softness, strength, cascades}", "light::pub struct Shadows")
m("HemisphereLight", P, "rigs and sky give sky/ground fill; no hemisphere light type", "light::GoldenHour")
m("LightProbe", P, "built-in environment maps provide image-based lighting", "light::reflections")
m("RectAreaLight IESSpotLight ProjectorLight", M, "no area, IES or projector lights", "absent::(?i)rect_?area|\\bies\\b|projector")
# ---- Loaders
m("TextureLoader ImageLoader ImageBitmapLoader", S, "textures {src: PNG/JPEG data URI or URL}, decoded by the player", "mat::pub struct Texture")
m("FileLoader Loader LoaderUtils LoadingManager Cache", P, "player fetches textures/models/fonts on demand; no user loader API", "core::loadModels")
m("AudioLoader", P, "WAV clips", "audio::\\.wav")
m("ObjectLoader MaterialLoader BufferGeometryLoader AnimationLoader", P, "the JSON scene document is the serialized format (load/patch)", "core::load\\(scene")
m("CubeTextureLoader CompressedTextureLoader DataTextureLoader", M, "no cube/compressed/raw data textures", "absent::(?i)ktx2?|cube_?texture|compressed_?texture")
m("NodeLoader NodeMaterialLoader NodeObjectLoader", NA, "node-material serialization", "")
# ---- Materials
m("MeshStandardMaterial MeshStandardNodeMaterial", S, "material {color, metalness, roughness, emissive, map, ...} shading pbr", "mat::roughness")
m("MeshPhysicalMaterial MeshPhysicalNodeMaterial", S, "clearcoat, transmission, ior, iridescence on the PBR material", "mat::iridescence")
m("MeshBasicMaterial MeshBasicNodeMaterial", S, "material.unlit", "mat::unlit")
m("MeshToonMaterial MeshToonNodeMaterial", S, "shading toon (+ bands)", "mat::Toon")
m("MeshLambertMaterial MeshLambertNodeMaterial MeshPhongMaterial MeshPhongNodeMaterial", P, "shading flat / pbr with high roughness; no Lambert/Phong models", "mat::Flat")
m("MeshMatcapMaterial MeshMatcapNodeMaterial MeshNormalMaterial MeshNormalNodeMaterial", M, "no matcap or normal-visualisation materials", "absent::(?i)matcap|normal_material")
m("MeshDepthMaterial MeshDistanceMaterial", NA, "internal depth/shadow passes", "")
m("LineBasicMaterial LineBasicNodeMaterial Line2NodeMaterial", P, "shape.line / stroke width (2D strokes as triangles)", "shape::line")
m("LineDashedMaterial LineDashedNodeMaterial", P, "lane dashes via instancing `array`; strokes have trim, no dash pattern", "inst::dash")
m("PointsMaterial PointsNodeMaterial", P, "particles (size, glow, colors)", "node::pub struct Particles")
m("SpriteMaterial SpriteNodeMaterial", P, "billboard sprites for particles/text", "spr::(?i)billboard")
m("ShadowMaterial ShadowNodeMaterial", M, "no shadow-catcher material", "absent::(?i)shadow_?catcher|shadow_only")
m("ShaderMaterial RawShaderMaterial NodeMaterial NodeMaterialInstance NodeMaterialObserver", M, "no custom shaders (fixed WGSL pipelines; looks via presets, surface patterns, stylise)", "absent::(?i)custom_shader|\"shader\"\\s*:|user_wgsl")
m("Material", S, "materials map + 16 presets", "mat::pub enum MaterialPreset")
m("MeshSSSNodeMaterial SSSLightingModel VolumeNodeMaterial", M, "no subsurface scattering or volume materials", "absent::(?i)subsurface|\\bsss\\b")
# ---- Objects
m("Mesh", S, "node.mesh {geometry, material, cast_shadows, receive_shadows}", "node::pub struct Mesh")
m("InstancedMesh", S, "mesh.instances (list/grid/array/ring/scatter/path/on_terrain), one draw", "inst::pub enum Instances")
m("BatchedMesh", S, "automatic batching of nodes with identical geometry+material (1,000 separate cubes -> 1 draw in this benchmark)", "mp::(?i)batch")
m("Bone Skeleton SkinnedMesh", S, "mesh.skin {bones} over nodes; glTF skins; SVG bones with joints", "node::pub struct Skin")
m("Line LineLoop LineSegments", P, "2D strokes (shape.line, closed); no GL line primitives / 3D polylines", "shape::closed")
m("Points", P, "particles", "node::pub struct Particles")
m("Sprite", P, "sprites used for particles and text glyphs; no user sprite node", "spr::(?i)sprite")
m("LOD", M, "no level-of-detail switching", "absent::(?i)\"lod\"|level_of_detail")
m("ClippingGroup", P, "2D clip rectangles (node.clip); no 3D clipping planes", "node::clip")
# ---- Renderers
m("WebGPURenderer Renderer", S, "@motion-sdk/core createPlayer (WebGPU, wasm)", "core::createPlayer")
m("WebGLRenderer", S, "WebGL2 fallback bundle", "core::webgl2")
m("PostProcessing RenderPipeline", S, "post {bloom, dof, grade, vignette, grain, rays, stylise, ...}", "light::pub struct PostFx")
m("Info", S, "player.stats {drawCalls, instances, culled, cpuMs, fps}", "core::drawCalls")
m("WebXRManager XRManager WebXRDepthSensing", M, "no WebXR", "absent::(?i)webxr|navigator\\.xr")
m("Backend BlendMode BundleGroup CanvasTarget CubeRenderTarget DirectRenderPipeline GLSLNodeBuilder IndirectStorageBufferAttribute InspectorBase QuadMesh ReadbackBuffer StandardDrawingPipeline StandardNodeLibrary Storage3DTexture StorageArrayTexture StorageBufferAttribute StorageInstancedBufferAttribute StorageTexture TimestampQueryPool WGSLNodeBuilder WGSLNodeFunction WGSLNodeParser WebGL3DRenderTarget WebGLArrayRenderTarget WebGLCubeRenderTarget WebGLRenderTarget WebGLTimestampQueryPool WebGPUTimestampQueryPool UniformsUtils", NA, "renderer internals / GPU-buffer and compute APIs (Motion keeps these private)", "")
# ---- Scenes
m("Fog FogExp2", S, "environment.fog {color, density, scatter}", "light::pub struct Fog")
# ---- Textures
m("Texture Source TextureSource", S, "textures + material.map/emissive_map (repeat, offset, rotation)", "mat::pub struct TextureMap")
m("CanvasTexture HTMLTexture", M, "no canvas/HTML textures", "absent::(?i)canvas_?texture|html_?texture")
m("VideoTexture VideoFrameTexture ExternalTexture", M, "no video textures", "absent::(?i)video_?texture")
m("DataTexture Data3DTexture DataArrayTexture CompressedTexture CompressedArrayTexture CompressedCubeTexture CubeTexture CubeDepthTexture DepthTexture FramebufferTexture", M, "no user data/compressed/cube textures", "absent::(?i)data_?texture|cube_?texture")
# ---- Math (core): internal
for n in "BezierInterpolant Box2 Box3 Color CubicInterpolant Cylindrical DiscreteInterpolant Euler Frustum FrustumArray Interpolant Line3 LinearInterpolant MathUtils Matrix2 Matrix3 Matrix4 Plane Quaternion QuaternionLinearInterpolant Ray Sphere Spherical SphericalHarmonics3 Triangle Vector2 Vector3 Vector4".split():
    X[n] = (NA, "math library; Motion authors write values in JSON, math lives in Rust (glam)", "")
X["Color"] = (S, "Color in the spec (hex, rgb), with sRGB/linear color management", "light::color_management")
# ---- Core / Nodes (TSL infrastructure) handled by default below.
# ---- Addons
m("CCDIKSolver CCDIKHelper", S, "ik {chain, target, pole, soft, iterations, mix}; limb()/walk() helpers; planted goals", "rig::pub struct Ik")
m("AnimationClipCreator", S, "track()/key()/spring()/wiggle() helpers in @motion-sdk/scene", "ts::export function track")
m("WebGL WebGPU", S, "detectBackend() + automatic WebGL2 fallback and device-loss recovery", "core::detectBackend")
m("OrbitControls MapControls TrackballControls ArcballControls FlyControls FirstPersonControls PointerLockControls", M, "no user camera controls (camera.move presets like orbit are scripted, not interactive)", "absent::(?i)orbit_?controls|pointer_?lock|trackball")
m("DragControls TransformControls", M, "no drag/gizmo controls", "absent::(?i)drag_?controls|transform_?controls")
m("CSM CSMFrustum CSMShadowNode", S, "lighting.shadows.cascades (1-4)", "light::cascades")
m("CSMHelper CSMShader", NA, "debug/shader internals", "")
m("TorusKnot", S, "geometry.torus_knot", "node::TorusKnot")
m("CinquefoilKnot DecoratedTorusKnot4a DecoratedTorusKnot4b DecoratedTorusKnot5a DecoratedTorusKnot5c FigureEightPolynomialKnot GrannyKnot HeartCurve HelixCurve KnotCurve TrefoilKnot TrefoilPolynomialKnot VivianiCurve", M, "no parametric curve library (paths are polyline/bezier)", "absent::(?i)helix_?curve|heart_?curve|granny")
m("NURBSCurve NURBSSurface NURBSVolume NURBSUtils", M, "no NURBS", "absent::(?i)nurbs")
m("AnaglyphEffect ParallaxBarrierEffect StereoEffect", M, "no stereo effects", "absent::(?i)anaglyph|stereo_?effect")
m("AsciiEffect", M, "no ASCII effect", "absent::(?i)ascii_effect")
m("OutlineEffect", S, "material.outline (toon outlines) and stylise ink", "mat::pub struct Outline")
m("RoomEnvironment ColorEnvironment DebugEnvironment", S, "environment.reflections: studio/sunset/city/night", "light::pub enum EnvironmentMap")
m("GLTFExporter OBJExporter PLYExporter STLExporter USDZExporter DRACOExporter KTX2Exporter", M, "no 3D model export (Motion exports video/images: MP4, WebM, GIF, PNG, HTML)", "absent::(?i)gltf_?export|usdz|stl_export")
m("EXRExporter", P, "PNG / PNG-sequence frame export (8-bit, not EXR)", "export::PngSequence")
m("TerrainGenerator", S, "geometry.terrain {height, octaves, ridged, seed} + on_terrain scatter", "noise::pub struct Terrain")
m("CityGenerator SkyscraperGenerator SidewalkGenerator StreetlightGenerator TrafficlightGenerator CarGenerator HydrantGenerator TrashcanGenerator BenchGenerator", P, "prefabs + repeat + path traffic build cities (examples/benchmarks/city-block.json); no one-call generator", "prefab::pub struct Repeat")
m("TreeGenerator ForestGenerator StreetTreeGenerator", P, "terrain scatter of prefabs; no procedural tree generator", "inst::(?i)on_terrain|OnTerrain")
m("PersonGenerator FaceFrame", P, "crowd() + walk() helpers over SVG/procedural rigs; no generated 3D people", "ts::export function crowd")
m("ConvexGeometry DecalGeometry LoftGeometry ParametricGeometry TeapotGeometry ParametricFunctions BoxLineGeometry", M, "not available", "absent::(?i)decal|fn teapot|loft_?geometry|parametric_?geometry")
m("RoundedBoxGeometry", S, "geometry.rounded_box", "node::RoundedBox")
m("TextGeometry", S, "text {content, font, size, depth (extruded), animate_in}", "node::pub struct Text")
m("BitonicSort CountingSort", NA, "GPU compute utilities", "")
m("AnimationPathHelper", P, "verify checks on paths/motion (stays in frame, moves right, ...), not a drawn helper", "verify::(?i)stays")
m("LightProbeGridHelperWebGL LightProbeHelper OctreeHelper PositionalAudioHelper RapierHelper RectAreaLightHelper TextureHelper VertexNormalsHelper VertexTangentsHelper ViewHelper", M, "no debug helpers", "absent::(?i)normals_?helper|view_?helper")
m("ColorWheel LUT3DStyle Module Tab", NA, "three.js inspector UI", "")
m("InteractionManager InteractiveGroup", S, "node.interactive + state machines (hover/click/scroll/key triggers)", "sm::pub enum Trigger")
m("HTMLMesh", M, "no HTML-in-3D", "absent::(?i)html_?mesh")
m("SelectionBox SelectionHelper", M, "no box selection", "absent::(?i)selection_?box")
m("ClusteredLighting DynamicLighting", P, "up to 8 lights (forward); no clustered lighting", "light::fn all_lights")
m("LightMapper LightProbeGrid LightProbeGridWebGL VXGINode VXGIVolume", M, "no baked GI / light probes grid / VXGI", "absent::(?i)lightmap|vxgi|probe_grid")
m("SunLight SunLightNode SunLightShadow SunShadowNode", S, "sky.sun + directional sun with cascaded shadows", "light::pub struct Sky")
m("LightProbeGenerator RectAreaLightTexturesLib RectAreaLightUniformsLib", M, "no probe generation / area lights", "absent::(?i)rect_?area")
m("Line2 LineGeometry LineMaterial LineSegments2 LineSegmentsGeometry Wireframe WireframeGeometry2", P, "wide 2D strokes (shape.stroke, line, taper, pressure); no fat 3D lines", "shape::taper")
m("GLTFLoader", P, "mesh geometry.model {src .glb/.gltf}: meshes, skins, clips; glTF materials, textures and morph targets are ignored", "model::morph targets are")
m("SVGLoader", S, "node.svg {src}: parsed, tessellated, rigged by id (bones, joints, morph)", "svg::pub struct Svg")
m("FontLoader Font TTFLoader", P, "6 bundled fonts; no custom font files", "node::(?i)Inter")
m("BVHLoader", M, "no BVH motion capture import", "absent::(?i)\\bbvh\\b")
m("FBXLoader OBJLoader MTLLoader ColladaLoader ColladaParser ColladaComposer USDLoader USDComposer PLYLoader STLLoader TDSLoader ThreeMFLoader AMFLoader KMZLoader LWOLoader VRMLLoader VTKLoader XYZLoader PCDLoader PDBLoader GCodeLoader LDrawLoader MD2Loader MDDLoader Rhino3dmLoader NRRDLoader VOXLoader", M, "only glTF 2.0 is imported", "absent::(?i)fbx|\\.obj\\b|collada|usdz?_?load")
m("DRACOLoader", M, "no Draco-compressed glTF", "absent::(?i)draco")
m("KTX2Loader KTXLoader DDSLoader PVRLoader EXRLoader HDRLoader HDRCubeTextureLoader UltraHDRLoader TGALoader TIFFLoader JXLLoader IESLoader", M, "PNG/JPEG only; no HDR/compressed textures", "absent::(?i)ktx|\\.exr\\b|rgbe|hdr_?loader")
m("LUT3dlLoader LUTCubeLoader LUTImageLoader", P, "post.grade + stylise ramp (gradient map); no LUT files", "light::pub struct Grade")
m("MaterialXLoader", M, "no MaterialX", "absent::(?i)materialx")
m("GaussianSplatPLYLoader GLTFGaussianSplatLoaderExtension KSPLATLoader SPLATLoader SPZLoader", M, "no Gaussian splats", "absent::(?i)gaussian_?splat|ksplat|\\.spz")
m("LDrawConditionalLineMaterial", NA, "LDraw-specific", "")
m("WoodNodeMaterial", P, "surface patterns (noise, gravel, rock, rust, stucco, ...) on materials", "mat::pub struct Surface")
m("Capsule OBB Octree ConvexHull", P, "physics colliders (box/sphere, auto from mesh) in the built-in rigid-body solver", "phys::pub enum BodyShape")
m("ImprovedNoise SimplexNoise", S, "seeded noise: terrain, wiggle tracks, surface patterns", "noise::(?i)noise")
m("MeshSurfaceSampler", S, "particles emitter on another mesh's surface; scatter on terrain", "node::(?i)surface")
m("ColorConverter ColorSpaces Lut", P, "color_management linear/legacy; grade", "light::color_management")
m("ConvexObjectBreaker", S, "node.shatter (break into pieces under physics)", "node::shatter")
m("GPUComputationRenderer", M, "no user GPU compute", "absent::(?i)compute_?renderer")
m("Gyroscope MD2Character MD2CharacterComplex RollerCoasterGeometry RollerCoasterLiftersGeometry RollerCoasterShadowGeometry Sculptor TreesGeometry TubePainter TileCreasedNormalsPlugin SkyGeometry", NA, "example-specific helpers", "")
m("MorphAnimMesh MorphBlendMesh", P, "SVG morph tracks between outlines; no 3D morph targets", "svg::morph")
m("ProgressiveLightMap", M, "no light baking", "absent::(?i)lightmap")
m("Volume VolumeSlice", M, "no volume rendering", "absent::(?i)volume_?slice")
m("EdgeSplitModifier SimplifyModifier TessellateModifier", M, "no mesh modifiers", "absent::(?i)simplify_?modifier|tessellate_?modifier")
m("Flow InstancedFlow", S, "follow a path / path instances (crowds, traffic)", "path::pub struct Follow")
m("Sky SkyMesh GroundedSkybox", S, "environment sky {sun, zenith, horizon, haze, clouds}", "light::pub struct Sky")
m("Water WaterMesh", S, "material.water {waves, speed, reflect}", "mat::pub struct Water")
m("Reflector ReflectorForSSRPass Refractor", P, "water reflect and transmission materials; no planar mirror object", "mat::transmission")
m("Lensflare LensflareElement LensflareMesh", M, "no lens flares", "absent::(?i)lens_?flare")
m("MarchingCubes", M, "no metaballs", "absent::(?i)marching")
m("GaussianSplat", M, "no splats", "absent::(?i)gaussian_?splat")
m("ShadowMesh", P, "real shadow maps cover it", "light::cast_shadows")
m("AmmoPhysics JoltPhysics RapierPhysics", S, "built-in deterministic rigid bodies (body, physics, shatter, flood buoyancy)", "physcore::(?i)fn ")
m("MeshletDrawingPipeline VisibilityBufferDrawingPipeline", M, "no meshlet/visibility-buffer pipeline", "absent::(?i)meshlet|visibility_buffer")
# Postprocessing passes and TSL effect nodes
m("EffectComposer Pass RenderPass OutputPass FullScreenQuad ShaderPass ClearPass ClearMaskPass MaskPass SavePass TexturePass CubeTexturePass", P, "fixed post chain configured by `post`; no user-composable passes", "light::pub struct PostFx")
m("UnrealBloomPass BloomPass BloomNode", S, "post.bloom / bloom_radius / bloom_threshold", "bloom::(?i)bloom")
m("BokehPass DepthOfFieldNode", S, "post.dof (physical lens)", "light::pub struct Dof")
m("FilmPass FilmNode", S, "post.grain", "light::grain")
m("RGBShiftNode", S, "post.chromatic_aberration", "light::chromatic_aberration")
m("ChromaticAberrationNode", S, "post.chromatic_aberration", "light::chromatic_aberration")
m("HalftonePass DotScreenPass DotScreenNode", S, "post.stylise.halftone", "sty::halftone")
m("OutlinePass OutlineNode SobelOperatorNode", P, "stylise ink (edge outlines over the whole frame); no per-object selection outline", "sty::ink")
m("GodraysNode", S, "post.rays", "sty::pub struct Rays")
m("LUTPass Lut3DNode", P, "post.grade, stylise ramp", "light::pub struct Grade")
m("AfterimagePass AfterImageNode", P, "export motion blur (subframe averaging); no realtime afterimage", "export::pub struct MotionBlur")
m("RenderTransitionPass TransitionNode", S, "shots with transitions", "shot::(?i)transition")
m("RenderPixelatedPass PixelationPassNode RetroPassNode", P, "stylise posterize/dither; no pixelation", "sty::posterize")
m("SSAARenderPass SSAAPassNode", P, "MSAA (post.msaa), not supersampling", "light::msaa")
m("FXAAPass FXAANode SMAAPass SMAANode TAARenderPass TRAANode TAAUNode FSR1Node TemporalReprojectNode", M, "MSAA only; no FXAA/SMAA/TAA/upscaling", "absent::(?i)fxaa|smaa|\\btaa\\b")
m("SSAOPass GTAOPass SAOPass SSAONode GTAONode", M, "no ambient occlusion", "absent::(?i)ssao|gtao|ambient_occlusion")
m("SSRPass SSRNode", M, "no screen-space reflections", "absent::(?i)\\bssr\\b")
m("SSGINode SSSNode", M, "no SSGI / screen-space SSS", "absent::(?i)ssgi")
m("GlitchPass", P, "text scramble with glitch only; no full-frame glitch pass", "td::glitch")
m("GaussianBlurNode BilateralBlurNode DenoiseNode RecurrentDenoiseNode", P, "blur used inside bloom/dof/shadows; no standalone blur pass", "renderer::(?i)blur")
m("SharpenNode", M, "no sharpen", "absent::(?i)sharpen")
m("AnaglyphPassNode ParallaxBarrierPassNode StereoCompositePassNode StereoPassNode", M, "no stereo", "absent::(?i)stereo_?(pass|camera|effect)")
m("LensflareNode", M, "no lens flare", "absent::(?i)lens_?flare")
m("OITPassNode", M, "no order-independent transparency", "absent::(?i)\\boit\\b|weighted_blended")
m("SoftParticles", P, "particles with glow/additive blend; no depth-faded soft particles", "node::glow")
m("Raymarching VoronoiNoise Bayer", P, "noise and dither exist in fixed passes (stylise dither, surface noise); no user raymarching", "sty::dither")
m("GroundedSkybox", S, "environment sky", "light::pub struct Sky")
m("ClusteredLightsNode DynamicLightsNode TileShadowNode TileShadowNodeHelper", P, "up to 8 forward lights", "light::fn all_lights")
m("AmbientLightDataNode DirectionalLightDataNode HemisphereLightDataNode PointLightDataNode SpotLightDataNode WebGLNodesHandler EnvMapCDFGenerator ImportanceSampledEnvironment", NA, "TSL internals", "")
m("CSS2DObject CSS2DRenderer CSS3DObject CSS3DRenderer CSS3DSprite", M, "no DOM overlay renderers (captions/text are drawn in-engine)", "absent::(?i)css2d|css3d")
m("SVGObject SVGRenderer Projector", M, "no SVG output renderer (SVG is an input)", "absent::(?i)svg_?renderer")
m("FlakesTexture", P, "surface patterns", "mat::pub struct Surface")
m("Transpiler", NA, "GLSL->TSL transpiler", "")
m("SceneOptimizer", S, "automatic batching/instancing and culling in the renderer", "mp::(?i)cull")
m("BufferGeometryUtils GeometryUtils GeometryCompressionUtils MeshletGeometryUtils SortUtils WorkerPool LDrawUtils UVsDebug WebGLTextureUtils WebGPUTextureUtils CameraUtils ColorUtils ShadowMapViewer", NA, "utility functions", "")
m("SceneUtils", S, "prefabs, repeat, expand (CLI), patch()", "prefab::pub struct Prefab")
m("SkeletonUtils", P, "prefab copies of rigs (crowd()); no retargeting", "ts::export function crowd")
m("ARButton VRButton XRButton OculusHandModel OculusHandPointerModel XRControllerModel XRControllerModelFactory XREstimatedLight XRHandMeshModel XRHandModel XRHandModelFactory XRHandPrimitiveModel XRPlanes", M, "no WebXR (VR/AR, controllers, hands)", "absent::(?i)webxr|navigator\\.xr|xrsession")
m("Text2D", S, "text nodes (2D/3D, animate_in, dynamic counters)", "node::pub struct Text")

def default(r):
    c = (r["section"], r["category"])
    if c == ("Core", "Nodes"):
        return (NA, "TSL node-graph building block (internal to three's node materials); the user-facing gap — no custom shaders — is scored under ShaderMaterial/NodeMaterial", "")
    if c == ("Addons", "Shaders"):
        return (NA, "GLSL source for a post pass; the effect itself is scored under Postprocessing", "")
    return None

def check(ev):
    if not ev: return "n/a"
    k, rx = ev.split("::", 1)
    if k == "absent":
        out = subprocess.run(["rg", "-l", "-e", rx, "crates", "packages/core/src", "packages/scene/src", "-g", "!*.snap", "-g", "!generated.ts"], cwd=REPO, capture_output=True, text=True).stdout.strip()
        return "verified: no match" if not out else "REVIEW: matched " + out.replace("\n", " ")[:120]
    path = os.path.join(REPO, F[k])
    return f"verified: {F[k]}" if re.search(rx, open(path).read()) else f"FAILED: /{rx}/ not in {F[k]}"

rows = json.load(open(os.path.join(os.path.dirname(__file__), "three-classes.json")))
out, missing_map = [], []
for r in rows:
    v = X.get(r["cls"]) or default(r)
    if v is None: missing_map.append(r["cls"]); v = ("UNMAPPED", "", "")
    st, eq, ev = v
    cat = f'{r["section"]}/{r["category"]}'
    out.append(dict(category=cat, three_class=r["cls"], status=st, motion_equivalent=eq,
                    evidence=(F[ev.split("::")[0]] if ev and not ev.startswith("absent") else ("search crates/ packages/: " + ev.split("::",1)[1]) if ev else ""),
                    check=check(ev)))
with open(os.path.join(ROOT, "results", "parity.csv"), "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(out[0].keys())); w.writeheader(); w.writerows(out)
summ = collections.OrderedDict()
for o in out:
    s = summ.setdefault(o["category"], collections.Counter()); s[o["status"]] += 1
res = {}
for c, s in summ.items():
    app = s[S] + s[P] + s[M]
    res[c] = dict(total=sum(s.values()), supported=s[S], partial=s[P], missing=s[M], na=s[NA], coverage=round(100 * (s[S] + 0.5 * s[P]) / app, 1) if app else None)
tot = collections.Counter(o["status"] for o in out)
app = tot[S] + tot[P] + tot[M]
json.dump(dict(categories=res, totals=dict(tot), coverage=round(100 * (tot[S] + 0.5 * tot[P]) / app, 1)), open(os.path.join(ROOT, "results", "parity-summary.json"), "w"), indent=1)
print("unmapped:", missing_map)
print("totals", dict(tot), "coverage", round(100 * (tot[S] + 0.5 * tot[P]) / app, 1))
for o in out:
    if not o["check"].startswith(("verified", "n/a")): print(o["three_class"], o["status"], o["check"])
