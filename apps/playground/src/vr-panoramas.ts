/**
 * VR Panoramas demo: Interactive 360° panorama viewer with multiple modes:
 * - WebXR (Quest, Vision Pro)
 * - Phone gyroscope + drag (optional cardboard side-by-side)
 * - Desktop drag + scroll zoom
 */
import { createPlayer, type Player } from "@motion-sdk/core";
import { createXRPlayer, VRButton, isXRSupported } from "@motion-sdk/core/xr";
import scene from "../../../examples/ts/vr-panoramas";

const $ = (id: string) => document.getElementById(id)!;
const canvas = $("view") as HTMLCanvasElement;
const params = new URLSearchParams(location.search);

let player: Player | Awaited<ReturnType<typeof createXRPlayer>>;
let currentScene = 0;
const sceneNames = ["King's Chamber", "Giza at Night", "Rainforest Canyon", "Orbital Deck"];

// Interaction state
let isDragging = false;
let lastX = 0;
let lastY = 0;
let cameraYaw = 0;
let cameraPitch = 0;
let cameraFov = 75;
let cameraOffset = [0, 1.6, 0] as [number, number, number]; // Standing height
let gyroEnabled = false;
let cardboardMode = false;

// Head translation for parallax (WASD or arrow keys move ±20cm)
let headTranslation = [0, 0, 0] as [number, number, number];
const HEAD_MOVE_SPEED = 0.02; // 2cm per key press
const HEAD_MOVE_LIMIT = 0.2; // ±20cm maximum

// Detect device capabilities
const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const hasGyro = "DeviceOrientationEvent" in window;

async function main() {
  console.log("Scene JSON:", JSON.stringify(scene).substring(0, 500));
  console.log("Scene materials:", Object.keys(scene.materials));
  console.log("Scene nodes:", Object.keys(scene.nodes));
  
  // Check if WebXR is supported
  const xrSupported = await isXRSupported();
  
  // Try WebGPU first, but fall back to WebGL2 if no adapter available
  let backend = (params.get("backend") as "auto" | "webgpu" | "webgl2") ?? "auto";
  
  // Auto-detect: try WebGPU, fall back to WebGL2
  if (backend === "auto") {
    try {
      const adapter = await navigator.gpu?.requestAdapter();
      backend = adapter ? "webgpu" : "webgl2";
    } catch {
      backend = "webgl2";
    }
  }

  // Create player (XR-capable if on a headset page, regular otherwise)
  if (params.has("xr") || xrSupported) {
    try {
      player = await createXRPlayer(canvas, scene as object, {
        backend,
        authoring: true,
        onFrame: updateFrame,
      });
      // Add VR button for XR-capable browsers
      if (xrSupported) {
        document.body.append(VRButton(player));
      }
    } catch (e) {
      // Fallback to regular player
      player = await createPlayer(canvas, scene, { backend, authoring: true });
      setupInteraction();
    }
  } else {
    player = await createPlayer(canvas, scene, { backend, authoring: true });
    setupInteraction();
  }

  // Setup UI
  setupUI();
  updateSceneInfo();

  // Show gyro/cardboard buttons on mobile
  if (isMobile) {
    if (hasGyro) {
      $("gyro").classList.remove("hidden");
    }
    $("cardboard").classList.remove("hidden");
    $("status").textContent = "Mobile: Tap and drag to look";
  }

  // Expose player for debugging
  (window as any).player = player;

  // Explicitly start playing to ensure rendering
  player.play();
  console.log("Player started, backend:", player.adapter?.() || backend, "playing:", player.playing);
}

function setupUI() {
  $("prev").addEventListener("click", () => {
    player.event("prev");
    currentScene = (currentScene + 3) % 4;
    updateSceneInfo();
  });

  $("next").addEventListener("click", () => {
    player.event("next");
    currentScene = (currentScene + 1) % 4;
    updateSceneInfo();
  });

  if (hasGyro) {
    $("gyro").addEventListener("click", toggleGyro);
  }

  $("cardboard").addEventListener("click", toggleCardboard);
}

