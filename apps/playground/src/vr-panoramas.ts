/**
 * VR Panoramas demo: Interactive 360° panorama viewer with multiple modes:
 * - WebXR (Quest, Vision Pro)
 * - Phone gyroscope + drag (optional cardboard side-by-side)
 * - Desktop drag + scroll zoom
 */
import { createPlayer, type Player } from "@motion-sdk/core";
import { createXRPlayer, VRButton, isXRSupported } from "@motion-sdk/core/xr";
import scene from "../../../examples/vr-panoramas.json";

const $ = (id: string) => document.getElementById(id)!;
const canvas = $("view") as HTMLCanvasElement;
const params = new URLSearchParams(location.search);

let player: Player | Awaited<ReturnType<typeof createXRPlayer>>;
let currentScene = 0;
const sceneNames = ["Mountain Vista", "Urban Street", "Forest Path"];

// Interaction state
let isDragging = false;
let lastX = 0;
let lastY = 0;
let cameraYaw = 0;
let cameraPitch = 0;
let cameraFov = 75;
let gyroEnabled = false;
let cardboardMode = false;

// Detect device capabilities
const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
const hasGyro = "DeviceOrientationEvent" in window;

async function main() {
  // Check if WebXR is supported
  const xrSupported = await isXRSupported();

  // Create player (XR-capable if on a headset page, regular otherwise)
  if (params.has("xr") || xrSupported) {
    try {
      player = await createXRPlayer(canvas, scene as object, {
        backend: (params.get("backend") as "auto" | "webgpu" | "webgl2") ?? "auto",
        onFrame: updateFrame,
      });
      // Add VR button for XR-capable browsers
      if (xrSupported) {
        document.body.append(VRButton(player));
      }
    } catch {
      // Fallback to regular player
      player = await createPlayer(canvas, scene);
      setupInteraction();
    }
  } else {
    player = await createPlayer(canvas, scene);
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

  // Start paused (user controls the view)
  player.pause();
}

function setupUI() {
  $("prev").addEventListener("click", () => {
    player.event("prev");
    currentScene = (currentScene + 2) % 3;
    updateSceneInfo();
  });

  $("next").addEventListener("click", () => {
    player.event("next");
    currentScene = (currentScene + 1) % 3;
    updateSceneInfo();
  });

  if (hasGyro) {
    $("gyro").addEventListener("click", toggleGyro);
  }

  $("cardboard").addEventListener("click", toggleCardboard);
}

function updateSceneInfo() {
  $("scene-info").textContent = `${currentScene + 1}/3: ${sceneNames[currentScene]}`;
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

  // Convert yaw/pitch to quaternion or Euler angles
  const yawRad = (cameraYaw * Math.PI) / 180;
  const pitchRad = (cameraPitch * Math.PI) / 180;

  // Calculate look direction
  const x = Math.cos(pitchRad) * Math.sin(yawRad);
  const y = Math.sin(pitchRad);
  const z = -Math.cos(pitchRad) * Math.cos(yawRad);

  // Camera at origin (inside sphere), looking outward
  const camPos = [0, 1.6, 0]; // Standing height
  const target = [camPos[0] + x, camPos[1] + y, camPos[2] + z];

  // Update via patch
  player.patch([
    { op: "replace", path: "/camera/position", value: camPos },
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
    // This would require custom render path - placeholder for now
    $("cardboard").textContent = "Exit Cardboard";
    $("status").textContent = "Cardboard mode: Use viewer";
    alert(
      "Cardboard mode: Place phone in viewer.\nFull stereo rendering requires WebXR or custom split-screen implementation."
    );
  } else {
    $("cardboard").textContent = "Cardboard Mode";
    $("status").textContent = "Mobile: Tap and drag to look";
  }
}

function updateFrame(dt: number) {
  // Update any per-frame logic (e.g., audio, particles)
}

void main();
