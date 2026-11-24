import type {
    CompiledParticleParameters,
    ModulatableNumber,
    ParameterLinkRelation,
    ParticleLayerOptions,
    ParticleProgramContext,
    ParticleSpawnOp,
    ParticleUpdateOp,
    PointValue,
    RandomListState,
    RandomValueList,
    ShapeArea,
    SpawnPosition,
    SpawnVector,
    VectorValue,
} from '../../types'
import type { SeededRNG } from '../../utils/SeededRNG'
import type { ParticleItem } from '../../simulation/ParticleItem'
import { clampAbs } from '../../utils'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { fieldWriter } from '../fieldWriters'
import {
    accumulatorNodeY,
    declaresForceFactor,
    positionHasLevelBelow,
    requireSlot,
    velocityHasLevelBelow,
} from '../programLayout'
import { compileRandomValueList } from './lists'
import { isShapeArea, pickAreaSampler } from './areas'
import { compileForces } from './forces'
import {
    applyModifierStack,
    compileLevelBase,
    compileLinkedParameter,
    compileComposedNumber,
    compileModulatedNumber,
    compileNonLinkedSpawnNumber,
    compileParticleModifier,
    isDynamicNumber,
    resolveModulated,
    type ComposedScalar,
    type ParticleEvaluator,
} from './modifiers'

/**
 * The axes of a Separated position that compose over what integrates into
 * them: `born + stack(base +
 * accumulator)`, written in phase C. `null` for an axis written at birth.
 */
interface ComposedPosition {
    readonly x: ComposedScalar | null
    readonly y: ComposedScalar | null
}

/**
 * Compiles a SpawnPosition union into setters that write `particle.x` and `particle.y`.
 * Handles the three top-level variants: ShapeArea, RandomValueList<PointValue>, and Separated {x, y}.
 * Each adds the emission transform the particle was born with (`bornX`/`bornY`).
 *
 * @param below whether something integrates into the position (`positionHasLevelBelow`).
 * @returns the axes that compose in phase C: a Linked or modulated axis of a
 * Separated position with something below it.
 */
export function compileSpawnPositionToParticle(
    value: SpawnPosition,
    setters: CompiledParticleParameters,
    below = false,
): ComposedPosition | null {
    if (ParameterTypeChecker.isRandomValueList(value)) {
        const gen = compileRandomValueList<PointValue>(
            value as RandomValueList<PointValue>,
            setters,
            'kinetics.position',
        )
        setters.onSpawnSetters.push((p, ctx) => {
            const point = gen(ctx.rng, ctx.listState)
            p.x = p['bornX'] + point.x
            p.y = p['bornY'] + point.y
        })
        return null
    }
    if (isShapeArea(value)) {
        const sampler = pickAreaSampler(value as ShapeArea)
        setters.onSpawnSetters.push((p, ctx) => {
            const point = sampler(ctx.rng)
            p.x = p['bornX'] + point.x
            p.y = p['bornY'] + point.y
        })
        return null
    }
    // Separated { x: SpawnNumber, y: SpawnNumber }
    const sep = value as { x: ModulatableNumber; y: ModulatableNumber }
    const x = compilePositionAxis(sep.x, 'kinetics.position.x', below, setters, (p, v) => {
        p.x = p['bornX'] + v
    })
    const y = compilePositionAxis(sep.y, 'kinetics.position.y', below, setters, (p, v) => {
        p.y = p['bornY'] + v
    })
    return x === null && y === null ? null : { x, y }
}

/**
 * One axis of a Separated position, always over the birth offset: the offset
 * stays outside the stack, so a modifier never scales it and a live particle
 * does not go back to the origin when the transform changes. A
 * plain value is written at birth. A Linked or modulated one composes in
 * phase C over what the velocity integrates into its accumulator, `born +
 * stack(base + accumulator)`, when something does; with nothing below,
 * phase B writes it, `born + stack(base)`.
 */
function compilePositionAxis(
    value: ModulatableNumber,
    node: string,
    below: boolean,
    setters: CompiledParticleParameters,
    write: (p: ParticleItem, value: number) => void,
): ComposedScalar | null {
    const { base, modifiers } = resolveModulated(value)
    if (!isDynamicNumber(value)) {
        const compiled = compileNonLinkedSpawnNumber(base, setters, node)
        setters.onSpawnSetters.push((p, ctx) => {
            write(p, typeof compiled === 'function' ? compiled(ctx.rng, ctx.listState) : compiled)
        })
        return null
    }
    if (below) {
        const accumulator = requireSlot(setters.layout, node, 'accumulator')
        return { ...compileComposedNumber(value, node, [accumulator], setters), accumulator }
    }
    if (modifiers) {
        const compiled = compileModulatedNumber(base, modifiers, node, setters)
        const evaluate = compiled.evaluate
        if (compiled.spawn) setters.onSpawnSetters.push(compiled.spawn)
        setters.liveSetters.set(node, (p, _dt, ctx) => write(p, evaluate(p, ctx)))
        return null
    }
    const linkedFunc = compileLinkedParameter(base as ParameterLinkRelation, setters.sources)
    setters.liveSetters.set(node, (p, _dt, ctx) => write(p, linkedFunc(p, ctx)))
    return null
}

