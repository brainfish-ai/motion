// "The arm swings fast while the head nods gently."
import { checks, custom } from "@motion-sdk/scene";

export default checks([
  custom("arm swings faster than head", (trace) => {
    const arm = trace.node("arm").max("angularSpeed");
    const head = trace.node("head").max("angularSpeed");
    if (arm.value > 2 * head.value) return true;
    return {
      message: `arm peaks at ${arm.value.toFixed(0)}°/s, head at ${head.value.toFixed(0)}°/s`,
      hint: "Widen the arm's rotation keyframes (or shorten their spacing) so it swings at least twice as fast as the head.",
      node: "arm",
      at: arm.t,
      expected: `> ${(2 * head.value).toFixed(0)}°/s`,
      actual: `${arm.value.toFixed(0)}°/s`,
    };
  }),
]);
