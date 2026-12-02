import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Application, Assets, Container, Texture, TextureSource } from 'pixi.js'
import {
    ParticleItem,
    Perseon,
    PerseonConfigError,
    PixiV8ParticleAtlas,
    parseAnimationOptions,
    type PerseonPlayback,
} from '../pixi-v8'
import type { ParameterInitOptions } from '../pixi-v8'
import { FakeTicker } from '../testing'
import { Perseon as WebGLPerseon, WebGLParticleAtlas, parseAnimationOptions as parseForWebGL } from '../webgl'
import { useWebGL } from '../webgl/webglFixtures'
import { ANIMATION_FORMAT_VERSION, OPTION_PATH_CATALOG } from '../authoring'
import { animation, emitter, layer } from '../characterization/fixtures'
import { continuous, linkTo } from './support'

/**
 * The code of `perseon-library/README.md`. Each test holds one fragment of the README between
 * `── README ──` and `── end ──`, with the names it assumes declared above it; the usage scenarios
 * (E1-E27) are the other half of that guarantee, and the ones that carry a fragment say so.
 * `readme.sync.test.ts` checks that every fragment here is, line by line, a block of the README, and the
 * README imports the names it imports from the same entry points this file does.
 */

const MS = 1000 / 60

const config = () => ({
    ...animation({
        events: ['hit'],
        globalParameters: [continuous('damage', 100, 10), continuous('power', 1, 0.5)],
        emitters: [
            emitter({
                id: 'debris',
                emission: { rate: 60, duration: 0.5 },
                particles: layer({
                    id: 'chunk',
                    lifetime: 0.3,
                    events: { hit: { particleTrigger: 'onSpawn' } },
                }),
            }),
        ],
    }),
    globalParameters: [
        { id: 'rain', type: 'continuous' as const, label: 'rain', domain: { min: 0, max: 100 }, value: 0 },
    ],
})

