import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { OPTION_PATH_CATALOG, type OptionScope } from './optionPaths'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { PerseonPlayback } from '../simulation/PerseonPlayback'
import type { ParticleAnimationOptions } from '../types'

/**
 * `JSON.parse` makes `"__proto__"` an own key. Every way a host hands an object
 * to a running animation has to refuse it with a `PerseonConfigError`, at the node
 * and nested, and not only the paths that copy their config before reading it.
 * A node that refuses the object for another reason first is refused all the same.
 */

const parse = (text: string): never => JSON.parse(text) as never

const PROTO_AT_NODE = '{"angle":0,"magnitude":1,"id":"pull","__proto__":{"x":1}}'
const PROTO_NESTED = '{"a":{"b":[{"__proto__":{"x":1}}]},"x":0,"y":0}'

const config = (): ParticleAnimationOptions =>
    animation({
        regions: [{ id: 'water', area: { center: { x: 0, y: 0 }, width: 10, height: 10 } }],
        pointForces: [
            {
                id: 'pull',
                name: 'Pull',
                position: { x: 0, y: 0 },
                mode: 'attract',
                strength: 10,
                radius: 10,
                falloff: 'none',
                enabled: true,
            },
        ],
        emitters: [emitter({ id: 'em', particles: layer({ id: 'ly' }) })],
    })

let stages: Stage[] = []
afterEach(() => {
    stages.forEach((stage) => stage.destroy())
    stages = []
})

const play = (): { stage: Stage; playback: PerseonPlayback } => {
    const stage = createStage(config())
    stages.push(stage)
    return { stage, playback: stage.animation.prepare({ parent: WORLD, x: 0, y: 0 }) }
}

const refused = (run: () => unknown) => {
    let thrown: unknown
    try {
        run()
    } catch (error) {
        thrown = error
    }
    expect(thrown).toBeInstanceOf(PerseonConfigError)
}

const concrete = (path: string) => path.replace('<id>', path.startsWith('regions') ? 'water' : 'pull')

const handleOf = (playback: PerseonPlayback, scope: OptionScope, path: string) => {
    const target = concrete(path)
    if (scope === 'playback') return playback.option(target as never)
    const owner = playback.getEmitter('em')!
    return scope === 'emitter' ? owner.option(target as never) : owner.getLayer('ly')!.option(target as never)
}

const rows = (Object.keys(OPTION_PATH_CATALOG) as OptionScope[]).flatMap((scope) =>
    OPTION_PATH_CATALOG[scope].map((entry) => [scope, entry.path] as const),
)

describe('option(path).set refuses an own "__proto__" key', () => {
    test.each(rows)('%s scope: %s', (scope, path) => {
        const { playback } = play()
        refused(() => handleOf(playback, scope, path).set(parse(PROTO_AT_NODE)))
        refused(() => handleOf(playback, scope, path).set(parse(PROTO_NESTED)))
    })

    test('a wind pair is refused too, which the plain path would otherwise read by name', () => {
        const { playback } = play()
        refused(() => playback.option('externalForces.wind').set(parse('{"angle":0,"magnitude":1,"__proto__":{}}')))
    })
})

describe('the other entry points that take a host object', () => {
    test('param(id).set on a playback local', () => {
        const stage = createStage(
            animation({
                globalParameters: [],
                emitters: [emitter({ id: 'em', particles: layer({ id: 'ly' }) })],
                localParameters: [
                    {
                        id: 'k',
                        type: 'continuous',
                        label: 'k',
                        domain: { min: 0, max: 1 },
                        value: 0,
                        sampleScope: 'playback',
                    },
                ] as never,
            } as never),
        )
        stages.push(stage)
        const playback = stage.animation.prepare({ parent: WORLD, x: 0, y: 0 })
        refused(() => playback.param('k').set(parse('{"min":0,"max":1,"__proto__":{}}')))
        refused(() => stage.animation.param('k').set(parse('{"min":0,"max":1,"__proto__":{}}')))
    })

    test('addPointForce and updatePointForce', () => {
        const { playback } = play()
        const force =
            '{"id":"extra","name":"X","position":{"x":0,"y":0},"mode":"attract","strength":1,"radius":1,"falloff":"none","enabled":true,"__proto__":{}}'
        refused(() => playback.addPointForce(parse(force)))
        refused(() => playback.updatePointForce('pull', parse('{"strength":2,"__proto__":{}}')))
    })

    test('addRegion', () => {
        const { playback } = play()
        refused(() =>
            playback.addRegion(
                parse('{"id":"pond","area":{"center":{"x":0,"y":0},"width":1,"height":1},"__proto__":{}}'),
            ),
        )
    })

    test('params of play() and prepare()', () => {
        const stage = createStage(config())
        stages.push(stage)
        const params = parse('{"__proto__":1}')
        expect(() => stage.animation.prepare({ parent: WORLD, x: 0, y: 0, params })).toThrow(PerseonConfigError)
        expect(() => stage.animation.play({ parent: WORLD, x: 0, y: 0, params })).toThrow(PerseonConfigError)
    })

    test('setGlobalParameter does not take an object', () => {
        const stage = createStage(config())
        stages.push(stage)
        expect(() => stage.perseon.setGlobalParameter('g', parse('{"__proto__":{}}'))).toThrow()
    })
})
