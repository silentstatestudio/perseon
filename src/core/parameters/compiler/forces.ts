import type {
    CompiledParticleParameters,
    CompiledPointForce,
    ModulatableNumber,
    ParameterLinkRelation,
    ParticleLayerOptions,
    ParticleUpdateOp,
    PointForceConfig,
} from '../../types'
import type { ParticleItem } from '../../simulation/ParticleItem'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { pointForceFactorNode, requireSlot, type ProgramLayout } from '../programLayout'
import {
    compileLinkedParameter,
    compileModulatedNumber,
    compileNonLinkedSpawnNumber,
    resolveModulated,
} from './modifiers'

/**
 * Compiles a point force into a hot-loop closure. The mode (attract/repel)
 * collapses to a baked `sign`, and the falloff branch is selected here once
 * so `apply` carries no per-tick `if mode` / `if falloff` — only the
 * intrinsic vector math plus the zero-distance and radius-cutoff guards. The
 * contribution is integrated like gravity/wind (`× elapsedSec`).
 */
export function compilePointForce(force: PointForceConfig): CompiledPointForce {
    const fx = force.position.x
    const fy = force.position.y
    const strength = force.strength
    const radius = force.radius
    const invRadius = radius > 0 ? 1 / radius : 0
    const sign = force.mode === 'attract' ? 1 : -1

    // Select the falloff multiplier once at compile time, so the hot loop
    // carries no per-tick branch on `falloff` and the closure captures only
    // the scalars it needs (not the whole config object). `t` is the
    // normalized distance in [0, 1].
    let falloffAt: (t: number) => number
    switch (force.falloff) {
        case 'linear': {
            falloffAt = (t) => 1 - t
            break
        }
        case 'smooth': {
            falloffAt = (t) => 1 - t * t * (3 - 2 * t)
            break
        }
        default: {
            falloffAt = () => 1
        }
    }

    const apply = (particle: ParticleItem, factor: number, elapsedSec: number) => {
        // direction: attract → toward force (sign +1); repel → away (sign -1)
        const dx = (fx - particle.x) * sign
        const dy = (fy - particle.y) * sign
        const distSq = dx * dx + dy * dy
        if (distSq === 0) return
        const dist = Math.sqrt(distSq)
        if (dist > radius) return

        // Normalize direction (÷ dist) and scale by strength·falloff·factor.
        const acceleration = (strength * falloffAt(dist * invRadius) * factor) / dist
        particle.velocityX += dx * acceleration * elapsedSec
        particle.velocityY += dy * acceleration * elapsedSec
    }

    return { id: force.id, apply }
}

/**
 * Compiles one per-particle point-force factor. The factor value uses the
 * usual value system (Fixed/Range/List frozen at spawn, Linked/modulated per
 * tick) and lands in the particle's `'pointForceFactor'` slot of `mem`, where
 * the kinetics integration reads it (`compileForces`). A factor whose force the
 * animation does not declare is still drawn, so the RNG sequence does not
 * depend on it, but never applied.
 */
export function compilePointForceFactor(
    forceId: string,
    value: ModulatableNumber,
    setters: CompiledParticleParameters,
): void {
    const { onSpawnSetters, liveSetters } = setters
    const { base, modifiers } = resolveModulated(value)
    const node = pointForceFactorNode(forceId)
    const slot = requireSlot(setters.layout, node, 'pointForceFactor')

    if (modifiers) {
        const compiled = compileModulatedNumber(base, modifiers, node, setters)
        const evaluate = compiled.evaluate
        if (compiled.spawn) onSpawnSetters.push(compiled.spawn)
        liveSetters.set(node, (p, _dt, ctx) => {
            p['mem'][slot] = evaluate(p, ctx)
        })
    } else if (ParameterTypeChecker.isParameterLinkRelation(base)) {
        const linkedFunc = compileLinkedParameter(base as ParameterLinkRelation, setters.sources)
        liveSetters.set(node, (p, _dt, ctx) => {
            p['mem'][slot] = linkedFunc(p, ctx)
        })
    } else {
        const compiledValue = compileNonLinkedSpawnNumber(base, setters, node)
        onSpawnSetters.push((p, ctx) => {
            p['mem'][slot] = typeof compiledValue === 'function' ? compiledValue(ctx.rng, ctx.listState) : compiledValue
        })
    }
}

/**
 * The forces step of the kinetics integration (`a → v`
 * with the forces): the layer's point forces, each scaled by its factor, then
 * the playback's uniform forces (`ParticleItem.updateEnvironment`, from
 * `ctx.env`). Writes the velocity fields; a composed velocity takes what they
 * add into its accumulator.
 *
 * @param pointForceIndexOf the index of each point force id in the playback's
 * table (see `pointForceIndexer`); a factor of a force it does not know is
 * never applied.
 */
export function compileForces(
    layer: ParticleLayerOptions,
    pointForceIndexOf: (id: string) => number,
    layout: ProgramLayout,
): ParticleUpdateOp {
    const indices: number[] = []
    const slots: number[] = []
    for (const forceId of Object.keys(layer.externalForces?.pointForceFactors ?? {})) {
        const index = pointForceIndexOf(forceId)
        if (index < 0) continue
        indices.push(index)
        slots.push(requireSlot(layout, pointForceFactorNode(forceId), 'pointForceFactor'))
    }

    if (indices.length === 0) return (p, dt, ctx) => p.updateEnvironment(dt, ctx.env)
    const count = indices.length
    return (p, dt, ctx) => {
        // The table is live: a removed force leaves `undefined`. A factor of
        // 0 — declared so, or cleared by the force's removal — skips it.
        for (let i = 0; i < count; i++) {
            const compiledForce = ctx.pointForces[indices[i]]
            if (compiledForce === undefined) continue
            const factor = p['mem'][slots[i]]
            if (!factor) continue
            compiledForce.apply(p, factor, dt)
        }
        p.updateEnvironment(dt, ctx.env)
    }
}

/**
 * The index each point force id gets in the playback's table: its first
 * position among the animation's `pointForces`, the order `PointForceRegistry`
 * hands indices out in when the playback registers them.
 */
export function pointForceIndexer(pointForces: readonly PointForceConfig[] | undefined): (id: string) => number {
    const indices = new Map<string, number>()
    for (const force of pointForces ?? []) {
        if (!indices.has(force.id)) indices.set(force.id, indices.size)
    }
    return (id) => indices.get(id) ?? -1
}
