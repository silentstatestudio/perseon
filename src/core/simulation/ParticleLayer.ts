import type { IParticleGroup, IRenderNode } from '../rendering'
import type { CompiledParticleParameters, ParticleBlendMode, ParticleLayerOptions, RandomListState } from '../types'
import type { LayerOptionPath, LayerOptionType } from '../types/optionPaths'
import type { EmissionPath } from './EmissionPath'
import type { Emitter } from './Emitter'
import { ParameterHandle, UNGUARDED } from './ParameterHandle'
import type { ParticleItem } from './ParticleItem'
import { migrateListState } from './layerMigration'
import { layerDynamicProperties } from '../parameters/compiler/animation'

/** Shared by every layer without clock modulators: nothing is ever written to it. */
const NO_CLOCK_VALUES = new Float64Array(0)

/**
 * The order of an emitter's layer groups in its node, as `zIndex` left it:
 * where a group the layer rebuilds goes back to (`_useDynamicProperties`).
 * Until a `zIndex` moves one it is the order of the emitter's layers, and an
 * emitter none was moved in has no entry, so a playback pays nothing for it.
 */
const drawOrders = new WeakMap<Emitter, ParticleLayer[]>()

/**
 * One Particle Layer of an emitter: the particle type it spawns, the compiled
 * setters for it, and the render group (a container / sub-buffer) its particles
 * are drawn in.
 *
 * Blend mode is a container-level property — the GPU sets it per draw call, not
 * per instance — so it is fixed per layer, and the order of the layers' groups
 * inside the emitter's node is the z-order between them.
 *
 * The layer does not decide *when* to spawn: emission belongs to the emitter,
 * which picks a layer per spawn through its declared selection mode.
 */
export class ParticleLayer {
    /** Host-supplied particle-type id (`ParticleLayerOptions.id`), when given. */
    public readonly id: string | undefined

    public readonly blendMode: ParticleBlendMode

    /**
     * Whether its options draw it (`ParticleLayerOptions.visible`): what the
     * layer is built with and goes back to in the pool.
     *
     * @internal For the emitter (`Emitter.backToTemplate`).
     */
    public readonly initialVisible: boolean

    /**
     * The program in force for this layer's particle type: the data's, or one
     * of its instance's own with the units its overlay rebuilds. A field and not a getter, as every particle reads it every tick.
     * Written only by `useProgram`.
     */
    public compiledParameters: CompiledParticleParameters

    /**
     * This layer's own `RandomValueList` memory — the cursor of `ordered`, the
     * bag of `shuffle`. It lives here and not in `compiledParameters` because
     * that compilation is shared between playbacks while this is what makes two
     * playbacks of the same animation differ. Sized from the slot count the
     * compiler handed out.
     */
    public readonly listState: RandomListState

    /**
     * The value of each of the layer's clock modulators this tick, by the slot
     * the compiler gave it (`compiledParameters.clockModulators`). Here and not
     * in the compilation for the same reason as `listState`: two playbacks of
     * one animation run different clocks. Written by `sampleClockModulators`.
     */
    public clockModulatorValues: Float64Array

    /**
     * This layer's emission transform: what it adds to where
     * its particles are born, written through its view's `transform`.
     */
    public transformX: number = 0
    public transformY: number = 0
    /**
     * The path `traceTo` draws on this layer's transform; `null` until its first call.
     *
     * @internal For its view's `transform`.
     */
    public transformPath: EmissionPath | null = null

    protected _node: IRenderNode
    /** The emitter this layer belongs to, which `option` names it through. */
    protected _emitter: Emitter
    protected _group: IParticleGroup
    protected _zIndex: number
    protected _aliveCount: number = 0

