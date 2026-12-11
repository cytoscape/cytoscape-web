/**
 * Record one stage of opening a subnetwork as a User Timing measure named
 * `subnetwork:<stage>`, from `start` (a `performance.now()` value) to now.
 * `scripts/bench-full-app.mjs` reports these for the `root` and `cytoplasm`
 * scenarios. They show in the DevTools Performance panel's Timings track.
 */
export const measureSubnetworkStage = (stage: string, start: number): void => {
  try {
    performance.measure(`subnetwork:${stage}`, {
      start,
      end: performance.now(),
    })
  } catch {
    // No User Timing Level 3 here (some test environments): nothing to record
  }
}
