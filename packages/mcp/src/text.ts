/** `s` without trailing slashes. A loop rather than `/\/+$/`, which is quadratic on long runs of "/". */
export function trimTrailingSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47 /* "/" */) end--;
  return s.slice(0, end);
}
