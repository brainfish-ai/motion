// "The mouth opens on each spoken word, at 0.3, 0.9 and 1.5 seconds."
import { checks, custom } from "@motion-sdk/scene";

const words = [0.3, 0.9, 1.5];

export default checks([
  custom("mouth open at each word", (trace) => {
    const mouth = trace.node("mouth");
    const closed = words.find((t) => mouth.at(t).scale[1] < 0.6);
    if (closed === undefined) return true;
    return {
      message: `the mouth is closed (scale.y ${mouth.at(closed).scale[1]}) on the word at ${closed}s`,
      hint: "Put each open-mouth scale key on the word's time, not after it.",
      node: "mouth",
      at: closed,
      expected: "scale.y >= 0.6",
      actual: mouth.at(closed).scale[1],
    };
  }),
]);
