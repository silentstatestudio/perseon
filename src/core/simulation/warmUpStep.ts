/**
 * The shortest slice, in seconds, the warm-up steps the animation by. The warm-up runs in slices of the
 * clock's shortest interval, which at a `maxUpdateRate` with no limit is a microsecond: a second of
 * `simulateTime` would be a million ticks inside `start()`. At or under 1000 Hz the slices are the clock's own;
 * above it they are this long, and the same simulated time is covered in fewer ticks.
 */
export const WARM_UP_MIN_STEP_SECONDS = 1 / 1000