function updateSceneInfo() {
  $("scene-info").textContent = `${currentScene + 1}/4: ${sceneNames[currentScene]}`;
}

function setupInteraction() {
  // Desktop/mobile drag to look
  canvas.addEventListener("mousedown", (e) => {
    isDragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });

  canvas.addEventListener("mousemove", (e) => {
    if (!isDragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    cameraYaw -= dx * 0.3;
    cameraPitch = Math.max(-85, Math.min(85, cameraPitch - dy * 0.3));
    updateCamera();
  });

  canvas.addEventListener("mouseup", () => {
    isDragging = false;
  });

  // WASD / Arrow keys for head translation (±20cm for visible parallax)
  window.addEventListener("keydown", (e) => {
    let moved = false;
    
    if (e.key === "w" || e.key === "ArrowUp") {
      headTranslation[2] = Math.max(-HEAD_MOVE_LIMIT, headTranslation[2] - HEAD_MOVE_SPEED);
      moved = true;
    }
    if (e.key === "s" || e.key === "ArrowDown") {
      headTranslation[2] = Math.min(HEAD_MOVE_LIMIT, headTranslation[2] + HEAD_MOVE_SPEED);
      moved = true;
    }
    if (e.key === "a" || e.key === "ArrowLeft") {
      headTranslation[0] = Math.max(-HEAD_MOVE_LIMIT, headTranslation[0] - HEAD_MOVE_SPEED);
      moved = true;
    }
    if (e.key === "d" || e.key === "ArrowRight") {
      headTranslation[0] = Math.min(HEAD_MOVE_LIMIT, headTranslation[0] + HEAD_MOVE_SPEED);
      moved = true;
    }
    if (e.key === "q") {
      headTranslation[1] = Math.max(-HEAD_MOVE_LIMIT, headTranslation[1] - HEAD_MOVE_SPEED);
      moved = true;
    }
    if (e.key === "e") {
      headTranslation[1] = Math.min(HEAD_MOVE_LIMIT, headTranslation[1] + HEAD_MOVE_SPEED);
      moved = true;
    }
    if (e.key === "r") {
      // Reset head position
      headTranslation = [0, 0, 0];
      moved = true;
    }
    
    if (moved) {
      updateCamera();
      $("status").textContent = `Head: [${headTranslation.map(v => v.toFixed(2)).join(", ")}]m`;
    }
  });

  // Touch events
  canvas.addEventListener("touchstart", (e) => {
    if (e.touches.length === 1) {
      isDragging = true;
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
      e.preventDefault();
    }
  });

  canvas.addEventListener("touchmove", (e) => {
    if (isDragging && e.touches.length === 1) {
      const dx = e.touches[0].clientX - lastX;
      const dy = e.touches[0].clientY - lastY;
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
      cameraYaw -= dx * 0.3;
      cameraPitch = Math.max(-85, Math.min(85, cameraPitch - dy * 0.3));
      updateCamera();
      e.preventDefault();
    }
  });

  canvas.addEventListener("touchend", () => {
    isDragging = false;
  });

  // Scroll to zoom (desktop only)
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    cameraFov = Math.max(30, Math.min(120, cameraFov + e.deltaY * 0.05));
    updateCamera();
  });
}

function updateCamera() {
  if (!player) return;

  // Convert yaw/pitch to Euler angles
  const yawRad = (cameraYaw * Math.PI) / 180;
  const pitchRad = (cameraPitch * Math.PI) / 180;

  // Calculate look direction
  const x = Math.cos(pitchRad) * Math.sin(yawRad);
  const y = Math.sin(pitchRad);
  const z = -Math.cos(pitchRad) * Math.cos(yawRad);

  // Camera position (no automatic head-bob - causes VR sickness)
  // Parallax comes only from real head movement (WebXR 6DoF) or mouse offset on desktop
  const camPos: [number, number, number] = [
    cameraOffset[0] + mouseParallaxX,
    cameraOffset[1] + mouseParallaxY,
    cameraOffset[2]
  ];
  const target: [number, number, number] = [camPos[0] + x, camPos[1] + y, camPos[2] + z];

  if (cardboardMode) {
    updateCardboardStereo(camPos, target);
  } else {
    player.patch([
      { op: "replace", path: "/camera/position", value: camPos },
      { op: "replace", path: "/camera/target", value: target },
      { op: "replace", path: "/camera/fov", value: cameraFov },
    ]);
  }
}

