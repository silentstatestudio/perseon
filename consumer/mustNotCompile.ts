// Classes the engine builds and a host only receives. Each line must stay a compile error:
// the engine reaches them through an internal factory, so `new` from outside has no meaning.
import {
    Emitter,
    LocalDefaultHandle,
    LocalParameterHandle,
    ParameterHandle,
    ParticleItem,
    ParticleLayer,
    PerseonAnimation,
} from '@silentstatestudio/perseon'
import type {
    IRenderer,
    ParameterInitOptions,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    PerseonIntegration,
} from '@silentstatestudio/perseon'

// @ts-expect-error an Emitter comes from playback.emitters, not from a constructor
new Emitter()
// @ts-expect-error a ParticleLayer comes from emitter.layers, not from a constructor
new ParticleLayer()
// @ts-expect-error a ParameterHandle comes from option(path), not from a constructor
new ParameterHandle()
// @ts-expect-error a LocalDefaultHandle comes from animation.param(id), not from a constructor
new LocalDefaultHandle()
// @ts-expect-error a LocalParameterHandle comes from playback.param(id), not from a constructor
new LocalParameterHandle()

// What the engine keeps to itself. Each line must stay a compile error: the declarations leave it out.
declare const perseon: PerseonIntegration
declare const particle: ParticleItem
declare const animation: ParticleAnimationOptions
declare const renderer: IRenderer
// @ts-expect-error the registry of the globals is the engine's; a host uses setGlobalParameter and getGlobalParameter
export const registry = perseon.globalRegistry
// What the engine does with a particle is reserved: a host neither calls it nor declares it in a subclass.
// @ts-expect-error the pool initializes a particle; a host's own setup goes in onInit
particle.init({})
// @ts-expect-error the emitter integrates a particle every tick; a host's own step goes in onUpdate
particle.updatePhysics({ elapsedSec: 0.1 })
// @ts-expect-error the integration adds the uniform forces; a host does not call it
particle.updateEnvironment(0.1, { gravity: 0, dampingCoefficient: 0, wind: { x: 0, y: 0 } })
// @ts-expect-error the engine advances the sprite-sheet animation every tick
particle.updateTexture(0.1)
export class Clashes extends ParticleItem {
    // @ts-expect-error init is reserved for the engine; a subclass sets itself up in onInit
    public init() {}
    // @ts-expect-error updatePhysics is reserved for the engine; a subclass steps itself in onUpdate
    public updatePhysics = 2
    // @ts-expect-error updateEnvironment is reserved for the engine
    public updateEnvironment(): void {}
    // @ts-expect-error updateTexture is reserved for the engine
    public updateTexture(_elapsedSec: number): void {}
}
// The engine's per-particle state is reserved too, whatever the visibility a subclass gives it.
// @ts-expect-error layer is the engine's: the layer a particle was born into
export class ClashesWithLayer extends ParticleItem {
    public layer = 2
}
// @ts-expect-error mem is the engine's: the state its program keeps per particle
export class ClashesWithMem extends ParticleItem {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the name under test
    protected mem: number[] = []
}
// @ts-expect-error bornX is the engine's: where the particle was born
export class ClashesWithBornX extends ParticleItem {
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/naming-convention -- the name under test
    private bornX = 'left'
}
// @ts-expect-error bornY is the engine's, as bornX
export class ClashesWithBornY extends ParticleItem {
    public bornY = 0
}
// @ts-expect-error a layer names the region that kills its particles in kill, not in region
export const oldKey: ParticleLayerOptions = { texture: 'spark', region: { regionId: 'zone', behavior: 'killInside' } }
// @ts-expect-error the extra parameters of the constructor are how an integration builds an animation
new PerseonAnimation(animation, renderer, undefined, () => undefined)
// A hook's emitter and generator are narrow: what the engine's own objects carry beyond them is not there.
export const hook = ({ emitter, rng }: ParameterInitOptions) => {
    // @ts-expect-error a hook's generator only draws: it cannot be reseeded
    rng.reseed(1)
    // @ts-expect-error a hook reads the emitter's id and playback; the spawn state is the playback's emitters'
    emitter.spawn = false
}