/**
 * What phase C does with a position that has a composed axis, after the
 * velocity: `x += vx·dt` for an axis written at birth; for a composed one,
 * `vx·dt` goes to its accumulator and the axis is `born + stack(base +
 * accumulator)`.
 */
type PositionStep = (p: ParticleItem, dt: number, ctx: ParticleProgramContext) => void

function positionStep(position: ComposedPosition): PositionStep {
    const { x, y } = position
    return (p, dt, ctx) => {
        const mem = p['mem']
        if (x === null) p.x += p.velocityX * dt
        else {
            mem[x.accumulator] += p.velocityX * dt
            p.x = p['bornX'] + x.compose(p, ctx, mem[x.accumulator])
        }
        if (y === null) p.y += p.velocityY * dt
        else {
            mem[y.accumulator] += p.velocityY * dt
            p.y = p['bornY'] + y.compose(p, ctx, mem[y.accumulator])
        }
    }
}

/**
 * Compiles a SpawnVector union (velocity or acceleration) into setters that write
 * the cartesian X/Y fields on the particle. Handles RandomValueList<VectorValue>
 * and Separated {angle, magnitude}. Mixed-linked Separated stores the spawn-rolled
 * component in its `'polar'` slot of `mem` and recomposes cartesian each frame.
 * `node` is the vector's path in the layer's config (`'kinetics.velocity'`…).
 *
 * Returns `true` if the result is computed every frame (any linked component).
 */
export function compileSpawnVectorToParticle(
    value: SpawnVector,
    xField: 'velocityX' | 'accelerationX',
    yField: 'velocityY' | 'accelerationY',
    node: string,
    setters: CompiledParticleParameters,
): boolean {
    const { onSpawnSetters, liveSetters } = setters
    const writeX = fieldWriter(xField)
    const writeY = fieldWriter(yField)
    if (ParameterTypeChecker.isRandomValueList(value)) {
        const gen = compileRandomValueList<VectorValue>(value as RandomValueList<VectorValue>, setters, node)
        onSpawnSetters.push((p, ctx) => {
            const v = gen(ctx.rng, ctx.listState)
            writeX(p, Math.cos(v.angle) * v.magnitude)
            writeY(p, Math.sin(v.angle) * v.magnitude)
        })
        return false
    }
    const sep = value as { angle: ModulatableNumber; magnitude: ModulatableNumber }
    const angle = compileVectorComponent(sep.angle, `${node}.angle`, setters)
    const magnitude = compileVectorComponent(sep.magnitude, `${node}.magnitude`, setters)

    // Fast path — both components resolve at spawn (no link, no modifiers).
    if (!angle.dynamic && !magnitude.dynamic) {
        const angleGen = angle.staticGen
        const magnitudeGen = magnitude.staticGen
        onSpawnSetters.push((p, ctx) => {
            const a = typeof angleGen === 'function' ? angleGen(ctx.rng, ctx.listState) : (angleGen as number)
            const m =
                typeof magnitudeGen === 'function' ? magnitudeGen(ctx.rng, ctx.listState) : (magnitudeGen as number)
            writeX(p, Math.cos(a) * m)
            writeY(p, Math.sin(a) * m)
        })
        return false
    }

    // Dynamic path — any modulated/linked component forces a per-frame
    // recompose. Plain components store their spawn roll and read it back.
    const angleOps = angle.dynamic ? angle : storePolarComponent(angle.staticGen, `${node}.angle`, setters)
    const magnitudeOps = magnitude.dynamic
        ? magnitude
        : storePolarComponent(magnitude.staticGen, `${node}.magnitude`, setters)
    if (angleOps.spawn) onSpawnSetters.push(angleOps.spawn)
    if (magnitudeOps.spawn) onSpawnSetters.push(magnitudeOps.spawn)

    const evaluateAngle = angleOps.evaluate
    const evaluateMagnitude = magnitudeOps.evaluate
    // One live node for the whole vector: the operation writes both axes.
    liveSetters.set(node, (p, _dt, ctx) => {
        const a = evaluateAngle(p, ctx)
        const m = evaluateMagnitude(p, ctx)
        writeX(p, Math.cos(a) * m)
        writeY(p, Math.sin(a) * m)
    })

    return true
}

