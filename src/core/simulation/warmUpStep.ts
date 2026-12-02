/**
 * The shortest slice, in seconds, the warm-up steps the animation by. The warm-up runs in slices of the
 * clock's shortest interval, which at a `maxUpdateRate` with no limit is a microsecond: a second of
 * `simulateTime` would be a million ticks inside `start()`. At or under 1000 Hz the slices are the clock's own;
 * above it they are this long, and the same simulated time is covered in fewer ticks.
 */
export const WARM_UP_MIN_STEP_SECONDS = 1 / 1000

/**
 * How far short of its `simulateTime`, in seconds, a warm-up may stop: the steps add up in floating
 * point, so a second at 60 Hz sums to a hair under or over one second. Without it an exact multiple could
 * run one step more, a sliver long.
 */
export const WARM_UP_TIME_TOLERANCE_SECONDS = 1e-9

/**
 * How close, in seconds, two instants of the simulation have to be to count as the same one: sums of step
 * lengths in floating point land a hair either side of the exact instant. The warm-up's tolerance is this
 * same value.
 */
export const TIME_TOLERANCE_SECONDS = WARM_UP_TIME_TOLERANCE_SECONDS