    /**
     * @param drawOrder where this layer's group sits among its siblings. It is
     * the count of groups the node already holds, because a new group is
     * appended: creation order is the initial z-order, and `zIndex` re-sequences
     * it afterwards.
     * @param emitter the emitter that builds it and spawns its particles.
     */
    constructor(
        drawOrder: number,
        options: ParticleLayerOptions,
        compiledParameters: CompiledParticleParameters,
        node: IRenderNode,
        emitter: Emitter,
    ) {
        this.id = options.id
        this.blendMode = options.blendMode ?? 'normal'
        this.initialVisible = options.visible ?? true
        this.compiledParameters = compiledParameters
        // Packed, not `new Array(n)`: a holey array is typed as `number[][]`
        // while its elements do not exist, and it is read on the spawn path.
        this.listState = Array.from({ length: compiledParameters.listStateSlotCount }, () => [])
        const clockModulatorCount = compiledParameters.clockModulators.length
        // Most layers have no clock modulator: they share one empty array.
        this.clockModulatorValues = clockModulatorCount > 0 ? new Float64Array(clockModulatorCount) : NO_CLOCK_VALUES
        this._node = node
        this._emitter = emitter
        this._zIndex = drawOrder
        // `dynamicProperties` is computed per layer, so a layer whose particles
        // never change scale/rotation/color keeps static buffers.
        this._group = node.createParticleGroup({
            dynamicProperties: ParticleLayer.dynamicPropertiesFor(options),
            blendMode: this.blendMode,
        })
        if (!this.initialVisible) this._group.visible = false
    }

    /** Which vertex buffers the renderer has to refresh for this layer's particles. */
    public static dynamicPropertiesFor(options: ParticleLayerOptions) {
        return layerDynamicProperties(options)
    }

    /**
     * The handle of one of this layer's nodes in this instance, by its path from
     * the layer: `'alpha.value'`,
     * `'kinetics.position'`. Throws a `PerseonConfigError` for a path a layer
     * does not have.
     * @param generation the generation of the handle that asks for it (its
     * view, `ParticleLayerView`); without it, the instance's own.
     */
    public option<P extends LayerOptionPath>(
        path: P,
        generation: number = UNGUARDED,
    ): ParameterHandle<LayerOptionType<P>> {
        const emitter = this._emitter
        return ParameterHandle.create(
            emitter.playback,
            {
                scope: 'layer',
                emitter: emitter.playback.emitters.indexOf(emitter),
                layer: emitter.layers.indexOf(this),
            },
            path,
            generation,
        )
    }

    /** Particles currently drawn by this layer. */
    public get size(): number {
        return this._group.size
    }

    /** Live particles spawned from this layer. */
    public get aliveCount(): number {
        return this._aliveCount
    }

    /**
     * Whether its group is drawn. Drawn only while its emitter's node is too;
     * hidden, it still spawns, simulates and counts.
     */
    public get visible(): boolean {
        return this._group.visible
    }
    public set visible(value: boolean) {
        this._group.visible = value
    }

    /**
     * Put the layers of `emitter` back in declaration order, if a `zIndex`
     * moved any, and forget the order it left.
     *
     * @internal For the emitter (`Emitter.backToTemplate`).
     */
    public static restoreDrawOrder(emitter: Emitter, layers: readonly ParticleLayer[]) {
        if (!drawOrders.has(emitter)) return
        // Each one to its index, from the first: the ones before it are already in place.
        for (let i = 0; i < layers.length; i++) layers[i].zIndex = i
        drawOrders.delete(emitter)
    }

    /** Draw order among its sibling layers. */
    public get zIndex(): number {
        return this._zIndex
    }
    public set zIndex(value: number) {
        this._zIndex = value
        this._node.setGroupIndex(this._group, value)
        // The node moves the group as `splice` would: out of its place, then in at `value`.
        const order = drawOrders.get(this._emitter) ?? [...this._emitter.layers]
        order.splice(order.indexOf(this), 1)
        order.splice(value, 0, this)
        drawOrders.set(this._emitter, order)
    }

