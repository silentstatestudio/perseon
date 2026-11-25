# Perseon Engine

A particle engine for PixiJS on the web, written in TypeScript. The simulation is
renderer-agnostic; PixiJS v8 and v7 adapters ship with it.

## Features

- **Compile once, play many.** An animation config is compiled into closures when
  you load it, so playing one is cheap enough to do per impact.
- **Pooled playbacks.** A one-shot returns itself when it ends; a long-lived one
  is yours to stop.
- **Customizable per instance.** Change a value, a node or a whole strategy on
  one playback, before or while it runs, without touching the others.
- **Renderer-agnostic core.** The engine knows nothing about PixiJS; adapters
  implement a small rendering interface.
- **Authored in Perseon Particle Studio**, the editor, exported as plain JSON,
  played by your game.

## Installation

<!-- readme-sync: not-tested (shell command) -->
```bash
npm install @silentstatestudio/perseon
```

- **PixiJS:** `pixi.js` is an optional peer dependency, `^7.0.0 || ^8.5.2`. Your
  app installs and controls the PixiJS version; the core has no runtime
  dependency on it. On v8, 8.5.0 and 8.5.1 are left out: destroying a particle
  group throws there (fixed in 8.5.2). The v7 adapter works from 7.0.0.
- **Node:** 18 or later, for tooling, tests and SSR. The package is ES2022, ships
  as ESM and CommonJS, and carries its type declarations.
- **TypeScript:** the subpaths (`/pixi-v8`, `/testing`…) are declared through
  `package.json#exports`, so their types need `moduleResolution` `"bundler"`,
  `"node16"` or `"nodenext"`; with `"node"` (`node10`) they do not resolve.

## Quick start

The whole script of a page with PixiJS v8, as an ES module (it uses top-level
`await`): a fountain of sparks in the middle of the canvas. Any small image will
do as `spark.png`.

```ts
import { Application, Assets } from 'pixi.js'
import { Perseon } from '@silentstatestudio/perseon/pixi-v8'

const app = new Application()
await app.init({ width: 800, height: 600 })
document.body.appendChild(app.canvas)

// Once loaded, the URL is a texture id a config can name.
await Assets.load('spark.png')

const perseon = new Perseon({ ticker: app.ticker })
const sparks = perseon.createAnimation({
    formatVersion: 3,
    emitters: [
        {
            emission: { rate: 40 },
            particles: {
                texture: 'spark.png',
                lifetime: 1,
                kinetics: { velocity: { angle: { min: 0, max: Math.PI * 2 }, magnitude: 120 } },
                alpha: { value: 1, velocity: -1 },
            },
        },
    ],
})
sparks.play({ parent: app.stage, x: 400, y: 300 })
```

