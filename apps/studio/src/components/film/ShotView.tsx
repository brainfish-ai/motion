// The shot in the viewport's own renderer, at whatever moment `seconds` asks for.

import { useEffect, useRef, useState } from "react";
import type { SceneDocument } from "../../engine/types";
import { compileScene, type TextureLibrary } from "../../viewport3d/compile";
import { loadAsset } from "../../viewport3d/load";
import { SceneRenderer } from "../../viewport3d/renderer";
import { prepareTextures } from "../../viewport3d/textures";
import { evaluate } from "../../viewport3d/timeline";

const ASPECT = 16 / 9;

export function ShotView({ animated, seconds }: { animated: SceneDocument | null; seconds: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<SceneRenderer | null>(null);
  const creating = useRef<Promise<void> | null>(null);
  const library = useRef<TextureLibrary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(0);

  useEffect(
    () => () => {
      renderer.current?.destroy();
      renderer.current = null;
    },
    [],
  );

  const frame = animated ? Math.min(animated.timeline.frames - 1, seconds * animated.timeline.fps) : 0;

  useEffect(() => {
    if (!animated || !canvas.current) return;
    let stale = false;
    const draw = () => {
      const live = renderer.current;
      const compiled = compileScene(evaluate(animated, frame), {
        aspect: ASPECT,
        outputAspect: ASPECT,
        quality: live && !live.software ? "final" : "preview",
        library: library.current!,
      });
      if (live) {
        live.update(compiled);
        return;
      }
      creating.current ??= SceneRenderer.create(canvas.current!, compiled, { onError: setError }).then((made) => {
        if (canvas.current) renderer.current = made;
        else made.destroy();
        setReady((n) => n + 1);
      });
      creating.current.catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
    };
    if (library.current) draw();
    else
      void prepareTextures(animated, loadAsset).then((prepared) => {
        library.current = prepared;
        if (!stale) draw();
      });
    return () => {
      stale = true;
    };
  }, [animated, frame, ready]);

  return (
    <>
      <canvas ref={canvas} className="trailer-canvas" />
      {error && !renderer.current && <p className="trailer-note">{error}</p>}
    </>
  );
}
