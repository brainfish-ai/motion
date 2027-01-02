// Tunables for Tower Siege. Play-testing edits the numbers in CONFIG, so keep
// each one on its own line as `name: number,`. Block places, sizes and masses,
// and the catapult's range and stones, live on the scene objects instead.

export const CONFIG = {
  /** Added to the catapult's stones on every level. */
  spareStones: 0,
  /** Multiplies the mass of every stone. */
  stoneWeight: 1,
  /** Seconds of flight the aiming guide shows. */
  guideSeconds: 0.85,
  /** Degrees per second while aiming. */
  angleSpeed: 26,
  /** Fraction of the power range per second while aiming. */
  powerSpeed: 0.32,
  /** A block this far from where it stood counts as knocked off, in metres. */
  dislodgeDistance: 0.7,
  /** A block leaning this far counts as knocked over, in degrees. */
  dislodgeTilt: 50,
  beginnerAngleError: 4.5,
  beginnerPowerError: 0.075,
  intermediateAngleError: 1.5,
  intermediatePowerError: 0.019,
  expertAngleError: 0.35,
  expertPowerError: 0.004,
  /** Shots the expert rehearses in a copy of the world before choosing. */
  expertRehearsals: 5,
};
