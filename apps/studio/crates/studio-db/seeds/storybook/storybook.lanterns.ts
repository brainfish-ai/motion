// Warm light that wakes as the ink turns to stone. Kelvin sets each flame's colour.
import { keyLight } from "@motion-sdk/core";

export const fountainGlow = keyLight({ kelvin: 3000 });
export const gateLanternLeft = keyLight({ kelvin: 2100 });
export const gateLanternRight = keyLight({ kelvin: 2100 });
export const courtLanternLeft = keyLight({ kelvin: 2300 });
export const courtLanternRight = keyLight({ kelvin: 2300 });
export const hallWindowSpill = keyLight({ kelvin: 2000 });
