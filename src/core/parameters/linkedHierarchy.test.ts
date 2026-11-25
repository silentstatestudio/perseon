import { describe, expect, test } from 'vitest'
import { LINKED_SOURCE_CATALOG } from './linkedSourceCatalog'
import { PerseonPlayback } from '../simulation/PerseonPlayback'
import { PerseonIntegration } from '../simulation/PerseonIntegration'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { FakeRenderer } from '../testing'
import type { ParticleAnimationOptions } from '../types'

// ---------------------------------------------------------------------------
// Links respect the hierarchy at load time too: playback → emitter → layer → particle.
// A node only reads sources of its own level or of the levels above it, at load and in
// `set`, with the same error. Each downward crossing is tested through both doors with
// the same case.
// ---------------------------------------------------------------------------

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}
const link = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: identity })

type Scope = 'playback' | 'emitter' | 'particle'
const declared = (id: string, sampleScope: Scope, value: unknown = 1) => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 10 },
    value,
    sampleScope,
})

/** One local of each scope, plus a global (a global is a `'playback'` local that the game sets). */
const LOCALS = [declared('pbLocal', 'playback'), declared('emLocal', 'emitter'), declared('paLocal', 'particle')]

/** A node of the emitter: the Linked-capable values of the emitter, by their path in the format. */
const EMITTER_NODES = [
    'emission.rate',
    'emission.count',
    'emission.duration',
    'playback.interval',
    'playback.startDelay',
    'playback.repeat',
    'initialState.simulateTime',
    'initialState.ensureAliveCount',
] as const

const putAt = (target: Record<string, unknown>, path: string, value: unknown) => {
    const [head, ...rest] = path.split('.')
    if (rest.length === 0) target[head] = value
    else {
        const inner = (target[head] ?? {}) as Record<string, unknown>
        target[head] = inner
        putAt(inner, rest.join('.'), value)
    }
}

interface Overrides {
    /** What replaces a local's `value`, by id. */
    locals?: Record<string, unknown>
    /** What an emitter node holds, by path. */
    emitterNodes?: Record<string, unknown>
    /** What `alpha.value` of the layer holds. */
    alpha?: unknown
}

/** A valid root animation; `overrides` is what a test makes read something. */
const fileWith = (overrides: Overrides = {}): ParticleAnimationOptions => {
    const emission: Record<string, unknown> = { count: 1 }
    for (const [path, value] of Object.entries(overrides.emitterNodes ?? {})) putAt({ emission }, path, value)
    const root: Record<string, unknown> = { emission }
    for (const [path, value] of Object.entries(overrides.emitterNodes ?? {})) {
        if (!path.startsWith('emission.')) putAt(root, path, value)
    }
    return {
        formatVersion: 3,
        localParameters: LOCALS.map((local) =>
            local.id in (overrides.locals ?? {}) ? { ...local, value: overrides.locals?.[local.id] } : local,
        ),
        emitters: [
            {
                id: 'em',
                ...root,
                particles: {
                    texture: '__test_texture__',
                    lifetime: 100,
                    ...(overrides.alpha === undefined ? {} : { alpha: { value: overrides.alpha } }),
                },
            },
        ],
    } as unknown as ParticleAnimationOptions
}

const viaPlayback = (config: ParticleAnimationOptions) => new PerseonPlayback(config, new FakeRenderer())
const viaCreateAnimation = (config: ParticleAnimationOptions) =>
    new PerseonIntegration(new FakeRenderer()).createAnimation(config)

const configError = (run: () => unknown): PerseonConfigError => {
    try {
        run()
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return error as PerseonConfigError
    }
    throw new Error('expected a PerseonConfigError, and nothing was thrown')
}

/** A playback of the valid animation, where the sets are asked. */
const playbackOfValid = () => viaPlayback(fileWith())

// Each case is one crossing, asked through both doors. `config` is the JSON that holds it; `set`
// asks the same node of a playback that was valid, with the same Linked.
interface Crossing {
    name: string
    source: string
    /** The path the error names: a node's in the set; a local's id in the set. */
    path: string
    config: ParticleAnimationOptions
    set: (playback: PerseonPlayback) => unknown
}

const emitterNodeReads = (path: string, source: string): Crossing => ({
    name: `the emitter node '${path}' reads '${source}'`,
    source,
    path,
    config: fileWith({ emitterNodes: { [path]: link(source) } }),
    set: (playback) => playback.emitters[0].option(path as 'emission.rate').set(link(source) as never),
})

const localReads = (id: string, source: string): Crossing => ({
    name: `the local '${id}' reads '${source}'`,
    source,
    path: id,
    config: fileWith({ locals: { [id]: link(source) } }),
    set: (playback) => playback.param(id).set(link(source) as never),
})