    /**
     * Forget every list's position. Part of a reset: a seeded replay has to
     * start its `ordered` cursors and `shuffle` bags where the first play
     * started them, or the replay is not one.
     */
    public resetListState() {
        for (const slot of this.listState) slot.length = 0
    }

    /**
     * Run `program` from now on: the data's, or one of the instance's own.
     * Each list memory goes on in the slot of the same list, by its key, and
     * any other starts empty. Its particles' `mem` is
     * migrated by the emitter, which holds them (`migrateLayerParticles`).
     * Never in the middle of the particle loop.
     * @returns whether the layer's render group was rebuilt, because the
     * program changes other buffers: it is empty, and the emitter draws the
     * layer's live particles in it again.
     */
    public useProgram(program: CompiledParticleParameters): boolean {
        const previous = this.compiledParameters
        if (program === previous) return false
        this.compiledParameters = program
        // The same array, which every particle of the layer holds.
        migrateListState(this.listState, previous.listKeys, program.listKeys, program.listStateSlotCount)
        const clockModulatorCount = program.clockModulators.length
        if (clockModulatorCount !== this.clockModulatorValues.length) {
            this.clockModulatorValues =
                clockModulatorCount > 0 ? new Float64Array(clockModulatorCount) : NO_CLOCK_VALUES
        }
        return this._useDynamicProperties(previous.dynamicProperties, program.dynamicProperties)
    }

    /**
     * Evaluate every clock modulator of the layer once at `time`, the
     * playback's clock, for all its particles to read.
     */
    public sampleClockModulators(time: number) {
        const { clockModulators: modulators, sampledClockModulators: sampled } = this.compiledParameters
        const values = this.clockModulatorValues
        if (sampled === null) {
            for (let i = 0; i < modulators.length; i++) values[i] = modulators[i].evaluate(time)
            return
        }
        // An instance's program: only the slots of its steps.
        for (let i = 0; i < sampled.length; i++) values[sampled[i]] = modulators[sampled[i]].evaluate(time)
    }

    public addParticle(particle: ParticleItem, index: number) {
        this._group.addParticle(particle, index)
        this._aliveCount += 1
    }

    public removeParticle(particle: ParticleItem) {
        this._group.removeParticle(particle)
        if (this._aliveCount > 0) this._aliveCount -= 1
    }

    public syncFrame() {
        this._group.syncFrame()
    }

    public removeAll() {
        this._group.removeAll()
        this._aliveCount = 0
    }

    /**
     * Draw in a group with `dynamicProperties` from now on:
     * a renderer fixes them when it creates a group, so another set of
     * buffers is another group, in the place the old one had among its siblings.
     * @param current what the group was created with: those of the program
     * the layer ran, which the layer's options gave it as they gave the program.
     * @returns whether the group was rebuilt; it is then empty.
     */
    protected _useDynamicProperties(
        current: CompiledParticleParameters['dynamicProperties'],
        dynamicProperties: CompiledParticleParameters['dynamicProperties'],
    ): boolean {
        if (
            dynamicProperties.vertex === current.vertex &&
            dynamicProperties.rotation === current.rotation &&
            dynamicProperties.color === current.color &&
            dynamicProperties.uvs === current.uvs
        ) {
            return false
        }
        // Where the group is now, which a `zIndex` of another layer may have moved since this one's.
        const position = (drawOrders.get(this._emitter) ?? this._emitter.layers).indexOf(this)
        // The live value, not the options': the new group is drawn as the old one was.
        const visible = this._group.visible
        this._node.destroyParticleGroup(this._group)
        this._group = this._node.createParticleGroup({ dynamicProperties, blendMode: this.blendMode })
        if (!visible) this._group.visible = false
        this._node.setGroupIndex(this._group, position)
        this._aliveCount = 0
        return true
    }

    public destroy() {
        // Through the node rather than the group: the node is where the group
        // is listed, and a layer removed from a live emitter must leave nothing
        // of itself behind.
        this._node.destroyParticleGroup(this._group)
        this._aliveCount = 0
    }
}