let ticker: FakeTicker
let perseon: Perseon
let warn: ReturnType<typeof vi.spyOn>
beforeEach(() => {
    ticker = new FakeTicker()
    perseon = new Perseon({ ticker })
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    perseon.destroy()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

const frames = (count: number) => {
    for (let frame = 0; frame < count; frame++) ticker.pump(MS)
}

/** A texture with no image behind it, which is all Pixi needs outside a browser. */
const aTexture = () => new Texture({ source: new TextureSource({ width: 4, height: 4 }) })

/** `Assets.load` without the network, as Pixi does it: the texture ends up cached under its URL. */
const stubAssetsLoad = () => {
    const loaded: string[] = []
    vi.spyOn(Assets, 'load').mockImplementation(async (url: unknown) => {
        const key = String(url)
        if (!Assets.cache.has(key)) Assets.cache.set(key, aTexture())
        loaded.push(key)
        return Assets.cache.get(key) as never
    })
    vi.spyOn(Assets, 'unload').mockImplementation(async (url: unknown) => Assets.cache.remove(String(url)))
    return loaded
}

describe('README: quick start', () => {
    test('a whole page: the Pixi application, a minimal config that loads, and a play that spawns', async () => {
        // Only what a browser would give is faked: the renderer `init` builds, the page and the image.
        const pageTicker = new FakeTicker()
        vi.spyOn(Application.prototype, 'init').mockImplementation(async function (this: Application) {
            Object.assign(this, { renderer: { canvas: { width: 800, height: 600 } }, ticker: pageTicker })
        })
        const appended: unknown[] = []
        vi.stubGlobal('document', { body: { appendChild: (node: unknown) => appended.push(node) } })
        const loaded = stubAssetsLoad()

        // ── README ──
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
        // ── end ──

        expect(appended).toEqual([app.canvas])
        expect(loaded).toEqual(['spark.png'])
        for (let frame = 0; frame < 30; frame++) pageTicker.pump(MS)
        const [playback] = sparks.playbacks
        expect(playback.isRunning).toBe(true)
        expect(playback.numberOfParticles).toBeGreaterThan(10)
        expect(app.stage.children).toHaveLength(1)
        // The config is clean: nothing clipped, nothing unresolved.
        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
        Assets.cache.remove('spark.png')
    })
})

describe('README: usage', () => {
    test('play fires and forgets, finished resolves, a continuous effect is stopped by its holder', async () => {
        const app = { ticker }
        const explosionConfig = config()
        const thrusterConfig = config()
        const world = new Container()
        const ship = new Container()
        const hit = { x: 10, y: 20 }
        const x = 1
        const y = 2

        // ── README ──
        const perseon = new Perseon({ ticker: app.ticker })

        const explosion = perseon.createAnimation(explosionConfig)
        const thruster = perseon.createAnimation(thrusterConfig)

        explosion.play({ parent: world, x: hit.x, y: hit.y })

        const done = explosion.play({ parent: world, x, y }).finished

        const left = thruster.play({ parent: ship, x: -12, y: 8 })
        left.stop()
        // ── end ──

        expect(left.isRunning).toBe(false)
        frames(80)
        await expect(done).resolves.toMatchObject({ reason: 'completed' })
        expect(explosion.idleCount).toBe(2)
        perseon.destroy()
    })

    test('loading a config file', () => {
        const text = JSON.stringify(config())

        // ── README ──
        const loaded = parseAnimationOptions(text)
        const explosion = perseon.createAnimation(loaded)
        // ── end ──

        expect(explosion.options.formatVersion).toBe(ANIMATION_FORMAT_VERSION)
        expect(() => parseAnimationOptions(JSON.stringify({ emitters: [] }))).toThrow(/formatVersion/)
    })

    test('an atlas loaded from its .png and .json publishes the frame ids a config names', async () => {
        const atlasJson = { frames: { spark: { frame: { x: 0, y: 0, w: 2, h: 2 } } }, meta: { scale: 1 } }
        vi.stubGlobal('fetch', async () => ({ json: async () => atlasJson }))
        const loaded = stubAssetsLoad()

        // ── README ──
        const atlas = new PixiV8ParticleAtlas()
        const atlasData = await fetch('effects/particles.json').then((response) => response.json())
        await atlas.load('effects/particles.png', atlasData)
        const frameIds = atlas.frameIds // the ids a config may name
        // ── end ──

        expect(loaded).toEqual(['effects/particles.png'])
        expect(frameIds).toEqual(['spark'])
        expect(Assets.cache.has('spark')).toBe(true)
        const fx = perseon.createAnimation({
            ...config(),
            emitters: [emitter({ particles: layer({ texture: 'spark' }) })],
        })
        fx.play({ parent: new Container() })
        frameIds.forEach((id) => expect(perseon.renderer.resolveTexture(id)).toBe(Assets.cache.get(id)))
        await atlas.destroy()
        expect(Assets.cache.has('spark')).toBe(false)
        expect(Assets.cache.has('effects/particles.png')).toBe(false)
    })

    test('a URL is an id once Assets has loaded it', async () => {
        stubAssetsLoad()

        // ── README ──
        await Assets.load('https://cdn.example.com/smoke.png')
        // the URL is a cache id now, and a config may name it like any other
        // ── end ──

        expect(perseon.renderer.resolveTexture('https://cdn.example.com/smoke.png')).toBe(
            Assets.cache.get('https://cdn.example.com/smoke.png'),
        )
        Assets.cache.remove('https://cdn.example.com/smoke.png')
    })
})

describe('README: prepare, start and release', () => {
    test('a prepared playback is customized before it starts (E1)', () => {
        const impact = perseon.createAnimation(config())
        const world = new Container()
        const hit = { x: 40, y: 10, material: 'wood' as const }
        const weapon = { damage: 30 }
        const MATERIAL = { wood: { texture: 'wood', tint: 0xff0000 } }

        // ── README ──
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
        // ── end ──

        expect(pb.isRunning).toBe(true)
        expect(pb.param('damage').current).toBe(30)
        expect(chunk.option('color.value').get()).toBe(0xff0000)
    })

    test('a prepared playback is kept at its end, start() plays it again and release() gives it back', () => {
        const muzzle = perseon.createAnimation(config())
        const gun = new Container()

        // ── README ──
        const shot = muzzle.prepare({ parent: gun })
        shot.start() // and again at every shot, once the last one ended
        // ── end ──
        for (let i = 0; i < 120; i++) ticker.pump(MS)
        expect(shot.alive).toBe(true)
        expect(shot.isRunning).toBe(false)
        shot.start()
        expect(shot.isRunning).toBe(true)
        // ── README ──
        shot.release() // when the gun goes away
        // ── end ──

        expect(shot.alive).toBe(false)
        expect(muzzle.idleCount).toBe(1)
    })

    test('release goes back to the pool at once and a stale handle is a no-op with a warning', () => {
        const fx = perseon.createAnimation(config())
        const world = new Container()

        // ── README ──
        const pb = fx.play({ parent: world })
        pb.release()
        const stillMine = pb.alive // false
        pb.stop() // does nothing, and says so
        // ── end ──

        expect(stillMine).toBe(false)
        expect(fx.idleCount).toBe(1)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
        const owner = fx.play({ parent: world })
        pb.stop()
        expect(owner.isRunning).toBe(true)
    })

    test('a one-shot detaches itself and the effect fades by closing its emitters, then release (E2)', () => {
        const fx = perseon.createAnimation(config())
        const world = new Container()

        vi.useFakeTimers()
        // ── README ──
        const trail = fx.play({ parent: world })
        trail.emitters.forEach((e) => (e.spawn = false)) // stop emitting; the live ones fade
        setTimeout(() => trail.release(), 300) // and back to the pool
        // ── end ──

        expect(trail.alive).toBe(true)
        vi.advanceTimersByTime(300)
        vi.useRealTimers()
        expect(trail.alive).toBe(false)
    })
})

describe('README: customizing an instance', () => {
    test('param pins a local, option().set replaces a node, reset undoes both', () => {
        const fx = perseon.createAnimation(config())
        const world = new Container()
        const pb = fx.prepare({ parent: world })

        // ── README ──
        pb.param('power').set(0.9) // a number pins the value
        pb.option('externalForces.gravity').set(300) // a node takes the shape it has in the JSON
        pb.start()
        pb.param('power').reset()
        // ── end ──

        expect(pb.param('power').pinned).toBe(false)
        expect(pb.param('power').current).toBe(0.5)
        expect(pb.option('externalForces.gravity').get()).toBe(300)
        expect(fx.options.externalForces?.gravity).not.toBe(300)
    })

    test('template defaults reach only the instances prepared afterwards', () => {
        const fx = perseon.createAnimation(config())
        const world = new Container()
        const before = fx.prepare({ parent: world })

        // ── README ──
        fx.param('power').set(0.2)
        const after = fx.prepare({ parent: world })
        // ── end ──

        expect(before.param('power').current).toBe(0.5)
        expect(after.param('power').current).toBe(0.2)
    })

    test('describe() on a handle names the stage', () => {
        const fx = perseon.createAnimation(config())
        const pb = fx.prepare({ parent: new Container() })

        // ── README ──
        const gravityStage = pb.option('externalForces.gravity').describe().stage // 'tick'
        const drawnStage = pb.param('power').describe().stage // 'session': drawn once per playback
        pb.param('power').set(0.9)
        const pinnedStage = pb.param('power').describe().stage // 'immediate': a pinned value is read now
        // ── end ──

        expect([gravityStage, drawnStage, pinnedStage]).toEqual(['tick', 'session', 'immediate'])
        expect(pb.param('power').describe()).toMatchObject({ stage: 'immediate', pinned: true })
    })

    test('a value out of its domain is clipped with a warning', () => {
        const fx = perseon.createAnimation(config())
        const pb = fx.prepare({ parent: new Container() })

        // ── README ──
        pb.param('power').set(5) // domain is [0, 1]: it becomes 1, with a warning
        // ── end ──

        expect(pb.param('power').current).toBe(1)
        expect(warn).toHaveBeenCalledTimes(1)
    })

    test('an emitter setter is persistent and read in the tick (E22)', () => {
        const pb = perseon.createAnimation(config()).play({ parent: new Container() })

        // ── README ──
        pb.getEmitter('debris')!.spawnDuration = 3
        // ── end ──

        expect(pb.getEmitter('debris')!.spawnDuration).toBe(3)
    })
})

describe('README: globals', () => {
    test('setGlobalParameter reaches every animation that declares the id (E12)', () => {
        const rainConfig = config()
        rainConfig.emitters[0].emission = { rate: linkTo('rain', 100) }
        const rainFx = perseon.createAnimation(rainConfig)
        const world = new Container()
        const rain = rainFx.play({ parent: world })

        // ── README ──
        perseon.setGlobalParameter('rain', 80)
        rain.windVector = { angle: 0, magnitude: 40 }
        // ── end ──

        frames(10)
        expect(rain.numberOfParticles).toBeGreaterThan(0)
    })

    test('an id no animation declares is not told; a value the animation cannot take is a diagnostic', () => {
        const declaring = perseon.createAnimation(config())
        perseon.setGlobalParameter('rain', 80)

        // ── README ──
        perseon.setGlobalParameter('rian', 80) // nobody declares 'rian': it is kept, and nothing is told
        perseon.setGlobalParameter('rain', 'heavy') // warns: 'rain' is a number, so it goes back to the value the animation declares
        // ── end ──
        expect(warn).toHaveBeenCalledTimes(1)
        expect(declaring.play({ parent: new Container() }).instance.globalValues[0]).toBe(0)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - setGlobalParameter\('rain'\)/)

        const rainConfig = config()
        expect(() => {
            // ── README ──
            const strict = new Perseon({ ticker, diagnostics: 'throw' })
            strict.createAnimation(rainConfig) // declares the global 'rain', a number
            strict.setGlobalParameter('rain', 'heavy') // throws an Error that starts with "Perseon - "
            // ── end ──
        }).toThrow(/^Perseon - /)
    })
})

describe('README: events', () => {
    test('three levels, one payload, and the handle to stop listening', () => {
        const fx = perseon.createAnimation(config())
        const world = new Container()
        const pb = fx.prepare({ parent: world, x: 100, y: 0 })
        const seen: string[] = []
        const sfx = { play: (name: string) => seen.push(name) }

        // ── README ──
        const stopListening = pb.on('hit', ({ particle }) => sfx.play(`pb ${particle!.parentX}`))
        fx.on('hit', ({ target, animation }) => sfx.play(target === pb && animation === fx ? 'animation' : '?'))
        perseon.on('hit', ({ emitter, layer }) => sfx.play(`${emitter.id}/${layer?.id}`))
        pb.start()
        // ── end ──

        frames(1)
        expect(seen.slice(0, 3)).toEqual(['pb 100', 'animation', 'debris/chunk'])
        const before = seen.filter((name) => name.startsWith('pb')).length
        stopListening()
        frames(2)
        expect(seen.filter((name) => name.startsWith('pb'))).toHaveLength(before)
        expect(seen.length).toBeGreaterThan(3)
    })

    test('an unknown event name throws and lists the valid ones', () => {
        const fx = perseon.createAnimation(config())
        const pb = fx.prepare({ parent: new Container() })

        expect(() => {
            // ── README ──
            pb.on('hti', () => undefined) // throws, and lists the events that exist: "Its events: hit."
            // ── end ──
        }).toThrow(/Its events: hit\./)
    })
})

describe('README: transform and coordinates', () => {
    test('the transform moves where the new ones are born, in the space of the animation (E2, E4)', () => {
        const fx = perseon.createAnimation(config())
        const world = new Container()
        const ship = { x: 7, y: 3 }
        const spawned: { x: number; y: number; parentX: number }[] = []
        fx.on('hit', ({ particle }) => spawned.push(particle!))

        // ── README ──
        const trail = fx.prepare({ parent: world, x: 100, y: 0 })
        trail.transform.x = ship.x
        trail.transform.y = ship.y
        trail.getEmitter('debris')!.transform.x = 1
        trail.getEmitter('debris')!.getLayer('chunk')!.transform.x = 2
        trail.start()
        // ── end ──

        frames(1)
        expect(spawned[0]).toMatchObject({ x: 10, y: 3, parentX: 110 })
    })

    test('traceTo spreads the births of a frame along the way; set places them at once', () => {
        const fx = perseon.createAnimation(
            animation({
                events: ['hit'],
                emitters: [
                    emitter({
                        id: 'debris',
                        emission: { rate: 600 },
                        particles: layer({ id: 'chunk', lifetime: 5, events: { hit: { particleTrigger: 'onSpawn' } } }),
                    }),
                ],
            }),
        )
        const world = new Container()
        const ship = { x: 0, y: 0 }
        const portal = { x: 500, y: 40 }
        const spawned: { x: number; y: number }[] = []
        fx.on('hit', ({ particle }) => spawned.push({ x: particle!.x, y: particle!.y }))

        // ── README ──
        const exhaust = fx.play({ parent: world })
        // ── end ──
        for (let frame = 1; frame <= 3; frame++) {
            ship.x = 60 * frame
            // ── README ──
            exhaust.transform.traceTo(ship.x, ship.y)
            // ── end ──
            spawned.length = 0
            frames(1)
            // The births of the frame lie along its 60 px, not on one spot.
            expect(spawned.length).toBeGreaterThan(5)
            expect(spawned.every(({ x, y }) => x >= ship.x - 60 && x <= ship.x && y === 0)).toBe(true)
            expect(new Set(spawned.map(({ x }) => x)).size).toBe(spawned.length)
        }
        // ── README ──
        exhaust.transform.set(portal.x, portal.y)
        // ── end ──
        spawned.length = 0
        frames(1)
        expect(spawned.length).toBeGreaterThan(5)
        expect(spawned.every(({ x, y }) => x === portal.x && y === portal.y)).toBe(true)
    })
})

describe('README: timeScale', () => {
    test('slow one playback without touching the others (E15)', () => {
        const fx = perseon.createAnimation(config())
        const world = new Container()

        // ── README ──
        const slow = fx.play({ parent: world, timeScale: 0.2 })
        const normal = fx.play({ parent: world })
        slow.timeScale = 0.5
        // ── end ──

        frames(10)
        expect(slow.elapsedTotal).toBeCloseTo(normal.elapsedTotal * 0.5, 6)
    })

    test('a delta that is not a finite, non-negative number advances nothing and is told once; 0 is silent', () => {
        const pb = perseon.createAnimation(config()).play({ parent: new Container() })
        ticker.pump(0)
        expect(warn).not.toHaveBeenCalled()
        for (const delta of [NaN, Infinity, -5, ticker as unknown as number]) ticker.pump(delta)
        expect(pb.elapsedTotal).toBe(0)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toContain("pass its 'deltaMS'")
        ticker.pump(MS)
        expect(pb.elapsedTotal).toBeCloseTo(1 / 60, 9)
    })
})

describe('README: describe', () => {
    test('a panel built from the description alone (E27)', () => {
        const boom = perseon.createAnimation(config())
        const live = boom.play({ parent: new Container() })
        const gui: { label: string; domain: unknown; set: (value: number | string) => void }[] = []
        const guiApi = {
            add: (label: string, domain: unknown, onChange: (value: number | string) => void) =>
                gui.push({ label, domain, set: onChange }),
        }

        // ── README ──
        const { globalParameters, localParameters, events, emitters, pointForces, regions } = boom.describe()
        for (const p of localParameters) guiApi.add(p.label, p.domain, (v) => live.param(p.id).set(v))
        // ── end ──

        expect(globalParameters.map((g) => g.id)).toEqual(['rain'])
        expect(events).toEqual(['hit'])
        expect(emitters).toEqual([{ id: 'debris', layers: [{ id: 'chunk' }] }])
        expect(pointForces).toEqual([])
        expect(regions).toEqual([])
        expect(gui.map((control) => control.label)).toEqual(['damage', 'power'])
        gui[1].set(0.25)
        expect(live.param('power').current).toBe(0.25)
    })
})

describe('README: configuration errors', () => {
    test('a bad set throws PerseonConfigError, names the path and changes nothing', () => {
        const fx = perseon.createAnimation(config())
        const pb = fx.prepare({ parent: new Container() })

        // ── README ──
        try {
            pb.option('externalForces.gravity').set('heavy' as never)
        } catch (error) {
            if (error instanceof PerseonConfigError) console.warn(error.path, error.message)
        }
        // ── end ──

        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0][0]).toBe('externalForces.gravity')
        expect(pb.option('externalForces.gravity').overridden).toBe(false)
    })

    /** The error a load throws: always a `PerseonConfigError`, and one whose message says `reason`. */
    const loadError = (options: unknown, reason: RegExp): PerseonConfigError => {
        try {
            perseon.createAnimation(options as never)
        } catch (error) {
            expect(error).toBeInstanceOf(PerseonConfigError)
            expect((error as Error).message).toMatch(reason)
            return error as PerseonConfigError
        }
        throw new Error(`the config loaded, though it should fail with ${reason}`)
    }
    const withEmitter = (patch: object) => ({ ...config(), emitters: [{ ...config().emitters[0], ...patch }] })
    const withLayer = (patch: object) =>
        withEmitter({ particles: { ...(config().emitters[0].particles as object), ...patch } })

    test('a load error names the field in the file, wraps a wrong shape and rejects __proto__', () => {
        const twoEmitters = (second: object) => ({
            ...config(),
            emitters: [config().emitters[0], { ...config().emitters[0], id: 'second', ...second }],
        })
        expect(loadError(twoEmitters({ emission: { rate: 'fast' } }), /finite number/).path).toBe(
            'emitters[1].emission.rate',
        )
        expect(loadError({ ...config(), performance: { maxUpdateRate: -1 } }, /out of bounds/).path).toBe(
            'performance.maxUpdateRate',
        )
        // `Infinity` is no limit through the setter only.
        loadError({ ...config(), performance: { maxUpdateRate: Infinity } }, /finite number/)
        // Whatever the validation trips on is wrapped, with the original as its `cause`.
        const failure = new RangeError('too deep')
        const tripping = config()
        Object.defineProperty(tripping.emitters[0], 'emission', {
            get: () => {
                throw failure
            },
        })
        expect(loadError(tripping, /shape the format does not take \(too deep\)/).cause).toBe(failure)
        const poisoned = JSON.stringify(config()).replace(/^\{/, '{"__proto__": {"polluted": true}, ')
        // `parseAnimationOptions` reads the file; `createAnimation` is what refuses the key.
        expect(() => perseon.createAnimation(parseAnimationOptions(poisoned))).toThrow(PerseonConfigError)
        expect(() => perseon.createAnimation(parseAnimationOptions(poisoned))).toThrow(/"__proto__" is not allowed/)
        const pb = perseon.createAnimation(config()).prepare({ parent: new Container() })
        const chunk = pb.getEmitter('debris')!.getLayer('chunk')!
        const velocity = JSON.parse('{"angle": 0, "magnitude": 1, "__proto__": {"polluted": true}}')
        expect(() => chunk.option('kinetics.velocity').set(velocity)).toThrow(PerseonConfigError)
        expect(() => chunk.option('kinetics.velocity').set(velocity)).toThrow(/"__proto__" is not allowed/)
    })

    test('loading checks the structure the README lists', () => {
        loadError(withEmitter({ emission: { rate: { values: [], selectionMode: 'random' } } }), /at least one entry/)
        loadError(withEmitter({ emission: { rate: { base: 10, modifiers: [] } } }), /only taken by a particle layer/)
        loadError(withEmitter({ capacity: { maxAlive: { min: 1, max: 2 } } }), /plain number/)
        loadError(withEmitter({ id: '' }), /non-empty string/)
        loadError({ ...config(), emitters: [config().emitters[0], config().emitters[0]] }, /used by another emitter/)
        const twin = { value: layer({ id: 'a' }) }
        loadError(
            withEmitter({ particles: { selectionMode: 'ordered', values: [twin, twin] } }),
            /used by another layer/,
        )
        loadError({ ...config(), events: ['hit', 'hit'] }, /declared twice/)
        loadError(withLayer({ texture: { textures: ['a', ''] } }), /non-empty source string/)
        loadError(withLayer({ texture: { textures: ['a'], animationLoop: 'yes' } }), /boolean/)
        loadError(
            withLayer({
                kinetics: {
                    position: {
                        points: [
                            { x: 0, y: 0 },
                            { x: 1, y: 0 },
                        ],
                    },
                },
            }),
            /3 points/,
        )
        const backwards = {
            stops: [
                [0.5, 0xff0000],
                [0.2, 0x00ff00],
            ],
        }
        loadError(withLayer({ color: { value: backwards } }), /must not be below the one before it/)
        const force = { id: 'p', name: 'p', position: { x: 0, y: 0 }, mode: 'attract', strength: 1, radius: 1 }
        loadError({ ...config(), pointForces: [{ ...force, falloff: 'none', enabled: 'yes' }] }, /enabled/)
        const label = { id: 'mood', type: 'label', label: 'mood', domain: ['calm', 2], value: 0 }
        loadError({ ...config(), globalParameters: [label] }, /a label must be a string/)
    })
})

