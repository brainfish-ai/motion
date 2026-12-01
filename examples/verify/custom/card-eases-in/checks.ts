// "The card slides in fast and slows down as it settles into place."
import { checks, custom } from "@motion-sdk/scene";

export default checks([
  custom("card decelerates", (trace) => {
    const card = trace.node("card");
    const early = card.speed(0.1);
    const late = card.speed(0.9);
    return early > 3 * late
      ? true
      : {
          message: `speed ${early.toFixed(1)} u/s at 0.1s vs ${late.toFixed(1)} u/s at 0.9s`,
          hint: 'Use an ease-out curve on the slide ("easing": "ease_out_cubic").',
          node: "card",
          expected: "fast start, slow finish",
          actual: early > late ? "barely slows" : "constant or speeding up",
        };
  }),
]);
