// "The ball drops and bounces off the floor three times, lower each time."
import { checks, custom } from "@motion-sdk/scene";

export default checks([
  custom("ball bounces 3 times", (trace) => {
    const ball = trace.node("ball");
    // Contacts: low points of the ball's y near the floor.
    const floor = trace.node("floor").at(0).position[1];
    const hits = ball.valleys("y", { prominence: 0.5 }).filter((t) => ball.at(t).position[1] < floor + 1.5);
    if (hits.length === 3) {
      // Lower each time: the peaks between bounces shrink.
      const tops = ball.peaks("y", { prominence: 0.5 }).map((t) => ball.at(t).position[1]);
      if (tops.every((y, i) => i === 0 || y < tops[i - 1])) return true;
      return { message: `rebound heights ${tops.join(", ")} don't shrink`, hint: "Make each rebound peak lower than the one before.", node: "ball" };
    }
    return {
      message: `the ball touches the floor ${hits.length} times`,
      hint: "Add a keyframe pair (up, back to the floor) per bounce: three floor contacts in total.",
      node: "ball",
      expected: 3,
      actual: hits.length,
    };
  }),
]);
