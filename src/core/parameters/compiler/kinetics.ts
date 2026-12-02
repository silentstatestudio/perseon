import type {
    CompiledParticleParameters,
    ModulatableNumber,
    ParameterLinkRelation,
    ParticleLayerOptions,
    ParticleProgramContext,
    ParticleSpawnOp,
    ParticleUpdateOp,
    PointValue,
    RandomValueList,
    ShapeArea,
    SpawnPosition,
    SpawnVector,
    VectorValue,
} from '../../types'
import type { ParticleItem } from '../../simulation/ParticleItem'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { fieldCopier, fieldWriter, type FieldCopier } from '../fieldWriters'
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
    compileLevelBase,
    compileLinkedParameter,
    compileComposedNumber,
    compileModifierStack,
    compileModulatedNumber,
    compileSpawnDraw,
    isDynamicNumber,
    resolveModulated,
    spawnToFields,
    spawnToSlot,
    type ComposedScalar,
    type ModifierStack,
    type ParticleEvaluator,
    type SpawnDraw,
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
        // One point for every birth of this position: read before the next draw, so it is never kept.
        const point = new Float64Array(2)
        setters.onSpawnSetters.push((p, ctx) => {
            sampler(ctx.rng, point)
            p.x = p['bornX'] + point[0]
            p.y = p['bornY'] + point[1]
        })
        return null
    }
    // Separated { x: SpawnNumber, y: SpawnNumber }
    const sep = value as { x: ModulatableNumber; y: ModulatableNumber }
    const x = compilePositionAxis(
        sep.x,
        'kinetics.position.x',
        below,
        setters,
        (p, v) => {
            p.x = p['bornX'] + v
        },
        (p, from, at) => {
            p.x = p['bornX'] + from[at]
        },
    )
    const y = compilePositionAxis(
        sep.y,
        'kinetics.position.y',
        below,
        setters,
        (p, v) => {
            p.y = p['bornY'] + v
        },
        (p, from, at) => {
            p.y = p['bornY'] + from[at]
        },
    )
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
 *
 * @param write writes the axis from a value (`born + value`).
 * @param copy the same from a drawn value (`born + from[at]`), as a `FieldCopier` does.
 */
function compilePositionAxis(
    value: ModulatableNumber,
    node: string,
    below: boolean,
    setters: CompiledParticleParameters,
    write: (p: ParticleItem, value: number) => void,
    copy: FieldCopier,
): ComposedScalar | null {
    const { base, modifiers } = resolveModulated(value)
    if (!isDynamicNumber(value)) {
        const draw = compileSpawnDraw(base, setters, node)
        if (typeof draw === 'number') {
            setters.onSpawnSetters.push((p) => write(p, draw))
        } else {
            const drawn = new Float64Array(1)
            setters.onSpawnSetters.push((p, ctx) => {
                draw(ctx.rng, ctx.listState, drawn, 0)
                copy(p, drawn, 0)
            })
        }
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
        setters.liveSetters.set(node, (p, ctx) => write(p, evaluate(p, ctx)))
        return null
    }
    const linkedFunc = compileLinkedParameter(base as ParameterLinkRelation, setters.sources)
    setters.liveSetters.set(node, (p, ctx) => write(p, linkedFunc(p, ctx)))
    return null
}

/**
 * What phase C does with a position that has a composed axis, after the
 * velocity, with `u` the velocity the step started from and `v` the one it
 * ended with: `x += ½·(u + v)·dt` for an axis written at birth; for a composed
 * one, that displacement goes to its accumulator and the axis is `born +
 * stack(base + accumulator)`.
 *
 * `u` comes in `start`, a buffer of the calling operation (its two axes), not
 * as two arguments: a fractional argument of a call the JavaScript engine does
 * not inline is boxed, and this call is not inlined (measured: a box per
 * particle and step).
 */
