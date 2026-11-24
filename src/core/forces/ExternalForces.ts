import { sanitizeEmitterParameter } from '../parameters/parameterValidation'
import { DAMPING_CONFIG } from '../parameters/parametersDefinitions'
import type { ExternalForcesOptions, PointValue, VectorValue } from '../types'

/**
 * The uniform forces of a playback: gravity, damping and wind. They reach the
 * particles of a layer that declares their factor.
 * Holds the sanitized state plus the derived damping coefficient, which is what
 * the hot loop reads (`ParticleItem.updateEnvironment`).
 *
 * Wind is kept in both representations at once — cartesian for the physics
 * integration, polar for the authoring surface — so neither read allocates.
 */
export class ExternalForces {
    protected _gravity: number = 0
    protected _damping: number = 0
    protected _dampingCoefficient: number = 0
    protected _wind: PointValue = { x: 0, y: 0 }
    protected _windVector: VectorValue = { angle: 0, magnitude: 0 }

    public get gravity(): number {
        return this._gravity
    }
    public set gravity(value: number) {
        this._gravity = sanitizeEmitterParameter('gravity', value)
    }

    public get damping(): number {
        return this._damping
    }
    public set damping(value: number) {
        const sanitized = sanitizeEmitterParameter('damping', value)
        this._damping = sanitized
        this._dampingCoefficient = sanitized * DAMPING_CONFIG.coefficientScale
    }

    /** Damping scaled to the integration constant used by the physics step. */
    public get dampingCoefficient(): number {
        return this._dampingCoefficient
    }

    public get wind(): PointValue {
        return this._wind
    }
    public set wind(value: PointValue) {
        this._setWind(value.x, value.y)
    }

    public get windVector(): VectorValue {
        return this._windVector
    }
    public set windVector(value: VectorValue) {
        this.setWindVector(value.angle, value.magnitude)
    }

    /** The wind from its angle and magnitude, as `windVector` takes it, with no object in between. */
    public setWindVector(angle: number, magnitude: number) {
        // `ParameterSampler.pointFromVector`, inline.
        this._setWind(Math.cos(angle) * magnitude, Math.sin(angle) * magnitude)
    }

    public get windMagnitude(): number {
        return this._windVector.magnitude
    }
    public get windAngle(): number {
        return this._windVector.angle
    }

    /**
     * Apply a declared configuration, leaving anything the config omits
     * untouched. This is the construction-time semantic.
     */
    public applyOptions(options: ExternalForcesOptions | undefined) {
        if (!options) return
        this.gravity = options.gravity || 0
        this.damping = options.damping || 0
        if (options.wind) {
            this.windVector = options.wind
        }
    }

    /**
     * Written in place: a shortcut may set the wind every frame. Nothing hands
     * these two objects out (the playback's getters copy), and the particles
     * read them in the tick.
     */
    protected _setWind(x: number, y: number) {
        const wind = this._wind
        wind.x = sanitizeEmitterParameter('windX', x)
        wind.y = sanitizeEmitterParameter('windY', y)
        // `ParameterSampler.vectorFromPoint`, inline.
        this._windVector.angle = Math.atan2(wind.y, wind.x)
        this._windVector.magnitude = Math.sqrt(wind.x * wind.x + wind.y * wind.y)
    }
}
