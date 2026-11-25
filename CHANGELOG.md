# Changelog

Notable changes to `@silentstatestudio/perseon`. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[semantic versioning](https://semver.org/spec/v2.0.0.html), with the usual `0.x`
caveat that a minor bump may still break, until `1.0.0` says otherwise. The
first entry, 0.1.0, had nothing to compare with, so instead of `Added` or
`Changed` it describes the package, grouped by area.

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

[0.2.0]: https://github.com/silentstatestudio/perseon/releases/tag/v0.2.0
[0.1.1]: https://github.com/silentstatestudio/perseon/releases/tag/v0.1.1
[0.1.0]: https://www.npmjs.com/package/@silentstatestudio/perseon/v/0.1.0
