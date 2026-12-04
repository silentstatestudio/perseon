# Changelog

Notable changes to `@silentstatestudio/perseon`. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[semantic versioning](https://semver.org/spec/v2.0.0.html), with the usual `0.x`
caveat that a minor bump may still break, until `1.0.0` says otherwise. The
first entry, 0.1.0, had nothing to compare with, so instead of `Added` or
`Changed` it describes the package, grouped by area.

## [0.3.1] - 2026-12-04

Only the agent skill changes. The code of the engine is the same as in 0.3.0.

### Changed

- **The agent skill ships twelve validated recipes.** Two are new, `waterfall` and
  `fireworks`, and the ten existing ones are rebuilt from the revised templates of
  Perseon Particle Studio.
- The atlases a recipe downloads from `https://perseon.dev/examples/<recipe>/` are
  now the ones of these recipes. The recipes of 0.3.0 name textures those atlases
  no longer carry, so an agent working from the 0.3.0 skill should update to
  this version.

## [0.3.0] - 2026-12-02

This version rebuilds the update loop. **The format of the files does not change**:
a file made for 0.2 loads in 0.3, unless it has a `randomness.seed` that is not a
whole number from 0 to 4294967295, or a count with decimals (see "Migrating from
0.2" below). But **every effect looks a little different**: particles are born at
their exact instant, they move by a more exact formula, each one draws its own
random numbers, and seeded effects draw other values than in 0.2. The only new
API is `transform.set` and `transform.traceTo`.

### Changed

- **One step per frame, in seconds.** `timeScale` scales how long each step is,
  not how many there are: an emitter's gate used to receive the time already
  scaled, so slow motion updated in jumps (at a `timeScale` of 0.2, twelve times
  a second at a rate of 60). It is now as smooth as normal speed.
- **`maxUpdateRate` lets a frame that arrives a little early pass**, up to a
  tenth of an interval. Before, a display running at the rate itself skipped
  every frame that came a fraction short and paid for it with a double step on
  the next. At the default rate of 60, a 60 Hz display now steps every frame and
  a 120 Hz one every other frame (a 144 Hz one, every third, as before). The
  price is that the rate can be exceeded by up to a ninth in rare cases (a
  display a little above the rate or a multiple of it, such as 61 to 66 Hz or
  121 to 133 Hz at a rate of 60). The gate loses no time and counts none twice.
- Only an emitter whose own `maxUpdateRate` is lower than the animation's has a
  gate of its own, which counts real time; the other emitters step with the
  animation.
- **A frame of the ticker hands the simulation at most 0.1 s of real time**, or
  one interval of `maxUpdateRate` if that is longer. A tab that comes back from
  the background goes on where it was instead of simulating every second it was
  away in one step. This also applies to `FakeTicker.pump`.
- **The warm-up** (`initialState.simulateTime`) runs through the same step as a
  frame and covers exactly the time asked for, the last step only as long as
  what is left: one second at 60 used to stop one step short.
- A custom `IParticleGroup` gets `syncFrame()` once at the end of each step of
  the animation, and once when the warm-up is over, instead of after each
  emitter's step and each warm-up step.
- **Each particle is born at its own instant inside the step** and advances only
  the time it has lived since. Before, the births of a frame shared one instant
  and advanced the whole step, which drew rings when thousands of particles a
  second left a fast emitter. A `startDelay`, a `duration`, a burst, a `repeat`
  and an `interval` fall at their instant, whatever the frame rate.
- **A step updates the live particles first and then gives the births.** A
  particle that reaches the end of its life dies in that step, instead of being
  drawn one frame more. So within a step, the region and death events of the
  live particles come before the births (before, the other way round), and the
  events of a particle born in the step (its birth, and a region or a death in
  its first moment) come after those of every live one. In the step a particle
  is born, a hook's `onUpdate` gets the particle's age as `elapsedSec`, not the
  whole step.
- What follows from the births at their instant, visible in some effects:
  - A cycle of duration D at rate R gives exactly D × R particles; it used to
    give a few more.
  - A rate that changes over time (Linked, or `spawnRate` set while it plays)
    now emits what the rate adds up to over that time. 0.2 kept the wait for
    the next birth in seconds and, when the rate rose, spent at the new rate
    the time waited at the low one, so it emitted more: never fewer, and up to
    about 14 % more with rates that swing widely.
  - A burst repeated with an `interval` of 0 fires once a step, not once every
    other step. With an `interval` shorter than a step, several cycles fit in
    one step, each with its start and stop events.
  - A particle that lives less than a step may never be drawn. A burst whose
    `lifetime` is not longer than the first step is never seen: sparks of 0.1 s
    vanish whole in a frame of 0.1 s (they used to be drawn once).
  - A kill region acts in the step a particle enters it, and the particle is not
    drawn inside.
  - An emitter's `onFinished` arrives one step earlier.
  - The particles of `ensureAliveCount` move during the `startDelay` (they used
    to stand still).
  - With the particle limit full, the deaths of a step make room for its births,
    so a few more particles are alive.
  - In one step an emitter gives at most 50 000 births and runs at most 1000
    emission cycles. What does not fit is dropped: a rate's surplus used to be
    born in the next steps, and a burst larger than that used to come out whole.
  - The last frame of a particle is no longer the one at its whole life: a curve
    that does not end at 0 (a final color or scale) is not seen at its exact
    final value.
  - A particle object that dies in a step can be reused for a birth of that same
    step. Only code that follows particles by identity across frames notices.
  - If a listener throws in the middle of a step, that step gives no births and
    the emitter's schedule falls one step behind.
- **Each particle draws its values from a generator of its own**, seeded from its
  emitter's seed and its birth number. A particle gets the same values however
  the frames fall, and whatever the other emitters, the other particles or a
  hook's `onUpdate` draw. The emitter's generator keeps only its own draws (its
  start and the arming of each cycle). `killRandom` and the `'random'`
  `spawnStrategy` take their number from the birth that causes them. Seeded
  effects draw other values than in 0.2.
- The `rng` a `ParticleClass` hook or a layer's hook receives: in `onInit` it is
  the particle's own; in `onUpdate` it is one generator shared by the playback,
  so what it draws repeats only with the same sequence of steps, but it never
  changes the birth values of any particle.
- **Every play of a seeded animation is the same**, and so is every `reset()`.
  Before, each playback derived its seed from the animation's and its play
  number, so consecutive plays differed. `play({ seed })` gives one playback
  another seed. A playback's `seed` is the declared one, its `play({ seed })` or
  else the animation's `randomness.seed`, and `undefined` when neither was
  given: then each session varies, `reset()` included.
- A seed passed to `play({ seed })` or `prepare({ seed })` that is not a whole
  number from 0 to 4294967295 (the range of `randomness.seed`) is now ignored and
  reported once through `diagnostics`, with the value and the valid range: the
  playback runs as if no seed had been passed. Before, it was clamped or
  truncated without a word. A file whose `randomness.seed`, of the animation or
  of an emitter, is not such a whole number no longer loads: it is a
  `PerseonConfigError` that names the value and the range, also in
  `perseon validate` and `validateAnimationOptions` (before, `1.5` loaded and
  ran as 1). Valid seeds are taken as before.
- **The position advances by the mean of the velocity** at the start and at the
  end of the step, and damping is solved exactly (the same law as before: a drag
  that grows with the square of the speed). Under acceleration, gravity and wind,
  the same effect lands in the same place at any frame rate; with damping,
  nearly so. The error of 0.2 braked damped particles too much, so damped
  effects now reach farther. How much farther depends on the damping and the
  frame rate: at 60 fps with `damping` 1 and a `dampingFactor` of 1, about 3 to
  5 %, twice that at 30 fps, and much more with larger factors (a
  `dampingFactor` of 3, about 7 to 14 % at 60 fps; of 10, about 24 to 48 %).
  Under gravity a particle now falls exactly ½·g·t²; 0.2 made it fall g·t·dt/2
  more (at 60 fps, about 4 px more after one second under a gravity of 500).
- Point forces are applied as in 0.2: evaluated where the particle is at the
  start of the step, with their whole impulse first. An effect with only point
  forces moves as it did.
- **A rotation, a scale or an alpha follows the same rule**, without the
  forces: the step starts under its `maxVelocity`, its `acceleration` adds, the
  clip acts, and the value advances by the mean of the velocity at the start and
  at the end of the step. With a constant `velocity` it moves exactly as in 0.2.
  With an `acceleration` of its own it now follows `v0·t + ½·a·t²` at any frame
  rate; 0.2 moved it ½·a·t·dt further in the direction of the acceleration (at
  60 fps, after one second with an acceleration of 6 rad/s², 0.05 rad more).
- **Fields that count whole things no longer load with decimals**:
  `emission.count`, `initialState.ensureAliveCount`, `playback.repeat`,
  `capacity.maxAlive`, `capacity.initialPoolSize`, `performance.maxUpdateRate`,
  `performance.warmUpMaxTicks`, and a sprite's `animationFPS` and `startFrame`,
  as a fixed value, the bounds of a Range or the values of a List. Each is a
  `PerseonConfigError` that names the value and the range. A Linked value is
  still worked out while it plays.
- A Range of `emission.count`, `initialState.ensureAliveCount` or
  `playback.repeat` draws a whole number, each from its `min` to its `max` as
  likely (shaped by its `distribution`, if it has one). Before, it drew a number
  with decimals that was rounded up, so a burst of 1 to 20 almost never gave 1.
  It still takes one draw, so nothing else moves, but seeded effects with such a
  Range give other counts.
- Changing one of those fields while a playback lives refuses decimals too:
  `option(path).set()` and the shortcuts `spawnCount`, `repeat`,
  `ensureAliveCount` and `maxPoolSize` throw a `PerseonConfigError` for a fixed
  value, a bound of a Range or a value of a List with decimals, and the
  shortcuts `maxUpdateRate` and `warmUpMaxTicks` report one through
  `diagnostics` and do not apply it (`Infinity` is still no limit). A number out
  of the domain is still clipped, with a warning.
- A Linked `emission.count`, `initialState.ensureAliveCount` or `playback.repeat`
  gives the whole number nearest to what its curve gives (18.3 is 18, 18.5 is
  19). Before, it was rounded up (18.3 gave 19). So a Linked count under 0.5 is
  now 0, and a count of 0 is not a burst: that cycle emits by its `rate`, or
  nothing if it has none, where it used to release one particle.
- **A custom parameter's value is taken according to its type**, for globals and
  locals alike: `discrete` rounds to the nearest whole number before clipping;
  `label` is set from the game only by label name, and a number or an unknown
  name is warned once (`param(id).set`, `animation.param(id).set` and
  `play({ params })` used to accept a number and throw on an unknown label).
  Decimals in a `discrete` or `label` config value are rounded at load with a
  warning; Range draws are uniform over whole numbers and Linked outputs are
  whole numbers inside the domain. No format change.
- **Performance.** The engine no longer allocates memory per particle or per
  birth in its usual paths: values drawn at birth, values over the life of a
  particle, spawn areas, shuffled lists, clamps and modifier stacks. Fewer
  garbage collections while an effect runs.
- Dead particles are taken out in one pass per step, in the emitter and in the
  Pixi 8 group, which applies the removals in its `syncFrame()`; the Pixi 8 and
  Pixi 7 groups reuse the sprites of dead particles instead of creating one per
  birth. With tens of thousands of live particles, or many births and deaths per
  frame, an update costs a fraction of what it did.
- **PixiJS 7: the supported version is the last 7.x release.** The peer range
  of `pixi.js` for PixiJS 7 goes from `^7.0.0` to `^7.4.3`, the only 7.x the
  adapter is tested with. A game on an older 7.x gets a peer dependency warning
  on install; moving to 7.4.3 within PixiJS 7 needs no migration.
- **Pixi 7 and 6: removals are applied at the end of the frame.** In a layer
  whose particles are born at the end of the draw order (the usual case, and
  every layer that spawns at the back), the sprites of dead particles leave the
  container in one pass at the end of the frame instead of one by one, which
  shifted the whole list on each death. With 50 000 particles the frame takes
  less than half the time. The price is visible only to code that inspects the
  container's children in the middle of a frame: the sprites of particles that
  died are still there, hidden, until that pass, and the events of a removed
  child arrive together. A removed particle is never drawn. A layer that
  spawns anywhere else in the order takes sprites out at once, as before.

### Migrating from 0.2

Most games need no change. What to check:

1. **Files that no longer load.** A `randomness.seed` that is not a whole number
   from 0 to 4294967295, and a count (`emission.count`, `ensureAliveCount`,
   `repeat`, the capacity, the `performance` limits, a sprite's `animationFPS`
   and `startFrame`) with decimals, as a value, a Range bound or a List value.
   Write the whole number you want; `npx @silentstatestudio/perseon validate`
   names each one with its path.
2. **Effects that look different.** All of them, a little. Most visibly:
   - seeded effects draw other values, so frames, screenshots or tests recorded
     from a seed have to be taken again;
   - a seeded animation now plays the same every time. To vary it, leave the
     seed out, or give each play its own with `play({ seed })`;
   - damped effects reach farther: a little with the usual damping, a lot with
     a large `dampingFactor`. Check those effects and lower their damping if
     they now go too far;
   - a rotation, scale or alpha with an `acceleration` of its own moves
     ½·a·t·dt less in the direction of that acceleration than in 0.2 (at 60
     fps, a few hundredths of a radian after a second); one with only a
     `velocity` does not change;
   - a fast emitter no longer leaves rings;
   - counts: a cycle gives exactly its duration times its rate, a Range of a
     count draws other numbers, effects whose rate changes over time emit
     somewhat fewer particles, bursts repeated with an `interval` of 0 or
     shorter than a frame fire more often, and very short-lived particles may
     never be drawn.
3. **Code.**
   - A `play({ seed })` with a value that is not a valid seed is ignored with a
     warning (it throws under `diagnostics: 'throw'`).
   - Count shortcuts and `option(path).set()` reject decimals in those fields.
   - A `'label'` parameter set with a number (`param(id).set`,
     `animation.param(id).set`, `play({ params })`) is no longer applied: it
     only warns. An unknown label warns too, instead of throwing. Set labels by
     name.
   - Within a step, deaths are told before births.
   - In the step a particle is born, its `onUpdate` gets the particle's age as
     `elapsedSec`, not the whole step.
   - The `rng` of `onUpdate` is shared by the playback; draw per-particle values
     in `onInit`.
   - A test that pumps one long frame (`fake.pump(1000)`) now advances 0.1 s:
     pump frames of `1000 / 60` instead.
   - For a trail that follows a moving object, call `transform.traceTo(x, y)`
     each frame instead of writing `x` and `y`. Writing them still places the
     origin at once, as before.

### Added

- `transform.set(x, y)` and `transform.traceTo(x, y)`, on the playback, each
  emitter and each layer. `set` places the origin of the emission at once, as
  writing `x` and `y` does. `traceTo` continues the origin's path to a point:
  what is born during the next step is spread along the way, each particle at
  the instant it is born, so a fast-moving trail no longer leaves one clump per
  frame. It can be called several times a step (up to 64 points, shared
  equally), draws no random numbers and allocates nothing after its first call.
  A jump (`set`, or writing `x` or `y`) drops the path; before the playback
  starts, or after it stops, `traceTo` is a jump. Emitters with a lower
  `maxUpdateRate` of their own follow the path too: each particle is placed at
  its instant. Writing `x` and `y` behaves as before.
- **PixiJS 6.** A new entry, `@silentstatestudio/perseon/pixi-v6`, for PixiJS
  6.5 and later 6.x: `Perseon`, `PixiV6Renderer`, `PixiV6ParticleAtlas` and the
  rest of the adapter, with the same five blend modes as the PixiJS 7 adapter
  and no `createPixiApplication`. Atlas frames are published in PixiJS 6's own
  texture cache (`utils.TextureCache`); the atlas has no cache key. The peer
  range of `pixi.js` is now `^6.5.0 || ^7.4.3 || ^8.5.2`.
- **Phaser.** A new entry, `@silentstatestudio/perseon/phaser`, for Phaser 3.90
  and Phaser 4: `Perseon` (built with a scene), `PhaserRenderer`,
  `PhaserParticleAtlas` and the rest of the adapter. It draws one Phaser `Image`
  per particle and needs neither Phaser nor its types installed to load; `phaser`
  is an optional peer dependency, `^3.90.0 || ^4.2.1`. On WebGL it draws four
  blend modes (normal, add, multiply, screen); Phaser's Canvas renderer does not
  tint.
- **Plain WebGL, no renderer library.** A new entry,
  `@silentstatestudio/perseon/webgl`, draws effects on a `<canvas>` of any web
  page with a small WebGL renderer of its own and no dependencies: `Perseon`
  with `createStage(canvas)`, `WebGLParticleAtlas`, `AnimationFrameTicker` and
  the rest. Several effects can share one canvas. It draws six blend modes
  (normal, add, multiply, screen, subtract, exclusion). Where the browser has no
  WebGL it falls back to Canvas 2D by itself, with a warning: slower (about
  6,000 particles at 60 fps on a desktop in Chrome and Edge, about half that in
  Firefox, where the edges of the frames also differ from WebGL), colors
  approximated to 16 levels a channel, and no `subtract`.
  `createStage(canvas, { backend })` chooses, and `stage.backend` tells which
  one drew.
- **Elements of the page, no canvas.** A new entry,
  `@silentstatestudio/perseon/dom`, draws every particle as an element of the
  page, inside an element you give it, with no dependencies: `Perseon` with
  `createStage(element)`, `DomParticleAtlas` and `defineElement`, which turns a
  texture id into text, an emoji, an SVG or any element of your page that the
  CSS can style, and whose particles can take clicks. It is slower than the
  WebGL entry (as a guide, at 60 fps on a desktop in Chrome and Edge, about
  2,500 particles that are an atlas frame or a box of color, 1,500 of text or
  emoji, 1,200 of SVG, and 400 of text or SVG with an animated color; Firefox
  takes about twice as long a frame). Frames of an atlas are not
  tinted in this version. It draws every blend mode but `subtract` as CSS `mix-blend-mode`
  (`add` as `plus-lighter`) against the page under the effect, at about 500
  particles at 60 fps; `subtract` draws as normal. The stage gives its element
  `position: relative` if it was `static`, when the first effect is played, and
  gives it back when it is destroyed. A template function that fails draws empty
  and warns once.

### Fixed

- Slow motion no longer updates in jumps, and a display running at
  `maxUpdateRate` no longer skips frames (see "Changed").
- A particle is no longer drawn one frame after its life is over.
- The warm-up no longer stops one step short of its `simulateTime`.
- A weighted List whose weights add up past 16 777 216 picks each value with its
  share: the running sum is kept in double precision.
- Pixi 8 adapter: particle colors are right on the oldest supported Pixi 8
  releases. On 8.5.2 a tinted particle was drawn with red and blue swapped (a
  red particle came out blue); current Pixi 8 releases were not affected.
- Pixi 7 adapter, atlases: a frame id your game keeps only in Pixi's global
  texture cache is no longer overwritten or removed by an atlas; a spritesheet
  that fails halfway, or a load overtaken by a newer one, leaves nothing behind
  in that cache; taking over an id from another atlas no longer logs a Pixi
  warning; replacing an atlas no longer fails when Pixi cannot unload the old
  image (a warning is logged instead); and invalid atlas data is reported as
  such even when that unload fails too.
- Pixi 7 adapter: with more than 16 383 particles in a layer, the last particle
  of each full buffer was drawn as half a quad on WebGL 2. A layer's buffers now
  hold 16 383 particles each.
- Pixi 7 adapter, atlases: a spritesheet of more than 1000 frames with an
  invalid frame made `load` hang for ever. A sheet is now parsed in one go, so
  it fails with the error instead; loading a very large sheet takes one longer
  step rather than several short ones.
- Pixi 8 adapter, atlases: replacing an atlas no longer fails when Pixi cannot
  unload the old image (a warning is logged instead); invalid atlas data is
  reported as such even when that unload fails too; taking over a frame id from
  another atlas no longer logs a Pixi warning; a spritesheet that fails halfway
  is released; and a spritesheet with more than 1000 frames, one of them
  invalid, now makes `load` fail instead of leaving it pending for ever.

## [0.2.0] - 2026-11-25

This version **breaks the effect format**: a file made for 0.1 does not load in
0.2 until it is exported again or edited by hand (see "Migrating from 0.1"
below, or the [migration guide](https://perseon.dev/docs/migration/0-1-to-0-2/)).
The layer property that names the region that kills its particles is now
`kill`, and the format moves to version 3. The public names that went with the
old property are gone, with no aliases.

### Changed

- **Format version 3.** `ANIMATION_FORMAT_VERSION` is now 3 and a file must carry
  `formatVersion: 3`. A file of format 2 is rejected at load with
  `ParticleAnimationOptions.formatVersion: expected 3, the file declares 2`. The
  engine does not translate older files: format 2 used the key `region`, which
  this version would otherwise ignore, and the particles would silently stop
  dying in their region.
- **`region` is now `kill`.** `ParticleLayerOptions.region` is renamed
  `ParticleLayerOptions.kill`, with the same shape, `{ regionId, behavior }`.
  Its `behavior` values are renamed: `'killInside'` is now `'inside'` and
  `'killOutside'` is now `'outside'`. They kill exactly as before. The option
  path `region` (`option('region')`) is now `kill`.
- Renamed types: `RegionBehavior` is now `KillBehavior`, and `ParticleRegionRef`
  is now `KillOptions`.
- Renamed members of `ParticleItem`: `regionShape` is now `killShape`,
  `regionBehavior` is now `killBehavior`, `regionId` is now `killRegionId`, and
  `wasInsideRegion` is now `wasInsideKillRegion`.
- A layer that still carries `region` is rejected at load (by `createAnimation`
  and `validateAnimationOptions`), at its path (`emitters[0].particles.region`),
  with an error that says the region that kills a layer's particles is named
  in `kill`, with the behavior `'inside'` or `'outside'`. A `kill` or a `region`
  that is present but `null` is rejected too.
- What does not change: the regions themselves (`regions`, `RegionOptions`,
  `describe().regions`, and the playback's `addRegion` and `regionIds`), and the
  events `onRegionEnter` and `onRegionExit`, which still read the region named
  in the layer's `kill` and still carry `regionId` in their payload.
- Documentation: `inside` kills a particle as soon as it touches the area (its
  center or any corner of its bounding box is inside it), not once it is fully
  inside, as the comment on the type used to say. The code always did this. And
  `behavior` is required: there is no default.

### Removed

- The types `RegionBehavior` and `ParticleRegionRef`, the option path `region`
  and the `ParticleItem` members `regionShape`, `regionBehavior`, `regionId` and
  `wasInsideRegion`, replaced by the names above. There are no aliases.

### Migrating from 0.1

The simplest way is to export the effect again from Perseon Particle Studio,
which writes format 3. To change a file of format 2 by hand:

1. Set `formatVersion` to `3`.
2. In every particle layer that has a `region`, rename the key to `kill`.
3. In it, change `"behavior": "killInside"` to `"inside"` and
   `"behavior": "killOutside"` to `"outside"`.

Before (format 2):

```json
{
    "formatVersion": 2,
    "regions": [{ "id": "Ground", "area": { "center": { "x": 0, "y": 300 }, "width": 800, "height": 40 } }],
    "emitters": [
        {
            "emission": { "rate": 40 },
            "particles": {
                "texture": "drop",
                "region": { "regionId": "Ground", "behavior": "killInside" }
            }
        }
    ]
}
```

After (format 3):

```json
{
    "formatVersion": 3,
    "regions": [{ "id": "Ground", "area": { "center": { "x": 0, "y": 300 }, "width": 800, "height": 40 } }],
    "emitters": [
        {
            "emission": { "rate": 40 },
            "particles": {
                "texture": "drop",
                "kill": { "regionId": "Ground", "behavior": "inside" }
            }
        }
    ]
}
```

In code, rename `region` to `kill` in the layer options you build, the option
path `region` to `kill`, the types `RegionBehavior` and `ParticleRegionRef` to
`KillBehavior` and `KillOptions`, and the `ParticleItem` members to `killShape`,
`killBehavior`, `killRegionId` and `wasInsideKillRegion`. A package exported for
0.1 also asks for the engine `^0.1.x` in its `manifest.json`: export it again
for 0.2.

### Added

- `validateAnimationOptions`, in `@silentstatestudio/perseon/authoring`: checks
  an animation file the way the engine checks it when it loads it, without a
  renderer, a browser or Pixi. It takes the JSON text or the parsed object, never
  throws because of what the file contains, and returns `ok` with the parsed
  animation, its warnings and the texture ids it names, or the first error with
  its `path` and `message`. Given `textures`, it also warns about every texture
  id the host lacks. Its types are `AnimationValidationResult`,
  `AnimationValidationIssue` and `ValidateAnimationOptions`.
- The JSON Schema of the format, as `@silentstatestudio/perseon/schema.json` and
  at https://perseon.dev/schema/perseon-animation-v3.schema.json, for code
  editors and tools that read JSON. It knows every field and rejects unknown
  ones; ranges, unique ids and references between parts are checked by the
  validator.
- A command line: `npx @silentstatestudio/perseon validate <animation.json>`.
  It checks the file the way the engine does and also warns about every key the
  format does not have, which the engine ignores, naming the key that was
  probably meant. `--atlas <atlas.json>` (repeatable) warns about every texture
  the animation names that no atlas has; `--json` prints the result as JSON;
  `-h`/`--help` prints the usage. It exits with 0 when the file loads (warnings
  do not change that), 1 when it does not, and 2 for a wrong use or a file it
  cannot read.
- An agent skill inside the package, in `skills/perseon/`: a guide to the format
  for AI agents, the workflow (start from a recipe, validate, fix, repeat), ten
  validated recipes and a reference of every field and range. The
  [README](README.md) says how to give it to an agent.

### Fixed

- A load error caused by a missing required field now names that field. An
  emitter without `particles`, a curve without `points` or `segmentBends`, a
  shape or a point force without its `center` or `position`, a random list entry
  without its `value`, and other such cases used to fail with an error about the
  engine's internals. Only the message and the `path` of these errors change,
  for configs that already failed to load: nothing that loaded stops loading.

## [0.1.1] - 2026-11-24

No behavior or format changes: an effect made for 0.1.0 runs unchanged.

### Changed

- License: the package is now distributed under the PolyForm Perimeter License
  1.0.1 instead of its previous custom license. It may be used, modified and
  redistributed for any purpose, in personal and commercial projects, except to
  provide others with a product that competes with Perseon Engine. The code is
  source-available. Version 0.1.0 keeps the license it was published with.
- Every built JavaScript file now starts with the license notice.
- Documentation: every exported symbol and public member now carries a TSDoc
  comment, shown by editors and in the API reference. Several comments that
  described the behavior wrongly were corrected. No behavior changed.
- `package.json`: `repository` no longer declares a `directory` (the engine is
  the root of its public repository), and the package declares `packageManager`.
- The [README](README.md) gives a support address and points to how to
  contribute.

### Removed

- The type `ExternalForcesForEmitterUse`, exported as a type by every entry
  except `authoring` and `testing`. It was an internal leftover that nothing
  used; the `ExternalForces` class replaced it.

## [0.1.0] - 2026-11-16

First release. Everything below is new, so this entry describes what the package
is rather than what changed in it. The [README](README.md) has the full guide.

### Entry points and requirements

- `@silentstatestudio/perseon` and `@silentstatestudio/perseon/core`: the engine,
  with no rendering library (`PerseonIntegration`, `PerseonPlayback`,
  `parseAnimationOptions`, `PerseonConfigError`, and the animation, emitter,
  layer, particle and handle classes).
- `@silentstatestudio/perseon/pixi-v8` and `@silentstatestudio/perseon/pixi-v7`:
  `Perseon` for each Pixi major, with the same API, plus the renderer, ticker and
  atlas helpers (`PixiV8ParticleAtlas` / `PixiV7ParticleAtlas`, `textureFromSource`).
  `createPixiApplication` and `resolveRendererBackend` are v8 only.
- The adapters also export as values `PerseonAnimation`, `PerseonPlayback`,
  `Emitter`, `ParticleLayer`, `ParticleItem` and the handles `ParameterHandle`,
  `LocalDefaultHandle` and `LocalParameterHandle`. Each is the same class as in the
  root, so `instanceof` works whichever entry it was imported from. Every entry but
  `authoring` and `testing` exports the types of the format and the render
  interfaces (`ITicker`, `IRenderer`).
- `@silentstatestudio/perseon/authoring`: for tools that write animations, not for
  games. The domains of every field, the catalogs a Linked parameter reads from
  (sources, triggers, blend modes, curve presets, `option()` paths),
  `ANIMATION_FORMAT_VERSION`, `WARM_UP_MIN_STEP_SECONDS`, `compileCurveSegments`,
  `sanitizeName` and the checks an editor runs.
- `@silentstatestudio/perseon/testing`: `FakeTicker`, `FakeRenderer`,
  `FakeRenderNode` and `FakeParticleGroup`, to test a game without Pixi.
- `pixi.js` is an optional peer dependency (`^7.0.0 || ^8.5.2`; Pixi 8.5.0 and
  8.5.1 are left out). The engine itself imports no rendering library.
- Node 18 or later. ES2022, shipped as ESM and CommonJS, with type declarations.

### Playing animations

- Three levels: `Perseon` (the integration, one per app), `PerseonAnimation` (one
  compiled config, paid once at load) and the playback (one showing of it, pooled).
  The template holds a frozen copy of the config.
- `animation.play(options)` fires and forgets: at its natural end the instance goes
  back to the pool. `animation.prepare(options)` returns a stopped playback you can
  customize, then `start()`; it stays yours until `release()`. `autoRelease` sets
  who owns the instance at the end, with those defaults.
- Playback control: `start()` (emits unless given `false`; goes on after `pause()`),
  `pause()`, `reset()`, `stop()`, `release()`, `destroy()`. Every end is told once,
  to `onFinished` and to the `finished` promise (which never rejects), with a
  `reason`: `'completed'`, `'stopped'`, `'released'`, `'destroyed'` or
  `'hostDestroyed'`.
- A handle carries a generation: once its instance goes back to the pool,
  `alive` is `false` and every call on it is a no-op with a diagnostic.
- Play options: `parent`, `x`, `y`, `seed`, `params`, `transform`, `timeScale`,
  `emit`, `autoRelease`. `new PerseonPlayback` builds one without a pool.
- An emitter the game closes (`spawn = false`), or one started with
  `start(false)`, does not reopen by itself, even with repeats left.
- A call that arrives while the instance is in its tick (from a listener or a
  `ParticleClass` hook) is queued and applied at the end of that tick; a restart
  chain that goes past 64 rounds is cut with a warning.

### Customizing an instance

- `param(id)` for a local parameter and `option(path)` for any field of the config,
  on a playback, an emitter or a layer. Both have `get`, `set`, `reset`, `current`
  and `describe`. `set(number | label)` pins a local; `set(config)` replaces a
  strategy, validated whole before anything changes.
- `describe().stage` says when a change is read: `immediate`, `tick`, `birth`,
  `cycle`, `session` or `construction`.
- `animation.param(id)` sets the default of a local for the instances prepared
  afterwards; `animation.describe()` lists globals, locals, events, emitters,
  layers, point forces and regions.
- Shortcuts that persist: emitter setters (`spawnRate`, `spawnDuration`, `repeat`,
  ...) and playback ones (`gravity`, `damping`, `wind`, `windVector`,
  `addPointForce`, `updatePointForce`, ...). Layers take `gravityFactor`,
  `dampingFactor`, `windFactor` and `pointForceFactors.<id>`; a layer without a
  factor is not affected by that force.
- `maxUpdateRate` and `warmUpMaxTicks` on the playback and on each emitter;
  `effectiveMaxUpdateRate` and `effectiveWarmUpMaxTicks` on the emitter.
- `visible` on emitters and layers: hidden only stops drawing, and the emitter
  still spawns, simulates and fires its events.

### Particle classes

- `EmitterOptions.ParticleClass` takes a subclass of `ParticleItem`, given in code
  (a JSON file cannot carry it). It overrides `onInit` (at birth) and `onUpdate`
  (every tick), and `reset()`, calling `super.reset()`, for state of its own. A
  layer's config takes the same two hooks as functions.
- A hook receives the `particle`, its `emitter` (`ParticleHookEmitter`: `id` and
  `playback` with `start`, `stop` and `param`) and `rng` (`ParticleHookRandom`,
  the emitter's seeded generator).
- `ParticleItem` reserves the names the engine uses: `init`, `updatePhysics`,
  `updateEnvironment`, `updateTexture`, `layer`, `mem`, `bornX` and `bornY`.
  Declaring any of them in a subclass is a compile error.

### Parameters

- Locals are declared at the root of the animation with a mode (Fixed, Range,
  List or Linked) and a `sampleScope`: `'playback'`, `'emitter'` or `'particle'`.
- Globals are values of the game, with no modes: `perseon.setGlobalParameter(id,
  value)` reaches every animation that declares them, before or after they exist.
  `NaN` and `Infinity` throw.
- A value can be Linked to another parameter through a Bezier curve, and can carry
  a stack of modifiers driven by a waveform modulator (`sine`, `square`,
  `sawtooth`, `triangle`, `noise` or `custom`). Linked values evaluate in
  dependency order and read from the same level or above.
- Names are 1 to 50 characters and unique; ids of emitters, regions and point
  forces cannot contain a dot.

### Events

- Layers and emitters bind named events to triggers (`onSpawn`, `onDeath`,
  `onRegionEnter`, `onRegionExit`, `onEmitStart`, `onEmitStop`, `onFinished`).
- Listen at three levels, each call returning an `Unsubscribe`: `pb.on`,
  `animation.on` and `perseon.on`. Delivery is synchronous. `pb.on` and
  `animation.on` throw on a name the animation does not declare.
- The payload is a `PerseonEvent`: `particle` is a read-only copy
  (`ParticleSnapshot`) with `toObject()`, not the live particle.

### Space and composition

- Transforms: `playback.transform`, each emitter's and each layer's, of `{ x, y }`,
  move where new particles are born. Containers handle scale, rotation and the
  movement of the whole effect.
- Motion levels (position, rotation, scale, alpha, each with its velocity) compose
  as `stack(base + accumulator)`: a Linked or modulated level does not discard the
  ones below it or the forces. Integration is semi-implicit.

### Time

- `timeScale` scales the simulated step of one playback. Seeded randomness
  (xorshift128) gives the same sequence for the same seed, on a new or a recycled
  instance.
- A frame delta that is not a finite, non-negative number of milliseconds
  advances nothing and is reported once; a delta of 0 is ignored silently.
- The warm-up (`initialState.simulateTime`) steps in slices of at least 1 ms
  (`WARM_UP_MIN_STEP_SECONDS`), capped by `warmUpMaxTicks`.
- `Infinity` as "no limit" for `maxUpdateRate` and `warmUpMaxTicks` is taken by
  the setters only; a config cannot hold it.

### Diagnostics and errors

- A config the format does not accept is a `PerseonConfigError` with a `path`,
  at `createAnimation`, `parseAnimationOptions` and `set`. A failed `set` changes
  nothing.
- At load, the `path` is the field in the file (`emitters[1].emission.rate`);
  regions, point forces and parameters are named by id
  (`ParticleAnimationOptions.regions['water']...`). A value of the wrong shape is
  never a bare `TypeError` or `RangeError`: the error underneath is the `cause`.
- Loading checks the structure: a random list needs at least one value;
  `capacity.maxAlive`, `capacity.initialPoolSize`, `randomness.seed` and
  `performance` take plain numbers; emitter values and locals do not take the
  `{ base, modifiers }` form of layers; emitter ids and layer ids within an
  emitter are non-empty and unique, and event names unique; a modulator needs a
  known `shape`; color stops cannot go backwards; a polygon has at least 3 points;
  the format's booleans and strings must be of their type.
- A `"__proto__"` key is rejected, by `createAnimation` and by `set`. Unknown keys
  are ignored.
- Recoverable misuse (a stale handle, a number clipped to its domain, a global of
  the wrong type) follows `diagnostics: 'warn' | 'throw' | 'silent'` on `Perseon`.

### File format and textures

- A config file is plain JSON carrying `formatVersion: 2`; one without it, or with
  another version, is rejected. `parseAnimationOptions` loads it from text or from
  a parsed object.
- A texture source is a cache id: an atlas frame, or a URL once `Assets.load` has
  cached it. Resolution is synchronous and never fetches. `textureFromSource`
  resolves string ids only; anything else is `Texture.EMPTY`.
- `PixiV8ParticleAtlas` / `PixiV7ParticleAtlas` load an atlas image and its data
  and publish its frames. Each atlas needs its own `cacheKey`: `load` throws,
  publishing nothing, when that key holds anything but the atlas's own sheet, or
  when a frame id is already an entry of the game. An image the game had loaded
  before is never unloaded by an atlas.

### Renderers

- A renderer reports what it can do through `IRendererCapabilities`. Pixi v8 draws
  all fourteen blend modes; the ten advanced ones need `useBackBuffer: true` on
  WebGL. Pixi v7 draws the fixed-function modes and reports the rest as
  `unsupported`.
- `Perseon` accepts any `ITicker`; a Pixi `Ticker` is recognized by its members.

### Known limits

See "Known limits" in the [README](README.md).

[0.3.1]: https://github.com/silentstatestudio/perseon/releases/tag/v0.3.1
[0.3.0]: https://github.com/silentstatestudio/perseon/releases/tag/v0.3.0
[0.2.0]: https://github.com/silentstatestudio/perseon/releases/tag/v0.2.0
[0.1.1]: https://github.com/silentstatestudio/perseon/releases/tag/v0.1.1
[0.1.0]: https://www.npmjs.com/package/@silentstatestudio/perseon/v/0.1.0