describe('README: particle classes', () => {
    test('a ParticleClass on every emitter draws its state from the seeded rng', () => {
        const sparkConfig = config()

        // ── README ──
        class Spark extends ParticleItem {
            public override onInit({ particle, rng }: ParameterInitOptions) {
                particle.tint = rng.next() < 0.5 ? 0xffcc00 : 0xff6600
            }
        }

        const sparks = perseon.createAnimation({
            ...sparkConfig,
            emitters: sparkConfig.emitters.map((emitter) => ({ ...emitter, ParticleClass: Spark })),
        })
        // ── end ──

        // The tint each particle was born with, as its `onSpawn` event sees it, in a showing of seed 7.
        const replay = () => {
            const seen: number[] = []
            const pb = sparks.prepare({ parent: new Container(), seed: 7 })
            pb.on('hit', ({ particle }) => seen.push(particle!.tint))
            pb.start()
            frames(20)
            pb.release()
            return seen
        }
        const tints = replay()
        expect(tints.length).toBeGreaterThan(5)
        expect(new Set(tints)).toEqual(new Set([0xffcc00, 0xff6600]))
        // Seeded: a second showing with the same seed, on the recycled instance, draws the same tints.
        expect(replay()).toEqual(tints)
        expect(sparks.idleCount).toBe(1)
    })
})

