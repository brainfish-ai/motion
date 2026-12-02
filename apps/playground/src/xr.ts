/**
 * WebXR demo page: examples/xr-gallery.json in a headset through
 * `@motion-sdk/core/xr`. `?emulate` installs an emulated headset (IWER) so
 * the page works on desktops and in the Playwright tests; `?backend=webgl2`
 * forces the WebGL2 engine.
 */
import { createXRPlayer, VRButton, type XRPlayer } from "@motion-sdk/core/xr";
import gallery from "../../../examples/xr-gallery.json";

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);

/** Exposed for the Playwright test. */
declare global {
  interface Window {
    motionXR: { player?: XRPlayer; device?: unknown; frames: number; error?: string };
  }
}
window.motionXR = { frames: 0 };

function showError(msg: string) {
  const el = $("error");
  el.hidden = !msg;
  el.textContent = msg;
}

async function main() {
  if (params.has("emulate")) {
    // A generic stereo headset with two controllers and hand tracking.
    const { XRDevice, generic } = await import("iwer");
    // IWER's generic controllers have no grip space; give them one a few cm
    // behind the target ray, where a hand holds a controller.
    const grip = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.02, 0.06, 1];
    const controllerConfig = {
      ...generic,
      layout: Object.fromEntries(Object.entries(generic.layout).map(([hand, layout]) => [hand, { ...layout, gripOffsetMatrix: grip }])),
    };
    // IWER types the blend and interaction modes as enums; the values are the WebXR strings.
    const config = {
      name: "Emulated headset",
      controllerConfig,
      supportedSessionModes: ["inline", "immersive-vr", "immersive-ar"],
      supportedFeatures: ["viewer", "local", "local-floor", "bounded-floor", "hand-tracking"],
      supportedFrameRates: [72, 90],
      isSystemKeyboardSupported: false,
      internalNominalFrameRate: 72,
      environmentBlendModes: { "immersive-vr": "opaque", "immersive-ar": "alpha-blend" },
      interactionMode: "world-space",
      userAgent: navigator.userAgent,
    } as unknown as ConstructorParameters<typeof XRDevice>[0];
    const device = new XRDevice(config, { stereoEnabled: true });
    device.installRuntime({ forceInstall: true });
    window.motionXR.device = device;
  }
  const backend = (params.get("backend") ?? "auto") as "auto" | "webgpu" | "webgl2";
  let player: XRPlayer;
  try {
    player = await createXRPlayer($("view") as HTMLCanvasElement, gallery as object, {
      backend,
      onFrame: () => void window.motionXR.frames++,
      onError: showError,
    });
  } catch (e) {
    $("status").textContent = `Could not start: ${e}`;
    window.motionXR.error = String(e);
    throw e;
  }
  window.motionXR.player = player;
  $("status").textContent = player.adapter();
  document.querySelector("main")!.append(VRButton(player, { onError: showError }));
}

void main();
