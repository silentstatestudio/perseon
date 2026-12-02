# Perseon animation format 3: reference

<!-- Generated from the JSON Schema of the package and the domains of its /authoring entry. Do not edit by hand: the tests of the package write it again. -->

Every field of an animation file (`formatVersion: 3`), every shape a value can take,
and the range each number accepts. Generated from the JSON Schema the package ships
(`@silentstatestudio/perseon/schema.json`) and from the domains of `@silentstatestudio/perseon/authoring`.

- An object accepts only the fields listed for it: an unknown key is an error of the schema.
- Angles and rotations are **radians**: 0 points along +x, and a positive angle turns toward +y, which is
  down on screen. A full turn is 6.283185307179586; a rounded 6.2832 is out of range.
- Distances are pixels, times are seconds, colors are `0xRRGGBB` numbers written in decimal.
- The schema says the shape; the ranges below and the references between parts (a `kill.regionId`, an event
  name, a `sourceParameterId`) are checked by `validateAnimationOptions` and `perseon validate`.

## Contents

- [The root of the file](#the-root-of-the-file)
- [Definitions](#definitions)
- [Ranges](#ranges)
- [Option paths](#option-paths)
- [Linked sources](#linked-sources)

## The root of the file

Shape of a Perseon animation file (format 3). A file that passes this schema can still be refused when it loads: number ranges, unique ids, name rules and references between parts (regions named by `kill`, events, linked sources, parameter ids) are checked by `validateAnimationOptions` from `@silentstatestudio/perseon/authoring`, or by `npx @silentstatestudio/perseon validate`.

| Field | Type | Required | What it is |
|---|---|---|---|
| `$schema` | string |  | The address of this schema, for editors that read it from the file. The engine ignores it. |
| `formatVersion` | `3` | yes | Format of this file: `ANIMATION_FORMAT_VERSION`. Mandatory. |
| `emitters` | list of [EmitterOptions](#emitteroptions) | yes | One or more emitters, rendered in declaration order. |
| `regions` | [RegionOptions](#regionoptions) or list of [RegionOptions](#regionoptions) |  | Named areas, shared by every emitter. A particle layer uses one by naming it in `ParticleLayerOptions.kill`, picking an `inside` / `outside` behavior. Pass a single `RegionOptions` or an array. When omitted (or when a layer declares no `kill`), only `lifetime` decides when a particle dies. |
| `events` | list of string |  | Event names registered on this engine. Names are unique identities: both `EmitterOptions.eventBindings` and `ParticleLayerOptions.events` reference them, and the engine dispatches them to the listeners of `on`.<br>Registration is what makes a name live — binding a name absent from this list is inert. Manage the registry at runtime with `addEventName` / `removeEventName` / `hasEvent`. |
| `pointForces` | list of [PointForceConfig](#pointforceconfig) |  | Reusable positional external forces (attractors / repellers). Declared once for the animation and offered to every particle: a particle is affected by one only when it carries a matching `externalForces.pointForceFactors[id]` sensitivity factor. |
| `externalForces` | [ExternalForcesOptions](#externalforcesoptions) |  | Gravity / damping / wind, shared by every emitter. |
| `globalParameters` | list of [GlobalParameterOption](#globalparameteroption) |  | Values the game sets (`setGlobalParameter`). Each one holds its `value` until then. |
| `localParameters` | list of [CustomParameterOption](#customparameteroption) |  | The animation's locals, declared once for every emitter and layer. Their `sampleScope` says when they are drawn; names are shared with the globals. |
| `randomness` | [AnimationRandomnessOptions](#animationrandomnessoptions) |  | The seed of its playbacks: their `'playback'` locals, and every emitter that inherits. |
| `performance` | [PerformanceOptions](#performanceoptions) |  | Frame-rate cap for the whole simulation. |

## Definitions

### EmitterOptions

Configuration for one emitter of a `PerseonPlayback`.

An emitter owns its emission cycle, its particle pool and its Particle Layers. Everything shared by the animation — regions, event names, point forces, external forces, global parameters, the renderer and the clock — belongs to the engine (`ParticleAnimationOptions`).

Multi-layer: declare one or more particle parameter sets in `particles`. Each one becomes a `ParticleLayer` with its own render group and blend mode, and on spawn the `RandomValueList`'s `selectionMode` (`ordered` | `shuffle` | `random` with optional weights) picks which layer the particle is born into.

| Field | Type | Required | What it is |
|---|---|---|---|
| `id` | string |  | Stable identifier for this emitter, supplied by the host (e.g. the editor's emitter id). Exposed via `Emitter.id`, and how `PerseonPlayback.getEmitter` addresses it. It also keys the seed the emitter derives when it inherits its seed (see `RandomnessSeedMode`). |
| `visible` | boolean |  | Whether this emitter is drawn when its playback is built or comes back from its pool. Defaults to `true`. Hidden, it still spawns, simulates, counts and fires its events. Live: `Emitter.visible`. |
| `particles` | [RandomValueListOfParticleLayerOptions](#randomvaluelistofparticlelayeroptions) or [ParticleLayerOptions](#particlelayeroptions) | yes | One or more Particle Layers. The pool, live list, and order strategy do not differentiate between layers — they operate over the union. |
| `eventBindings` | [EmitterEventBindings](#emittereventbindings) |  | This emitter's bindings: registered event name → the emitter trigger that fires it (`onEmitStart`, `onEmitStop` or `onFinished`). The names themselves are registered on the engine (`ParticleAnimationOptions.events`). |
| `capacity` | [CapacityOptions](#capacityoptions) |  | Pool capacity for this emitter. Does not differentiate by layer. |
| `emission` | [EmissionOptions](#emissionoptions) |  | How and when the emitter spawns particles: burst or rate, and how long it lasts. |
| `initialState` | [InitialStateOptions](#initialstateoptions) |  | What the emitter has already simulated by the time it is first shown: warm-up time and a minimum live count. |
| `playback` | [PlaybackOptions](#playbackoptions) |  | The emitter's cycle: the delay before it starts and how many times, and how often, it repeats. |
| `randomness` | [RandomnessOptions](#randomnessoptions) |  | The emitter's random seed. Absent, it inherits the animation's seeding. |
| `performance` | [PerformanceOptions](#performanceoptions) |  | Limits on how much simulation work the emitter does per second and while warming up. |

### RandomValueListOfParticleLayerOptions

List: one of `values`, picked by `selectionMode` each time the value is sampled.

| Field | Type | Required | What it is |
|---|---|---|---|
| `values` | list of [ValueProbabilityOfParticleLayerOptions](#valueprobabilityofparticlelayeroptions) | yes | The entries to pick from. |
| `selectionMode` | [RandomValueListMode](#randomvaluelistmode) | yes | How the next entry is chosen. |

### ValueProbabilityOfParticleLayerOptions

One entry of a list. `weight` (1 when absent) is its share of the draws in `'random'` mode.

| Field | Type | Required | What it is |
|---|---|---|---|
| `value` | [ParticleLayerOptions](#particlelayeroptions) | yes | The value the entry hands out. |
| `weight` | number |  | Relative share of the draws in `'random'` mode: an entry of weight 2 comes up twice as often as one of weight 1. In `'shuffle'` mode it only makes an entry likelier to come out earlier in each round; `'ordered'` ignores it. At least 1. |

### ParticleLayerOptions

Configuration options for individual particle spawn behavior. Defines all the visual and physical properties a particle can have when created.

| Field | Type | Required | What it is |
|---|---|---|---|
| `id` | string |  | Stable identifier for this particle type, supplied by the host (e.g. the editor's particle id). Optional; when present it is stamped onto every spawned particle (`ParticleItem.sourceParticleId`) so the engine can report alive counts per type via `getParticlesAliveById`. |
| `visible` | boolean |  | Whether this layer is drawn when its playback is built or comes back from its pool. Defaults to `true`. Hidden, it still spawns, simulates, counts and fires its events. Drawn only while its emitter is drawn too. Live: `ParticleLayer.visible`. |
| `texture` | [TextureElement](#textureelement) or [RandomValueListOfTextureElement](#randomvaluelistoftextureelement) | yes | What the particle draws: a texture id, a sprite animation, or a list of either from which each particle takes one. Mandatory. |
| `lifetime` | [ModulatableNumber](#modulatablenumber) |  | Particle lifetime in seconds |
| `kinetics` | [KineticsOptions](#kineticsoptions) |  | Kinetics configuration with physics properties for the particle |
| `scale` | [ScaleOptions](#scaleoptions) |  | Scale configuration options for the particle |
| `rotation` | [NumberOptions](#numberoptions) |  | Rotation configuration with physics properties for the particle |
| `alpha` | [NumberOptions](#numberoptions) |  | Alpha transparency options for the particle |
| `color` | [ColorOptions](#coloroptions) |  | Color tint options for the particle |
| `blendMode` | [ParticleBlendMode](#particleblendmode) |  | Fixed compositing/blend mode for this particle. Defaults to `'normal'`. This is a static rendering setting, not a dynamic parameter — it does not support randomness, curves, modifiers, or animation. Applied at the render-group container level by the renderer adapter. |
| `externalForces` | [ExternalForcesFactorOptions](#externalforcesfactoroptions) |  | External forces factors for particle |
| `kill` | [KillOptions](#killoptions) |  | The engine-level region that kills this layer's particles, and whether they die inside it or outside it. Without `kill`, only `lifetime` decides when a particle dies. |
| `events` | [ParticleEventBindings](#particleeventbindings) |  | This particle type's bindings: registered event name (see `ParticleAnimationOptions.events`) → the particle trigger that fires it.<br>`onRegionEnter` / `onRegionExit` evaluate the region named in `kill` above; without one they never fire, since there is nothing to cross. |

### TextureElement

What a particle draws: a single texture id, or a sprite animation.

One of:

- [SingleTextureOption](#singletextureoption)
- [SpriteAnimationOptions](#spriteanimationoptions)

### SingleTextureOption

Texture source identifier. Strings reference renderer-preloaded resources. The renderer's `resolveTexture(source)` turns this into an `ITextureRef`.

Type: string.

### SpriteAnimationOptions

A texture that changes while the particle lives: a list of frames shown one after another.

| Field | Type | Required | What it is |
|---|---|---|---|
| `textures` | list of [SingleTextureOption](#singletextureoption) | yes | The frames, in order, each a texture id. |
| `animationFPS` | number |  | Frames per second: a whole number. Defaults to 12. |
| `animationLoop` | boolean |  | Whether it starts again after the last frame. Defaults to `true`. |
| `startFrame` | number |  | Starting frame for the animation. Undefined means it will start from the first frame. Can be set to a random frame by using value of -1. A whole number. |

### RandomValueListOfTextureElement

List: one of `values`, picked by `selectionMode` each time the value is sampled.

| Field | Type | Required | What it is |
|---|---|---|---|
| `values` | list of [ValueProbabilityOfTextureElement](#valueprobabilityoftextureelement) | yes | The entries to pick from. |
| `selectionMode` | [RandomValueListMode](#randomvaluelistmode) | yes | How the next entry is chosen. |

### ValueProbabilityOfTextureElement

One entry of a list. `weight` (1 when absent) is its share of the draws in `'random'` mode.

| Field | Type | Required | What it is |
|---|---|---|---|
| `value` | [TextureElement](#textureelement) | yes | The value the entry hands out. |
| `weight` | number |  | Relative share of the draws in `'random'` mode: an entry of weight 2 comes up twice as often as one of weight 1. In `'shuffle'` mode it only makes an entry likelier to come out earlier in each round; `'ordered'` ignores it. At least 1. |

### RandomValueListMode

How a list hands out its values:
- `'ordered'`: one after another, starting again after the last.
- `'shuffle'`: in a random order, each value once before any repeats.
- `'random'`: any value each time, by `weight`.

One of: `ordered`, `shuffle`, `random`.

### ModulatableNumber

A numeric slot that may optionally carry a modifier stack.

One of:

- [SpawnNumber](#spawnnumber)
- [ModulatedValue](#modulatedvalue)

### SpawnNumber

A number in any of its four modes: Fixed, Range, List or Linked.

One of:

- number
- [RandomValueRange](#randomvaluerange)
- [RandomValueListOfNumber](#randomvaluelistofnumber)
- [ParameterLinkRelation](#parameterlinkrelation)

### RandomValueRange

Range: a number drawn between `min` and `max` each time the value is sampled.

| Field | Type | Required | What it is |
|---|---|---|---|
| `min` | number | yes | Lower end of the range, inclusive. |
| `max` | number | yes | Upper end of the range; a uniform draw stays below it. |
| `distribution` | [CurveDefinition](#curvedefinition) |  | How likely each part of the range is: a curve whose x runs from `min` (0) to `max` (1) and whose y is the relative probability. Absent, every value is as likely as any other. |
| `distributionKind` | [ProbabilityCurveKind](#probabilitycurvekind) |  | Which preset `distribution` is, or `custom`. For the tool that wrote the file: the engine reads `distribution`. |

### CurveDefinition

A curve through points: for an x, it gives a y. What x and y measure depends on where the curve is used (a transfer function, a probability, a waveform).

| Field | Type | Required | What it is |
|---|---|---|---|
| `points` | list of { x: number, y: number } | yes | The points the curve passes through. Read in order of x. |
| `segmentBends` | list of number | yes | One number per segment between two consecutive points, from -1 to 1: 0 is a straight line, and the sign says to which side the segment bends. |

### ProbabilityCurveKind

Which probability curve a distribution is: one of the built-in presets, or a custom curve.

One of:

- { type: `"preset"`, presetId: [ProbabilityCurvePresetId](#probabilitycurvepresetid) }
- { type: `"custom"` }

### ProbabilityCurvePresetId

The built-in probability curves, from the range's `min` side (x = 0) to its `max` side (x = 1): `'uniform'` (equal everywhere), `'lowBias'` (likelier near `min`), `'highBias'` (likelier near `max`), `'centerBias'` (likelier in the middle), `'edgeBias'` (likelier near both ends), `'bell'` (a narrow central bell) and `'doublePeak'` (two peaks).

One of: `uniform`, `lowBias`, `highBias`, `centerBias`, `edgeBias`, `bell`, `doublePeak`.

### RandomValueListOfNumber

List: one of `values`, picked by `selectionMode` each time the value is sampled.

| Field | Type | Required | What it is |
|---|---|---|---|
| `values` | list of [ValueProbabilityOfNumber](#valueprobabilityofnumber) | yes | The entries to pick from. |
| `selectionMode` | [RandomValueListMode](#randomvaluelistmode) | yes | How the next entry is chosen. |

### ValueProbabilityOfNumber

One entry of a list. `weight` (1 when absent) is its share of the draws in `'random'` mode.

| Field | Type | Required | What it is |
|---|---|---|---|
| `value` | number | yes | The value the entry hands out. |
| `weight` | number |  | Relative share of the draws in `'random'` mode: an entry of weight 2 comes up twice as often as one of weight 1. In `'shuffle'` mode it only makes an entry likelier to come out earlier in each round; `'ordered'` ignores it. At least 1. |

### ParameterLinkRelation

Linked: the value follows another parameter. The live value of the source is passed through `transferFunction` and what comes out is the value.

| Field | Type | Required | What it is |
|---|---|---|---|
| `sourceParameterId` | string | yes | The source: a built-in parameter of the scope (`lifeProgress`, `spawnRate`…) or the id of a local or a global. |
| `transferFunction` | [CurveDefinition](#curvedefinition) | yes | A curve from source values (x) to values of this parameter (y), both in their own units. A source below the first point or above the last one gives the y of that point. |

### ModulatedValue

A numeric parameter wrapped with an ordered modifier stack on top of its base value type. Backwards compatible: a bare `SpawnNumber` (no wrapper) is unchanged. The base resolves with the usual timing (Range/List frozen at spawn, Fixed/Linked as before); the modifiers run every tick.

| Field | Type | Required | What it is |
|---|---|---|---|
| `base` | [SpawnNumber](#spawnnumber) | yes | The value before any modifier: a fixed number, a range, a list or a linked parameter. |
| `modifiers` | list of [ParameterModifier](#parametermodifier) | yes | The modifiers, applied in order: each one takes the value the previous one left. |

### ParameterModifier

A single entry in a parameter's ordered modifier stack. Each modifier takes the previous step's value as its `v`, samples its `source` for `s`, and blends them by `strength` (`k`), whose range is `MODIFIER_DOMAINS.strength`.

| Field | Type | Required | What it is |
|---|---|---|---|
| `source` | [ParameterModifierSource](#parametermodifiersource) | yes | Where the modifier reads its value from, every tick. |
| `blend` | [ModifierBlendMode](#modifierblendmode) | yes | How the source is combined with the running value: `'add'` or `'multiply'`. |
| `strength` | number | yes | How much the source counts, from -10 to 10. 0 means no effect in both blends; a negative value inverts its direction. |

### ParameterModifierSource

Where a modifier reads its per-tick source value `s` from. Both kinds are CONTINUOUS — sampled every tick, unlike the (possibly spawn-frozen) base.   - `paramRef`:  the live value of another parameter (same resolution as a     Linked relation's source, minus the transfer curve).   - `modulator`: a waveform owned by this modifier, declared inline.

One of:

- { type: `"paramRef"`, sourceParameterId: string }
- { type: `"modulator"`, modulator: [ModulatorOptions](#modulatoroptions) }

### ModulatorOptions

A cyclic value source: a waveform owned by a single parameter modifier and declared inline in its `source`. Sampled every tick against a driving value `t` chosen by `timeSource`.

Output per tick: `offset + amplitude * shape(phase + t * frequency)`, looping indefinitely.

`'noise'` is smooth value noise that repeats every cycle like the other shapes: 4 random values per cycle, joined smoothly, the last one back to the first, so it loops without a jump. It is per particle (derived from the particle's seed, so a fixed animation seed reproduces it), each particle read from its own point within the cycle, and stays in `offset ± |amplitude|`.

| Field | Type | Required | What it is |
|---|---|---|---|
| `shape` | [ModulatorShape](#modulatorshape) | yes | The waveform, normalized to run from -1 to 1 before `amplitude` and `offset` apply. |
| `timeSource` | string |  | What drives the waveform's `t`:   - `'timeElapsed'` (default): the engine's total elapsed seconds — one     shared value per tick, so every particle sees the same output. The     exception is `'noise'`: each particle keeps its own noise.   - any particle parameter path accepted by a `paramRef` source     (`'lifeProgress'`, `'velocity.x'`, a custom local parameter id...):     `t` is that particle's live value, so the output is per-particle. |
| `frequency` | number | yes | Cycles per unit of `timeSource` (per second for `'timeElapsed'`). |
| `amplitude` | number | yes | How far the output swings from `offset`: it stays within `offset ± \|amplitude\|`. A negative value flips the wave. |
| `offset` | number | yes | Centre value of the oscillation. |
| `phase` | number | yes | Initial phase as a fraction of one cycle, for every shape (`'noise'` too). |
| `curve` | [CurveDefinition](#curvedefinition) |  | Custom waveform — only used when `shape === 'custom'`. The curve maps a cycle fraction x∈[0,1] to y∈[0,1]; y is remapped to [-1,1] so amplitude and offset keep the same meaning as the analytic shapes. |

### ModulatorShape

The waveform of a modulator, each normalized to run from -1 to 1 over one cycle: `'sine'`, `'square'` (1 for the first half of the cycle, -1 for the second), `'sawtooth'` (a ramp from -1 to 1), `'triangle'`, `'noise'` (smooth random values) or `'custom'` (drawn with `curve`).

One of: `sine`, `square`, `sawtooth`, `triangle`, `noise`, `custom`.

### ModifierBlendMode

Blend operations a modifier applies to the running parameter value `v` with its source sample `s` and signed strength `k`:   - `add`:      v_next = v + k * s   - `multiply`: v_next = v * (1 + k * (s - 1))

The `multiply` form is deliberate (NOT `v * (k * s)`): it keeps `k = 0` meaning "no effect" in BOTH blends, so a single strength slider reads the same way for the artist regardless of blend.

One of: `add`, `multiply`.

### KineticsOptions

Where a particle is born and how it moves. Distances are pixels in the space of the animation; angles are radians.

| Field | Type | Required | What it is |
|---|---|---|---|
| `position` | [SpawnPosition](#spawnposition) |  | Where the particle is born: a point, a point of a list, or anywhere inside an area. |
| `velocity` | [SpawnVector](#spawnvector) |  | Its velocity, as an angle and a magnitude in pixels per second. |
| `acceleration` | [SpawnVector](#spawnvector) |  | Its acceleration, as an angle and a magnitude in pixels per second squared. |
| `maxVelocity` | number |  | Cap on the speed along each axis, in pixels per second. Absent, no cap. |

### SpawnPosition

Where a particle is born: a point given by `x` and `y`, a random point inside an area, or a point drawn from a list of points. Coordinates are in pixels.

One of:

- { x: [ModulatableNumber](#modulatablenumber), y: [ModulatableNumber](#modulatablenumber) }
- [ShapeArea](#shapearea)
- [RandomValueListOfPointValue](#randomvaluelistofpointvalue)

### ShapeArea

An area: a rectangle, a circle, a ring, a capsule or a polygon, told apart by their fields.

One of:

- [RectangleArea](#rectanglearea)
- [CircleArea](#circlearea)
- [RingArea](#ringarea)
- [CapsuleArea](#capsulearea)
- [PolygonArea](#polygonarea)

### RectangleArea

A rectangle given by its center, its size and an optional rotation about the center.

| Field | Type | Required | What it is |
|---|---|---|---|
| `center` | [PointValue](#pointvalue) | yes | Center of the rectangle, in pixels. |
| `width` | number | yes | Size along the rectangle's own x axis, in pixels. |
| `height` | number | yes | Size along the rectangle's own y axis, in pixels. |
| `rotation` | number |  | In radians. |

### PointValue

A point, in pixels.

| Field | Type | Required | What it is |
|---|---|---|---|
| `x` | number | yes | Horizontal coordinate, in pixels. |
| `y` | number | yes | Vertical coordinate, in pixels. It grows downward on screen. |

### CircleArea

A filled circle.

| Field | Type | Required | What it is |
|---|---|---|---|
| `center` | [PointValue](#pointvalue) | yes | Center of the circle, in pixels. |
| `radius` | number | yes | Radius, in pixels, 0 or more. In a config a negative radius is a `PerseonConfigError`; through `option().set` it is clipped to 0. |

### RingArea

A ring: the band between two concentric circles.

| Field | Type | Required | What it is |
|---|---|---|---|
| `center` | [PointValue](#pointvalue) | yes | Center of the ring, in pixels. |
| `innerRadius` | number | yes | Radius of the empty middle, in pixels, 0 or more. It must not exceed `outerRadius`. |
| `outerRadius` | number | yes | Radius of the outer edge, in pixels. It must be at least `innerRadius`. |

### CapsuleArea

A capsule (pill): a segment widened by `radius`, with a round cap at each end.

| Field | Type | Required | What it is |
|---|---|---|---|
| `center` | [PointValue](#pointvalue) | yes | Center of the capsule, in pixels. |
| `radius` | number | yes | Radius of the round ends and half the width of the body, in pixels. |
| `length` | number | yes | Total length from end to end, caps included, in pixels. At `2 * radius` or less it is a circle. |
| `rotation` | number |  | In radians. |

### PolygonArea

A closed polygon of at least 3 points.

| Field | Type | Required | What it is |
|---|---|---|---|
| `points` | list of [PointValue](#pointvalue) | yes | The vertices, in pixels, in order around the outline. |

### RandomValueListOfPointValue

List: one of `values`, picked by `selectionMode` each time the value is sampled.

| Field | Type | Required | What it is |
|---|---|---|---|
| `values` | list of [ValueProbabilityOfPointValue](#valueprobabilityofpointvalue) | yes | The entries to pick from. |
| `selectionMode` | [RandomValueListMode](#randomvaluelistmode) | yes | How the next entry is chosen. |

### ValueProbabilityOfPointValue

One entry of a list. `weight` (1 when absent) is its share of the draws in `'random'` mode.

| Field | Type | Required | What it is |
|---|---|---|---|
| `value` | [PointValue](#pointvalue) | yes | The value the entry hands out. |
| `weight` | number |  | Relative share of the draws in `'random'` mode: an entry of weight 2 comes up twice as often as one of weight 1. In `'shuffle'` mode it only makes an entry likelier to come out earlier in each round; `'ordered'` ignores it. At least 1. |

### SpawnVector

A direction and a size: `angle` and `magnitude` each given as a number in any of its modes, or a vector drawn from a list.

One of:

- { angle: [ModulatableNumber](#modulatablenumber), magnitude: [ModulatableNumber](#modulatablenumber) }
- [RandomValueListOfVectorValue](#randomvaluelistofvectorvalue)

### RandomValueListOfVectorValue

List: one of `values`, picked by `selectionMode` each time the value is sampled.

| Field | Type | Required | What it is |
|---|---|---|---|
| `values` | list of [ValueProbabilityOfVectorValue](#valueprobabilityofvectorvalue) | yes | The entries to pick from. |
| `selectionMode` | [RandomValueListMode](#randomvaluelistmode) | yes | How the next entry is chosen. |

### ValueProbabilityOfVectorValue

One entry of a list. `weight` (1 when absent) is its share of the draws in `'random'` mode.

| Field | Type | Required | What it is |
|---|---|---|---|
| `value` | [VectorValue](#vectorvalue) | yes | The value the entry hands out. |
| `weight` | number |  | Relative share of the draws in `'random'` mode: an entry of weight 2 comes up twice as often as one of weight 1. In `'shuffle'` mode it only makes an entry likelier to come out earlier in each round; `'ordered'` ignores it. At least 1. |

### VectorValue

A direction and a size.

| Field | Type | Required | What it is |
|---|---|---|---|
| `angle` | number | yes | In radians: 0 points along +x, and a positive angle turns toward +y (down, on screen). |
| `magnitude` | number | yes | The size of the vector, in the unit of the field that holds it (for example pixels per second for a velocity). |

### ScaleOptions

The size of a particle, as a factor of its texture: 1 draws it at its own size. A single number scales both axes; `{ x, y }` scales each one.

| Field | Type | Required | What it is |
|---|---|---|---|
| `value` | [ModulatableNumber](#modulatablenumber) or [SpawnPoint](#spawnpoint) |  | The scale. |
| `velocity` | [ModulatableNumber](#modulatablenumber) or [SpawnPoint](#spawnpoint) |  | Its rate of change, per second. |
| `acceleration` | [ModulatableNumber](#modulatablenumber) or [SpawnPoint](#spawnpoint) |  | The rate of change of `velocity`, per second. |
| `maxVelocity` | number |  | Maximum speed cap applied equally to both X and Y scale velocity components. |

### SpawnPoint

A pair of numbers: `x` and `y` each given as a number in any of its modes, or a point drawn from a list. The unit is that of the field that holds it.

One of:

- { x: [ModulatableNumber](#modulatablenumber), y: [ModulatableNumber](#modulatablenumber) }
- [RandomValueListOfPointValue](#randomvaluelistofpointvalue)

### NumberOptions

A number that moves: `rotation` (radians) and `alpha` (0 transparent, 1 opaque) are both written this way.

| Field | Type | Required | What it is |
|---|---|---|---|
| `value` | [ModulatableNumber](#modulatablenumber) |  | The value. |
| `velocity` | [ModulatableNumber](#modulatablenumber) |  | Its rate of change, per second. |
| `acceleration` | [ModulatableNumber](#modulatablenumber) |  | The rate of change of `velocity`, per second. |
| `maxVelocity` | number |  | Cap on `velocity`, in either direction. Absent, no cap. |

### ColorOptions

The color of a particle.

| Field | Type | Required | What it is |
|---|---|---|---|
| `value` | [SpawnColor](#spawncolor) |  | The tint, multiplied with the texture: a `0xRRGGBB` number, one of a list, a random color of a gradient frozen at birth, or a gradient that follows a parameter such as `lifeProgress`. |

### SpawnColor

A color in any of its modes; every color in it is a `0xRRGGBB` number:
- a number: that color, fixed.
- `ColorGradientDefinition`: a gradient that follows a parameter.
- `ColorRandomRange`: a random color of a gradient, frozen at birth.
- `RandomValueList<number>`: one color of a list.

One of:

- number
- [ColorGradientDefinition](#colorgradientdefinition)
- [ColorRandomRange](#colorrandomrange)
- [RandomValueListOfNumber](#randomvaluelistofnumber)

### ColorGradientDefinition

A color that follows a parameter: the live value of the source picks a position on the gradient, on every frame.

| Field | Type | Required | What it is |
|---|---|---|---|
| `stops` | list of [ColorStop](#colorstop) | yes | The gradient, as `[position, color]` pairs in non-decreasing order of position: the position is a value of the source, in its own units, and the color a `0xRRGGBB` number. |
| `sourceParameterId` | string | yes | The source whose value is the position: `lifeProgress` for a color over the particle's life. |

### ColorStop

One stop of a gradient: `[position, color]`. The color is a `0xRRGGBB` number. The position is from 0 to 1 in a `ColorRandomRange`, and in the source parameter's own units in a `ColorGradientDefinition`. Stops go in non-decreasing order of position.

Type: list of number.

### ColorRandomRange

A gradient the particle samples ONCE at spawn to freeze a random color for its whole life. `stops` positions are normalized to [0,1]; a random position `x∈[0,1]` is drawn (optionally biased by `distribution`) and mapped through the gradient. Distinguished from `ColorGradientDefinition` by the absence of `sourceParameterId` (that one re-samples every frame against a live source).

| Field | Type | Required | What it is |
|---|---|---|---|
| `stops` | list of [ColorStop](#colorstop) | yes | The gradient to pick from, as `[position, color]` pairs. |
| `distribution` | [CurveDefinition](#curvedefinition) |  | How likely each position of the gradient is to be picked: x is the position (0 to 1), y the relative probability. Absent, every position is as likely as any other. |
| `distributionKind` | [ProbabilityCurveKind](#probabilitycurvekind) |  | Which preset `distribution` is, or `custom`. The engine reads `distribution`, not this. |

### ParticleBlendMode

Fixed compositing/blend mode for a Particle Layer. A static rendering setting, not a dynamic parameter — no randomness, curves, or animation. Adapters map these onto their backend's blend modes, and what each one costs there — or whether it degrades to `normal` — is the renderer's own answer, through `IRendererCapabilities.blendModeSupport`.

One of: `normal`, `add`, `screen`, `multiply`, `subtract`, `overlay`, `darken`, `lighten`, `color-dodge`, `color-burn`, `hard-light`, `soft-light`, `difference`, `exclusion`.

### ExternalForcesFactorOptions

How strongly the particles of a layer feel each external force: a multiplier per force, each in the value system of any other numeric parameter.

| Field | Type | Required | What it is |
|---|---|---|---|
| `gravityFactor` | [ModulatableNumber](#modulatablenumber) |  | Global gravitational acceleration factor. Without it, 0: the gravity does not reach the particle |
| `dampingFactor` | [ModulatableNumber](#modulatablenumber) |  | Global movement damping coefficient factor (opposes movement). Without it, 0: no damping |
| `windFactor` | [ModulatableNumber](#modulatablenumber) |  | Global wind force factor applied to particles. Without it, 0: the wind does not reach the particle |
| `pointForceFactors` | map of name to [ModulatableNumber](#modulatablenumber) |  | Per-particle sensitivity to each global point force, keyed by the point force's `id`. A particle is affected by a point force only when it carries a factor entry for it. Uses the same value system as the other factors (Fixed / Range / List / Linked / Modifiers). |

### KillOptions

Which region kills a layer's particles, and whether they die inside it or outside it.

| Field | Type | Required | What it is |
|---|---|---|---|
| `regionId` | string | yes | The `id` of one of the animation's `regions`. |
| `behavior` | [KillBehavior](#killbehavior) | yes | Whether the particles die inside the region or outside it. |

### KillBehavior

Where a layer's particles die relative to the area of the region named in its `kill`:
- `inside`: the particle dies as soon as it touches the area, that is, as soon as its   center or any corner of its bounding box is inside it (a "death zone").
- `outside`: the particle dies once it is fully outside the area, with neither its   center nor any corner of its bounding box inside it (classic containment).

One of: `inside`, `outside`.

### ParticleEventBindings

`ParticleLayerOptions.events` — registered event name → the trigger that fires it.

Type: map of name to [ParticleEventBinding](#particleeventbinding).

### ParticleEventBinding

A particle's binding of one registered event name to one of its triggers.

| Field | Type | Required | What it is |
|---|---|---|---|
| `particleTrigger` | [ParticleEventTrigger](#particleeventtrigger) | yes | The particle lifecycle moment that fires the event. |

### ParticleEventTrigger

A lifecycle moment a particle can bind an event to: one of `PARTICLE_EVENT_TRIGGERS`.

One of: `onSpawn`, `onDeath`, `onRegionEnter`, `onRegionExit`.

### EmitterEventBindings

`EmitterOptions.eventBindings` — registered event name → the trigger that fires it.

Type: map of name to [EmitterEventBinding](#emittereventbinding).

### EmitterEventBinding

An emitter's binding of one registered event name to one of its triggers.

| Field | Type | Required | What it is |
|---|---|---|---|
| `emitterTrigger` | [EmitterEventTrigger](#emittereventtrigger) | yes | The emitter lifecycle moment that fires the event: `'onEmitStart'`, `'onEmitStop'` or `'onFinished'`. |

### EmitterEventTrigger

A lifecycle moment an emitter can bind an event to: one of `EMITTER_EVENT_TRIGGERS`.

One of: `onEmitStart`, `onEmitStop`, `onFinished`.

### CapacityOptions

How many particles an emitter may have alive at once, and what happens when it reaches the limit.

| Field | Type | Required | What it is |
|---|---|---|---|
| `maxAlive` | number | yes | Maximum number of particles that can exist simultaneously: a whole number. |
| `limitStrategy` | [ParticleLimitStrategy](#particlelimitstrategy) |  | Strategy to apply when the pool is full |
| `initialPoolSize` | number |  | Initial number of particles to create in the pool: a whole number. |

### ParticleLimitStrategy

What an emitter does with a spawn when `maxAlive` particles are already alive:
- `'preventNew'` (default): the new particle is not born.
- `'killOldest'`: the particle that has lived longest dies to make room.
- `'killRandom'`: a random live particle dies to make room.

One of: `preventNew`, `killOldest`, `killRandom`.

### EmissionOptions

One emission cycle. Two shapes: a burst (`count` above 0) spawns `count` particles at once and ends; a rate spawns `rate` particles per second for `duration` seconds. Each number is drawn again when a cycle starts.

| Field | Type | Required | What it is |
|---|---|---|---|
| `duration` | [SpawnNumber](#spawnnumber) |  | Seconds a rate cycle lasts. Absent or 0, it never ends by itself. Not read by a burst. |
| `count` | [SpawnNumber](#spawnnumber) |  | Particles of a burst, all born in the same step. Above 0, the cycle is a burst and `rate` is not read. A whole number: a fixed value, the bounds of a Range and the values of a List have no decimals, and a Range draws a whole number, each from its min to its max as likely (or shaped by its `distribution`). A Linked one gives the whole number nearest to what its curve gives (18.3 is 18, 18.5 is 19). |
| `rate` | [SpawnNumber](#spawnnumber) |  | Particles born per second. |
| `spawnStrategy` | [ParticleSpawnStrategy](#particlespawnstrategy) |  | Where a new particle is drawn among the live ones of its layer. Defaults to `'back'`. |

### ParticleSpawnStrategy

Where a new particle is drawn among the live ones of its layer: `'front'` of them, at the `'back'` (default) or at a `'random'` depth.

One of: `front`, `back`, `random`.

### InitialStateOptions

What an emitter has already done by the time it is first shown.

| Field | Type | Required | What it is |
|---|---|---|---|
| `simulateTime` | [SpawnNumber](#spawnnumber) |  | Seconds simulated inside `start()`, before the first frame is shown: the warm-up. |
| `ensureAliveCount` | [SpawnNumber](#spawnnumber) |  | Least number of live particles after the warm-up: what is missing is spawned at once, up to `maxAlive`. A whole number, as `EmissionOptions.count` is. |

### PlaybackOptions

When an emission cycle starts and how it repeats. Only a cycle that ends (a burst, or a rate with `duration`) repeats.

| Field | Type | Required | What it is |
|---|---|---|---|
| `startDelay` | [SpawnNumber](#spawnnumber) |  | Seconds the emitter waits, once started, before its first cycle. |
| `interval` | [SpawnNumber](#spawnnumber) |  | Seconds between the end of a cycle and the start of the next. |
| `repeat` | [SpawnNumber](#spawnnumber) |  | How many more times the cycle runs after the first. Absent or 0, once. At the top of its domain (`EMITTER_OPTION_DOMAINS.repeat.max`), forever. A whole number, as `EmissionOptions.count` is. |

### RandomnessOptions

The random seed of an emitter.

| Field | Type | Required | What it is |
|---|---|---|---|
| `seedMode` | [RandomnessSeedMode](#randomnessseedmode) |  | Absent → inherit the playback's seeding: a seed derived from the playback's (`play({ seed })`, or else `ParticleAnimationOptions.randomness.seed`), so it replays when that one is declared and varies every session when it is not. Deriving (rather than reusing the playback's seed) is what keeps two emitters of the same animation from running identical streams. |
| `seed` | number |  | Only read with `seedMode: 'fixed'`. A whole number from 0 to 4294967295; any other value does not load. |

### RandomnessSeedMode

How an emitter seeds itself when it does not inherit from the animation.
- `'fixed'`: always the same `seed`; every session (a `play()`, a `reset()`)   returns to it, so the emitter replays even when the animation as a whole   does not.
- `'auto'`: a new random seed every session — deliberately unrepeatable,   even inside a seeded animation.

One of: `fixed`, `auto`.

### PerformanceOptions

Limits on simulation work, for the whole animation (`ParticleAnimationOptions.performance`) or for one emitter, capped by the animation's.

| Field | Type | Required | What it is |
|---|---|---|---|
| `maxUpdateRate` | number |  | Most simulation steps per second. The time of the frames in between accumulates and is simulated in the next step. A step may leave up to a tenth of an interval early, so the rate can briefly exceed this by up to 11%. On an emitter, only a rate lower than the animation's gives it a cadence of its own; the same or a higher one follows the animation's. A whole number. Defaults to 60. |
| `warmUpMaxTicks` | number |  | Most steps the warm-up (`initialState.simulateTime`) may take: a whole number. |

### RegionOptions

A named area declared at engine level. Regions are global to the engine (siblings of `externalForces` / `globalParameters`); a particle layer uses one by naming its `id` in `ParticleLayerOptions.kill`.

| Field | Type | Required | What it is |
|---|---|---|---|
| `id` | string | yes | What a layer's `kill.regionId` names it by. |
| `area` | [ShapeArea](#shapearea) | yes | Its shape, in the space of the animation. |

### PointForceConfig

A reusable positional external force (attractor / repeller). Declared at engine level (sibling of `regions` / `globalParameters`). The force owns its own behavior (`mode`); each particle only opts in to it through a `pointForceFactors[id]` sensitivity factor.

  - `mode`: `attract` pulls particles toward `position`; `repel` pushes them away.   - `strength`: acceleration magnitude at full influence (>= 0).   - `radius`: influence radius in pixels (>= 0). Outside it the contribution is 0.   - `falloff`: how strength decays with distance inside the radius.   - `enabled`: when false the force is inert.

| Field | Type | Required | What it is |
|---|---|---|---|
| `id` | string | yes | What a layer's `externalForces.pointForceFactors` names it by. |
| `name` | string | yes | The name a tool shows for it. |
| `position` | [PointValue](#pointvalue) | yes | Where it is, in the space of the animation. |
| `mode` | [PointForceMode](#pointforcemode) | yes | `'attract'` pulls particles toward `position`; `'repel'` pushes them away. |
| `strength` | number | yes | Acceleration at full influence. |
| `radius` | number | yes | Reach, in pixels. Beyond it the force does nothing. |
| `falloff` | [PointForceFalloff](#pointforcefalloff) | yes | How the strength fades from `position` to the edge of `radius`: `'none'` (the same everywhere inside), `'linear'` or `'smooth'`. |
| `enabled` | boolean | yes | `false` switches the force off. |

### PointForceMode

What a point force does to a particle in reach: `'attract'` pulls it toward the force, `'repel'` pushes it away.

One of: `attract`, `repel`.

### PointForceFalloff

How a point force's strength changes with distance inside its radius: `'none'` keeps it constant, `'linear'` fades it from full at the center to zero at the edge, `'smooth'` does the same along a smoothstep curve.

One of: `none`, `linear`, `smooth`.

### ExternalForcesOptions

The uniform forces of a playback: gravity, damping and wind. A particle feels each one only through the matching factor of its layer (`ExternalForcesFactorOptions`).

| Field | Type | Required | What it is |
|---|---|---|---|
| `gravity` | number |  | Global gravitational acceleration |
| `damping` | number |  | Global movement damping coefficient (opposes movement) |
| `wind` | [VectorValue](#vectorvalue) |  | Global wind force applied to particles |

### GlobalParameterOption

A value the game sets (`setGlobalParameter`). Just one value, without modes: anything that draws or follows a source is a local linked to it.

| Field | Type | Required | What it is |
|---|---|---|---|
| `id` | string | yes | Public name: what the game and every `sourceParameterId` address it by. |
| `type` | [CustomParameterType](#customparametertype) | yes | `'continuous'` (any number of the domain), `'discrete'` (whole numbers) or `'label'` (one of a list of names). |
| `label` | string | yes | The name a tool shows for it. |
| `domain` | [NumericDomain](#numericdomain) or list of string | yes | The range of a number, or the names of a `'label'` parameter. |
| `value` | number | yes | Default value; the label index for a `'label'` global. |

### CustomParameterType

What a custom parameter holds: `'continuous'` (any number of its domain), `'discrete'` (whole numbers) or `'label'` (one of a list of names).

A `'discrete'` value with decimals is rounded to the nearest whole number and clipped to the domain. A `'label'` is stored in the config as the index of its name in `domain`; the game sets it by name, never by number.

One of: `continuous`, `discrete`, `label`.

### NumericDomain

The value space a numeric parameter lives in: the range, the step and the decimals the engine declares for it.

| Field | Type | Required | What it is |
|---|---|---|---|
| `min` | number | yes | Lowest valid value, inclusive. In a config a value below it is a `PerseonConfigError`; through `option().set` it is clipped to it. |
| `max` | number | yes | Highest valid value, inclusive. In a config a value above it is a `PerseonConfigError`; through `option().set` it is clipped to it. |
| `step` | number |  | Increment a control for this value should move by. The engine does not enforce it. |
| `decimals` | number |  | Number of decimals a control for this value should show. The engine does not round to it. |

### CustomParameterOption

A local parameter: a value declared by the animation that other values can follow.

| Field | Type | Required | What it is |
|---|---|---|---|
| `id` | string | yes | Public name, unique among the animation's globals and locals. |
| `type` | [CustomParameterType](#customparametertype) | yes | `'continuous'` (any number of the domain), `'discrete'` (whole numbers) or `'label'` (one of a list of names). |
| `label` | string | yes | The name a tool shows for it. |
| `domain` | [NumericDomain](#numericdomain) or list of string | yes | The range of a number, or the names of a `'label'` parameter. |
| `value` | [CustomParameterValue](#customparametervalue) | yes | The value, in any of the four modes: Fixed, Range, List or Linked. |
| `sampleScope` | [CustomParameterSampleScope](#customparametersamplescope) |  | Sampling scope for Range / Random list values. Default `'playback'`. |

### CustomParameterValue

Allowed shapes for `CustomParameterOption.value`.

- `number` (Fixed): a constant scalar. Backwards-compatible with   the original API; existing callers passing a plain number keep   working unchanged.
- `RandomValueRange` (Range): min / max with optional distribution   curve. Sampled at the scope's re-sample moment (see   `CustomParameterSampleScope`).
- `RandomValueList<number>` (Random list): weighted list with a   selection mode (ordered / shuffle / random). Same sampling   timing as Range.
- `ParameterLinkRelation` (Linked): expression tying this   parameter's value to another source through a transfer curve.   Evaluated per frame against the live source.

One of:

- number
- [RandomValueRange](#randomvaluerange)
- [RandomValueListOfNumber](#randomvaluelistofnumber)
- [ParameterLinkRelation](#parameterlinkrelation)

### CustomParameterSampleScope

When a local parameter's Range / Random list value is drawn.

- `'playback'` (default): once per play session, when the playback starts or   resets, with the playback's RNG.
- `'emitter'`: once per emission cycle, by each emitter that reads it, with   that emitter's RNG.
- `'particle'`: once per particle, at birth, by each layer that reads it.

Only the emitters and layers that read a local draw it (`readersOf`), so an unread local consumes no randomness. Has no effect on Fixed or Linked values: Fixed ones never draw, and Linked ones are evaluated every frame.

One of: `playback`, `emitter`, `particle`.

### AnimationRandomnessOptions

Randomness of the animation: the seed of its playbacks, which samples their `'playback'` locals and which every emitter that inherits derives its own seed from. An emitter can seed itself instead (`EmitterOptions.randomness`).

| Field | Type | Required | What it is |
|---|---|---|---|
| `seed` | number |  | Fixed seed of every playback (`play({ seed })` gives one playback another). With one, every play and every `reset()` is the same, except for emitters in `'auto'` seed mode, which vary every session whatever is declared; without one, each of them draws a new random seed and varies. A whole number from 0 to 4294967295; any other value does not load. |

## Ranges

What each number accepts, from `@silentstatestudio/perseon/authoring`. A value outside its range makes the
file fail to load. The Step column is a guide for the controls of an editor (how far one nudge moves the
value): the engine checks only the minimum and the maximum, so any number between them loads.

### COMMON_NUMERIC_DOMAINS

Ranges the engine uses where a field has none of its own.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `signedInteger` | -1000000 | 1000000 | 1 |
| `nonNegativeInteger` | 0 | 1000000 | 1 |
| `positiveInteger` | 1 | 1000000 | 1 |
| `signedDecimal` | -1000000 | 1000000 | 0.01 |
| `nonNegativeDecimal` | 0 | 1000000 | 0.01 |
| `normalized` | 0 | 1 | 0.01 |
| `normalizedPrecise` | 0 | 1 | 0.001 |
| `signedNormalizedPrecise` | -1 | 1 | 0.001 |
| `percentage` | 0 | 100 | 1 |
| `angleRadians` | -6.283185307179586 | 6.283185307179586 | 0.01 |
| `uint32` | 0 | 4294967295 | 1 |

### CUSTOM_PARAMETER_DOMAINS

The numbers of a local or global parameter, by its `type`.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `continuous` | -1000000 | 1000000 | 0.01 |
| `discrete` | -1000000 | 1000000 | 1 |
| `labelIndex` | 0 | 1000000 | 1 |

### EMITTER_OPTION_DOMAINS

The capacity, cycle, warm-up and performance numbers of an emitter (`repeatInterval` is `playback.interval`). A `repeat` at its maximum repeats forever.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `maxAlive` | 1 | 1000000 | 1 |
| `initialPoolSize` | 0 | 1000000 | 1 |
| `simulateTime` | 0 | 1000000 | 0.01 |
| `ensureAliveCount` | 0 | 1000000 | 1 |
| `startDelay` | 0 | 1000000 | 0.01 |
| `repeat` | 0 | 1000000 | 1 |
| `repeatInterval` | 0 | 1000000 | 0.01 |
| `seed` | 0 | 4294967295 | 1 |
| `maxUpdateRate` | 1 | 1000000 | 1 |
| `warmUpMaxTicks` | 1 | 1000000 | 1 |

### EMITTER_PARAMETER_DOMAINS

The external forces of the animation and the emission numbers of an emitter (`spawnRate` is `emission.rate`, `spawnCount` is `emission.count`, `spawnDuration` is `emission.duration`).

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `gravity` | -1000 | 1000 | 1 |
| `damping` | 0 | 1 | 0.01 |
| `windX` | -10000 | 10000 | 1 |
| `windY` | -10000 | 10000 | 1 |
| `windMagnitude` | 0 | 10000 | 1 |
| `windAngle` | -6.283185307179586 | 6.283185307179586 | 0.01 |
| `spawnRate` | 0 | 1000000 | 0.01 |
| `spawnCount` | 0 | 1000000 | 1 |
| `spawnDuration` | 0 | 1000000 | 0.01 |
| `numberOfParticles` | 0 | 1000000 | 1 |

### MODIFIER_DOMAINS

The `strength` of a modifier.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `strength` | -10 | 10 | 0.01 |

### MODULATOR_DOMAINS

The numbers of a modulator (a waveform).

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `frequency` | 0 | 100 | 0.01 |
| `amplitude` | -1000 | 1000 | 0.01 |
| `offset` | -1000 | 1000 | 0.01 |
| `phase` | 0 | 1 | 0.001 |

### PARAMETER_OPTION_DOMAINS

The parts of a value: list weights, curve points and bends, color stops, areas.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `randomListWeight` | 1 | 1000000 | 1 |
| `curveAxis` | 0 | 1 | 0.001 |
| `curveSegmentBend` | -1 | 1 | 0.001 |
| `colorStopPosition` | 0 | 1 | 0.001 |
| `areaCoordinate` | -1000000 | 1000000 | 1 |
| `areaSize` | 0 | 1000000 | 1 |
| `areaRotation` | -6.283185307179586 | 6.283185307179586 | 0.01 |

### PARTICLE_OPTION_DOMAINS

The `lifetime` of a layer and its external force factors.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `lifetime` | 0 | 1000000 | 0.01 |
| `gravityFactor` | 0 | 1000000 | 0.01 |
| `dampingFactor` | 0 | 1000000 | 0.01 |
| `windFactor` | 0 | 1000000 | 0.01 |
| `pointForceFactor` | 0 | 1000000 | 0.01 |

### PARTICLE_PARAMETER_DOMAINS

The numbers of a layer, by the value they bound: `velocityMagnitude` and `velocityAngle` are `kinetics.velocity`, `accelerationMagnitude` is `kinetics.acceleration.magnitude`, `scaleX` and `scaleY` are `scale.value`, `rotationVelocity` is `rotation.velocity`, `alphaVelocity` is `alpha.velocity`, and so on. The same names are what a Linked value of a layer reads. Angles and rotations are radians.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `lifeProgress` | 0 | 1 | 0.01 |
| `lifetime` | 0 | 1000000 | 0.01 |
| `lifeElapsed` | 0 | 1000000 | 0.01 |
| `positionX` | -100000 | 100000 | 1 |
| `positionY` | -100000 | 100000 | 1 |
| `velocityX` | -10000 | 10000 | 1 |
| `velocityY` | -10000 | 10000 | 1 |
| `velocityMagnitude` | 0 | 10000 | 1 |
| `velocityAngle` | -6.283185307179586 | 6.283185307179586 | 0.01 |
| `accelerationX` | -1000 | 1000 | 1 |
| `accelerationY` | -1000 | 1000 | 1 |
| `accelerationMagnitude` | 0 | 1000 | 1 |
| `accelerationAngle` | -6.283185307179586 | 6.283185307179586 | 0.01 |
| `scaleX` | 0 | 1000 | 0.01 |
| `scaleY` | 0 | 1000 | 0.01 |
| `scaleVelocityX` | -100 | 100 | 0.01 |
| `scaleVelocityY` | -100 | 100 | 0.01 |
| `scaleAccelerationX` | -10 | 10 | 0.01 |
| `scaleAccelerationY` | -10 | 10 | 0.01 |
| `rotation` | -6.283185307179586 | 6.283185307179586 | 0.01 |
| `rotationVelocity` | -6.283185307179586 | 6.283185307179586 | 0.01 |
| `rotationAcceleration` | -6.283185307179586 | 6.283185307179586 | 0.01 |
| `alpha` | 0 | 1 | 0.001 |
| `alphaVelocity` | -1 | 1 | 0.001 |
| `alphaAcceleration` | -1 | 1 | 0.001 |

### POINT_FORCE_DOMAINS

The numbers of a point force.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `strength` | 0 | 1000000 | 0.01 |
| `radius` | 0 | 1000000 | 0.01 |
| `positionX` | -100000 | 100000 | 1 |
| `positionY` | -100000 | 100000 | 1 |

### SPRITE_ANIMATION_DOMAINS

The numbers of a sprite animation.

| Name | Minimum | Maximum | Step |
|---|---|---|---|
| `animationFPS` | 1 | 1000000 | 1 |
| `startFrame` | -1 | 1000000 | 1 |

### COLOR_DOMAIN

A color is a number from 0 to 16777215 (`0xFFFFFF`).

### Names

A name (an event, a parameter id) is at most 50 characters.

## Option paths

The paths a game can change on a live playback with `option(path)`, as `OPTION_PATH_CATALOG` lists them.
**Takes effect** is when the engine reads the node: `immediate`, every `tick`, at the `birth` of a particle,
when an emission `cycle` arms, when `start()` begins the `session`, or at `construction`. `<id>` stands for
the id of a point force or a region.

### On a playback

| Path | Kind | Takes effect | Range |
|---|---|---|---|
| `externalForces.gravity` | constant | tick | -1000 to 1000 |
| `externalForces.damping` | constant | tick | 0 to 1 |
| `externalForces.wind` | constant | tick | angle: -6.283185307179586 to 6.283185307179586<br>magnitude: 0 to 10000 |
| `pointForces.<id>` | record | tick |  |
| `pointForces.<id>.name` | constant | tick |  |
| `pointForces.<id>.position` | constant | tick |  |
| `pointForces.<id>.mode` | constant | tick |  |
| `pointForces.<id>.strength` | constant | tick | 0 to 1000000 |
| `pointForces.<id>.radius` | constant | tick | 0 to 1000000 |
| `pointForces.<id>.falloff` | constant | tick |  |
| `pointForces.<id>.enabled` | constant | tick |  |
| `regions.<id>` | record | tick |  |
| `regions.<id>.area` | composite | tick |  |
| `performance.maxUpdateRate` | constant | immediate | 1 to 1000000 |
| `performance.warmUpMaxTicks` | constant | immediate | 1 to 1000000 |

### On a emitter

| Path | Kind | Takes effect | Range |
|---|---|---|---|
| `emission.rate` | value | cycle | 0 to 1000000 |
| `emission.duration` | value | cycle | 0 to 1000000 |
| `emission.count` | value | cycle | 0 to 1000000 |
| `emission.spawnStrategy` | constant | birth |  |
| `playback.interval` | value | cycle | 0 to 1000000 |
| `playback.startDelay` | value | session | 0 to 1000000 |
| `playback.repeat` | value | session | 0 to 1000000 |
| `initialState.simulateTime` | value | session | 0 to 1000000 |
| `initialState.ensureAliveCount` | value | session | 0 to 1000000 |
| `capacity.maxAlive` | constant | birth | 1 to 1000000 |
| `capacity.limitStrategy` | constant | birth |  |
| `capacity.initialPoolSize` | constant | construction | 0 to 1000000 |
| `randomness.seedMode` | constant | construction |  |
| `randomness.seed` | constant | construction | 0 to 4294967295 |
| `eventBindings` | record | immediate |  |
| `performance.maxUpdateRate` | constant | immediate | 1 to 1000000 |
| `performance.warmUpMaxTicks` | constant | immediate | 1 to 1000000 |

### On a layer

| Path | Kind | Takes effect | Range |
|---|---|---|---|
| `lifetime` | value | birth |  |
| `texture` | composite | birth |  |
| `kill` | record | birth |  |
| `events` | record | birth |  |
| `blendMode` | constant | construction |  |
| `kinetics.position` | composite | birth |  |
| `kinetics.position.x` | value | birth |  |
| `kinetics.position.y` | value | birth |  |
| `kinetics.velocity` | composite | birth |  |
| `kinetics.velocity.angle` | value | birth |  |
| `kinetics.velocity.magnitude` | value | birth |  |
| `kinetics.acceleration` | composite | birth |  |
| `kinetics.acceleration.angle` | value | birth |  |
| `kinetics.acceleration.magnitude` | value | birth |  |
| `kinetics.maxVelocity` | constant | tick | 0 to 10000 |
| `scale.value` | composite | birth |  |
| `scale.value.x` | value | birth |  |
| `scale.value.y` | value | birth |  |
| `scale.velocity` | composite | birth |  |
| `scale.velocity.x` | value | birth |  |
| `scale.velocity.y` | value | birth |  |
| `scale.acceleration` | composite | birth |  |
| `scale.acceleration.x` | value | birth |  |
| `scale.acceleration.y` | value | birth |  |
| `scale.maxVelocity` | constant | tick | -100 to 100 |
| `rotation.value` | value | birth |  |
| `rotation.velocity` | value | birth |  |
| `rotation.acceleration` | value | birth |  |
| `rotation.maxVelocity` | constant | tick | -6.283185307179586 to 6.283185307179586 |
| `alpha.value` | value | birth |  |
| `alpha.velocity` | value | birth |  |
| `alpha.acceleration` | value | birth |  |
| `alpha.maxVelocity` | constant | tick | -1 to 1 |
| `color.value` | composite | birth |  |
| `externalForces.gravityFactor` | value | birth |  |
| `externalForces.dampingFactor` | value | birth |  |
| `externalForces.windFactor` | value | birth |  |
| `externalForces.pointForceFactors` | record | birth |  |
| `externalForces.pointForceFactors.<id>` | value | birth |  |
| `kinetics` | record | birth |  |
| `scale` | record | birth |  |
| `rotation` | record | birth |  |
| `alpha` | record | birth |  |

## Linked sources

What the `sourceParameterId` of a Linked value can name besides the ids of the animation's locals and
globals. A wider scope also sees the outer ones: a layer reads the particle, emitter and playback sources.

| Scope | Built-in sources |
|---|---|
| playback | `gravity`, `damping`, `windMagnitude`, `windAngle` |
| emitter | `spawnRate`, `spawnCount`, `spawnDuration` |
| particle | `lifeProgress`, `lifetime`, `lifeElapsed`, `positionX`, `positionY`, `velocityX`, `velocityY`, `velocityMagnitude`, `velocityAngle`, `accelerationX`, `accelerationY`, `accelerationMagnitude`, `accelerationAngle`, `scaleX`, `scaleY`, `scaleVelocityX`, `scaleVelocityY`, `scaleAccelerationX`, `scaleAccelerationY`, `rotation`, `rotationVelocity`, `rotationAcceleration`, `alpha`, `alphaVelocity`, `alphaAcceleration` |