type VectorComponent =
    | { dynamic: true; staticGen: number; spawn: ParticleSpawnOp | null; evaluate: ParticleEvaluator }
    | {
          dynamic: false
          staticGen: ((rng: SeededRNG, state: RandomListState) => number) | number
          spawn: null
          evaluate: null
      }

/**
 * Compiles one polar component (angle or magnitude) of a SpawnVector. A
 * plain component reports `dynamic: false` and only its generator: the
 * recompose path, taken when the OTHER component is dynamic, turns it into a
 * spawn roller and a reader with `storePolarComponent`. A vector whose two
 * components are plain never does, and its layout gives it no slot. Linked
 * and modulated components report `dynamic: true`.
 */
export function compileVectorComponent(
    value: ModulatableNumber,
    node: string,
    setters: CompiledParticleParameters,
): VectorComponent {
    const { base, modifiers } = resolveModulated(value)

    if (modifiers) {
        const compiled = compileModulatedNumber(base, modifiers, node, setters)
        return { dynamic: true, staticGen: 0, spawn: compiled.spawn, evaluate: compiled.evaluate }
    }

    if (ParameterTypeChecker.isParameterLinkRelation(base)) {
        const linkedFunc = compileLinkedParameter(base as ParameterLinkRelation, setters.sources)
        return { dynamic: true, staticGen: 0, spawn: null, evaluate: linkedFunc }
    }

    const gen = compileNonLinkedSpawnNumber(base, setters, node)
    return { dynamic: false, staticGen: gen, spawn: null, evaluate: null }
}

/** A plain polar component of a recomposed vector: rolled at spawn into its `'polar'` slot, read back every tick. */
function storePolarComponent(
    gen: ((rng: SeededRNG, state: RandomListState) => number) | number,
    node: string,
    setters: CompiledParticleParameters,
): { spawn: ParticleSpawnOp; evaluate: ParticleEvaluator } {
    const slot = requireSlot(setters.layout, node, 'polar')
    return {
        spawn: (p, ctx) => {
            p['mem'][slot] = typeof gen === 'function' ? gen(ctx.rng, ctx.listState) : gen
        },
        evaluate: (p) => p['mem'][slot],
    }
}

/**
 * A dynamic velocity (Linked or modulated component) that composes over what
 * integrates into it: `v = stack(B + A)`, with `B` the polar base
 * and `A` the cartesian accumulator of the acceleration and the forces.
 */
interface ComposedVelocity {
    readonly accumulatorX: number
    readonly accumulatorY: number
    /** `θb`: the angle's base, without its stack. */
    readonly readAngle: ParticleEvaluator
    /** `mb`: the magnitude's base, without its stack. */
    readonly readMagnitude: ParticleEvaluator
    /** The angle's stack, over the direction of `B + A`; `null` without one. */
    readonly angleStack: ComponentStack | null
    /** The magnitude's stack, over the module of `B + A`; `null` without one. */
    readonly magnitudeStack: ComponentStack | null
    /** No stack on either component: a clamp corrects the accumulator. */
    readonly stackless: boolean
}

/** Whether a SpawnVector is recomputed every tick (any Linked or modulated component). */
function isDynamicVector(value: SpawnVector): boolean {
    if (ParameterTypeChecker.isRandomValueList(value)) return false
    const { angle, magnitude } = value as { angle: ModulatableNumber; magnitude: ModulatableNumber }
    return isDynamicNumber(angle) || isDynamicNumber(magnitude)
}

/** The modifier stack of a polar component, applied over the final vector's component. */
type ComponentStack = (value: number, p: ParticleItem, ctx: ParticleProgramContext) => number

/**
 * One polar component of a composed velocity, split into its base and its
 * stack: a modulated one rolls its base into its `'base'` slot (or reads it
 * live, Linked); a Linked one is read live; a plain one goes to its `'polar'`
 * slot. The stack's modifiers compile before the base, as in
 * `compileModulatedNumber`.
 */
