---
name: perseon
description: Create, edit, debug and play 2D particle effects for Perseon Engine (the npm package @silentstatestudio/perseon) - the JSON animation files that Perseon Particle Studio exports (*.perseon-runtime.json, formatVersion 3) and the code that loads them into a PixiJS v6, v7 or v8 game, a Phaser 3 or 4 game, or a plain web page with no library (a canvas or page elements). Use it whenever the user asks for a particle effect (fire, smoke, sparks, rain, snow, explosions, magic, coins, confetti, thrusters, trails...) in a project that uses Perseon, asks to change how an existing effect looks or moves, has a Perseon file that fails to load or draws nothing, or wants to wire an effect into a game with PixiJS or Phaser, or into a web page with no library - even if they only say "make the fire bigger" or "add an explosion when the enemy dies". It explains what every parameter does on screen, gives twelve validated starting recipes, and makes you check every file with the package's own validator before handing it over.
---

# Perseon effects

A Perseon effect is one JSON file. Perseon Particle Studio (the editor, at <https://studio.perseon.dev>)
writes it, Perseon Engine plays it, and the same object is what `createAnimation` takes in code. You can
write and edit these files by hand, and this skill is how to do it without guessing.

Read this file first. Then open what you need:

| File | When |
| --- | --- |
| [references/recipes.md](references/recipes.md) | Choosing a starting point and knowing which numbers to turn for the usual variations |
| [references/recipes/](references/recipes/) | The twelve recipes themselves: complete, validated files |
| [references/format.md](references/format.md) | Every field, its type, its comment, the values of each enum, and the exact range of every number |

## The mental model

```
animation (the file)
├── formatVersion: 3                       mandatory
├── emitters[]                             one or more, drawn in this order (first = behind)
│   ├── emission / playback / capacity     when and how many particles are born
│   └── particles                          one layer, or a list of layers each newborn picks from
│       ├── texture                        what it draws (an id the game provides)
│       ├── lifetime                       how long it lives
│       ├── kinetics                       where it is born and how it moves
│       ├── scale / rotation / alpha / color
│       ├── blendMode
│       ├── externalForces                 how much of the animation's forces it feels
│       ├── kill                           a region that removes it
│       └── events                         names it fires (onSpawn, onDeath...)
├── regions[]                              named areas, shared by every emitter
├── externalForces                         gravity, damping, wind
├── pointForces[]                          attractors and repellers
├── events[]                               the names that may fire
└── globalParameters[] / localParameters[] values the game sets / the animation draws
```

- An **emitter** is one spawning cycle with its own pool. A **layer** is one kind of particle. A fire is
  usually several emitters: flames, smoke, sparks.
- **Almost every number is a value with modes.** Write it as:
  - Fixed: `1.5` (also for a direction: straight down is `"angle": 1.5708`)
  - Range, drawn when the particle is born: `{ "min": 0.8, "max": 1.6 }`
  - List: `{ "selectionMode": "random", "values": [{ "value": 1 }, { "value": 4, "weight": 3 }] }`
    (`ordered`, `shuffle` or `random`)
  - Linked, a curve over another value, read every frame:
    `{ "sourceParameterId": "lifeProgress", "transferFunction": { "points": [...], "segmentBends": [...] } }`.
    `lifeProgress` runs from 0 at birth to 1 at death, so this is how a value changes **over the life** of
    the particle. `segmentBends` has one number per gap between points (0 is straight, -1 to 1 curves it).
  - With modifiers on top (layer values only): `{ "base": <value>, "modifiers": [...] }`, where a modifier
    reads another parameter (`paramRef`) or a waveform (`modulator`) and blends it by `add` or `multiply`.
- `rotation`, `alpha` and `scale` are `{ "value": ..., "velocity": ..., "acceleration": ... }`: a start,
  a change per second and a change of that change. Fading out is `"alpha": { "value": 1, "velocity": -1 }`
  or an `alpha.value` linked to `lifeProgress`.
- **Globals** (`globalParameters`) are values the game sets at run time with
  `perseon.setGlobalParameter(id, value)`: a number, rounded to a whole one for a `discrete` parameter, or
  the name of one of its labels for a `label` one (the file stores the label's index); most recipes declare `Intensity`, `Speed` and `Size` (a few declare their own instead, such as `Angle`, `Width` or `Gravity`) and link
  their rates and sizes to them. They are optional: keep the ones the file still links to, and remove a
  global only together with every `sourceParameterId` that names it. **Locals** (`localParameters`) belong to the animation and are drawn per
  playback, per cycle or per particle (`sampleScope`).
- **Regions** are named areas at the root (`regions`). A layer's `kill` names one by `kill.regionId` with
  `behavior` `inside` (dies when it touches it) or `outside` (dies once fully out).
- **Forces**: `externalForces` at the root sets `gravity`, `damping` and `wind`, but a layer feels each one
  only through its own factor (`gravityFactor`, `dampingFactor`, `windFactor` in the layer's
  `externalForces`); without the factor the force does nothing to it. The same goes for `pointForces`
  (attractors and repellers, each with an `id`): a point force moves only the layers whose
  `externalForces.pointForceFactors` name its `id`, as in
  `"externalForces": { "pointForceFactors": { "<id>": 1 } }`. A layer's own
  `kinetics.acceleration` is a simpler, always-on push, and it is what every recipe uses to make things
  fall or rise.
- **Events**: list a name in the root `events`, then bind it on a layer (`events`, with a
  `particleTrigger`) or an emitter (`eventBindings`, with an `emitterTrigger`). The game listens to it.
  A bound name that the root does not list is an error.

### Units and directions

- **Angles are radians, never degrees.** 0 points right (+x), and a positive angle turns toward +y, which
  is **down** on screen. Down is 1.5708, up is 4.7124 (or -1.5708), left is 3.1416, a full turn is
  6.283185307179586. Angle ranges stop at exactly plus or minus a full turn, so a rounded `6.2832` is out
  of range; `6.2831` (or the full 6.283185307179586) is not.
  Perseon Particle Studio shows degrees in its interface; the file holds radians.
- Distances are pixels, relative to where the effect is played. Positive y is down. An area's `center` is
  its middle: a rectangle with `center.y` 320 and `height` 240 has its top edge at 200.
- Times are seconds. Speeds are pixels per second, accelerations pixels per second squared.
- Colors are `0xRRGGBB` as a decimal number (JSON has no hex): `16768025` is `0xFFDC19`. A tint multiplies
  the texture, so white textures take any color.

## The workflow

Follow it every time; the loop is what makes a hand-written file trustworthy.

1. **Start from the closest recipe**, never from an empty file. Copy it from
   [references/recipes/](references/recipes/) next to the game's assets; [recipes.md](references/recipes.md)
   says which one is closest and what to turn.
2. **Edit** the copy. Change values, drop emitters you do not need, add a layer by copying one. Every key
   you write must exist in [format.md](references/format.md) for that object.
3. **Validate** with the package's command:
   ```bash
   npx @silentstatestudio/perseon validate effect.perseon-runtime.json --atlas atlas.json
   ```
   `--atlas` takes a PixiJS atlas JSON (repeat it for several) and warns about every texture id that no
   atlas has. `--json` prints the result as JSON. Exit code 0: it loads. 1: it does not. 2: wrong use or
   unreadable file. It reads the file from its path, not from the standard input.
4. **Fix the first error and validate again.** The validator reports the first problem it meets, with
   its path (`emitters[1].particles.lifetime`) and what it expected. Fixing one can reveal the next.
   Repeat until the last line reads `ok: ... loads`.
5. **Read the warnings** too, and fix every one: a missing texture, a Linked source that names nothing or
   an `unknown key` loads fine and still looks wrong. The engine ignores a key it does not know, so a
   misspelled one does nothing; the command names it and, when one is close, the key that was meant.
6. **Check the textures** ([Textures](#textures-the-silent-failure)): validate with `--atlas` on the real
   atlas, or, when you do not have it (offline, or the game loads its own images), on a names-only file
   that lists the ids the game will provide. A names-only file proves the names match, not that the
   images exist: say so when you hand the effect over.
7. **Say what you could not see.** The validator proves the file loads, not how it looks. Unless you ran
   the game, tell the user the look is unverified and which numbers to turn first.

Without a terminal, run the same check in code:

```ts
import { validateAnimationOptions } from '@silentstatestudio/perseon/authoring'

const result = validateAnimationOptions(jsonText, { textures: ['spark', 'smoke'] })
if (result.ok) console.log('loads', result.warnings, result.textures)
else console.log(result.errors[0].path, result.errors[0].message)
```

It takes the text or the parsed object, never throws because of the file, and needs no PixiJS.

`validateAnimationOptions` does not name unknown keys (code may add its own); the command does.

### The JSON Schema

The command is the normal check. The package also ships the JSON Schema (draft-07) of the format, for code
editors and tools that only read JSON: `node_modules/@silentstatestudio/perseon/schema/perseon-animation.schema.json`,
importable as `@silentstatestudio/perseon/schema.json` and served at
<https://perseon.dev/schema/perseon-animation-v3.schema.json>. It knows every key; it does not check
ranges or references. Adding `"$schema": "https://perseon.dev/schema/perseon-animation-v3.schema.json"`
at the top of a file gives completion and red squiggles in code editors; the engine ignores that key.

To check with it in code (here with Ajv, in an ES module, where Node imports JSON only with the attribute
`with { type: 'json' }`):

```ts
import Ajv from 'ajv'
import schema from '@silentstatestudio/perseon/schema.json' with { type: 'json' }

const check = new Ajv({ allErrors: true }).compile(schema)
if (!check(effect)) console.log(check.errors)
```

Where import attributes are not available, `createRequire(import.meta.url)('@silentstatestudio/perseon/schema.json')`
(from `node:module`) loads it too. Many values may take several shapes (a number, a Range, a List...), so
one mistake there gives an error per shape: read the one with the deepest `instancePath`.

## Textures: the silent failure

A file holds no images. Each layer names its `texture` by an **id**, and the game must have registered
that id before the effect plays. An id that resolves to nothing draws **nothing at all**, with no error:
the file validates, the effect runs, the screen stays empty. So settle the textures before anything else.

Where the ids come from:

- **The recipes** use the frame names of the atlas Perseon Particle Studio exported with each example:
  ids like `graphic.circle|56|1|0|100` or `graphic.line|16|0|2|20` are soft shapes the editor draws (shape,
  size in pixels, then how it is filled, outlined and softened). Treat them as names. Each example's atlas
  is published next to it:
  `https://perseon.dev/examples/<recipe>/perseon-particle-atlas.png` and
  `https://perseon.dev/examples/<recipe>/perseon-particle-atlas.json`, where `<recipe>` is the file name
  without `.perseon-runtime.json` (`campfire`, `coinFountain`...). Download the pair, put it with the
  game's assets, load it, and keep the recipe's ids. [recipes.md](references/recipes.md) lists the ids of
  each recipe.
- **The game's own images**: an image loaded with `Assets.load('spark.png')` (on PixiJS v6, `await Texture.fromURL('spark.png')`) is the id `spark.png`; a frame
  of a spritesheet the game loads is the id of that frame. Replace every `texture` of the recipe with
  those ids. White or light images tint best.
- **Perseon Particle Studio**: open <https://studio.perseon.dev>, build or import the effect, and export
  the package: the animation file, its atlas (`.png` + `.json`) and a small example player.

Check them: validate with `--atlas` on every atlas the game loads, and the command warns about each id no
atlas has. When the game registers its textures some other way, write a small file that lists them,
`{ "frames": { "spark.png": {}, "smoke.png": {} } }`, and pass it to `--atlas`; the command only reads the
names. Without `--atlas` the command cannot know, so it lists the ids the file needs (`--json` gives them
as `textures`) and you must compare them yourself.

A layer draws from one base image: all the textures of one layer must come from the same atlas (or the
same image). Textures from different atlases go in different layers.

## What each parameter does on screen

Starting values are what the recipes use; they are a size reference for an effect played at its own
scale (a campfire about 200 pixels tall).

| To change... | Turn | More / less | Typical start |
| --- | --- | --- | --- |
| How dense | `emission.rate` (per second) | higher, denser | 20 to 140; rain 340 |
| Lighter, subtler | fewer particles (`emission.rate` or `count`) and a lower `alpha.value` | | alpha 0.3 to 0.6 |
| A single burst | `emission.count` (all at once; makes it a burst, `rate` is not read; a whole number, also in a Range) | | 20 to 220 |
| How long it emits | `emission.duration` (absent or 0: forever) | | 0.2 to 2 |
| Repeating bursts | `playback.repeat` (1000000 is forever) and `playback.interval` | | interval 0.5 to 2.5 |
| Start already running | `initialState.simulateTime` (seconds simulated before the first frame) | | 1 to 2; snow 15 |
| Most alive at once | `capacity.maxAlive`; past it `capacity.limitStrategy` decides: `preventNew` (the default) skips the newborn, `killOldest` and `killRandom` kill a live one to make room | raise it if the rate seems capped | rate x lifetime x 1.5 |
| How long each lives | `lifetime`; without it a particle never dies | longer, longer trails | 0.3 to 3; snow 24 |
| Where it is born | `kinetics.position`: a point, or an area (`center` with `width`/`height`, or `radius`) | wider area, wider effect | radius 6 to 80 |
| Direction it leaves in | `kinetics.velocity.angle`, a Range for a cone | wider range, wider spray | up: 4.45 to 4.97 |
| How fast | `kinetics.velocity.magnitude` (0 to 10000) | | 15 to 700; confetti 2100 |
| Falling or rising | `kinetics.acceleration` with angle 1.5708 (down) or 4.7124 (up), magnitude 0 to 1000 | | 90 to 500 |
| Drag | root `externalForces.damping` (0 to 1) and the layer's `dampingFactor` 1 | higher stops sooner | 0.2 to 0.35 |
| Size | `scale.value` (1 is the image's own pixel size, so pick on-screen size / image size), grow with `scale.velocity` or link it to `lifeProgress` | | 0.2 to 1.5 |
| Spin | `rotation.value` (radians), `rotation.velocity` (radians per second, at most 6.283185307179586) | | velocity -3 to 3 |
| Fade | `alpha.value` (0 to 1) linked to `lifeProgress`, or `alpha.velocity` (-1 to 1 per second) | | from 1 to 0 |
| Color over life | `color.value` as a gradient: `{ "sourceParameterId": "lifeProgress", "stops": [[0, c1], [1, c2]] }` | | yellow to red for fire |
| Glow | `blendMode` `add` (bright, for fire, sparks, magic); `normal` for smoke, rain, coins, confetti | | |
| Die in a zone | a root region plus the layer's `kill` | | |

Draw order: emitters draw in the order they are listed, so put smoke before flames to have it behind, and
`emission.spawnStrategy` (`front`, `back`, `random`) orders newborns among the live ones of a layer.

## Mistakes and their fix

| Symptom or message | Cause | Fix |
| --- | --- | --- |
| `expected 3, the file declares 2`, or no `formatVersion` | An old file or a forgotten field | `"formatVersion": 3` at the root; a format 2 file needs its changes, starting with the next row |
| `a layer names the region that kills its particles in kill` | A layer with the old `region` key | Replace it with `"kill": { "regionId": "Pool", "behavior": "inside" }` and declare `{ "id": "Pool", "area": {...} }` in the root `regions` |
| `does not match any declared region` | `kill.regionId` names no region | Add the region at the root, or fix the id (ids are case-sensitive) |
| `does not match any declared event` | A layer or emitter binds a name the root `events` does not list | Add the name to the root `events` |
| `is out of bounds for domain [...]` | A number outside its range; often degrees where radians go, a rounded 6.2832, or an acceleration over 1000 | Convert to radians, write `6.2831`, or look the range up in [format.md](references/format.md#ranges) |
| `must not exceed max` | A Range with `min` above `max` | Swap them |
| `must be a finite number (got ...)` | A number written as a string (`"1"`) | Write the number without quotes |
| `must be one of ...` | An enum value that does not exist (`"glow"` as a blend mode) | Use one of the values the message lists |
| `Linked source '...' is neither a declared parameter nor a source field` (a warning) | A typo in `sourceParameterId` | Use a built-in source ([format.md](references/format.md#linked-sources)) or the id of a declared parameter; it is read as 0 otherwise |
| `unknown key '...'` (a warning), and the value has no effect | An invented or misspelled key (`lifeTime`, `speed`, `colour`, `gravity` inside a layer) | Use the key the warning suggests, or look the object up in [format.md](references/format.md) |
| Loads, plays, nothing on screen | Texture ids the game never registered, or an atlas whose frame names differ from the ids | See [Textures](#textures-the-silent-failure); validate with `--atlas` |
| Loads, plays, nothing on screen, textures fine | No `emission.rate` or `emission.count`; `alpha` at 0; the effect played off screen or under something | Check the emission, the alpha curve, and the `x`, `y` and `parent` given to `play` |
| Gravity set, particles do not fall | Gravity reaches a layer only through `gravityFactor` | Add `"externalForces": { "gravityFactor": 1 }` to the layer, or use `kinetics.acceleration` |
| A point force validates and moves nothing | A point force reaches a layer only through `externalForces.pointForceFactors`, keyed by the force's `id` | Add `"externalForces": { "pointForceFactors": { "<id>": 1 } }` to each layer it should move |
| Particles pile up, the effect thins out | `capacity.maxAlive` reached (with `preventNew`, newborns are skipped) | Raise it, or shorten `lifetime` |

## Playing it in a game

The package's README has the whole story (pooling, customizing a live instance, events, PixiJS v6 and v7, Phaser, plain WebGL, elements of the page). The
minimum, with PixiJS v8 and a recipe with its atlas next to it:

```ts
import { Application } from 'pixi.js'
import { Perseon, PixiV8ParticleAtlas, parseAnimationOptions } from '@silentstatestudio/perseon/pixi-v8'

const app = new Application()
await app.init({ width: 1280, height: 720 })
document.body.appendChild(app.canvas)

// The textures first: the atlas publishes its frame names as texture ids.
const atlas = new PixiV8ParticleAtlas('campfire')
const atlasData = await fetch('effects/campfire/perseon-particle-atlas.json').then((r) => r.json())
await atlas.load('effects/campfire/perseon-particle-atlas.png', atlasData)

// Once per kind of effect: this compiles the file, and throws if it does not load.
const perseon = new Perseon({ ticker: app.ticker })
const text = await fetch('effects/campfire.perseon-runtime.json').then((r) => r.text())
const campfire = perseon.createAnimation(parseAnimationOptions(text))

// As often as needed. A burst ends and returns to the pool by itself; a continuous effect runs until stopped.
const fire = campfire.play({ parent: app.stage, x: 640, y: 360 })
perseon.setGlobalParameter('Intensity', 1.5)
// later: fire.stop()
```

- Install with `npm install @silentstatestudio/perseon pixi.js`. PixiJS v7 is the same with
  `@silentstatestudio/perseon/pixi-v7` and `PixiV7ParticleAtlas`; PixiJS v6 (6.5.0 and later) with
  `@silentstatestudio/perseon/pixi-v6` and `PixiV6ParticleAtlas`, which takes no cache key: PixiJS 6 has no
  global asset cache.
- Phaser 3.90 and later, and Phaser 4.2.1 and later, use `@silentstatestudio/perseon/phaser` and `PhaserParticleAtlas`: in the scene's create method,
  `new PhaserParticleAtlas(this).load('fx', this.cache.json.get('fx-data'))` (the key of the image the game's loader
  holds, or an image already loaded; never a URL), then `new Perseon({ scene: this })` and
  `perseon.createAnimation(config).play({ parent: this, x, y })`. No ticker: it runs on the scene's clock. Its limits:
  one Phaser image per particle (in Chrome and Edge, about 3 ms a frame at 10,000 particles, 6 ms at 20,000; Firefox
  about 4 ms at 10,000), four blend modes on WebGL
  (`normal`, `add`, `multiply`, `screen`; the rest draw as `normal`), and no tint on Phaser's Canvas renderer. Two
  scenes that are active together need an atlas key each: `new PhaserParticleAtlas(this, 'fxB')`.
- A web page with no PixiJS and no Phaser uses `@silentstatestudio/perseon/webgl`, which draws with WebGL (Canvas 2D without it) on a
  `<canvas>` the page sizes with CSS and needs no other package: `new Perseon()`, `perseon.createStage(canvas)`, an atlas
  loaded with `await new WebGLParticleAtlas().load('atlas.png', atlasData)` (a URL, a picked file, an image element or a canvas;
  atlasData is the parsed atlas JSON), then `perseon.createAnimation(config).play({ parent: stage, x, y })`, with `x`
  and `y` in CSS pixels from the canvas's top left corner. Its limits: where the browser has no WebGL it falls back to
  Canvas 2D with a console warning (about 6,000 particles at 60 frames per second in Chrome and Edge, half that in
  Firefox; colors approximated to 16 levels, no `subtract`; it matches WebGL in Chrome and Edge, but in Firefox the
  edges of every frame differ, and Safari and phones are untested; `createStage(canvas, { backend: 'webgl' })` throws instead); six blend
  modes (`normal`, `add`, `multiply`, `screen`, `subtract`, `exclusion`; the rest draw as `normal`), blended inside the
  canvas and not against the page; a browser keeps only about 16 WebGL contexts per page, so share one canvas among the
  effects. In React, make the stage in an effect and stop or release the playbacks before destroying the stage in the
  cleanup (the README has the component).
- A web page whose particles should be elements of the page (text, emoji, SVG, anything the CSS styles, clickable)
  uses `@silentstatestudio/perseon/dom`: `new Perseon()`, `perseon.createStage(element)` with an element the page
  sizes, then `perseon.createAnimation(config).play({ parent: stage, x, y })`, with `x` and `y` in CSS pixels from the
  element's top left corner. A texture id is an atlas frame (`await new DomParticleAtlas().load('atlas.png', atlasData)`,
  a URL or a picked file) or an element the page defines: `perseon.defineElement('party', '🎉', { width: 28, height: 28 })`
  (a string is text, never HTML; an element is cloned for each particle, with SVG using `fill="currentColor"` to follow
  the tint; or a function that returns a new element). Its limits: much slower than `/webgl` (about 2,500 particles at
  60 frames per second for atlas frames, 1,500 for text or emoji, 1,200 for SVG, 400 if their color animates, on a
  desktop in Chrome and Edge; Firefox needs about twice the time a frame, so expect fewer); atlas frames are not tinted, only defined elements are; a blend mode per particle is expensive (about 500
  particles) and blends against the page; `subtract` draws as `normal`; the stage gives an element that is
  not positioned `position: relative` when the first effect plays, and gives it back when destroyed. For large effects use `/webgl`.
- Images the game loads one by one work too: after `await Assets.load('coin.png')` (from `pixi.js`; on PixiJS v6, `await Texture.fromURL('coin.png')`; on Phaser, the key of any texture the game loaded: `this.load.image('coin', ...)` gives the id coin; not on plain WebGL, where only atlas frames resolve; with `/dom`, the ids are atlas frames and the elements you define), the
  id `coin.png` resolves, with no atlas.
- Load the atlas **before** the effect first draws. Give each atlas its own cache key (the constructor's
  argument) when the game loads several (not on PixiJS v6, plain WebGL or the DOM entry, where atlases have no key; on Phaser, the constructor's second argument).
- The recipes are laid out around their play point, as the editor's canvas is: the rain starts up to 540
  pixels above it and dies when it touches the top edge of one of its ground regions, 275 to 400 below, so
  play full-screen effects at the center of the screen.
- One-shot effects (explosions, bursts) are played at the point of impact each time; `play(...).finished`
  resolves when it ends.
- A trail that follows something moving (an exhaust, a comet, a cursor) is played once in the world, and
  every frame the game calls `trail.transform.traceTo(ship.x, ship.y)`: what is born during the frame is
  spread along the way, so the trail stays continuous at any speed. `trail.transform.set(x, y)`, like
  writing `x` and `y`, places the origin at once, with no trail in between (a respawn, a portal).
- Randomness: a file without `randomness.seed` looks different every time it plays, which is what most
  effects want. With one (a whole number from 0 to 4294967295; anything else does not load) every play is
  the same; at another frame rate, the same particles with the same values, moving the same to the eye.
  `play({ seed: 7 })` gives one play another seed. Leave the seed out unless the user asks for an effect
  that always plays the same.
- Counts are whole numbers: `emission.count`, `ensureAliveCount`, `repeat`, the capacity, the
  `performance` limits and a sprite's `animationFPS` and `startFrame` do not load with decimals, also as
  the ends of a Range or the values of a List.
- Time: one step per frame, covering at most 0.1 s of real time (more only when `maxUpdateRate` is under
  10), scaled by the playback's speed; `play({ timeScale: 0.2 })` is smooth slow motion. Each
  particle is born at its own instant inside the frame, so a dense stream has no gaps or rings.

## Index

- [references/recipes.md](references/recipes.md): the twelve recipes, what each is for, how to vary it, and
  the texture ids each one needs.
- [references/recipes/](references/recipes/): `campfire`, `coinFountain`, `confettiBurst`,
  `electricSpark`, `fireExplosion`, `magicAura`, `magicExplosion`, `rain`, `snow`, `thruster`,
  `waterfall`, `fireworks` (`<name>.perseon-runtime.json`).
- [references/format.md](references/format.md): the generated reference of every field, range, option path
  and Linked source.
- The package README: loading, textures and atlases, playbacks, customizing a live instance, events,
  globals and locals, diagnostics.
- <https://perseon.dev>: guides, the format reference and the examples running in a browser.