const crossings: Crossing[] = [
    // emitter → particle: a field (each one in the catalog) and a local
    ...LINKED_SOURCE_CATALOG.particle.map((field) => emitterNodeReads('emission.rate', field)),
    ...EMITTER_NODES.map((path) => emitterNodeReads(path, 'lifeProgress')),
    ...EMITTER_NODES.map((path) => emitterNodeReads(path, 'paLocal')),
    // playback → emitter and particle: catalog fields and locals
    ...[...LINKED_SOURCE_CATALOG.emitter, ...LINKED_SOURCE_CATALOG.particle].map((field) =>
        localReads('pbLocal', field),
    ),
    localReads('pbLocal', 'emLocal'),
    localReads('pbLocal', 'paLocal'),
    // emitter → particle: an 'emitter' local reads no particle fields or locals
    ...LINKED_SOURCE_CATALOG.particle.map((field) => localReads('emLocal', field)),
    localReads('emLocal', 'paLocal'),
]

describe('a Linked reads sources of its level or a wider one', () => {
    describe('what crosses downwards is rejected at load, naming the node and the source', () => {
        test.each(crossings)('$name, through the constructor and through createAnimation', (crossing) => {
            for (const load of [viaPlayback, viaCreateAnimation]) {
                const error = configError(() => load(crossing.config))
                expect(error.message).toContain(crossing.source)
                expect(error.path).toContain(crossing.path)
            }
        })
    })

    describe('and the same crossing is rejected by set, naming the node and the source', () => {
        test.each(crossings)('$name', (crossing) => {
            const error = configError(() => crossing.set(playbackOfValid()))
            expect(error.message).toContain(crossing.source)
            expect(error.path).toBe(crossing.path)
        })
    })

    describe('load and set agree: one reason and one path for the same crossing', () => {
        test('an emitter node that reads a particle field says what set says about it', () => {
            const crossing = emitterNodeReads('emission.rate', 'lifeProgress')
            const atLoad = configError(() => viaPlayback(crossing.config))
            const atSet = configError(() => crossing.set(playbackOfValid()))
            expect(atLoad.message).toContain('emission.rate')
            expect(atSet.message).toContain('emission.rate')
            expect(atLoad.message).toMatch(/scope or wider/)
            expect(atSet.message).toMatch(/scope or wider/)
        })
    })

    describe('a rejected crossing leaves the playback as it was', () => {
        test('a set that crosses downwards changes nothing: the next tick runs and the node keeps its value', () => {
            const playback = playbackOfValid()
            const before = playback.emitters[0].option('emission.rate').current
            expect(() => playback.emitters[0].option('emission.rate').set(link('lifeProgress') as never)).toThrow(
                PerseonConfigError,
            )
            expect(playback.emitters[0].option('emission.rate').current).toEqual(before)
        })
    })

    describe('what does not cross downwards keeps loading, and setting', () => {
        const allowed: { name: string; overrides: Overrides; set: (playback: PerseonPlayback) => unknown }[] = [
            {
                name: "an emitter node reads an emitter local, the emitter's own field and a playback one",
                overrides: {
                    emitterNodes: { 'emission.rate': link('emLocal'), 'emission.count': link('spawnDuration') },
                },
                set: (playback) => {
                    playback.emitters[0].option('emission.rate').set(link('emLocal') as never)
                    playback.emitters[0].option('emission.count').set(link('spawnDuration') as never)
                    playback.emitters[0].option('emission.duration').set(link('gravity') as never)
                    playback.emitters[0].option('emission.duration').set(link('pbLocal') as never)
                },
            },
            {
                name: 'a particle node reads an emitter local, a playback local and a field of the emitter',
                overrides: { alpha: link('emLocal') },
                set: (playback) => {
                    const alpha = playback.emitters[0].layers[0].option('alpha.value')
                    alpha.set(link('emLocal') as never)
                    alpha.set(link('pbLocal') as never)
                    alpha.set(link('spawnRate') as never)
                    alpha.set(link('lifeProgress') as never)
                },
            },
            {
                name: 'a particle node reads a particle local and a field of the particle',
                overrides: { alpha: link('paLocal') },
                set: (playback) => playback.emitters[0].layers[0].option('alpha.value').set(link('paLocal') as never),
            },
            {
                name: 'a particle local reads an emitter local, a playback local and the fields of every level',
                overrides: { locals: { paLocal: link('emLocal') } },
                set: (playback) => {
                    for (const source of ['emLocal', 'pbLocal', 'spawnRate', 'gravity', 'lifeProgress']) {
                        playback.param('paLocal').set(link(source) as never)
                    }
                },
            },
            {
                name: 'an emitter local reads a playback local and a field of the emitter',
                overrides: { locals: { emLocal: link('pbLocal') } },
                set: (playback) => {
                    playback.param('emLocal').set(link('spawnRate') as never)
                    playback.param('emLocal').set(link('pbLocal') as never)
                },
            },
            {
                name: 'a playback local reads a playback local and a field of the playback',
                overrides: { locals: { pbLocal: link('gravity') } },
                set: (playback) => playback.param('pbLocal').set(link('windMagnitude') as never),
            },
        ]

        test.each(allowed)('$name, at load', ({ overrides }) => {
            expect(() => viaPlayback(fileWith(overrides))).not.toThrow()
            expect(() => viaCreateAnimation(fileWith(overrides))).not.toThrow()
        })

        test.each(allowed)('$name, in set', ({ set }) => {
            expect(() => set(playbackOfValid())).not.toThrow()
        })
    })
})