/** Ten particles born in the first tick, and a warm-up that kills them: what the deferred-operations section needs. */
const burstConfig = () =>
    animation({
        events: ['hit', 'gone'],
        emitters: [
            emitter({
                id: 'debris',
                emission: { count: 10 },
                initialState: { simulateTime: 0.5 },
                particles: layer({
                    id: 'chunk',
                    lifetime: 0.1,
                    events: { hit: { particleTrigger: 'onSpawn' }, gone: { particleTrigger: 'onDeath' } },
                }),
            }),
        ],
    })

describe('README: operations inside a listener', () => {
    test('stop() from a listener of the instance in its tick applies at the end of the tick', () => {
        const fx = perseon.createAnimation(config())
        const pb = fx.prepare({ parent: new Container() })
        let inside: boolean | undefined

        // ── README ──
        pb.on('hit', ({ target }) => {
            target.stop() // applied when this tick ends
            inside = target.isRunning // still true here
        })
        pb.start()
        // ── end ──

        frames(1)
        expect(inside).toBe(true)
        expect(pb.isRunning).toBe(false)
    })

    test('the rest of the tick goes on: a listener hears every spawn of the tick, and a flag reacts once', () => {
        const fx = perseon.createAnimation(burstConfig())
        const pb = fx.prepare({ parent: new Container() })
        const stops = vi.spyOn(pb, 'stop')

        // ── README ──
        let handled = false
        pb.on('hit', ({ target }) => {
            if (handled) return // the other spawns of this tick come here too
            handled = true
            target.stop()
        })
        // ── end ──
        let heard = 0
        pb.on('hit', () => heard++)
        pb.start(true)

        frames(1)
        expect(heard).toBe(10)
        expect(stops).toHaveBeenCalledTimes(1)
        expect(pb.isRunning).toBe(false)
    })

    test('without the flag the same listener asks for the stop at every spawn of the tick', () => {
        const fx = perseon.createAnimation(burstConfig())
        const pb = fx.prepare({ parent: new Container() })
        const stops = vi.spyOn(pb, 'stop')
        pb.on('hit', ({ target }) => target.stop())
        pb.start(true)

        frames(1)
        expect(stops).toHaveBeenCalledTimes(10)
        expect(pb.isRunning).toBe(false)
    })

    test('a restart on an event the restart brings back stops at 64 rounds with one warning that names the fix', () => {
        const fx = perseon.createAnimation(burstConfig())
        const pb = fx.prepare({ parent: new Container() })

        // ── README ──
        // the warm-up kills particles, 'gone' fires on their death, and each restart does it again
        pb.on('gone', ({ target }) => {
            target.stop()
            target.start()
        })
        pb.start() // returns, running, with a deferral warning
        // ── end ──

        expect(pb.isRunning).toBe(true)
        const warnings = warn.mock.calls.filter((call) => String(call[0]).includes('the rest was dropped'))
        expect(warnings).toHaveLength(1)
        expect(String(warnings[0][0])).toContain('(stop() + start())')
        expect(String(warnings[0][0])).toContain("'debris'")
        expect(String(warnings[0][0])).toContain("'gone'")
        expect(String(warnings[0][0])).toContain('with a flag')
    })
})