function compileComposedComponent(
    value: ModulatableNumber,
    node: string,
    setters: CompiledParticleParameters,
): { spawn: ParticleSpawnOp | null; read: ParticleEvaluator; stack: ComponentStack | null } {
    if (!isDynamicNumber(value)) {
        const component = compileVectorComponent(value, node, setters)
        const { spawn, evaluate } = storePolarComponent(component.staticGen, node, setters)
        return { spawn, read: evaluate, stack: null }
    }
    const { base, modifiers } = resolveModulated(value)
    let stack: ComponentStack | null = null
    if (modifiers) {
        const compiledModifiers = modifiers.map((modifier, index) =>
            compileParticleModifier(modifier, setters, `${node}#${index}`),
        )
        stack = (component, p, ctx) => applyModifierStack(component, compiledModifiers, p, ctx)
    }
    const { read, spawn } = compileLevelBase(base, node, setters)
    return { spawn, read, stack }
}

/**
 * Compiles a dynamic Separated velocity that composes over a level below. Its
 * components draw at birth as the recompose path of
 * `compileSpawnVectorToParticle` does (angle first, a plain one into its
 * `'polar'` slot), and its accumulators start at 0.
 */
function compileComposedVelocity(
    value: SpawnVector,
    node: string,
    setters: CompiledParticleParameters,
): ComposedVelocity {
    const sep = value as { angle: ModulatableNumber; magnitude: ModulatableNumber }
    const angle = compileComposedComponent(sep.angle, `${node}.angle`, setters)
    const magnitude = compileComposedComponent(sep.magnitude, `${node}.magnitude`, setters)

    const accumulatorX = requireSlot(setters.layout, node, 'accumulator')
    const accumulatorY = requireSlot(setters.layout, accumulatorNodeY(node), 'accumulator')
    if (angle.spawn) setters.onSpawnSetters.push(angle.spawn)
    if (magnitude.spawn) setters.onSpawnSetters.push(magnitude.spawn)
    setters.onSpawnSetters.push((p) => {
        p['mem'][accumulatorX] = 0
        p['mem'][accumulatorY] = 0
    })

    return {
        accumulatorX,
        accumulatorY,
        readAngle: angle.read,
        readMagnitude: magnitude.read,
        angleStack: angle.stack,
        magnitudeStack: magnitude.stack,
        stackless: angle.stack === null && magnitude.stack === null,
    }
}

/** For a layer compiled outside an animation: it knows no point force. */
const NO_POINT_FORCES = (): number => -1

/**
 * Kinetics: position over velocity over acceleration, with the forces
 * integrating into the velocity. Phase C is one operation per
 * particle, semi-implicit: `a → v` with the forces, the clamp of
 * `maxVelocity`, `v → x`. A Linked or modulated velocity with something
 * integrating into it composes over it (`stack(B + A)`); without, phase B
 * writes it and the clamp acts on what it wrote.
 *
 * The position integrator exists when the layer declares a velocity, an
 * acceleration or a force factor; otherwise a force whose factor it does not
 * declare does not reach it, and only the velocity a live particle kept from a
 * factor taken away moves it.
 */
export function compileKinetics(
    options: ParticleLayerOptions,
    setters: CompiledParticleParameters,
    pointForceIndexOf: (id: string) => number = NO_POINT_FORCES,
) {
    const kinetics = options.kinetics && ParameterTypeChecker.isObject(options.kinetics) ? options.kinetics : null

    const position = kinetics?.position
        ? compileSpawnPositionToParticle(kinetics.position, setters, positionHasLevelBelow(options))
        : null
    // Without a composed axis the position integrates in place, inlined below.
    const step = position !== null ? positionStep(position) : null

    let velocity: ComposedVelocity | null = null
    if (kinetics?.velocity) {
        if (velocityHasLevelBelow(options) && isDynamicVector(kinetics.velocity)) {
            velocity = compileComposedVelocity(kinetics.velocity, 'kinetics.velocity', setters)
        } else {
            compileSpawnVectorToParticle(kinetics.velocity, 'velocityX', 'velocityY', 'kinetics.velocity', setters)
        }
    }

    const hasAcceleration = kinetics?.acceleration !== undefined
    if (kinetics?.acceleration) {
        compileSpawnVectorToParticle(
            kinetics.acceleration,
            'accelerationX',
            'accelerationY',
            'kinetics.acceleration',
            setters,
        )
    }

    const clamps = kinetics?.maxVelocity !== undefined
    if (kinetics?.maxVelocity !== undefined) {
        const compiledMaxVelocity = compileNonLinkedSpawnNumber(kinetics.maxVelocity, setters, 'kinetics.maxVelocity')
        setters.onSpawnSetters.push((p, ctx) => {
            const m =
                typeof compiledMaxVelocity === 'function'
                    ? compiledMaxVelocity(ctx.rng, ctx.listState)
                    : compiledMaxVelocity
            p.maxVelocityX = m
            p.maxVelocityY = m
        })
    }

    const applyForces = compileForces(options, pointForceIndexOf, setters.layout)
    const integrates = kinetics?.velocity !== undefined || hasAcceleration || declaresForceFactor(options)

    if (velocity !== null) {
        setters.onUpdateSetters.push(composeVelocity(velocity, hasAcceleration, applyForces, clamps, step))
    } else if (integrates) {
        setters.onUpdateSetters.push((p, dt, ctx) => {
            if (hasAcceleration) {
                p.velocityX += p.accelerationX * dt
                p.velocityY += p.accelerationY * dt
            }
            applyForces(p, dt, ctx)
            if (clamps) {
                p.velocityX = clampAbs(p.velocityX, p.maxVelocityX)
                p.velocityY = clampAbs(p.velocityY, p.maxVelocityY)
            }
            if (step !== null) step(p, dt, ctx)
            else {
                p.x += p.velocityX * dt
                p.y += p.velocityY * dt
            }
        })
    } else {
        // Nothing of its own moves it, but a particle born with a factor the layer no longer
        // declares goes on with the velocity it had, under its maxVelocity.
        setters.onUpdateSetters.push((p, dt) => {
            if (p.velocityX === 0 && p.velocityY === 0) return
            if (clamps) {
                p.velocityX = clampAbs(p.velocityX, p.maxVelocityX)
                p.velocityY = clampAbs(p.velocityY, p.maxVelocityY)
            }
            p.x += p.velocityX * dt
            p.y += p.velocityY * dt
        })
    }
}

