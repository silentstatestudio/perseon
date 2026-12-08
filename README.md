# Perseon Engine

**[Website](https://perseon.dev)** · **[Documentation](https://perseon.dev/docs/)** · **[Perseon Particle Studio](https://studio.perseon.dev)**

![Perseon: precise 2D particle authoring for artists, ready for PixiJS, Phaser, HTML5 Canvas and HTML DOM games. A particle effect glows beside the text.](https://perseon.dev/social/perseon-en.png)

A particle engine for the web, written in TypeScript. It plays on PixiJS and
Phaser, or with neither, in a plain `<canvas>` of any page, or as elements of
the page itself. The simulation is renderer-agnostic; PixiJS v8, v7 and v6
adapters, one for Phaser 3 and 4, one that draws with WebGL, or Canvas 2D
without it, on a page with no library at all, and one that draws every particle
as an element of the page, ship with it.

## Features

- **Compile once, play many.** An animation config is compiled into closures when
  you load it, so playing one is cheap enough to do per impact.
- **Pooled playbacks.** A one-shot returns itself when it ends; a long-lived one
  is yours to stop.
- **Customizable per instance.** Change a value, a node or a whole strategy on
  one playback, before or while it runs, without touching the others.
- **Renderer-agnostic core.** The engine knows nothing about PixiJS; adapters
  implement a small rendering interface.
- **Authored in [Perseon Particle Studio](https://studio.perseon.dev)**, the editor, exported as plain JSON,
  played by your game.

## Installation

<!-- readme-sync: not-tested (shell command) -->

```bash
npm install @silentstatestudio/perseon
```

- **PixiJS:** `pixi.js` is an optional peer dependency, `^6.5.0 || ^7.4.3 || ^8.5.2`. Your
  app installs and controls the PixiJS version; the core has no runtime
  dependency on it. On v8, 8.5.0 and 8.5.1 are left out: destroying a particle
  group throws there (fixed in 8.5.2). The v7 adapter supports the last 7.x release (7.4.3), and the
  v6 adapter from 6.5.0, the release where `Spritesheet.parse()` started
  returning a promise.
- **Phaser:** `phaser` is an optional peer dependency, `^3.90.0 || ^4.2.1`. The
  `/phaser` entry does not import it, and you do not need Phaser, or its types,
  installed to import the entry: it takes what it needs from the scene you pass
  it. Phaser 3 and Phaser 4, WebGL and Canvas, are the same entry.
- **No library:** the `/webgl` entry draws with the WebGL of the browser and has
  no peer dependency: see [Plain WebGL](#plain-webgl).
- **No canvas:** the `/dom` entry draws each particle as an element of the page,
  with no peer dependency either: see [Elements of the page](#elements-of-the-page).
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

`ticker` is optional (Pixi's `Ticker.shared` by default). On Phaser there is no
ticker to pass: see [Phaser](#phaser). On a plain page the clock is the
browser's animation frames: see [Plain WebGL](#plain-webgl) and
[Elements of the page](#elements-of-the-page). A Pixi `Ticker` is
recognized by its members (`deltaMS`, `deltaTime`, `elapsedMS`, `speed`, `add`,
`remove`, `addOnce`, `start`, `stop`) rather than with `instanceof`, so an
`app.ticker` from a second copy of pixi.js in the bundle is still wrapped. The
bundle should still hold one copy of pixi.js: textures resolve through the
`Assets` the package imports (on v6, through the `utils.TextureCache` of the
pixi.js the package imports). Any other object is taken as an `ITicker`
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

On Phaser, `PhaserParticleAtlas`: see [Phaser](#phaser). On a plain page,
`WebGLParticleAtlas`: see [Plain WebGL](#plain-webgl). With the DOM entry,
`DomParticleAtlas` and `defineElement`: see [Elements of the page](#elements-of-the-page).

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
takes v7's spritesheet data. On v6, `PixiV6ParticleAtlas` does too, with one
difference: PixiJS 6 has no global asset cache to file a sheet under a key, so
it has no `cacheKey` argument. It publishes the frames in `utils.TextureCache`, and the
sheet is `atlas.spritesheet`. If you republish an atlas while animations use it,
call `perseon.renderer.clearTextureCache()` so the ids resolve against the new one.
The [Known limits](#known-limits) say how frame ids and images are shared.

A URL is not an exception, it is just an id you have to load first:

```ts
await Assets.load('https://cdn.example.com/smoke.png')
// the URL is a cache id now, and a config may name it like any other
```

PixiJS 6 has no `Assets`: there, `await Texture.fromURL(url)` registers the URL
in `utils.TextureCache`, and `PixiV6ParticleAtlas` loads its image the same way.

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
  Linked evaluation. What it takes depends on the local's type (see
  [Parameter types](#parameter-types)). `set(config)` replaces its strategy
  instead. The last call wins.
- **`option(path).set(config)`** takes the shape the JSON has at that path. It
  validates everything before it touches anything, copies what you give it, and
  clips numbers out of their domain with a warning. On a field that counts whole
  things (a burst's `count`, `repeat`, `ensureAliveCount`, `capacity.maxAlive`,
  the `performance` limits, a sprite's `animationFPS` and `startFrame`) a number
  with decimals is rejected instead, as in a file; so is it by the shortcuts of
  those fields. `get()` returns a copy.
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

### Parameter types

What a value of a global or a local becomes depends on its `type`, and is the
same whether it comes from `setGlobalParameter`, `param(id).set`,
`animation.param(id).set` or `play({ params })`:

| type           | what it takes from the game                                                       |
| -------------- | --------------------------------------------------------------------------------- |
| `'continuous'` | a number, clipped to its domain                                                   |
| `'discrete'`   | a number, rounded to the nearest whole number (1.5 is 2, -0.5 is 0), then clipped |
| `'label'`      | the name of one of its labels, never a number                                     |

A clip is told once, a rounding is not. A value a parameter cannot take is told
once: a number for a `'label'` parameter, a label for a number one, or a name the
parameter does not declare (the warning names the label it got and the ones there
are). A global then goes back to the `value` its animation declares, as if the game
had not set it; a local keeps the value it had, the last one set or what its
strategy gives. `NaN` and `Infinity` throw a `PerseonConfigError`. For a `'label'`
local `mood` with the labels `calm` and `angry`, `set('angry')` pins it and
`set(1)` or `set('happy')` warn and leave it as it was; for a `'discrete'` local,
`set(2.6)` pins 3.

`current` of a `'label'` local is always the name of its label. In the config a
label is stored as its index: a `'label'` local's Fixed value, List values and
Range ends are indexes, and a `'discrete'` one's are whole numbers. A file with
decimals there still loads: they are rounded, with a warning. Under
`diagnostics: 'throw'` that warning is an error, so such a file does not load
there. A Range of a `'discrete'` or `'label'` parameter draws each whole number
between its ends as likely, and what a Linked computes for one is rounded and kept
inside its domain. A `'discrete'` domain with no whole number in it (0.2 to 0.8)
holds the whole number nearest to its `min`, and the load warns about it.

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
**after** it. It takes a value as `param(id).set` does (see
[Parameter types](#parameter-types)), and has `get()` and `reset()`:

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
know (in both cases that animation's global goes back to the `value` it declares,
as if the game had not set it), or a number out of
its domain (clipped to it). A `'discrete'` global rounds a number to the nearest
whole number first, and a `'label'` one is set by name
([Parameter types](#parameter-types)). `NaN` and `Infinity` throw a `PerseonConfigError`.

```ts
perseon.setGlobalParameter('rian', 80) // nobody declares 'rian': it is kept, and nothing is told
perseon.setGlobalParameter('rain', 'heavy') // warns: 'rain' is a number, so it goes back to the value the animation declares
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
where the trigger happens, from playback to animation to `Perseon`. Within a
step, the particles that were alive come first, with their regions and deaths,
and then the particles born in the step, each with its birth and whatever its
first moment brings. The payload is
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

There are two ways to move it, and the difference shows when the origin moves
fast:

- **`transform.set(x, y)`**, or writing `x` and `y`: _places the origin here at
  once_. Everything born afterwards is born at that point, so an origin placed
  once a frame leaves one clump of particles per frame. Use it to teleport an
  effect.
- **`transform.traceTo(x, y)`**: _continues the origin's path to here_. What is
  born during the next step is spread along the way from where the origin was,
  each particle at the instant it is born, so a trail stays continuous at any
  speed. Call it once a frame, or several times for a curved path: the points
  share the step equally, up to 64 of them. It draws no random numbers, so a
  seeded playback given the same calls in the same steps repeats itself.

A jump cuts the path: after `set`, or a write of `x` or `y`, the next
`traceTo` starts from the new point. Before the playback starts, and after it
stops, `traceTo` is the same as `set`. The way is kept as points in time for as
long as an emitter may still ask for them, so an emitter with a lower
`maxUpdateRate` of its own, which steps by several frames at once, still places
each particle at its instant.

```ts
const exhaust = fx.play({ parent: world })
// Every frame, before the update: the births of the frame spread from the last point to this one.
exhaust.transform.traceTo(ship.x, ship.y)
// Through a portal: what is born next starts at the exit, with no trail across the screen.
exhaust.transform.set(portal.x, portal.y)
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
`velocity`. Each step, the point forces act on the velocity first, as one
impulse; then acceleration, gravity and wind add half before and half after the
damping, which is solved exactly, and the `maxVelocity` clip acts last. The
position advances by the mean of the velocity at the start and at the end of the
step. Under acceleration, gravity and wind the position does not depend on the
frame rate: the same effect lands in the same place at 30 and at 60 frames per
second. With damping it nearly does, within a pixel or two even when strongly
damped. Point forces work as they always did, and still depend on
it.

Rotation, scale and alpha follow the same rule, without the forces: the step
starts under `maxVelocity`, the acceleration adds, the clip acts, and the value
advances by the mean of the two velocities. Under a constant acceleration they
do not depend on the frame rate either; with a constant velocity they move
exactly `velocity · dt` each step.

Three cases that look different from a plain read of the config:

- An alpha pulse with a `multiply` modifier and a negative `velocity` fades
  out.
- A rotation wobble with `add` and a `velocity` spins and wobbles.
- A `multiply` modifier on `magnitude` also brakes what gravity has
  accumulated. A magnitude of 200 upwards, modulated by `1 - lifeProgress`, with
  gravity 500, rises about 35 px and stops. That is by design, with no exception
  for the velocity.

On polar vectors (`{ angle, magnitude }`) the base is polar and the accumulator
is cartesian. The stack of `angle` turns the final vector, so a wobble of `angle`
also swings the fall due to gravity; the stack of `magnitude` scales its length.

## Time

A playback takes one step per frame of the ticker, and the step is the real time
of the frame, in seconds, times the playback's `timeScale`. `timeScale` scales
how long each step is, not how many there are, so slow motion stays as smooth as
normal speed. `pause()` is unchanged.

```ts
const slow = fx.play({ parent: world, timeScale: 0.2 })
const normal = fx.play({ parent: world })
slow.timeScale = 0.5
```

`maxUpdateRate` (60 unless the config says otherwise) caps the steps per second.
The real time of the frames accumulates until about one interval has passed, and
then one step carries all of it, so the effect moves at the same speed on any
display: at 60, a 60 Hz display steps every frame, a 120 Hz one every other frame
and a 144 Hz one every third, 48 steps a second. A frame that arrives a little
early (up to a tenth of an interval) still passes, so a display at the rate
itself no longer skips frames; the price is that the rate can be exceeded by up
to a ninth in rare cases (a display a little above the rate or a multiple of it,
such as 61 to 66 Hz or 121 to 133 Hz at a rate of 60). An emitter whose own `maxUpdateRate` is
lower than the animation's steps at its own cadence, also in real time; the
other emitters step with the animation.

A frame of the ticker hands the simulation at most 0.1 s of real time, or one
interval of `maxUpdateRate` if that is longer. A tab that comes back from the
background after seconds goes on where it was, instead of throwing every
particle across the screen in one step; the time beyond is not simulated.

Each particle is born at its own instant inside the step and advances only the
time it has lived since, so a stream stays continuous at any frame rate, and a
`startDelay`, a `duration`, a burst or a repeat falls at its instant, not at the
next frame. In a step the live particles go first: one that reaches the end of
its life dies in that step and is not drawn again. Then the step's particles are
born. In one step an emitter gives at most 50 000 births and runs at most 1000
emission cycles; what does not fit is dropped.

A frame whose delta is not a finite, non-negative number of milliseconds (`NaN`,
`Infinity`, a negative number, or a Pixi 8 `Ticker` forwarded by mistake instead
of its `deltaMS`) advances nothing, and `diagnostics` reports it once. A delta
of 0 is ignored silently. It matters only for an `ITicker` of your own built on
a Pixi 8 ticker, whose listeners receive the ticker: forward `ticker.deltaMS`.

The warm-up (`initialState.simulateTime`) runs inside `start()`, through the same
step as a frame, and covers exactly that time: steps of one interval of
`maxUpdateRate`, the last one only as long as what is left. Except the last,
they are at least 1 ms long (`WARM_UP_MIN_STEP_SECONDS`, in `@silentstatestudio/perseon/authoring`):
at a `maxUpdateRate` of 1000 Hz or less the steps are the rate's own; above it,
`Infinity` included, the same `simulateTime` takes at most
`ceil(simulateTime / 0.001)` ticks. `warmUpMaxTicks` caps them. The warm-up is
not scaled by `timeScale`.

### Randomness and replays

Every session of a playback runs on a seed: the one given to `play({ seed })` or
`prepare({ seed })`, or else the animation's `randomness.seed`. When neither is
declared, each session draws a new one, so an unseeded effect looks different
every time it plays, and again after a `reset()`. With a seed, every play and
every `reset()` of it is the same. An emitter with `randomness.seedMode` seeds
itself instead: `'fixed'` always uses its own `seed`, and `'auto'` varies every
session whatever the animation declares. Without it, an emitter derives its seed
from the playback's.

Each particle draws its values from a generator of its own, seeded from its
emitter's seed and its birth number. The tenth particle of an emitter gets the
same values however the frames fall, and whatever the other emitters, the other
particles or a hook's `onUpdate` draw.

So a seeded effect shows the same particles, born at the same instants with the
same values, whatever frame rate the game runs at, and they move the same to the
eye. It is not the same to the last digit between two machines that step at
different rates. A difference can show with point forces, very thin kill regions
crossed by fast particles, an emitter whose particle limit is full, an emission
rate that changes within a frame, a Linked or modulated velocity (of the
position, a rotation, a scale or an alpha) with nothing under it, and, by very
little, one with an acceleration or forces under it, the step in which a velocity reaches its `maxVelocity` or an alpha or
a scale reaches the end of its range, particles that live less than a step (drawn at one rate, never at another), what
a hook's `onUpdate` does or draws, and what the game moves by hand.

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
`randomness.seed` and `performance` take plain numbers, and a `randomness.seed`
(of the animation or of an emitter) a whole number from 0 to 4294967295; the fields
that count whole things (`emission.count`, `initialState.ensureAliveCount`,
`playback.repeat`, the capacity, `performance` and a sprite's `animationFPS` and
`startFrame`) take whole numbers, also as the bounds of a Range or the values of a
List, a Range of a count draws a whole number, and a Linked count is the whole
number nearest to what its curve gives (18.3 is 18, 18.5 is 19); emitter values and locals
take a number, a Range, a List or a Linked, but not the `{ base, modifiers }`
form, which only layers understand; emitter ids (optional) and layer ids within
an emitter are non-empty and unique, and event names are unique; a modulator
needs a known `shape`; color stops cannot go backwards; a polygon has
at least 3 points; and the booleans and strings of the format (a point force's
`enabled`, a sprite animation's `textures` and `animationLoop`, a label
parameter's `domain`) must be booleans and strings.

**A recoverable misuse** follows the `diagnostics` option of `Perseon`: a stale
handle, a number clipped to its domain, a global or a local set to a value of the
wrong type or to a label it does not declare, a `'discrete'` or `'label'` value
with decimals in a config (rounded), a Linked source that resolves to nothing.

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
a hook applies at the end of the tick) and `rng`, a seeded generator. In
`onInit` it is the particle's own: its numbers depend only on the emitter's seed
and the birth number. In `onUpdate` it is one generator shared by the playback:
what you draw repeats only with the same sequence of steps and depends on which
other particles drew before, but it never changes the birth values of any
particle. Draw from it instead of `Math.random`, so a playback with the same
`seed` replays identically. Kept after the playback is over, `emitter.playback` is over too and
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

(On Phaser, `new Perseon({ scene, ticker: fake })`; on a plain page,
`new Perseon({ ticker: fake })`. Drawing needs a browser (WebGL, or Canvas 2D
without it, or the elements of a page for the DOM entry); making the integration and playing an animation without a stage do
not.)

Nothing moves until you pump, and a frame of `1000 / 60` advances the simulation
by that much. As with any ticker, one frame advances it by 0.1 s at most: to
simulate a second, pump sixty frames rather than one of `1000`. `FakeRenderer`, also in `@silentstatestudio/perseon/testing`, serves tests that need no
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
  screen, the workflow (start from a recipe, validate, fix, repeat), twelve validated recipes and a reference
  of every field and range. To give it to an agent that reads skills, copy
  `node_modules/@silentstatestudio/perseon/skills/perseon` into the agent's skills folder (for example
  `.claude/skills/perseon` in your project), or take the same folder from the source repository. Other
  agents can be pointed at its `SKILL.md`.

## Entry points

| import                                 | what it holds                                                                                                                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@silentstatestudio/perseon`           | the engine, with no rendering library: `PerseonIntegration`, `PerseonPlayback` for hosts without a pool, `parseAnimationOptions`, `PerseonConfigError`, the classes and handles, the types          |
| `@silentstatestudio/perseon/core`      | the same engine, named explicitly                                                                                                                                                                   |
| `@silentstatestudio/perseon/pixi-v8`   | `Perseon` for PixiJS v8, `parseAnimationOptions`, `PerseonConfigError`, the renderer and its parts, `PixiV8ParticleAtlas`, `textureFromSource`, `createPixiApplication`, the classes and types      |
| `@silentstatestudio/perseon/pixi-v7`   | `Perseon` for PixiJS v7, with the same engine classes and types, its renderer and `PixiV7ParticleAtlas`                                                                                             |
| `@silentstatestudio/perseon/pixi-v6`   | `Perseon` for PixiJS v6 (6.5.0 and later), with the same engine classes and types, its renderer and `PixiV6ParticleAtlas`                                                                           |
| `@silentstatestudio/perseon/phaser`    | `Perseon` for Phaser 3 and 4, with the same engine classes and types, its renderer and `PhaserParticleAtlas`                                                                                        |
| `@silentstatestudio/perseon/webgl`     | `Perseon` for a plain `<canvas>`, drawn with WebGL (Canvas 2D without it) and no other library, with the same engine classes and types, its renderer and stage, and `WebGLParticleAtlas`            |
| `@silentstatestudio/perseon/dom`       | `Perseon` for a plain page with no canvas, each particle an element of the page, with the same engine classes and types, its renderer and stage, `DomParticleAtlas` and the elements a page defines |
| `@silentstatestudio/perseon/authoring` | domains, catalogs and checks for tools that write animations                                                                                                                                        |
| `@silentstatestudio/perseon/testing`   | `FakeTicker`, `FakeRenderer` and the parts it builds, `FakeRenderNode` and `FakeParticleGroup`                                                                                                      |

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

What differs is what that host has to hand over (a ticker, for every Pixi major;
a scene, for Phaser, where the atlas class is `PhaserParticleAtlas`; a canvas,
for plain WebGL, where it is `WebGLParticleAtlas`; an element of the page, for
the DOM entry, where it is `DomParticleAtlas`) and what
the renderer can draw. v7 and v6 have no `createPixiApplication` or
`resolveRendererBackend`, and they draw only the fixed-function blend modes
(`normal`, `add`, `multiply`, `screen` and `subtract`): they report the rest as
`unsupported`, and those draw as `normal`. Everything above the renderer is shared,
so the backends cannot drift.

### Phaser

`@silentstatestudio/perseon/phaser` exports a `Perseon` with the same API, for
Phaser 3.90 and later, and Phaser 4.2.1 and later. It takes the scene instead of
a ticker, runs on the scene's clock, and is destroyed with the scene. `parent` is
the scene, or a `Container` or `Layer` of it. Phaser loads its own files, so
`PhaserParticleAtlas` is synchronous: `load(image, data)` takes an image that
has already loaded (an `HTMLImageElement` or a canvas), or the key of an image
your game's loader holds, never a URL. The data is the atlas JSON the editor
exports next to the image, at scale 1.

<!-- readme-sync: not-tested (a Phaser scene, which needs a running game) -->

```ts
import { Perseon, PhaserParticleAtlas } from '@silentstatestudio/perseon/phaser'

class GameScene extends Phaser.Scene {
    preload() {
        this.load.image('fx', 'effects/particles.png')
        this.load.json('fx-data', 'effects/particles.json')
        this.load.json('explosion', 'effects/explosion.perseon-runtime.json')
    }

    create() {
        // Load the atlas before an effect first draws.
        new PhaserParticleAtlas(this).load('fx', this.cache.json.get('fx-data'))
        const perseon = new Perseon({ scene: this })
        const config = this.cache.json.get('explosion')
        const explosion = perseon.createAnimation(config)
        explosion.play({ parent: this, x: 400, y: 300 })
    }
}
```

Its limits, as measured in Phaser 3 and 4:

- **One Phaser `Image` per particle.** That is what Phaser offers for this. On a
  desktop with a dedicated GPU, updating the images and Phaser's draw took about
  3 ms of CPU a frame at 10,000 particles and about 6 ms at 20,000, not counting
  the simulation itself; at 50,000 Phaser 4 took about 28 ms, more than a 60 Hz
  frame. Those numbers are from Chrome, and Edge gives the same. Firefox took
  about 4 ms at 10,000 and over 20 ms at 50,000. Treat them as a guide, not a
  promise.
- **Four blend modes on WebGL:** `normal`, `add`, `multiply` and `screen`. The
  rest are reported as `unsupported` and draw as `normal`. Phaser has no
  `subtract`. On Canvas, every mode but `subtract` blends where the browser's 2D
  context has it; with no renderer (`HEADLESS`) there are no capabilities.
- **Canvas does not tint.** The Canvas renderer of Phaser draws the texture
  untinted, so a coloured effect comes out in its texture's colours. The
  renderer's capabilities describe blend modes only, so they cannot tell a host.
- **A blend mode on a `Container` of your game is not inherited.** An effect
  played under a `Container` that has a blend mode of its own keeps the mode of
  each of its layers; the container's does not apply to it.
- **Textures belong to the game and outlive its scenes.** The last atlas to load
  under a texture key holds it, and the atlas it replaced is left with nothing.
  A scene that restarts and loads again in `create` is fine, but two scenes that
  are active together and load under the default key draw only the effect of the
  last one that loaded. Give each its own key, as in
  `new PhaserParticleAtlas(this, 'fxB')`.
- **A paused or sleeping scene does not step**, so its effects stand still. The
  scene clock's `timeScale` does not slow them down: use `play({ timeScale })`.
- **`parent` must belong to the scene `Perseon` was built over.** Mounted on the
  scene, an effect sits at depth 0: to order it among your objects, mount it in
  a `Layer` or `Container`.
- **Removing what particles show.** When an atlas or a texture is removed while
  particles show it, they draw nothing until you call
  `perseon.renderer.clearTextureCache()`.
- **Single images work as ids.** The key of any texture the game loaded is a
  texture id: `this.load.image('coin', ...)` gives the id `coin`.
- **On Phaser 4 with WebGL, the 16 384th image of a batch can draw partly.** It
  happens with plain Phaser images, without this package. Set
  `render: { batchSize: 16383 }` in the game configuration to avoid it.

### Plain WebGL

`@silentstatestudio/perseon/webgl` exports a `Perseon` with the same API, for a
page with neither PixiJS nor Phaser. It draws with WebGL code of its own, with
no dependency, on `<canvas>` elements your page gives it, and with Canvas 2D
where the browser has no WebGL or the canvas already has a 2D context (see
[below](#the-canvas-2d-fallback)). It runs on the browser's animation frames (or
on a `ticker` of yours). Where the other adapters take a ticker or a scene, this
one takes a canvas: `perseon.createStage(canvas)` makes a **stage**, and an
effect is mounted on it with `play({ parent: stage })`. `x` and `y` are CSS
pixels from the top left corner of the canvas. The canvas is transparent: the
page shows through wherever nothing is drawn.

A page whose canvas covers the window, and an effect that plays where you
click. The canvas needs a CSS size (a CSS `width` and `height`, or `inset` on a
positioned canvas); `pointer-events: none` lets the clicks through to the page:

```ts
import { Perseon, WebGLParticleAtlas, parseAnimationOptions } from '@silentstatestudio/perseon/webgl'

// <canvas id="fx" style="position: fixed; inset: 0; pointer-events: none"></canvas>
const canvas = document.querySelector<HTMLCanvasElement>('#fx')!
const perseon = new Perseon()
const stage = perseon.createStage(canvas)

// The atlas the editor exports next to the effect, loaded before the effect first draws.
const atlasData = await fetch('effects/particles.json').then((response) => response.json())
const atlas = new WebGLParticleAtlas()
await atlas.load('effects/particles.png', atlasData)

const text = await fetch('effects/explosion.perseon-runtime.json').then((response) => response.text())
const explosion = perseon.createAnimation(parseAnimationOptions(text))

document.addEventListener('click', (event) => {
    explosion.play({ parent: stage, x: event.clientX, y: event.clientY })
})
```

A page needs one `Perseon`, one stage per canvas, one atlas per image and one
animation per effect. Everything that changes on a canvas in one frame is drawn
once, before the browser paints, and a canvas where nothing changes is not drawn
again. `createStage(canvas, { pixelRatio })` sets how many pixels of the drawing
buffer make a CSS pixel; it follows the screen's `devicePixelRatio` unless you
give it one (`1` draws fewer pixels, for example on a phone).

**A package from the editor.** What Perseon Particle Studio exports as a package
is a `manifest.json`, the effect and one or more atlases. Loading it takes a few
lines on top of the `perseon` above; `base` is where your page serves its files:

```ts
const base = '/effects/campfire/'
const manifest = await fetch(`${base}manifest.json`).then((response) => response.json())
const atlases: WebGLParticleAtlas[] = []
for (const entry of manifest.atlases) {
    const data = await fetch(base + entry.data).then((response) => response.json())
    const loaded = new WebGLParticleAtlas()
    await loaded.load(base + entry.image, data)
    atlases.push(loaded)
}
const campfireText = await fetch(base + manifest.animation.path).then((response) => response.text())
const campfire = perseon.createAnimation(parseAnimationOptions(campfireText))
```

Check `manifest.runtime.animationFormatVersion` against the format version your
installed package reads, as the example the editor exports does. The manifest
names the PixiJS renderer the project targets (`target.renderer`), and its
blend-mode warnings are for that renderer: the effect itself loads here
unchanged, and the blend modes this entry draws are the ones listed below.

**Several effects, one canvas.** Make one stage and play every effect on it:
they are drawn in the order they were played, the latest on top. Each stage is a
WebGL context, and a browser allows only a limited number of them on a page.

**React.** Make the stage in an effect, and take it away in the cleanup. Stop or
release what you played on a stage _before_ destroying it: a playback still on a
destroyed stage ends as `hostDestroyed` and the engine warns about it. React's
strict mode mounts a component, cleans it up and mounts it again, which makes a
stage over the same canvas a second time: that draws correctly.

<!-- readme-sync: not-tested (a React component, which needs React and a browser) -->

```tsx
import { useEffect, useRef } from 'react'
import type { Perseon, PerseonAnimation, WebGLStage } from '@silentstatestudio/perseon/webgl'

// `perseon` is one for the whole app, and `animation` comes from it, made once
// its atlas had loaded.
export function Sparkles({ perseon, animation }: { perseon: Perseon; animation: PerseonAnimation<WebGLStage> }) {
    const canvas = useRef<HTMLCanvasElement>(null)

    useEffect(() => {
        const stage = perseon.createStage(canvas.current!)
        const playback = animation.play({ parent: stage, x: 120, y: 80 })
        return () => {
            if (playback.alive) playback.release()
            stage.destroy()
        }
    }, [perseon, animation])

    return <canvas ref={canvas} style={{ width: 240, height: 160 }} />
}
```

`perseon.destroy()` ends the animations and their playbacks first and its
stages after, so at the end of the app nothing warns. The atlases are yours:
`atlas.destroy()` gives back the ids it published and closes the image it
decoded.

What the atlas takes:

- **The image** of `atlas.load(image, data)` is a URL (a string or a `URL`),
  which the atlas fetches and decodes; a `Blob`, such as a file the user picked;
  or an `<img>` or a `<canvas>` of your page. An `ImageBitmap` of your own is
  refused, with an error that says so. An image of another origin needs CORS:
  the server must send `Access-Control-Allow-Origin`, and an `<img>` needs
  `crossOrigin="anonymous"` before its `src`. Without it, `load` rejects for a
  URL, and an `<img>` without `crossOrigin` loads but its particles are not
  drawn, with a message that says why (a stage that draws with Canvas 2D does
  draw that `<img>`, and the canvas it draws on becomes tainted: your page can
  no longer read it back with `toDataURL`, `toBlob` or `getImageData`, which
  throw a `SecurityError`; a URL is still refused either way). The atlas closes
  the image it decoded itself and never touches an element of your page.
- **Frames that are rotated or trimmed are refused**, and so is a frame outside
  the image. The editor writes none of these. `meta.scale` is read.
- **Load the atlas before the animation first draws.** A texture id asked for
  before its atlas was loaded stays empty until you call
  `perseon.renderer.clearTextureCache()`.
- **An image larger than the device takes as a texture is not drawn**, and a
  message says so.

Its limits, as measured in Chrome (Edge gives the same; Firefox is noted where
it differs):

- **WebGL is the way it draws, and Canvas 2D is a fallback.** Where the browser
  has no WebGL, has turned it off, or the canvas already has a 2D context,
  `createStage` makes a stage that draws with Canvas 2D, and says so once in the
  console. `createStage(canvas, { backend })` chooses: `'auto'` (the default) is
  that; `'webgl'` never falls back and throws an error that starts with
  `Perseon - WebGL is not available` instead; `'canvas2d'` draws with Canvas 2D
  and says nothing. `stage.backend` is `'webgl'` or `'canvas2d'`, whichever came
  out. A canvas that already has a context of another kind (WebGL, when you ask
  for `'canvas2d'`) gives neither, and `createStage` throws an error that starts
  with `Perseon - neither WebGL nor Canvas 2D is available`.
- **Six blend modes** (five on Canvas 2D, which has no `subtract`): `normal`,
  `add`, `multiply`, `screen`, `subtract` and `exclusion`. The other eight are
  reported as `unsupported` and draw as `normal`. `subtract` and `exclusion`
  follow their formulas but can differ from PixiJS 8, which blends the whole
  layer at once with a filter, where particles overlap.
- **Blending happens inside the canvas, not against the page.** The canvas is
  composited over the page as `normal`, as any transparent canvas is.
  `multiply`, `screen` and `exclusion` blend with what is already drawn on the
  canvas, not with the page: where the canvas is empty, `screen` and
  `exclusion` draw like `normal`, and `multiply` draws the particles dark with
  WebGL (in their own color with Canvas 2D). To blend a whole canvas with the
  page, give the `<canvas>` a CSS `mix-blend-mode` (one mode for all of it).
- **The page gives the canvas its CSS size.** A canvas with none takes its size
  from its `width` and `height` attributes, which the stage sets for its drawing
  buffer, and would grow at every draw. The stage prevents it: it fixes the CSS
  size the canvas had, once, and warns. Give the canvas its size to choose it.
- **A browser keeps only so many WebGL contexts alive on a page** (about 16 in
  Chrome), and each stage that draws with WebGL is one. Share a canvas among the
  effects, with one `createStage` and many playbacks, or `destroy()` the stages
  you no longer use. When a browser takes a context away and it does not come
  back, the stage says so; while it is lost nothing is drawn and the effects
  keep simulating. A context that comes back is drawn again. A lost WebGL
  context does not make the stage fall back to Canvas 2D: destroy it and make a
  stage over another `<canvas>`, with `backend: 'canvas2d'` if WebGL keeps
  failing.
- **No filters and no masks**, and nothing from the page can sit between two
  effects of a canvas.
- **The types of this entry name `HTMLCanvasElement`, `HTMLImageElement` and
  `Blob`:** the project needs `DOM` in its `lib`.
- **Performance, as a guide.** On a desktop with a dedicated GPU, in Chrome,
  writing the state of each particle, updating the buffer and drawing took about
  1 to 2 ms a frame at 10,000 particles, 2 ms at 20,000 and 5 to 7 ms at 50,000,
  not counting the engine's own simulation. With real effects the drawing is the
  small part: eight effects at once (about 580 particles) took 0.4 ms to draw
  and 2.8 ms for the engine to step. In Firefox, on the same machine, it took
  about 2 to 3 ms at 10,000 particles, 3 to 5 ms at 20,000 and 6 to 9 ms at
  50,000. It has not been tried in Safari, on a phone or on an integrated GPU.
- **Motion preferences are the page's.** Whether to play at all when the visitor
  asks for reduced motion (`matchMedia('(prefers-reduced-motion: reduce)')`) is
  for your page to decide.

### The Canvas 2D fallback

What a stage that draws with Canvas 2D does differently, as measured in Chrome
(Edge gives the same). It is there so that the effects show, not to draw the
same picture:

- **It is limited by the CPU.** About 6,000 particles at 60 frames per second on
  a desktop in Chrome, where WebGL takes tens of thousands. In Firefox it is
  about twice as slow: 5,000 particles took 23 ms a frame, against 11 ms in
  Chrome. Fewer on a laptop or a phone.
- **The color of a particle is approximated** to 16 levels per channel, an error
  of up to 8 of 255. A colored particle is drawn from a copy of its frame in
  that color, and a stage makes at most 32 new copies per draw: when many
  colors are new at once (every particle changing color on every frame), some
  particles are drawn without color for about 20 frames. The copies take up to
  16 MB; when that is full, a color with no copy stays without color until the
  stage draws a frame that uses none of its copies and wants a new one.
- **On an image that is not white, the soft edges of a colored particle pick up
  a tone** of their own: a half-transparent edge can be tens of levels off.
- **There is no `subtract`.** It draws as `normal`, and `stage.capabilities`
  (and `perseon.renderer.capabilities`, which answers for the stages alive) say
  `unsupported` for it.
- **`multiply` over an empty canvas looks different.** WebGL has nothing to
  multiply with and draws the particles black; Canvas 2D draws them in their
  own color, as `normal` would.
- **The edges of rotated particles are smoother.** What is not rotated is the
  same as WebGL, except that at a pixel ratio of 1 a particle at a fractional
  position can land one pixel over. That is checked in Chrome and Edge. In
  Firefox the edges of every frame differ from WebGL, because it clips each
  frame at its border instead of blending with the pixels next to it, and the
  halos of additive particles differ by a few levels more.
- **A 2D context the page already used is taken as it is,** and cleared at each
  draw. The stage sets the transform, `globalAlpha`, `globalCompositeOperation`
  and `imageSmoothingEnabled` it draws with, and nothing else: a shadow, a
  `filter` or a clip you left set applies to the effects too.
- **A lost WebGL context does not pass to Canvas 2D** (see the limits above).
  It has only been tried in Chrome.

The fallback has not been checked in Safari or on a phone.

### Elements of the page

`@silentstatestudio/perseon/dom` exports a `Perseon` with the same API, for a
page that wants its particles to be **elements of the page**: each particle is an
element inside an element you give it, so a particle can be a character, an
emoji, an inline SVG or anything else the page's CSS can style, and a particle
can take clicks. There is no canvas and no dependency. It runs on the browser's
animation frames (or on a `ticker` of yours). Like the WebGL entry, it takes a
host element instead of a ticker or a scene: `perseon.createStage(element)` makes
a **stage**, and an effect is mounted on it with `play({ parent: stage })`. `x`
and `y` are CSS pixels from the top left corner of the element.

An effect that plays where the visitor clicks, drawn with the frames of an atlas
the editor exported. The element needs a size: the particles are drawn from its
top left corner, and are not clipped to it unless the page clips it:

```ts
import { Perseon, DomParticleAtlas, parseAnimationOptions } from '@silentstatestudio/perseon/dom'

// <div id="fx" style="width: 800px; height: 600px"></div>
const host = document.querySelector<HTMLElement>('#fx')!
const perseon = new Perseon()
const stage = perseon.createStage(host)

// The atlas the editor exports next to the effect, loaded before the effect first draws.
const atlasData = await fetch('effects/particles.json').then((response) => response.json())
const atlas = new DomParticleAtlas()
await atlas.load('effects/particles.png', atlasData)

const text = await fetch('effects/explosion.perseon-runtime.json').then((response) => response.text())
const explosion = perseon.createAnimation(parseAnimationOptions(text))

host.addEventListener('click', (event) => {
    const box = host.getBoundingClientRect()
    explosion.play({ parent: stage, x: event.clientX - box.left, y: event.clientY - box.top })
})
```

**Elements you define.** An effect names its textures by id, and
`perseon.defineElement(id, content, { width, height })` makes an id an element of
the page instead of an atlas frame. `content` is a string (text, never HTML: a
character or an emoji), an element to clone (HTML, or SVG; each particle gets a
deep clone and the prototype is never inserted), or a function that returns a new
element. The size is in CSS pixels and is yours to give: it is never measured,
and the engine places the particle by it. A particle's tint is the `color` of its
element, so text, and SVG drawn with `fill="currentColor"`, follow it:

```ts
// The `perseon`, `stage` and `parseAnimationOptions` of the example above, and the
// text of an effect (`confettiText`) whose textures are the ids `party` and `star`.
perseon.defineElement('party', '🎉', { width: 28, height: 28 })

const star = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
star.setAttribute('viewBox', '0 0 24 24')
star.innerHTML = '<path fill="currentColor" d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/>'
perseon.defineElement('star', star, { width: 24, height: 24 })

const confetti = perseon.createAnimation(parseAnimationOptions(confettiText))
confetti.play({ parent: stage, x: 120, y: 80 })
```

A definition replaces an atlas frame with the same id, and defining an id again
replaces it for the particles that spawn afterwards. `undefineElement(id)` takes
a definition back. A function given as `content` is called only when no element
of the definition is free, inside a step of the engine, so it should be cheap and
read nothing from the layout; each call returns a new element with no parent. A
function that throws, or returns something that is not an element, or an element
that already has a parent or that the adapter already uses, draws its particles
empty, and the console says so once. Anything such a function sets up apart from
the element it returns (a listener somewhere else, a component) belongs to your
page: the adapter reuses those elements for other particles and lets go of them
without telling.

**What it changes in your page.**

- The stage adds one `div` as the last child of the element you give it, and
  every effect is drawn inside that `div`. It writes only inline styles: there is
  no stylesheet, so it works in a shadow tree or an `iframe`. The `div` takes no
  clicks (`pointer-events: none`) and is hidden from assistive technology
  (`aria-hidden`).
- For `x` and `y` to count from the top left corner of the element, the element
  must be what positions its absolutely positioned descendants. If its computed
  `position` is `static`, the stage gives it `position: relative`, inline, the
  first time an effect is played on it while it is in the page (an element that
  is not in the page yet has no style to read, so a stage can be made before its
  element is inserted), and gives it back as it was when the stage is destroyed.
  An element that was already positioned is left alone.
- Each particle's element is written inline: `position`, `left`, `top`,
  `margin`, `box-sizing`, `width`, `height`, `transform-origin`, `transform`,
  `opacity`, `color`, `will-change` and `mix-blend-mode`, and for text also
  `font-size`, `line-height`, `text-align` and `white-space`. Everything else (a
  class, a background, a border) is your definition's. A particle that should
  take clicks needs `pointer-events: auto` in its definition. Elements are
  reused, so a click tells you which element was hit and not which particle.
- Destroying a stage, or the `Perseon`, takes every element it made out of the
  page and leaves the rest as it found it. Stop the playbacks first, or let
  `perseon.destroy()` end them, so none ends as `hostDestroyed`.

Its limits, as measured in Chrome (Edge gives the same):

- **It is much slower than the WebGL entry.** Every particle is an element, with
  a style the browser lays out and composites. As a guide, at 60 frames per
  second on a desktop: about 2,500 particles that are an atlas frame or a box of
  color, about 1,800 if they change frame, about 1,500 of text or emoji, about
  1,200 of SVG, and about 400 of text or SVG whose color is animated. Beyond a
  couple of thousand particles, use `/webgl`. Firefox takes about twice as long
  a frame: 2,500 atlas frames took 25 ms there, against 11 ms in Chrome, so
  expect fewer particles there. The numbers vary with the machine and the page.
  It has not been tried in Safari or on a phone.
- **Frames of an atlas are not tinted.** A tint, and a color animated over a
  particle's life, reach only the elements you define. An atlas frame is drawn
  with its own colors.
- **A blend mode per particle is expensive.** Each particle with a mode other
  than `normal` is composited on its own: about 500 particles at 60 frames per
  second, against about 2,500 with `normal`. The modes follow
  `perseon.renderer.capabilities`: `multiply`, `screen`, `overlay`, `darken`,
  `lighten`, `color-dodge`, `color-burn`, `hard-light`, `soft-light`,
  `difference` and `exclusion` are CSS `mix-blend-mode` of the same name, `add`
  is `plus-lighter` where the browser has it, and `subtract` is `unsupported`
  and draws as `normal`: CSS has no subtraction.
- **Blending is against the page, not only among the particles.** Unlike a
  canvas, a mode blends with whatever the page has under the effect. An
  ancestor that isolates (a `transform`, an `opacity` below 1, `isolation`, a
  `z-index` on a positioned element, `will-change`) stops the blending there,
  and the particles then blend only among themselves.
- **A template that fails draws empty.** A function of `defineElement` that
  throws or returns something invalid is reported once in the console and its
  particles are not drawn; the effect keeps playing.
- **The atlas takes a URL or a `Blob`**, not an `<img>` or a `<canvas>`. It
  decodes the image itself and draws frames from a `blob:` URL of its own, so the
  image of another origin needs CORS. It refuses frames that are rotated or
  trimmed, which the editor does not write. As in the other entries, atlas ids
  are one table for the whole page.
- **The types name `HTMLElement`, `Element` and `Blob`:** the project needs
  `DOM` in its `lib`. Making the integration, loading an animation and defining
  elements need no browser.
- **Motion preferences are the page's:** whether to play at all when the visitor
  asks for reduced motion is for your page to decide.

**Which entry to choose.** Use `/webgl` for effects with many particles, for
atlas art that needs a tint, and for modest devices. Use `/dom` when the
particles should be part of the page: text or emoji that follow the page's fonts
and colors, SVG, elements styled by your CSS, particles that take clicks, or
blending against the page, in a few hundred to a couple of thousand particles.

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
`createPixiApplication({ useBackBuffer: true })`. WebGPU needs nothing. The engine
registers those modes with PixiJS the first time it is created, which is what
`import 'pixi.js/advanced-blend-modes'` does, so from then on they are available to
the rest of your game as well. Each
advanced layer costs a full-screen pass per instance while it has live particles.
Under a filter on an ancestor with a reduced `filterArea`, the advanced pass
reads outside that filter's intermediate texture and is not supported: use the
fixed-function modes inside such filters.

**Additive layers on WebGPU leave the canvas slightly transparent along their soft
edges.** PixiJS 8 blends the alpha of `add` differently on WebGPU than on WebGL.
The colours are the same, and on an opaque canvas nothing shows. On a transparent
canvas the page behind shows through those edges, and a `subtract` layer over an
additive one, which reads that alpha, can differ from WebGL by a few levels there.
This is how PixiJS draws `add` on WebGPU; the engine does not change it.

**One base image per layer.** On PixiJS and Phaser a particle layer can only
draw textures that share the same base image (the same atlas or source
texture); particles from different base images need separate layers. Plain
WebGL draws a layer's particles in runs by image, and the DOM entry gives each
particle an element of its own, so neither has this limit.

**Atlas frame ids are global.** Every atlas frame is published as a global,
unprefixed key in `Assets.cache` (on v6, in `utils.TextureCache`; on Phaser, in
a table the game's scenes share, and `load` throws when an id is the key of one
of the game's textures; on plain WebGL and with the DOM entry, in a table of its own for each entry that
the page's atlases share, which nothing else writes to). If an id is
already used by an entry you put there yourself (your own spritesheet, for
instance), `load` throws and publishes nothing, so keep your own ids distinct
from the atlas frame ids. Between Perseon
atlases there is no such restriction: when two atlases publish the same id, the
last one to publish wins it, and the other leaves it alone when it is replaced or
destroyed.

**Who owns an atlas image.** An image URL that `Assets` already had loaded before
`atlas.load(url, data)` belongs to your game: `destroy()` and replacing the atlas
never unload it. An image the atlas loaded itself is unloaded when no atlas holds
it any more, so two atlases on the same URL share it safely. If your game
loads the same URL itself, let its own load finish before `atlas.load(url, data)`,
or pass the loaded `Texture`: an image the atlas starts loading counts as the
atlas's, even when your game asks for it at the same moment. On Phaser the atlas
never loads or removes an image of the game: it makes a texture of its own under
its key. On plain WebGL the atlas decodes an image it is given as a URL or a
`Blob`, and closes it when it is replaced or destroyed; an `<img>` or a
`<canvas>` of your page is never touched. With the DOM entry the atlas takes a
URL or a `Blob`, decodes it, and revokes the `blob:` URL it made when it is
replaced or destroyed. On v6 your game
does not have to wait: an image already in `utils.TextureCache` under that URL
when `atlas.load` starts, loaded or still loading, stays yours, and one your
game asks for after the atlas started loading it is the atlas's.

**A seed is a whole number from 0 to 4294967295**, in `play({ seed })` and
`prepare({ seed })` as in `randomness.seed`. Anything else passed to `play` or
`prepare` (a string, decimals, `NaN`, a negative number or one above the
range) is ignored: the playback runs as if no seed had been passed, and
`diagnostics` says so once, with the value and the valid range. It only throws
under `diagnostics: 'throw'`.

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
