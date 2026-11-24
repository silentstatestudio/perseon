import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage, type TracedParticle } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import { bornAfter, lastIdOf } from './support'

/**
 * E7 · Wall of fire. The birth area of the flames and the bounds that keep them alive are
 * set before `start()` and follow the drag of the player.
 */

interface Point {
    x: number
    y: number
}

const rectBetween = (a: Point, b: Point, margin: number) => ({
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    width: Math.abs(a.x - b.x) + 2 * margin,
    height: Math.abs(a.y - b.y) + 2 * margin,
})

const inside = (particle: TracedParticle, rect: ReturnType<typeof rectBetween>) =>
    Math.abs(particle.x - rect.center.x) <= rect.width / 2 + 1e-6 &&
    Math.abs(particle.y - rect.center.y) <= rect.height / 2 + 1e-6

let stage: Stage
afterEach(() => stage.destroy())

describe('E7: the fire wall', () => {
    test('it is born inside the area set before start, and a drag moves where it is born and where it lives', () => {
        stage = createStage(
            animation({
                regions: [{ id: 'wallBounds', area: rectBetween({ x: 0, y: 0 }, { x: 0, y: 0 }, 40) }],
                emitters: [
                    emitter({
                        id: 'flames',
                        emission: { rate: 500 },
                        particles: layer({
                            id: 'fire',
                            kinetics: { position: rectBetween({ x: 0, y: 0 }, { x: 0, y: 0 }, 24) },
                            region: { regionId: 'wallBounds', behavior: 'killOutside' },
                        }),
                    }),
                ],
            }),
        )
        const fireWall = stage.animation
        const world = WORLD
        const dragStart = { x: 100, y: 100 }
        let onDragCallback: (a: Point, b: Point) => void = () => undefined
        const onDrag = (callback: (a: Point, b: Point) => void) => (onDragCallback = callback)

        // ── the scenario code ──
        const wall = fireWall.prepare({ parent: world })
        const area = wall.getEmitter('flames')!.getLayer('fire')!.option('kinetics.position')
        const bounds = wall.option('regions.wallBounds.area')
        const place = (a: Point, b: Point) => {
            area.set(rectBetween(a, b, 24))
            bounds.set(rectBetween(a, b, 40))
        }
        place(dragStart, dragStart)
        wall.start()
        onDrag(place)
        // ── end ──

        const first = stage.pump(20, 3).particles
        expect(first.length).toBeGreaterThan(0)
        expect(first.every((particle) => inside(particle, rectBetween(dragStart, dragStart, 24)))).toBe(true)

        // Dragging to the right: the birth area stretches, the old particles are inside the new bounds.
        const lastId = lastIdOf(first)
        const dragEnd = { x: 500, y: 100 }
        onDragCallback(dragStart, dragEnd)
        const dragged = stage.pump(20, 3).particles
        const born = bornAfter(dragged, lastId)
        expect(dragged.filter((particle) => particle.id <= lastId)).toHaveLength(first.length)
        expect(born.every((particle) => inside(particle, rectBetween(dragStart, dragEnd, 24)))).toBe(true)
        expect(born.some((particle) => particle.x > 100 + 24 + 1)).toBe(true)

        // Moved far away: the particles that live are only those inside the new bounds.
        const lastIdBeforeMove = lastIdOf(dragged)
        const moved = { a: { x: -1000, y: -1000 }, b: { x: -900, y: -1000 } }
        onDragCallback(moved.a, moved.b)
        const after = stage.pump(20, 2).particles
        expect(after.length).toBeGreaterThan(0)
        expect(after.some((particle) => particle.id <= lastIdBeforeMove)).toBe(false)
        expect(after.every((particle) => inside(particle, rectBetween(moved.a, moved.b, 40)))).toBe(true)
    })
})
