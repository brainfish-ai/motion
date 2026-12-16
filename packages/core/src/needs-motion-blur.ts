/** True when `post.motion_blur` is set (not export/shot `motion_blur`). */
export function needsMotionBlur(json: string): boolean {
  try {
    return (JSON.parse(json) as { post?: { motion_blur?: unknown } }).post?.motion_blur != null;
  } catch {
    return false;
  }
}