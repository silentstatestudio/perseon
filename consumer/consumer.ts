// What a host writes against the built package (`npm run test:consumer`): the entry points
// resolved through `package.json#exports`, in strict mode and with the declarations checked
// (`skipLibCheck: false`), which is what a consumer that does not skip them runs.
import {
    ParticleItem,
    PerseonAnimation,
    PerseonIntegration,
    PerseonPlayback,
    parseAnimationOptions,
} from '@silentstatestudio/perseon'
import type {
    IRenderer,
    OptionStage,
    ParameterInitOptions,
    ParameterUpdateOptions,
    ParticleLayerOptions,
} from '@silentstatestudio/perseon'
import type { ParticleAnimationOptions } from '@silentstatestudio/perseon/core'
import type { Container } from 'pixi.js'
import { Perseon, PerseonPlayback as PixiPerseonPlayback } from '@silentstatestudio/perseon/pixi-v8'
import type { ITicker, LocalParameterHandle } from '@silentstatestudio/perseon/pixi-v8'
import { Perseon as PerseonV7 } from '@silentstatestudio/perseon/pixi-v7'
import { Perseon as PhaserPerseon } from '@silentstatestudio/perseon/phaser'
import type { PhaserSceneLike } from '@silentstatestudio/perseon/phaser'
import {
    MAX_PARAMETER_VALUE,
    OPTION_PATH_CATALOG,
    findOptionPathEntry,
    validateAnimationOptions,
} from '@silentstatestudio/perseon/authoring'
import type { AnimationValidationIssue, AnimationValidationResult } from '@silentstatestudio/perseon/authoring'
import { FakeRenderer, FakeTicker } from '@silentstatestudio/perseon/testing'

declare const options: ParticleAnimationOptions
declare const parent: Container

const animation = new Perseon({ ticker: new FakeTicker() }).createAnimation(options)
const playback = animation.play({ parent, x: 10, y: 20 })
playback.option('externalForces.gravity').set(20)
playback.param('power').set(3)
const handle: LocalParameterHandle = playback.param('power')
const isPlayback: boolean = playback instanceof PixiPerseonPlayback
declare const ticker: ITicker
declare const stage: OptionStage
const stop = playback.on('hit', (event) => event.particle?.x)
stop()
playback.release()

// A `ParticleClass`: the hooks read the particle, draw from the emitter's seeded generator, and reach
// the emitter's id and its playback, which is all a hook is handed.
class Spark extends ParticleItem {
    public trail: number[] = []

    public override onInit({ particle, emitter, rng }: ParameterInitOptions) {
        particle.tint = rng.next() < 0.5 ? 0xffcc00 : 0xff6600
        this.trail = emitter.id === undefined ? [] : [particle.x]
    }

    public override onUpdate({ particle, emitter, elapsedSec }: ParameterUpdateOptions) {
        this.trail.push(particle.x)
        if (particle.lifeProgress >= 1 && elapsedSec > 0) emitter.playback.stop()
        if (this.trail.length > 100) emitter.playback.start(true)
        const power: number | string | undefined = emitter.playback.param('power').current
        particle.alpha = typeof power === 'number' ? power : 1
    }

    public override reset() {
        super.reset()
        this.trail = []
    }
}
// The same hooks from the config, on a layer.
const layer: ParticleLayerOptions = {
    texture: 'spark',
    kill: { regionId: 'zone', behavior: 'inside' },
    onInit: ({ particle, rng }) => {
        particle.rotation = rng.next() * Math.PI
    },
    onUpdate: ({ particle, emitter, elapsedSec }) => {
        if (emitter.id === 'trail') particle.alpha -= elapsedSec
    },
}
const withSparks: ParticleAnimationOptions = { ...options, emitters: [{ ParticleClass: Spark, particles: layer }] }

// A host with no integration builds the animation itself.
declare const renderer: IRenderer<Container>
const byHand = new PerseonAnimation(withSparks, renderer)
const byHandWithTicker = new PerseonAnimation(withSparks, renderer, ticker)
const pooled = byHand.play({ parent, x: 0, y: 0 })
const unpooled = new PerseonPlayback(withSparks, renderer, ticker, {
    globals: new Perseon({ ticker: new FakeTicker() }),
})

// A tool checks a file before a game loads it: the result narrows on `ok`.
declare const fileText: string
const checked: AnimationValidationResult = validateAnimationOptions(fileText, { textures: ['spark'] })
const problems: readonly AnimationValidationIssue[] = checked.ok ? checked.warnings : checked.errors
const loadable: ParticleAnimationOptions | undefined = checked.ok ? checked.animation : undefined
const needed: readonly string[] = checked.ok ? checked.textures : []
export const validated = [problems.map((issue) => `${issue.path}: ${issue.message}`), loadable, needed]

// The Phaser entry, with no Phaser installed for it: its declarations describe the scene with interfaces of their own.
declare const scene: PhaserSceneLike
export const onPhaser = new PhaserPerseon({ scene }).createAnimation(options).play({ parent: scene })

export const typed = [handle, isPlayback, ticker, stage, byHandWithTicker, pooled, unpooled]
export const used = [PerseonIntegration, PerseonPlayback, parseAnimationOptions, PerseonV7, MAX_PARAMETER_VALUE]
export const catalog = [
    OPTION_PATH_CATALOG,
    findOptionPathEntry('playback', 'externalForces.gravity'),
    FakeTicker,
    FakeRenderer,
]