describe('README: perseon/testing and perseon/authoring', () => {
    test('a game is tested with a FakeTicker', () => {
        const gameConfig = config()

        // ── README ──
        const fake = new FakeTicker()
        const testPerseon = new Perseon({ ticker: fake })
        const fx = testPerseon.createAnimation(gameConfig)
        const playback: PerseonPlayback = fx.play({ parent: new Container() })
        fake.pump(1000 / 60)
        // ── end ──

        expect(playback.elapsedTotal).toBeCloseTo(1 / 60, 9)
        expect(playback.numberOfParticles).toBeGreaterThan(0)
        testPerseon.destroy()
    })

    test('authoring holds the format version and the option catalog', () => {
        // ── README ──
        const stamp = { formatVersion: ANIMATION_FORMAT_VERSION }
        const layerPaths = OPTION_PATH_CATALOG.layer.map((entry) => entry.path)
        // ── end ──

        expect(stamp.formatVersion).toBe(3)
        expect(layerPaths).toContain('color.value')
    })
})

describe('README: plain WebGL', () => {
    // The browser around the adapter is a double (a context that records its calls, a canvas, animation frames):
    // what runs is the README's code, on the real adapter.
    const env = useWebGL()

    const EXPLOSION = {
        formatVersion: 3,
        emitters: [{ id: 'burst', emission: { count: 4 }, particles: { texture: 'spark', lifetime: 1 } }],
    }
    const ATLAS = { frames: { spark: { frame: { x: 0, y: 0, w: 16, h: 16 } } }, meta: { scale: 1 } }

    /** Answers the files of a page as JSON or text, and the images as the double does. */
    const serve = (files: Record<string, unknown>) => {
        vi.stubGlobal('fetch', async (url: unknown) => {
            const body = files[String(url)]
            if (body === undefined) return env.fetch(url)
            return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
        })
    }

    test('a page: a canvas, a stage, the atlas, an effect, played where the visitor clicks', async () => {
        const page = env.createCanvas({ cssWidth: 800, cssHeight: 600 })
        let onClick: ((event: { clientX: number; clientY: number }) => void) | undefined
        vi.stubGlobal('document', {
            querySelector: () => page.asElement(),
            addEventListener: (_type: string, listener: typeof onClick) => (onClick = listener),
        })
        serve({
            'effects/particles.json': ATLAS,
            'effects/explosion.perseon-runtime.json': EXPLOSION,
        })
        const Perseon = WebGLPerseon
        const parseAnimationOptions = parseForWebGL

        // ── README ──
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
        // ── end ──

        onClick!({ clientX: 120, clientY: 80 })
        env.frame(1000)
        env.frame(1050)
        await env.settle()
        expect(atlas.frameIds).toEqual(['spark'])
        expect(page.gl!.lastFlushQuads()).toHaveLength(4)
        expect(page.gl!.lastFlushDraws().map((draw) => draw.offsetUniform)).toEqual([[120, 80]])
        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
        atlas.destroy()
    })

    test('a package from the editor: the manifest, each atlas and the effect', async () => {
        serve({
            '/effects/campfire/manifest.json': {
                animation: { path: 'campfire.perseon-runtime.json' },
                atlases: [{ image: 'atlas.png', data: 'atlas.json' }],
            },
            '/effects/campfire/atlas.json': ATLAS,
            '/effects/campfire/campfire.perseon-runtime.json': EXPLOSION,
        })
        const perseon = new WebGLPerseon()
        const parseAnimationOptions = parseForWebGL

        // ── README ──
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
        // ── end ──

        expect(atlases.map((atlas) => atlas.frameIds)).toEqual([['spark']])
        const page = env.createCanvas({ cssWidth: 400, cssHeight: 300 })
        campfire.play({ parent: perseon.createStage(page.asElement()) })
        env.frame(1000)
        env.frame(1050)
        await env.settle()
        expect(page.gl!.lastFlushQuads()).toHaveLength(4)
        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
        atlases.forEach((atlas) => atlas.destroy())
    })
})