function updateCardboardStereo(camPos: number[], target: number[]) {
  // Cardboard mode: render left and right eye views
  // IPD (inter-pupillary distance) is typically 63mm
  const IPD = 0.063; // meters
  const halfIPD = IPD / 2;

  // Calculate right vector (perpendicular to look direction)
  const lookDir = [
    target[0] - camPos[0],
    target[1] - camPos[1],
    target[2] - camPos[2]
  ];
  const up = [0, 1, 0];
  
  // Right = normalize(cross(lookDir, up))
  const rightX = lookDir[1] * up[2] - lookDir[2] * up[1];
  const rightZ = lookDir[0] * up[1] - lookDir[1] * up[0];
  const rightLen = Math.sqrt(rightX * rightX + rightZ * rightZ);
  const rightNormX = rightX / rightLen;
  const rightNormZ = rightZ / rightLen;

  // Left eye position
  const leftEye = [
    camPos[0] - rightNormX * halfIPD,
    camPos[1],
    camPos[2] - rightNormZ * halfIPD
  ];

  // Right eye position
  const rightEye = [
    camPos[0] + rightNormX * halfIPD,
    camPos[1],
    camPos[2] + rightNormZ * halfIPD
  ];

  // For true stereo, we'd need two render passes
  // For this demo, use left eye as approximation
  player.patch([
    { op: "replace", path: "/camera/position", value: leftEye },
    { op: "replace", path: "/camera/target", value: target },
    { op: "replace", path: "/camera/fov", value: cameraFov },
  ]);
}

async function toggleGyro() {
  if (!gyroEnabled) {
    // Request permission on iOS 13+
    if (typeof (DeviceOrientationEvent as any).requestPermission === "function") {
      try {
        const permission = await (DeviceOrientationEvent as any).requestPermission();
        if (permission !== "granted") {
          alert("Gyroscope permission denied");
          return;
        }
      } catch (error) {
        alert("Gyroscope not available");
        return;
      }
    }

    window.addEventListener("deviceorientation", handleOrientation);
    gyroEnabled = true;
    $("gyro").textContent = "Disable Gyro";
    $("status").textContent = "Gyro enabled - Move your device";
  } else {
    window.removeEventListener("deviceorientation", handleOrientation);
    gyroEnabled = false;
    $("gyro").textContent = "Enable Gyro";
    $("status").textContent = "Mobile: Tap and drag to look";
  }
}

function handleOrientation(event: DeviceOrientationEvent) {
  if (!event.alpha || !event.beta || !event.gamma) return;

  // Convert device orientation to camera angles
  // This is a simplified version - full implementation would handle all orientations
  const alpha = event.alpha; // Z axis (0-360)
  const beta = event.beta; // X axis (-180 to 180)
  const gamma = event.gamma; // Y axis (-90 to 90)

  // Adjust for device orientation
  cameraYaw = -alpha;
  cameraPitch = beta - 90; // Adjust for device held upright

  updateCamera();
}

function toggleCardboard() {
  cardboardMode = !cardboardMode;

  if (cardboardMode) {
    // Enable side-by-side stereo rendering
    $("cardboard").textContent = "Exit Cardboard";
    $("status").textContent = "Cardboard mode: Place in viewer";
    
    // Adjust canvas for side-by-side display
    canvas.style.width = "100vw";
    canvas.style.height = "100vh";
    
    // Split FOV for each eye (simulated)
    cameraFov = 90; // Wider FOV for cardboard
    updateCamera();
  } else {
    $("cardboard").textContent = "Cardboard Mode";
    $("status").textContent = "Mobile: Tap and drag to look";
    
    // Reset canvas
    canvas.style.width = "";
    canvas.style.height = "";
    cameraFov = 75;
    updateCamera();
  }
}

function updateFrame(dt: number) {
  // Update any per-frame logic (e.g., audio, particles)
}

void main();
