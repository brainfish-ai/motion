#!/usr/bin/env node
// A stand-in image-to-3D backend for tests: writes a one-triangle GLB whose
// base colour texture is the input image's bytes.
import { readFileSync, writeFileSync } from "node:fs";
import { tinyGlb } from "./tiny-glb.mjs";
const [, , input, out] = process.argv;
writeFileSync(out, tinyGlb(readFileSync(input)));
