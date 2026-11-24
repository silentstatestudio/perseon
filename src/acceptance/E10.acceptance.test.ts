import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'

/**
 * E10 · Button and menu. The glow of the button follows the pointer through `spawn`; the menu
 * releases its effects when it closes, and the instances go back to the pool for the next menu.
 */

let warn: MockInstance
let stage: Stage
beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
    stage.destroy()
})

/** A bare event source standing for a display object of the game. */
const displayObject = (name: string) => {
    const handlers = new Map<string, Array<() => void>>()
    return {
        name,
        on: (event: string, handler: () => void) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
        emit: (event: string) => handlers.get(event)?.forEach((handler) => handler()),
        destroy: () => undefined,
    }
}

describe('E10: button and menu', () => {
    test('the glow follows the pointer; closing the menu releases its effects and leaves the button alone', () => {
        stage = createStage(
            animation({
                emitters: [emitter({ id: 'glow', emission: { rate: 50 }, particles: layer({ lifetime: 100 }) })],
            }),
        )
        const sparkle = stage.animation
        const button = displayObject('button')
        const menu = displayObject('menu')
        const glowParticles = () => stage.renderer.nodes[0].children[0].groups[0].particles.length

        // ── the scenario code ──
        const glow = sparkle.play({ parent: button, emit: false })
        button.on('pointerover', () => glow.emitters.forEach((e) => (e.spawn = true)))
        button.on('pointerout', () => glow.emitters.forEach((e) => (e.spawn = false)))
        const menuFx = [1, 2, 3].map(() => sparkle.play({ parent: menu }))
        function closeMenu() {
            menuFx.forEach((pb) => pb.release())
            menu.destroy()
        }
        // ── end ──

        stage.pump(20, 5)
        const idle = glowParticles()
        button.emit('pointerover')
        stage.pump(20, 5)
        const hovered = glowParticles()
        button.emit('pointerout')
        stage.pump(20, 5)
        const left = glowParticles()
        closeMenu()
        const nodes = stage.renderer.nodes.length

        expect(idle).toBe(0)
        expect(hovered).toBeGreaterThan(0)
        expect(left).toBe(hovered)
        expect(menuFx.every((pb) => !pb.alive)).toBe(true)
        expect(stage.renderer.nodes.slice(1).every((node) => node.parent === undefined)).toBe(true)
        expect(stage.renderer.nodes.slice(1).every((node) => node.children[0].groups[0].particles.length === 0)).toBe(
            true,
        )
        expect(glow.alive).toBe(true)
        expect(sparkle.playbacks).toEqual([glow])

        // The next menu reuses those three instances: no node is built.
        const reopened = [1, 2, 3].map(() => sparkle.play({ parent: menu }))
        expect(stage.renderer.nodes).toHaveLength(nodes)
        expect(reopened.every((pb) => pb.alive)).toBe(true)
        expect(warn).not.toHaveBeenCalled()
    })
})
