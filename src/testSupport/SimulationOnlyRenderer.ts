import type {
    IParticleGroup,
    IParticleGroupOptions,
    IParticleVisualState,
    IRenderNode,
    IRenderRootNode,
    IRenderer,
    ITextureRef,
} from '../core/rendering'

/**
 * A renderer that draws nothing, so that tests exercise the simulation alone.
 *
 * The engine cannot be built without an `IRenderer`, and any real one would bring a GPU, a driver and a
 * compositor into the picture, none of which node has. What this one leaves in is emission, the compiled
 * parameter closures and the physics integration. What it leaves out is `syncFrame`'s per-particle copy
 * and the draw, which only a browser can see.
 *
 * It does nothing at all rather than something cheap: a stand-in that copied a few fields would add a
 * cost that resembles the real adapter's without being it.
 */
class SimulationOnlyParticleGroup implements IParticleGroup {
    protected _size: number = 0
    public visible = true

    public get size(): number {
        return this._size
    }
    public addParticle(_particle: IParticleVisualState, _index: number) {
        this._size++
    }
    public removeParticle(_particle: IParticleVisualState) {
        if (this._size > 0) this._size--
    }
    public removeAll() {
        this._size = 0
    }
    public syncFrame() {}
    public destroy() {
        this._size = 0
    }
}

class SimulationOnlyRenderNode implements IRenderRootNode {
    public visible: boolean = true
    public x: number = 0
    public y: number = 0
    protected _destroyed: boolean = false

    public get hostDestroyed(): boolean {
        return this._destroyed
    }

    public createChildNode(): IRenderNode {
        return new SimulationOnlyRenderNode()
    }
    public createParticleGroup(_options: IParticleGroupOptions): IParticleGroup {
        return new SimulationOnlyParticleGroup()
    }
    public setGroupIndex(_group: IParticleGroup, _index: number) {}
    public destroyParticleGroup(group: IParticleGroup) {
        group.destroy()
    }
    public mount(_parent: unknown) {}
    public unmount() {}
    public destroy() {
        this._destroyed = true
    }
}

/** The single 1×1 texture every particle resolves to. */
const STUB_TEXTURE: ITextureRef = { width: 1, height: 1 }

export class SimulationOnlyRenderer implements IRenderer {
    public createRootNode(): IRenderRootNode {
        return new SimulationOnlyRenderNode()
    }
    public resolveTexture(_source: unknown): ITextureRef {
        return STUB_TEXTURE
    }
    public clearTextureCache() {}
    public destroy() {}
}