function advancePosition(
    p: ParticleItem,
    ctx: ParticleProgramContext,
    position: ComposedPosition,
    start: Float64Array,
) {
    const { x, y } = position
    const mem = p['mem']
    const dt = ctx.elapsedSec
    const dx = 0.5 * (start[0] + p.velocityX) * dt
    const dy = 0.5 * (start[1] + p.velocityY) * dt
    if (x === null) p.x += dx
    else mem[x.accumulator] += dx
    if (y === null) p.y += dy
    else mem[y.accumulator] += dy
    // Composed apart: with the stacks in this same function, it is not inlined.
    composePosition(p, ctx, position)
}

/** A composed axis from its accumulator: `born + stack(base + accumulator)`. */
function composePosition(p: ParticleItem, ctx: ParticleProgramContext, position: ComposedPosition) {
    const { x, y } = position
    const mem = p['mem']
    if (x !== null) p.x = p['bornX'] + x.compose(p, ctx, mem[x.accumulator])
    if (y !== null) p.y = p['bornY'] + y.compose(p, ctx, mem[y.accumulator])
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
        const angleDraw = angle.staticGen
        const magnitudeDraw = magnitude.staticGen
        const copyX = fieldCopier(xField)
        const copyY = fieldCopier(yField)
        // The operation's own buffer: the angle and the magnitude drawn, then the two axes.
        const vector = new Float64Array(2)
        onSpawnSetters.push((p, ctx) => {
            if (typeof angleDraw === 'number') vector[0] = angleDraw
            else angleDraw(ctx.rng, ctx.listState, vector, 0)
            if (typeof magnitudeDraw === 'number') vector[1] = magnitudeDraw
            else magnitudeDraw(ctx.rng, ctx.listState, vector, 1)
            const a = vector[0]
            const m = vector[1]
            vector[0] = Math.cos(a) * m
            vector[1] = Math.sin(a) * m
            copyX(p, vector, 0)
            copyY(p, vector, 1)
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
    liveSetters.set(node, (p, ctx) => {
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
          staticGen: SpawnDraw | number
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

    const draw = compileSpawnDraw(base, setters, node)
    return { dynamic: false, staticGen: draw, spawn: null, evaluate: null }
}

/** A plain polar component of a recomposed vector: rolled at spawn into its `'polar'` slot, read back every tick. */
function storePolarComponent(
    draw: SpawnDraw | number,
    node: string,
    setters: CompiledParticleParameters,
): { spawn: ParticleSpawnOp; evaluate: ParticleEvaluator } {
    const slot = requireSlot(setters.layout, node, 'polar')
    return {
        spawn: spawnToSlot(draw, slot),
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
    readonly angleStack: ModifierStack | null
    /** The magnitude's stack, over the module of `B + A`; `null` without one. */
    readonly magnitudeStack: ModifierStack | null
    /** No stack on either component: a clamp corrects the accumulator. */
    readonly stackless: boolean
}

/** Whether a SpawnVector is recomputed every tick (any Linked or modulated component). */
function isDynamicVector(value: SpawnVector): boolean {
    if (ParameterTypeChecker.isRandomValueList(value)) return false
    const { angle, magnitude } = value as { angle: ModulatableNumber; magnitude: ModulatableNumber }
    return isDynamicNumber(angle) || isDynamicNumber(magnitude)
}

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
): { spawn: ParticleSpawnOp | null; read: ParticleEvaluator; stack: ModifierStack | null } {
    if (!isDynamicNumber(value)) {
        const component = compileVectorComponent(value, node, setters)
        const { spawn, evaluate } = storePolarComponent(component.staticGen, node, setters)
        return { spawn, read: evaluate, stack: null }
    }
    const { base, modifiers } = resolveModulated(value)
    const stack = modifiers ? compileModifierStack(modifiers, node, setters) : null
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

/**
 * The clamp of `maxVelocity` on each axis (a negative cap is none). Comparisons written in place, not a shared
 * helper that returns the cap or the value: returning the integer cap in place of the double velocity made the
 * engine generate slower code (measured). Rotation, scale and alpha clamp their max velocity the same way. The
 * velocity a step starts from is clamped with the same comparisons, on locals.
 */
function clampVelocity(p: ParticleItem) {
    const maxX = p.maxVelocityX
    if (maxX >= 0) {
        if (p.velocityX > maxX) p.velocityX = maxX
        else if (p.velocityX < -maxX) p.velocityX = -maxX
    }
    const maxY = p.maxVelocityY
    if (maxY >= 0) {
        if (p.velocityY > maxY) p.velocityY = maxY
        else if (p.velocityY < -maxY) p.velocityY = -maxY
    }
}

/** For a layer compiled outside an animation: it knows no point force. */
const NO_POINT_FORCES = (): number => -1

/**
 * Kinetics: position over velocity over acceleration, with the forces
 * integrating into the velocity. Phase C is one operation per particle: the
 * velocity starts the step under `maxVelocity` and the point forces act on it
 * as one impulse, whole; then, with `u` the velocity at that point held under
 * the cap, the acceleration, gravity and wind add as two half impulses around
 * the damping (solved exactly: `v / (1 + c·|v|·dt)`), the clamp of
 * `maxVelocity` acts, and the position advances by `½·(u + v)·dt`.
 * Under constant forces that makes the position independent of the step size.
 * A Linked or modulated velocity with something integrating into it composes
 * over it (`stack(B + A)`); without, phase B writes it and nothing changes it
 * within the step, so `u = v` and the position advances by `v·dt`.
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

    // Without a composed axis (`null`) the position integrates in place, inlined below.
    const position = kinetics?.position
        ? compileSpawnPositionToParticle(kinetics.position, setters, positionHasLevelBelow(options))
        : null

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
        const maxVelocity = compileSpawnDraw(kinetics.maxVelocity, setters, 'kinetics.maxVelocity')
        setters.onSpawnSetters.push(spawnToFields(maxVelocity, 'maxVelocityX', 'maxVelocityY'))
    }

    const applyForces = compileForces(options, pointForceIndexOf, setters.layout)
    const integrates = kinetics?.velocity !== undefined || hasAcceleration || declaresForceFactor(options)

    if (velocity !== null) {
        setters.onUpdateSetters.push(composeVelocity(velocity, hasAcceleration, applyForces, clamps, position))
    } else if (integrates) {
        // One operation with or without a composed position: a separate one for each allocated the same
        // (measured), and the scenes without one run as fast as with two.
        // The velocity the step started from, handed to `advancePosition` through this buffer.
        const start = new Float64Array(2)
        setters.onUpdateSetters.push((p, ctx) => {
            const dt = ctx.elapsedSec
            // The step starts under the cap. Only a birth or the phase before can have put it over: a particle
            // born faster never moves faster.
            if (clamps) clampVelocity(p)
            if (applyForces !== null) applyForces(p, ctx)
            let startX = p.velocityX
            let startY = p.velocityY
            if (clamps && applyForces !== null) {
                // The impulse can take it over the cap: the position uses the capped value, and the velocity keeps
                // the whole one for the continuous forces, so forces pulling against it do not leave it under the
                // cap by an amount that depends on the step. Without point forces it is already under the cap.
                const maxX = p.maxVelocityX
                if (maxX >= 0) {
                    if (startX > maxX) startX = maxX
                    else if (startX < -maxX) startX = -maxX
                }
                const maxY = p.maxVelocityY
                if (maxY >= 0) {
                    if (startY > maxY) startY = maxY
                    else if (startY < -maxY) startY = -maxY
                }
            }
            p.updateEnvironment(ctx, hasAcceleration)
            if (clamps) clampVelocity(p)
            if (position !== null) {
                start[0] = startX
                start[1] = startY
                advancePosition(p, ctx, position, start)
            } else {
                // With `u = v` the sum is exactly `v·dt`, as with no force at all.
                p.x += 0.5 * (startX + p.velocityX) * dt
                p.y += 0.5 * (startY + p.velocityY) * dt
            }
        })
    } else {
        // Nothing of its own moves it, but a particle born with a factor the layer no longer
        // declares goes on with the velocity it had, under its maxVelocity.
        setters.onUpdateSetters.push((p, ctx) => {
            const dt = ctx.elapsedSec
            if (p.velocityX === 0 && p.velocityY === 0) return
            if (clamps) clampVelocity(p)
            p.x += p.velocityX * dt
            p.y += p.velocityY * dt
        })
    }
}

/**
 * Phase C of a composed velocity: the point forces and then the acceleration
 * and the continuous forces add to the accumulator `A` (they act on `B + A`,
 * so damping sees the velocity before the stack), the angle's stack turns the
 * direction of `B + A` and the magnitude's scales its module (`mV = 0` takes
 * `θb`), the clamp acts on the result (correcting `A` when there is no stack),
 * and the position advances by `½·(u + v)·dt`. `u` is the final velocity of
 * the previous step plus the point-force impulse, held under the cap; in the
 * particle's first step, which has no previous one, the base velocity plus
 * that impulse. Without a stack, `B + A` is clamped before the point forces.
 */
function composeVelocity(
    velocity: ComposedVelocity,
    hasAcceleration: boolean,
    applyForces: ParticleUpdateOp | null,
    clamps: boolean,
    position: ComposedPosition | null,
): ParticleUpdateOp {
    const { accumulatorX, accumulatorY, readAngle, readMagnitude, angleStack, magnitudeStack, stackless } = velocity
    // The velocity the step started from, handed to `advancePosition` through this buffer.
    const start = new Float64Array(2)
    return (p, ctx) => {
        const dt = ctx.elapsedSec
        const mem = p['mem']
        const angle = readAngle(p, ctx)
        const magnitude = readMagnitude(p, ctx)
        const cos = Math.cos(angle)
        const sin = Math.sin(angle)
        const baseX = cos * magnitude
        const baseY = sin * magnitude
        // The velocity the previous step ended with: nothing is written at birth, so the first step starts
        // from the base. The age is added before the step's operations run, so this is the first step; a host
        // that rewrites the age at birth makes it count as an ordinary one.
        const first = p.currentLife === dt
        const previousX = p.velocityX
        const previousY = p.velocityY
        p.velocityX = baseX + mem[accumulatorX]
        p.velocityY = baseY + mem[accumulatorY]
        // Without a stack the cap acts on `B + A` itself, so the step starts under it, as a plain velocity does.
        if (clamps && stackless) clampVelocity(p)
        const composedX = p.velocityX
        const composedY = p.velocityY
        if (applyForces !== null) applyForces(p, ctx)
        let startX = (first ? composedX : previousX) + (p.velocityX - composedX)
        let startY = (first ? composedY : previousY) + (p.velocityY - composedY)
        if (clamps) {
            // As for a plain velocity: only the value the position uses is capped here.
            const maxX = p.maxVelocityX
            if (maxX >= 0) {
                if (startX > maxX) startX = maxX
                else if (startX < -maxX) startX = -maxX
            }
            const maxY = p.maxVelocityY
            if (maxY >= 0) {
                if (startY > maxY) startY = maxY
                else if (startY < -maxY) startY = -maxY
            }
        }
        p.updateEnvironment(ctx, hasAcceleration)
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
            const unclampedX = p.velocityX
            const unclampedY = p.velocityY
            clampVelocity(p)
            if (stackless) {
                mem[accumulatorX] += p.velocityX - unclampedX
                mem[accumulatorY] += p.velocityY - unclampedY
            }
        }

        if (position !== null) {
            start[0] = startX
            start[1] = startY
            advancePosition(p, ctx, position, start)
        } else {
            p.x += 0.5 * (startX + p.velocityX) * dt
            p.y += 0.5 * (startY + p.velocityY) * dt
        }
    }
}
