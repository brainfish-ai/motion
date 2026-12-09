import { readFileSync } from "fs";
import { PNG } from "pngjs";

function computeDiff(beforePath: string, afterPath: string): number {
  const before = PNG.sync.read(readFileSync(beforePath));
  const after = PNG.sync.read(readFileSync(afterPath));
  
  if (before.width !== after.width || before.height !== after.height) {
    throw new Error(`Size mismatch: ${before.width}x${before.height} vs ${after.width}x${after.height}`);
  }
  
  let totalDiff = 0;
  const pixels = before.width * before.height;
  
  for (let i = 0; i < before.data.length; i += 4) {
    const rDiff = Math.abs(before.data[i] - after.data[i]);
    const gDiff = Math.abs(before.data[i + 1] - after.data[i + 1]);
    const bDiff = Math.abs(before.data[i + 2] - after.data[i + 2]);
    totalDiff += (rDiff + gDiff + bDiff) / 3;
  }
  
  return totalDiff / pixels;
}

const pipDiff = computeDiff("/opt/cursor/artifacts/pip-before.png", "/opt/cursor/artifacts/pip-after.png");
const starDiff = computeDiff("/opt/cursor/artifacts/little-star-before.png", "/opt/cursor/artifacts/little-star-after.png");

console.log(`Pip says hi:              Mean absolute difference = ${pipDiff.toFixed(2)} (out of 255)`);
console.log(`Pip and the Little Star:  Mean absolute difference = ${starDiff.toFixed(2)} (out of 255)`);
