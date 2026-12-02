# Characterization

Tests that pin what the engine does for behaviors that have changed, or may change, on
purpose. They record the behavior as it is, quirks included, so that a change cannot
alter it by accident: if one of these tests fails, something observable moved, and the
change has to be deliberate and visible in the diff.

They run in the `core` Vitest project; nothing here is exported or bundled.

## Ids

Every case has an id, and the id is the only link between a file, its tests and the
register in `differences.test.ts`:

- `D01` … `D28`: **characterized behavior differences**. Each one is a behavior that
  differs from what a reader would expect, or that changed on purpose.
- `H01` … `H13`: **gaps**. Behavior that already existed but had no test.
- `DX1` … `DX5`: **extra differences** found outside the `D` list.

## Rules

- **One file per id**: `D01-<kebab-name>.characterization.test.ts` … `D28-…`,
  `H01-…` … `H13-…`, `DX1-…` … `DX5-…`. Two changes touching different differences
  never touch the same file.
- Each file exports `export const status: Status = 'as-is'` (behavior pinned as it is
  today) or `'changed'` (behavior after a deliberate change), and titles every test
  `[Dnn] …` (`[H03] …`, `[DX1] …`).
- **A characterization test is never deleted.** The change that introduces a
  difference edits the expectation on purpose, sets `status = 'changed'` and leaves
  the old value in a comment: `// formerly: frame 1`.
- **Tests are not edited to get a green run.** Tolerances, expected values and
  baselines stay as recorded; only a deliberate change of behavior moves them.
- **Only surfaces that stay stable**: configs from `fixtures.ts`, `runTrace` /
  `createStage` from `harness.ts` (`PerseonIntegration` → `createAnimation` → `play`,
  the fake ticker, and what the render groups hold). Never `ParameterCompiler`,
  `ParameterStore`, closures, `ParticleItem` fields or other internals.
- Any API that has been retired or may change (`eventHandler`, `emitter.x/y`,
  emission setters, `updateGlobalParameter`, `updateRuntimeOptions`, `reseed`) goes
  through `surface.ts`. When such an API is retired, the adapter is rewritten, not the
  tests.
- **Parameter names are not repeated across scopes** (root, emitter, layer): format 2
  puts every local in one namespace at the root. Only a test about that very case may
  repeat one, and it says so in a comment:
  `// name repeated across scopes on purpose`.
- Fixed strategies and the default seed, except in RNG tests, so a change of RNG
  sequence (D15, D16) does not drag tests that are not about it.
- Every test runs and asserts: no `.skip(`, `.todo(`, `.only(` (nor `skipIf`,
  `runIf`, `fails`), no `test.each`/`test.concurrent` (plain `test(…)` / `it(…)`
  with a literal title), and `beforeEach(() => expect.hasAssertions())` — or
  `expect.assertions(n)` in every test.
- `differences.test.ts` holds the fixed list of ids and checks every file: name and
  extension, one file per id, `status`, the rules above and `[id]` in the title of
  every `test(…)`. A missing file fails (`ALLOW_MISSING = false`).

## Writing one

```ts
// Dnn-<kebab-name>.characterization.test.ts — Dnn is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { lifeOf, runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'as-is'

describe('[Dnn] what the difference is about', () => {
    beforeEach(() => expect.hasAssertions())

    test('[Dnn] what it does today, in one sentence', () => {
        const trace = runTrace(singleLayer({ kinetics: { velocity: { angle: 0, magnitude: 100 } } }), {
            frames: 25, // 25 × 20 ms = 0.5 s
        })
        const life = lifeOf(trace, 0) // the first particle born, frame by frame
        expect(life[life.length - 1].x).toBeCloseTo(50, 6)
        expect(life[life.length - 1].vx).toBeCloseTo(100, 6)
    })
})
```

- `runTrace(config, { seed, frames, deltaMS, play, beforeFrame })` plays once and
  returns `frames[k]`, the state after `k` pumps (`frames[0]` is right after
  `play()`). Each particle has a birth-order `id`, its position in the playback's
  space, `vx`/`vy` (the velocity the engine holds, px/s, through
  `surface.particleVelocity` — never derive it from positions: the position advances
  by the mean of the velocities at the start and at the end of the step, D04, so a
  finite difference gives that mean), rotation, scale, alpha, tint, anchor and
  texture source.
- `seed` is the animation's; `play: { seed, parent, x, y, emit }` places one
  playback, and its `seed` is that playback's own (without one, the playback takes
  the animation's). Recycling and seeded plays go through `stage.play`, never
  `stage.animation.play`.
- `beforeFrame(frame, playback, stage)` acts between frames — through `surface.ts`.
- `createStage(config, { seed })` is the lower level: several `play()`s, pool
  recycling, `pump(deltaMS, times)` and `snapshot()` at will.
- Defaults: seed `1`, frames of 20 ms, one emitter emitting one particle with a
  100 s life, no forces, no ids. Angles are in radians. A newborn particle advances
  only its age, from its birth instant to the end of the step: the first one is born
  at the start of the first frame, so its age there is the whole frame (100 px/s →
  `x = 2` on frame 1).
- **Some reference numbers** (for example the ones in D01, D02 and D04) were taken
  with `deltaMS: 1000 / 60` (30 frames in D01 and D04; 50 or 60 in D02, where the last live frame of the 60 is 59), not with the 20 ms default: a test that
  checks them passes those options.
- Configs: `singleLayer(layer, emitter, animation)` or
  `animation({ emitters: [emitter({ particles: layer(…) })] })`. Their input types
  (`LayerSpec`, `EmitterSpec`, `AnimationSpec`, `ParameterSpec`) are frozen in
  `fixtures.ts`, so they keep compiling when the format changes.
- If a test needs an adapter `surface.ts` lacks, add it there (one function per
  retired API) rather than calling the API from the test.

## Other files

- `harness.test.ts` tests the harness itself; it is not a characterization (no
  `[Dnn]`, no `status`).
- `seededReplay.golden.test.ts` replays seeded scenes frame by frame and compares a
  digest of the exact bits of every live particle. If it fails after a deliberate
  change of behavior, regenerate the expected values with `PERSEON_GOLDEN_PRINT=1`,
  and before keeping them:
    - write down, for **every** scene whose values moved, why it moved (which change
      of behavior reaches it); a scene that moved with no reason that reaches it is a
      bug, not a new value;
    - check that the new values are reproducible: the same values from two separate
      processes, and the same values with the file run alone and inside the whole
      suite.