A game rarely writes a config by hand: Perseon Particle Studio, the editor,
exports it as a JSON file ([Loading a config file](#loading-a-config-file)),
together with the atlas its texture ids name ([Textures](#textures)).

On v8, `createPixiApplication(options)` creates and initializes the `Application`
for you, preferring WebGPU and falling back to WebGL, and resolves to
`{ app, backend }`. `preferWebGPU: false` asks for WebGL; an explicit Pixi
`preference` takes precedence over `preferWebGPU`, and every other option goes to
`app.init` untouched.

## Usage

```ts
import { Perseon } from '@silentstatestudio/perseon/pixi-v8'

// Once in the app: the integration owns the renderer, and gives every playback
// a single callback on your ticker.
const perseon = new Perseon({ ticker: app.ticker })

// Once per kind of effect — this is the expensive call, so it belongs with
// asset loading.
const explosion = perseon.createAnimation(explosionConfig)
const thruster = perseon.createAnimation(thrusterConfig)

// As often as you like. A one-shot needs no bookkeeping: when it runs out it
// detaches itself and goes back in the pool.
explosion.play({ parent: world, x: hit.x, y: hit.y })

// Or wait for it. `finished` resolves and never rejects.
const done = explosion.play({ parent: world, x, y }).finished

// A continuous effect is held and stopped by you.
const left = thruster.play({ parent: ship, x: -12, y: 8 })
left.stop()
```

`ticker` is optional (Pixi's `Ticker.shared` by default). A Pixi `Ticker` is
recognized by its members (`deltaMS`, `deltaTime`, `elapsedMS`, `speed`, `add`,
`remove`, `addOnce`, `start`, `stop`) rather than with `instanceof`, so an
`app.ticker` from a second copy of pixi.js in the bundle is still wrapped. The
bundle should still hold one copy of pixi.js: textures resolve through the
`Assets` the package imports. Any other object is taken as an `ITicker`
(`add(fn)` and `remove(fn)`), and its callbacks must receive the delta in
milliseconds.

### The three levels

|                    | what it is                                 | how many               | cost          |
| ------------------ | ------------------------------------------ | ---------------------- | ------------- |
| `Perseon`          | the integration — your renderer and ticker | one per app            | negligible    |
| `PerseonAnimation` | the template: one compiled config          | one per kind of effect | paid at load  |
| playback           | the instance: one showing of it            | many                   | pooled, cheap |

The template never changes after `createAnimation`: it holds a frozen copy of
the config. Everything you customize lives in an instance, and goes back to
factory when the instance returns to the pool. The one thing a template lets you
set is the default value of a local parameter ([below](#template-defaults)).

### Loading a config file

The editor exports plain JSON. `parseAnimationOptions` turns a file (text or a
parsed object) into options, with readable errors for a file that is not an
animation:

```ts
import { parseAnimationOptions } from '@silentstatestudio/perseon/pixi-v8'

const loaded = parseAnimationOptions(text)
const explosion = perseon.createAnimation(loaded)
```

`text` is the content of the file, from `fetch` or an import. The file must carry
`formatVersion: 3`; one without it, or with another version, is rejected. Like
any config, it is validated whole: `createAnimation` throws at load, rather than
at the first `play()` in the middle of a game. What it throws, and where it says
the file is wrong, is in [Diagnostics and errors](#diagnostics-and-errors).

### Textures

A config names textures by **id** — an id you registered beforehand, an atlas
frame typically. Resolution is synchronous and happens as particles spawn, so
the loader never fetches anything: it looks the id up in the renderer's asset
cache and nothing else. An id that resolves to nothing becomes an empty texture,
which renders as nothing at all — so load the atlas that was exported alongside
the animation, and load it **before** the animation resolves those ids.

The editor exports an atlas as a `.png` and a `.json` pair. `PixiV8ParticleAtlas`
loads it and publishes its frames, so the ids in the config resolve:

```ts
import { PixiV8ParticleAtlas } from '@silentstatestudio/perseon/pixi-v8'

const atlas = new PixiV8ParticleAtlas()
const atlasData = await fetch('effects/particles.json').then((response) => response.json())
await atlas.load('effects/particles.png', atlasData)
const frameIds = atlas.frameIds // the ids a config may name
```

`load(image, data)` takes the image as a URL or as a `Texture` of yours, and the
spritesheet data. A second `load` on the same atlas replaces what it had, and
`destroy()` unpublishes it. The spritesheet itself is kept in `Assets.cache` under
the atlas's `cacheKey`, `PARTICLE_ATLAS_CACHE_KEY` unless you give one:
`new PixiV8ParticleAtlas('effects')`. Each atlas needs its own `cacheKey`: `load`
throws, publishing nothing, if the key already holds an entry that is not that
atlas's own sheet (another atlas, or something your game stored there). So to
load again under the same keys with new atlas objects, `destroy()` the old ones
first. On v7, `PixiV7ParticleAtlas` does the same and
takes v7's spritesheet data. If you republish an atlas while animations use it,
call `perseon.renderer.clearTextureCache()` so the ids resolve against the new one.
The [Known limits](#known-limits) say how frame ids and images are shared.

A URL is not an exception, it is just an id you have to load first:

```ts
await Assets.load('https://cdn.example.com/smoke.png')
// the URL is a cache id now, and a config may name it like any other
```

## Prepare, start, release

`play(options)` is `prepare(options).start(options.emit ?? true)`, with one
difference: who owns the instance when it ends by itself (`autoRelease`, [below](#play-or-prepare-autorelease)).
Split it when the instance needs something before it begins:

```ts
const pb = impact.prepare({
    parent: world,
    x: hit.x,
    y: hit.y,
    params: { damage: weapon.damage },
    autoRelease: true,
})
const chunk = pb.getEmitter('debris')!.getLayer('chunk')!
chunk.option('texture').set(MATERIAL[hit.material].texture)
chunk.option('color.value').set(MATERIAL[hit.material].tint)
pb.start()
```

`prepare` takes an instance from the pool (or builds one), mounts it and applies
`x`, `y`, `seed`, `params`, `transform`, `timeScale` and `autoRelease`. Nothing is drawn yet.
`start()` begins the session, so what you customized is already there when the
first particle is rolled and the warm-up runs. `start()` with no argument emits,
like `play()`; `start(false)` begins without emitting.

Controlling a session:

- **`pause()`** freezes it; **`start()`** goes on where it was. `start()` on a
  playback that is already running does nothing, and says so through
  `diagnostics`.
- **`reset()`** starts the session over without ending it: no end is told, and
  `finished` keeps waiting for the real one. Running, it begins again from its
  seed, with the `emit` of its `start()`, and keeps running; paused, the session
  is left empty and stays paused until `start()`; stopped, it only clears.

How an instance ends. Every end is told once, with its `reason`, to the
`onFinished` listeners and to `finished` alike:

- **By itself** (`'completed'`). Every emitter exhausted and no particle alive.
  With `autoRelease` (the default of `play()`) the instance goes back to the
  pool; without it (the default of `prepare()`) it is left stopped and yours.
- **`stop()`** (`'stopped'`). Stops updating and clears the session, also from a
  pause; the instance stays yours, and `start()` begins a new session.
- **Closing the emitters.** `emitter.spawn = false` (or `play({ emit: false })`)
  stops emitting and lets the live particles fade. The session does not end: an
  emitter closed by you is not exhausted. Nor does it reopen by itself, even with
  repeats left: one you closed, or that began with `start(false)`, emits again
  when you set `spawn = true`.
- **`release()`** (`'released'`). Back to the pool at once. Call it when the
  effect has faded, or when the game object that held it is gone.
- **`destroy()`** (`'destroyed'`), or the container it draws under destroyed by
  you (`'hostDestroyed'`): the instance is destroyed, not pooled.

```ts
const trail = fx.play({ parent: world })
trail.emitters.forEach((e) => (e.spawn = false)) // stop emitting; the live ones fade
setTimeout(() => trail.release(), 300) // and back to the pool
```

### Play or prepare: `autoRelease`

`autoRelease` says whether the instance goes back to the pool when it ends by
itself. It is an option of `play` and `prepare`, and a property of the playback.

- **`play()`: `true`.** Fire and forget: at its end the instance goes back to
  the pool, and the handle you kept is over.
- **`prepare()`: `false`.** The playback is the game's. At its end it is left
  stopped (`isRunning` false, `isFinished` true, off the ticker), the handle
  stays alive, and `start()` plays it again as a new session, with what you set
  on it. It goes back to the pool with `release()`, or when you set
  `autoRelease = true` (at once, if it has already ended).

```ts
const shot = muzzle.prepare({ parent: gun })
shot.start() // and again at every shot, once the last one ended
shot.release() // when the gun goes away
```

A one-shot you split with `prepare` to customize it wants `autoRelease: true`,
or it waits for your `release()`. `stop()` never gives the instance back,
whatever `autoRelease` says. Set on a playback that is over, `autoRelease` does
nothing and says so. A playback built with `new PerseonPlayback` has no pool: its
natural end always leaves it stopped, for `start()` to play it again.

### The handle

Every `prepare()` and `play()` returns a new handle, and the handle carries a
generation. When the instance goes back to the pool the generation moves on: the
old handle has `alive === false`, and whatever you ask of it is a no-op with a
diagnostic. A late `stop()` cannot reach whoever owns the instance now.

```ts
const pb = fx.play({ parent: world })
pb.release()
const stillMine = pb.alive // false
pb.stop() // does nothing, and says so
```

What a handle gives you — `param` and `option` handles, emitters and layers,
`transform`, the functions `on` returns — carries the same generation and dies
with it. Hold a handle only while you own the instance: until it finishes (with
`autoRelease`), or until you `release()` it.

## Customizing an instance

Two verbs. `param(id)` is a local parameter declared at the root of the
animation. `option(path)` is any field of the config, on the playback, an emitter
or a layer. Both return a handle with `get()`, `set()`, `reset()`, `current` and
`describe()`.

```ts
pb.param('power').set(0.9) // a number pins the value
pb.option('externalForces.gravity').set(300) // a node takes the shape it has in the JSON
pb.start()
pb.param('power').reset()
```

- **`param(id).set(number | label)`** pins the value of a local: no draw, no
  Linked evaluation, clipped to its domain. `set(config)` replaces its strategy
  instead. The last call wins.
- **`option(path).set(config)`** takes the shape the JSON has at that path. It
  validates everything before it touches anything, copies what you give it, and
  clips numbers out of their domain with a warning. `get()` returns a copy.
- **`reset()`** removes the pin and the replacement. A local goes back to its
  template default, if it has one, else to the config.

A particle-scoped local belongs to each particle: pinning it, unpinning it or
changing it with `set(config)` reaches only the particles born afterwards, and the
live ones keep their value (a Linked one keeps its Linked). To have them all share
a value from the start, pin it before `start()`. `param(id).set(config)` takes
effect at the next draw of its scope: the next showing, the next emission cycle or
the particles born after it, for every emitter that reads it.

A change takes effect the next time the engine reads that node, so it reaches
live particles only if the node is read every tick. `describe().stage` says when:

| stage          | read                              | examples                                                                                                                                          |
| -------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `immediate`    | now                               | `performance.*`, a pinned local, `eventBindings`                                                                                                  |
| `tick`         | every tick                        | gravity, wind, damping, point forces, regions, `emission.rate` and `duration` (Fixed or Linked), `maxVelocity`, a Linked or modulated layer value |
| `birth`        | when a particle is born           | `lifetime`, `texture`, `color.value`, motion values, force factors                                                                                |
| `cycle`        | when an emission cycle arms       | `emission.count`, `playback.interval`, Range or List `rate`                                                                                       |
| `session`      | when `start()` begins the session | `startDelay`, `repeat`, `initialState.*`, a local drawn once per playback                                                                         |
| `construction` | when the instance is built        | `randomness.*`, `capacity.initialPoolSize`, `blendMode`                                                                                           |

`construction` nodes belong to the template: a `set` on them in an instance
throws. A Linked source must be of the same level as the node or above (playback,
emitter, layer, particle): an emitter cannot read a particle field.

```ts
const gravityStage = pb.option('externalForces.gravity').describe().stage // 'tick'
const drawnStage = pb.param('power').describe().stage // 'session': drawn once per playback
pb.param('power').set(0.9)
const pinnedStage = pb.param('power').describe().stage // 'immediate': a pinned value is read now
```

The emitter setters (`spawnRate`, `spawnDuration`, `repeat`…) and the playback
ones (`gravity`, `damping`, `wind`, `windVector`, `addPointForce`,
`updatePointForce`…) are shortcuts for `set`, and they persist:

```ts
pb.getEmitter('debris')!.spawnDuration = 3
```

A number out of its domain is clipped, with a warning:

```ts
pb.param('power').set(5) // domain is [0, 1]: it becomes 1, with a warning
```

`maxUpdateRate` and `warmUpMaxTicks`, on the playback and on an emitter, warn
through `diagnostics` when you give them `0` or a negative number, and leave the
value as it was. "No limit" is `Infinity`, through these setters (a config
cannot hold it). On the playback, the getter returns the value in force, which
is also the ceiling of every emitter's. On an emitter, `undefined` inherits the
playback's, and `option('performance.maxUpdateRate').reset()` goes back to the
template's; its getter returns what was assigned (or `undefined`), and the value
in force, the lower of its own and the playback's, is the emitter's
`effectiveMaxUpdateRate` and `effectiveWarmUpMaxTicks`.

Emitter, region and point force ids cannot contain a dot, so that
`option('pointForces.toCounter.position')` is never ambiguous; parameter names can,
and are used with `param(id)`. A layer's `pointForceFactors.<id>` also works for a
point force the instance added with `addPointForce`: a point force affects no layer
without a factor, so set one on the layers it should reach. Gravity, damping and wind
work the same way: a layer without `gravityFactor`, `dampingFactor` or `windFactor`
is not affected by that force.

The cost of a `set` is paid when you call it, not in `start()`: it recompiles
what it changes. An instance that goes back to the pool is as the factory left
it, so customizing every showing means paying it every time.

### Template defaults

`animation.param(id)` sets the default of a local for the instances prepared
**after** it. It takes a number or a label, and has `get()` and `reset()`:

```ts
fx.param('power').set(0.2)
const after = fx.prepare({ parent: world })
```

A default is a pinned value. On a Range or List local it makes every instance
that inherits it a constant; to draw again in one instance, give it a full
strategy with `set`.

### Locals and globals

A **local** is declared once at the root of the animation, with a mode (Fixed,
Range, List, Linked) and when it is drawn: `sampleScope` is `'playback'` (once
per showing), `'emitter'` (once per emission cycle) or `'particle'` (once per
particle). The game customizes it per instance with `param(id)`.

A **global** is a value of the game, such as `playerHealth` or `rain`. It has no
modes. You set it on `Perseon`, and every animation that declares it listens:

```ts
perseon.setGlobalParameter('rain', 80)
rain.windVector = { angle: 0, magnitude: 40 }
```

You may set a global before or after the animation exists. One that no animation
declares is not told: the game sets its state, and who reads it is not its
business. What is told ([below](#diagnostics-and-errors)), by each animation that
declares the global and once per animation and global, is a value it cannot take:
a label for a number global or a number for a label one, and a label it does not
know (in both cases that animation keeps the global's `value`), or a number out of
its domain (clipped to it). `NaN` and `Infinity` throw a `PerseonConfigError`.

```ts
perseon.setGlobalParameter('rian', 80) // nobody declares 'rian': it is kept, and nothing is told
perseon.setGlobalParameter('rain', 'heavy') // warns: 'rain' is a number, the animation keeps its value
```

A parameter name is 1 to 50 characters, unique among globals and locals, and
different from every field a Linked can read.

## Events

An animation names its events, and layers and emitters bind them to a trigger
(`onSpawn`, `onDeath`, `onRegionEnter`, `onRegionExit`, `onEmitStart`,
`onEmitStop`, `onFinished`). You listen at three levels, with the same payload:

```ts
const stopListening = pb.on('hit', ({ particle }) => sfx.play(`pb ${particle!.parentX}`))
fx.on('hit', ({ target, animation }) => sfx.play(target === pb && animation === fx ? 'animation' : '?'))
perseon.on('hit', ({ emitter, layer }) => sfx.play(`${emitter.id}/${layer?.id}`))
pb.start()
```

| level          | hears                           | lasts                                    |
| -------------- | ------------------------------- | ---------------------------------------- |
| `pb.on`        | that playback                   | until the instance goes back to the pool |
| `animation.on` | every playback of the animation | until `destroy()`                        |
| `perseon.on`   | every animation                 | until `destroy()`                        |

Each returns an `Unsubscribe`. Delivery is synchronous, at the point of the loop
where the trigger happens, from playback to animation to `Perseon`. The payload is
`{ name, trigger, target, animation, emitter, layer, regionId, particle }`:
`target` is the handle of the playback, and `particle` a **copy** of the particle
at that moment (only for particle triggers). The copy is one per event, shared by
its listeners and read-only: its fields are getters, so assigning one throws, and
`{ ...particle }` sees none of them. To copy the data, `event.particle.toObject()`
(a plain object of your own); `JSON.stringify(event.particle)` works too.

`pb.on` and `animation.on` throw on a name the animation does not declare, and
list the ones it does. `perseon.on` does not check.

```ts
pb.on('hti', () => undefined) // throws, and lists the events that exist: "Its events: hit."
```

## Space: transform and coordinates

An animation has its own space, with its root node wherever you mount it.
**Every coordinate the engine takes or gives is in that space**: the transform,
regions, point forces and `particle.x`/`particle.y`. `particle.parentX`/`parentY`
add the playback's `x` and `y`. The emitter never moves.

The playback, each emitter and each layer have a `transform` of `{ x, y }`, `{ 0, 0 }`
by default. It moves **where new particles are born**:

<!-- readme-sync: not-tested (a formula, not code) -->
```text
birth position = the layer's position (point, area or list)
               + layer.transform + emitter.transform + playback.transform
```

```ts
const trail = fx.prepare({ parent: world, x: 100, y: 0 })
trail.transform.x = ship.x
trail.transform.y = ship.y
trail.getEmitter('debris')!.transform.x = 1
trail.getEmitter('debris')!.getLayer('chunk')!.transform.x = 2
trail.start()
```

It does not move nodes or live particles, and it does not scale or rotate:
resizing, turning or moving the whole effect is the job of the container
(`parent`, the `x`/`y` of the playback, or one of your own). A trail is an
animation mounted in the world whose transform follows the ship: one number per
frame, whatever the shape of `kinetics.position`.

## Composition

A level of motion (position, rotation, scale and alpha, each with its value and
its velocity) is composed, not replaced:

<!-- readme-sync: not-tested (a formula, not code) -->
```text
value = stack(base + accumulator)
```

- **base** is the strategy of the level: drawn at birth (Fixed, Range, List) or
  read each tick (Linked).
- **accumulator** is what the level below integrates. In `kinetics.velocity` it
  also gathers the forces whose factor the layer declares: gravity, wind, damping
  and point forces.
- **stack** is the modifiers of the level, applied to the composed value.

So a Linked velocity does not cancel gravity, a modifier acts on the final value
and not on the base, and acceleration moves a particle with or without
`velocity`. Integration is semi-implicit: acceleration into velocity, the
`maxVelocity` clip, velocity into position.

Three cases that look different from a plain read of the config:

- An alpha pulse with a `multiply` modifier and a negative `velocity` fades
  out.
- A rotation wobble with `add` and a `velocity` spins and wobbles.
- A `multiply` modifier on `magnitude` also brakes what gravity has
  accumulated. A magnitude of 200 upwards, modulated by `1 - lifeProgress`, with
  gravity 500, rises about 33 px and stops. That is by design, with no exception
  for the velocity.

On polar vectors (`{ angle, magnitude }`) the base is polar and the accumulator
is cartesian. The stack of `angle` turns the final vector, so a wobble of `angle`
also swings the fall due to gravity; the stack of `magnitude` scales its length.

## Time

`timeScale` multiplies the simulated step of one playback. The `maxUpdateRate`
gate works in real time, and what passes is scaled. `pause()` is unchanged.

```ts
const slow = fx.play({ parent: world, timeScale: 0.2 })
const normal = fx.play({ parent: world })
slow.timeScale = 0.5
```

A frame whose delta is not a finite, non-negative number of milliseconds (`NaN`,
`Infinity`, a negative number, or a Pixi 8 `Ticker` forwarded by mistake instead
of its `deltaMS`) advances nothing, and `diagnostics` reports it once. A delta
of 0 is ignored silently. It matters only for an `ITicker` of your own built on
a Pixi 8 ticker, whose listeners receive the ticker: forward `ticker.deltaMS`.

The warm-up (`initialState.simulateTime`) runs inside `start()`, in slices of at
least 1 ms (`WARM_UP_MIN_STEP_SECONDS`, in `@silentstatestudio/perseon/authoring`).
At a `maxUpdateRate` of 1000 Hz or less the slices are the clock's own; above it,
`Infinity` included, the same `simulateTime` takes at most
`ceil(simulateTime / 0.001)` ticks. `warmUpMaxTicks` caps them.

## Describing an animation

`animation.describe()` returns the globals, the locals (with their
`sampleScope`), the events, the emitters and layers by id, and the ids of point
forces and regions. A debug panel needs nothing else:

```ts
const { globalParameters, localParameters, events, emitters, pointForces, regions } = boom.describe()
for (const p of localParameters) guiApi.add(p.label, p.domain, (v) => live.param(p.id).set(v))
```

Each control drives the instance, not the animation. A parameter handle describes
itself too: `path`, `kind`, `stage`, `strategy`, `mode`, `domain`, `overridden`,
`pinned` and `active`.

## Diagnostics and errors

Two kinds of failure, two answers.

**A config Perseon rejects** is a `PerseonConfigError`, always: when a config is
loaded (`createAnimation`, `parseAnimationOptions`) and when `set` receives
something the format does not have. `path` says where, and a failed `set` changes
nothing.

```ts
import { PerseonConfigError } from '@silentstatestudio/perseon/pixi-v8'

try {
    pb.option('externalForces.gravity').set('heavy' as never)
} catch (error) {
    if (error instanceof PerseonConfigError) console.warn(error.path, error.message)
}
```

At load, `path` is the field in the file, `emitters[1].emission.rate` or
`performance.maxUpdateRate`, except that regions, point forces and parameters
are named by their id: `ParticleAnimationOptions.regions['water'].area.radius`,
`ParticleAnimationOptions.pointForces['p1'].strength`. A value of the wrong shape
is reported the same way, never as a bare `TypeError` or `RangeError`; the error
underneath, if there was one, is its `cause`. A `"__proto__"` key is rejected, by
`createAnimation` and by `set`. Unknown keys are ignored.

Besides types and domains, loading checks the structure: a random list needs at
least one value; `capacity.maxAlive`, `capacity.initialPoolSize`,
`randomness.seed` and `performance` take plain numbers; emitter values and locals
take a number, a Range, a List or a Linked, but not the `{ base, modifiers }`
form, which only layers understand; emitter ids (optional) and layer ids within
an emitter are non-empty and unique, and event names are unique; a modulator
needs a known `shape`; color stops cannot go backwards; a polygon has
at least 3 points; and the booleans and strings of the format (a point force's
`enabled`, a sprite animation's `textures` and `animationLoop`, a label
parameter's `domain`) must be booleans and strings.

**A recoverable misuse** follows the `diagnostics` option of `Perseon`: a stale
handle, a number clipped to its domain, a global set to a value of the wrong type
or to a label its animation does not know, a Linked source that resolves to nothing.

| `diagnostics`      | does                                                       |
| ------------------ | ---------------------------------------------------------- |
| `'warn'` (default) | prints it once per animation, with the `Perseon - ` prefix |
| `'throw'`          | throws an `Error` with that message                        |
| `'silent'`         | drops it                                                   |

```ts
const strict = new Perseon({ ticker, diagnostics: 'throw' })
strict.createAnimation(rainConfig) // declares the global 'rain', a number
strict.setGlobalParameter('rain', 'heavy') // throws an Error that starts with "Perseon - "
```

## Particle classes

A `ParticleClass` extends `ParticleItem` to give its particles state and
behavior of their own. Override `onInit` (once, when a particle is born) and
`onUpdate` (every tick it lives), as methods or arrow-function fields; if the
subclass keeps state of its own, override `reset()`, call `super.reset()` and
clear that state there, because the engine pools particles and reuses them.

A hook may read every field of the particle and write its visual and physical
state (`x`, `y`, `velocityX`, `alpha`, `tint`…). A subclass cannot take over the
engine's own names: `init`, `updatePhysics`, `updateEnvironment` and
`updateTexture` (what the engine does with a particle) and `layer`, `mem`,
`bornX` and `bornY` (its per-particle state) are reserved, and declaring any of
them, with any visibility, is a compile error. In plain JavaScript nothing
checks it, so do not use those names there either.

What a hook receives is valid for that call and that playback: `emitter.id`,
`emitter.playback` (`start`, `stop`, `param`; a `start()` or `stop()` asked from
a hook applies at the end of the tick) and `rng`, the emitter's seeded generator.
Draw from it instead of `Math.random`, so a playback with the same `seed` replays
identically. Kept after the playback is over, `emitter.playback` is over too and
does nothing; the `particle` object is reborn as another particle after it dies,
so keep what you need from it, not the particle.

The class goes on the emitter, in code, since a JSON file cannot carry it:

```ts
import { ParticleItem } from '@silentstatestudio/perseon/pixi-v8'
import type { ParameterInitOptions } from '@silentstatestudio/perseon/pixi-v8'

class Spark extends ParticleItem {
    public override onInit({ particle, rng }: ParameterInitOptions) {
        particle.tint = rng.next() < 0.5 ? 0xffcc00 : 0xff6600
    }
}

const sparks = perseon.createAnimation({
    ...sparkConfig,
    emitters: sparkConfig.emitters.map((emitter) => ({ ...emitter, ParticleClass: Spark })),
})
```

A layer can declare the same two hooks as functions, `onInit` and `onUpdate` in
its config.

## Operations inside a listener

A lifecycle operation (`start`, `stop`, `reset`, `release`, `pause`, `destroy`,
`spawn`) or a `set` aimed at the instance that is **in its tick** is queued. That
covers a listener, the hooks of a [`ParticleClass`](#particle-classes), and
everything `start()` runs (draws, warm-up). Reads are immediate, and so are operations on other instances.

- **When.** The queue is applied at the end of the same tick, in the same
  frame and before the render, in the order it was asked.
- **What you see inside.** Still the state of before: `isRunning` is `true` after
  a `stop()` asked in the listener.
- **The tick goes on.** Asking is not stopping: the rest of the tick runs, so
  several deaths in the same tick fire the listener several times.

```ts
pb.on('hit', ({ target }) => {
    target.stop() // applied when this tick ends
    inside = target.isRunning // still true here
})
pb.start()
```

If the tick spawns ten particles, `hit` is heard ten times and the `stop()` is
asked ten times. React once with a flag:

```ts
let handled = false
pb.on('hit', ({ target }) => {
    if (handled) return // the other spawns of this tick come here too
    handled = true
    target.stop()
})
```

Calling `play()` from a listener is safe: the new playback runs from the next
frame.

What the operations ask in turn is applied right after them, in the same tick.
A listener that restarts its playback on an event the restart itself
brings back would never end, so the chain has a limit of 64 rounds: past it what
the operations asked is dropped (what was asked in the tick itself is still
applied), the playback is left as the last operation left it, and `diagnostics`
warns once. The warning names the emitters of the animation, the last event, the
operations that formed the round (`stop() + start()`) and how to fix it:

```ts
// the warm-up kills particles, 'gone' fires on their death, and each restart does it again
pb.on('gone', ({ target }) => {
    target.stop()
    target.start()
})
pb.start() // returns, running, with a deferral warning
```

Restart from an event the restart does not bring back, or react only once with a
flag as above.

## Testing a game

`@silentstatestudio/perseon/testing` holds the doubles the engine's own tests run on. `Perseon` takes
any ticker, so a test pumps the frames itself:

```ts
import { Container } from 'pixi.js'
import { Perseon, type PerseonPlayback } from '@silentstatestudio/perseon/pixi-v8'
import { FakeTicker } from '@silentstatestudio/perseon/testing'

const fake = new FakeTicker()
const testPerseon = new Perseon({ ticker: fake })
const fx = testPerseon.createAnimation(gameConfig)
const playback: PerseonPlayback = fx.play({ parent: new Container() })
fake.pump(1000 / 60)
```

Nothing moves until you pump, and a frame of `1000 / 60` advances the simulation
by that much. `FakeRenderer`, also in `@silentstatestudio/perseon/testing`, serves tests that need no
Pixi at all, together with `@silentstatestudio/perseon/core`; `FakeRenderNode` and
`FakeParticleGroup` are the parts it builds, for a test that inspects what it drew.

## Authoring tools

`@silentstatestudio/perseon/authoring` is for tools that write animations, not for games. It holds
the domains of every field, the catalogs a Linked reads from, `sanitizeName`, the
catalog of `option()` paths, `WARM_UP_MIN_STEP_SECONDS` and the format stamp:

```ts
import { ANIMATION_FORMAT_VERSION, OPTION_PATH_CATALOG } from '@silentstatestudio/perseon/authoring'

const stamp = { formatVersion: ANIMATION_FORMAT_VERSION }
const layerPaths = OPTION_PATH_CATALOG.layer.map((entry) => entry.path)
```

### Using Perseon with AI

The package carries what an AI agent needs to write effects that load:

- **A command** that checks a file the way the engine does when it loads it, without a browser:
  `npx @silentstatestudio/perseon validate effect.json`. `--atlas atlas.json` (repeatable) also warns
  about every texture id no atlas has, and `--json` prints the result as JSON. It also warns about every
  key the format does not have, which the engine ignores, and names the key that was probably meant
  (`unknown key 'lifeTime' ... did you mean 'lifetime'?`). It exits 0 when the file loads (warnings do
  not change that), 1 when it does not, and 2 for a wrong use or a file it cannot read.
- **The same check in code**, `validateAnimationOptions` from `@silentstatestudio/perseon/authoring`,
  which takes the text or the parsed object and returns the first error with its path.
- **The JSON Schema** of the format, as `@silentstatestudio/perseon/schema.json` and at
  https://perseon.dev/schema/perseon-animation-v3.schema.json, for code editors and tools that read JSON.
  It knows every field and rejects unknown ones; the ranges and the references between parts are the
  validator's.
- **An agent skill**, in `skills/perseon/`: a guide to the format in terms of what each parameter does on
  screen, the workflow (start from a recipe, validate, fix, repeat), ten validated recipes and a reference
  of every field and range. To give it to an agent that reads skills, copy
  `node_modules/@silentstatestudio/perseon/skills/perseon` into the agent's skills folder (for example
  `.claude/skills/perseon` in your project), or take the same folder from the source repository. Other
  agents can be pointed at its `SKILL.md`.

## Entry points

| import                                 | what it holds                                                                                                                                                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@silentstatestudio/perseon`           | the engine, with no rendering library: `PerseonIntegration`, `PerseonPlayback` for hosts without a pool, `parseAnimationOptions`, `PerseonConfigError`, the classes and handles, the types     |
| `@silentstatestudio/perseon/core`      | the same engine, named explicitly                                                                                                                                                              |
| `@silentstatestudio/perseon/pixi-v8`   | `Perseon` for PixiJS v8, `parseAnimationOptions`, `PerseonConfigError`, the renderer and its parts, `PixiV8ParticleAtlas`, `textureFromSource`, `createPixiApplication`, the classes and types |
| `@silentstatestudio/perseon/pixi-v7`   | `Perseon` for PixiJS v7, with the same engine classes and types, its renderer and `PixiV7ParticleAtlas`                                                                                        |
| `@silentstatestudio/perseon/authoring` | domains, catalogs and checks for tools that write animations                                                                                                                                   |
| `@silentstatestudio/perseon/testing`   | `FakeTicker`, `FakeRenderer` and the parts it builds, `FakeRenderNode` and `FakeParticleGroup`                                                                                                 |

The classes `Perseon` hands back (`PerseonAnimation`, `PerseonPlayback`,
`Emitter`, `ParticleLayer`, `ParticleItem`, and the handles `ParameterHandle`,
`LocalDefaultHandle` and `LocalParameterHandle`) are values in every entry but
`authoring` and `testing`, and the same class in each, so `instanceof` works
whichever you import. The adapters also export the types of their options and
members, such as `ITicker` and `IRenderer`, and the engine's: `OptionStage`,
`OptionStrategy`, `OptionNodeKind`, `CustomParameterSampleScope`, the event
triggers and `DiagnosticsPolicy`, among the rest of the format.

Each integration exports its own `Perseon`, under the same name and with the same
`Perseon` API, so moving between backends is changing one import line:

<!-- readme-sync: not-tested (a diff of one import line) -->
```diff
-import { Perseon } from '@silentstatestudio/perseon/pixi-v8'
+import { Perseon } from '@silentstatestudio/perseon/pixi-v7'
```

What differs is what that host has to hand over (a ticker, for both Pixi majors)
and what the renderer can draw. v7 has no `createPixiApplication` or
`resolveRendererBackend`, and it draws only the fixed-function blend modes
(`normal`, `add`, `multiply`, `screen` and `subtract`): it reports the rest as
`unsupported`, and they draw as `normal`. Everything above the renderer is shared,
so the backends cannot drift.

## Known limits

**Layers cannot be interleaved across emitters.** Each emitter owns one render
node and creates its layers' groups inside it, in order, so the draw order of
`Emitter A [layer 1, layer 2]` + `Emitter B [layer 3, layer 4]` is exactly
1, 2, 3, 4. Drawing layer 3 between layer 1 and layer 2 is not expressible: it
would have to leave the node-per-emitter hierarchy. Split the effect into more
emitters if you need a different order.

**Advanced blend modes need the back buffer on WebGL.** On Pixi v8 the ten modes
that are not fixed-function (Overlay, Color Dodge…) read what is already drawn,
and WebGL only keeps that with `useBackBuffer: true`. Without it Pixi warns and
the layer draws as `normal`. Pass it when you create the application:
`createPixiApplication({ useBackBuffer: true })`. WebGPU needs nothing. Each
advanced layer costs a full-screen pass per instance while it has live particles.
Under a filter on an ancestor with a reduced `filterArea`, the advanced pass
reads outside that filter's intermediate texture and is not supported: use the
fixed-function modes inside such filters.

**One base image per layer.** A particle layer can only draw textures that share
the same base image (the same atlas or source texture); particles from different
base images need separate layers.

**Atlas frame ids are global.** Every atlas frame is published as a global,
unprefixed key in `Assets.cache`. If an id is already used by an entry you put
there yourself (your own spritesheet, for instance), `load` throws and publishes
nothing, so keep your own ids distinct from the atlas frame ids. Between Perseon
atlases there is no such restriction: when two atlases publish the same id, the
last one to publish wins it, and the other leaves it alone when it is replaced or
destroyed.

**Who owns an atlas image.** An image URL that `Assets` already had loaded before
`atlas.load(url, data)` belongs to your game: `destroy()` and replacing the atlas
never unload it. An image the atlas loaded itself is unloaded when no atlas holds
it any more, so two atlases on the same URL share it safely.

**Seeded results hold within a version.** The same `seed` gives the same particles
on the same version of the package. Across `0.x` versions the sequence may change:
do not store frames or tests that depend on it across an upgrade.

## Status

Work in progress. The API may change until the first stable release; the
[changelog](CHANGELOG.md) records each version. Website: <https://perseon.dev>.
Source and issues: <https://github.com/silentstatestudio/perseon>.
Support: <contact@silentstatestudio.com>. To contribute, read
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

Perseon Engine is source-available and free to use, under the
[PolyForm Perimeter License 1.0.1](LICENSE.md). You may use it, modify it and
redistribute it for any purpose, in personal and commercial projects, except to
provide others with a product that competes with Perseon Engine. Keep the license
and its copyright notice with any copy you pass on. Every JavaScript file of the
package starts with the license notice in a header comment; if your bundler strips
comments, keep the notice in your product's credits or in a third-party notices file.
