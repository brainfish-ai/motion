// Which wasm bundle a scene needs. Pure, so tests run it without a browser.

/** Whether a scene uses prefabs, repeats, glTF models, rigid bodies, 2D motion graphics, SVG drawings, billboards, extruded text, 3D text entrances, the stylise or pixel-art look, material shader graphs, rigging (IK, constraints, planted goals) or overlap/contact triggers (cheap, may over-report). */
export function needsAuthoring(json: string): boolean {
  return /"(prefabs|use|repeat|model|body|shatter|flood|cloth|physics|shape|dynamic|layer|transition|svg|billboard|ik|constrain|plant|beats|pulse|in_beats|stylise|pixel_art|shader_graph|rays|overlay|wiggle|collider)"\s*:|"(clip|stroke|ground)"\s*:\s*\{|-gradient\(|"(paper|watercolor|bristle)\(|"depth"\s*:(?!\s*0(\.0*)?\s*[,}])|"(flip|drop|spin|tumble)_in"|"audio"\s*:\s*\[|"(overlap|contact)"\s*:\s*\{[^{}]*"a"\s*:/.test(json);
}