/**
 * Phase C of a composed velocity: the acceleration and the forces add to the
 * accumulator `A` (the forces act on `B + A`, so damping sees the velocity
 * before the stack), the angle's stack turns the direction of `B + A` and the
 * magnitude's scales its module (`mV = 0` takes `θb`), the clamp acts on the
 * result (correcting `A` when there is no stack), and the
 * position integrates it.
 */
function composeVelocity(
    velocity: ComposedVelocity,
    hasAcceleration: boolean,
    applyForces: ParticleUpdateOp,
    clamps: boolean,
    step: PositionStep | null,
): ParticleUpdateOp {
    const { accumulatorX, accumulatorY, readAngle, readMagnitude, angleStack, magnitudeStack, stackless } = velocity
    return (p, dt, ctx) => {
        const mem = p['mem']
        const angle = readAngle(p, ctx)
        const magnitude = readMagnitude(p, ctx)
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        const baseX = cos * magnitude
        const baseY = sin * magnitude
        if (hasAcceleration) {
            mem[accumulatorX] += p.accelerationX * dt
            mem[accumulatorY] += p.accelerationY * dt
        }
        p.velocityX = baseX + mem[accumulatorX]
        p.velocityY = baseY + mem[accumulatorY]
        applyForces(p, dt, ctx)
        mem[accumulatorX] = p.velocityX - baseX
        mem[accumulatorY] = p.velocityY - baseY

        if (angleStack !== null) {
            // Back to polar: the angle's stack turns the final vector, gravity included.
            const module = Math.sqrt(p.velocityX * p.velocityX + p.velocityY * p.velocityY)
            const direction = angleStack(module > 0 ? Math.atan2(p.velocityY, p.velocityX) : angle, p, ctx)
            const scaled = magnitudeStack !== null ? magnitudeStack(module, p, ctx) : module
            p.velocityX = Math.cos(direction) * scaled
            p.velocityY = Math.sin(direction) * scaled
        } else if (magnitudeStack !== null) {
            const module = Math.sqrt(p.velocityX * p.velocityX + p.velocityY * p.velocityY)
            const scaled = magnitudeStack(module, p, ctx)
            if (module > 0) {
                const ratio = scaled / module
                p.velocityX *= ratio
                p.velocityY *= ratio
            } else {
                // No direction of its own: the base's (`mV = 0` takes `θb`).
                p.velocityX = cos * scaled
                p.velocityY = sin * scaled
            }
        }

        if (clamps) {
            const clampedX = clampAbs(p.velocityX, p.maxVelocityX)
            const clampedY = clampAbs(p.velocityY, p.maxVelocityY)
            if (stackless) {
                mem[accumulatorX] += clampedX - p.velocityX
                mem[accumulatorY] += clampedY - p.velocityY
            }
            p.velocityX = clampedX
            p.velocityY = clampedY
        }

        if (step !== null) step(p, dt, ctx)
        else {
            p.x += p.velocityX * dt
            p.y += p.velocityY * dt
        }
    }
}
