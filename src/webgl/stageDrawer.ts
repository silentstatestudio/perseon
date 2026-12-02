import type { IRendererCapabilities } from '../core/rendering'
import type { WebGLParticleGroup } from './WebGLParticleGroup'
import type { WebGLStageBackend } from './WebGLStage'

/**
 * What draws the groups of a stage on its canvas: the WebGL drawer, or the Canvas 2D one where there is no WebGL.
 * A stage chooses one when it is made and keeps it; it sizes the canvas, walks its roots and asks the drawer for
 * each visible group, in order. Not exported.
 */
export interface StageDrawer {
    /** Which way it draws. */
    readonly backend: WebGLStageBackend
    /** What it does with each blend mode. */
    readonly capabilities: IRendererCapabilities
    /** Whether its context is lost. */
    readonly isContextLost: boolean
    /** Whether it can draw now: not while its context is lost or before its GPU side is built. */
    readonly canDraw: boolean
    /**
     * Starts a draw over a canvas the stage has just sized: clears it to transparent and sets what every group of
     * the draw shares.
     *
     * @param cssWidth - The CSS width the effects are placed in.
     * @param cssHeight - The CSS height the effects are placed in.
     */
    begin(cssWidth: number, cssHeight: number): void
    /**
     * Draws one visible group, offset by the nodes above it.
     *
     * @param group - The group.
     * @param x - The horizontal offset, in CSS pixels.
     * @param y - The vertical offset, in CSS pixels.
     */
    drawGroup(group: WebGLParticleGroup, x: number, y: number): void
    /** Lets go of everything it holds and stops listening to the canvas. Called once, by the stage. */
    destroy(): void
}
