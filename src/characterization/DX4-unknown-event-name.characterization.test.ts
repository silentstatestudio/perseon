// DX4-unknown-event-name.characterization.test.ts — DX4 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { animation, emitter, layer } from './fixtures'
import { subscribe } from './surface'

export const status: Status = 'changed'

// 'born' is declared and bound; 'ghost' is neither (binding it is a load error).
const config = () =>
    animation({
        events: ['born'],
        emitters: [
            emitter({
                emission: { count: 1 },
                particles: layer({ events: { born: { particleTrigger: 'onSpawn' } } }),
            }),
        ],
    })

describe('[DX4] subscribing to an event the animation does not declare', () => {
    beforeEach(() => expect.hasAssertions())

    test('[DX4] throws for an undeclared name on the playback, and the message lists the names it has', () => {
        const playback = createStage(config()).play()

        expect(playback.hasEvent('ghost')).toBe(false)
        expect(playback.hasEvent('never-heard-of')).toBe(false)
        // formerly: `not.toThrow()` for both, the listener was accepted and never fired.
        // The name asked for and the list of the registered ones are both in the message.
        expect(() => subscribe(playback, 'ghost', () => {})).toThrow(/ghost/)
        expect(() => subscribe(playback, 'ghost', () => {})).toThrow(/born/)
        expect(() => subscribe(playback, 'never-heard-of', () => {})).toThrow(/never-heard-of/)
    })

    test('[DX4] throws for an undeclared name on the animation too, and the declared one fires', () => {
        const stage = createStage(config())
        let born = 0
        let ghost = 0

        expect(() => stage.animation.on('ghost', () => ghost++)).toThrow(/ghost/)
        expect(() => stage.animation.on('ghost', () => ghost++)).toThrow(/born/)
        stage.animation.on('born', () => born++)
        const playback = stage.play()
        let own = 0
        subscribe(playback, 'born', () => own++)
        stage.pump(20, 5)

        expect(born).toBe(1)
        expect(own).toBe(1)
        expect(ghost).toBe(0)
    })

    test('[DX4] the perseon level does not validate: any name is accepted and only a declared one fires', () => {
        const stage = createStage(config())
        let ghost = 0
        let born = 0

        const offGhost = stage.perseon.on('ghost', () => ghost++)
        stage.perseon.on('born', () => born++)
        stage.play()
        stage.pump(20, 5)

        expect(born).toBe(1)
        expect(ghost).toBe(0)
        expect(() => offGhost()).not.toThrow()
    })
})
