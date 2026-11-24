import { describe, expect, test } from 'vitest'
import { ParticleItem } from '../simulation/ParticleItem'
import { FIELD_WRITERS } from './fieldWriters'

// The per-field writer table, written by hand. The writable fields are derived from a real
// ParticleItem, not from a hand-kept list, so that a new field without a writer breaks this test.
const writableNumericFields = (): string[] => {
    const probe = new ParticleItem()
    const own = Object.keys(probe).filter((k) => !k.startsWith('_') && typeof (probe as any)[k] === 'number')
    const setters: string[] = []
    for (
        let proto = Object.getPrototypeOf(probe);
        proto && proto !== Object.prototype;
        proto = Object.getPrototypeOf(proto)
    ) {
        for (const [name, desc] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
            if (!name.startsWith('_') && desc.set && desc.get && typeof desc.get.call(probe) === 'number') {
                setters.push(name)
            }
        }
    }
    return [...new Set([...own, ...setters])]
}

describe('FIELD_WRITERS', () => {
    const fields = writableNumericFields()

    test('the derived field list is not empty and includes the core visual and physics fields', () => {
        expect(fields).toEqual(expect.arrayContaining(['x', 'y', 'alpha', 'rotation', 'velocityX', 'gravityFactor']))
    })

    test.each(fields)('field %s has a writer that leaves the value on the particle', (field) => {
        const writer = FIELD_WRITERS[field]
        expect(writer).toBeTypeOf('function')
        const p = new ParticleItem()
        writer(p, 7.25)
        expect((p as any)[field]).toBe(7.25)
    })

    test('a writer touches only its own field', () => {
        const before = new ParticleItem()
        const p = new ParticleItem()
        FIELD_WRITERS.alpha(p, 0.25)
        for (const field of fields.filter((f) => f !== 'alpha')) {
            expect((p as any)[field]).toEqual((before as any)[field])
        }
    })
})

// No test for the reuse of `ctx` per emitter: there is no observable way to check it without
// reading the dispatch internals (the identity of the object the operations receive).
