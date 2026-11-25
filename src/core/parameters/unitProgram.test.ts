import { describe, expect, test } from 'vitest'
import { compileLocal, compileLocalDeclarations } from './localDeclarations'
import { ParameterStore } from './ParameterStore'
import { rebuildStoreLayout } from './unitProgram'
import { SeededRNG } from '../utils/SeededRNG'
import type { CustomParameterOption, ParticleAnimationOptions } from '../types'

// A store's own layout: the data's
// slots, the substituted locals compiled anew, the topological order of the
// locals with the substitutions, and the list memory of what did not change.

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
    ],
    segmentBends: [0],
}
const local = (id: string, value: CustomParameterOption['value']): CustomParameterOption => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 100 },
    value,
    sampleScope: 'playback',
})
const linked = (id: string, source: string) => local(id, { sourceParameterId: source, transferFunction: identity })
const optionsOf = (localParameters: CustomParameterOption[]) =>
    ({ formatVersion: 3, localParameters, emitters: [] }) as unknown as ParticleAnimationOptions
const scope = {} as never

/** A store of the data's `'playback'` locals, and the layout of an instance that substitutes `substitute`. */
const storeWith = (locals: CustomParameterOption[], substitute: CustomParameterOption) => {
    const declarations = compileLocalDeclarations(optionsOf(locals))
    const base = declarations.storeLayoutOf('playback')
    const effective = locals.map((declared) => (declared.id === substitute.id ? substitute : declared))
    const compiled = compileLocal(substitute, { ...declarations.sources, ownScope: 'playback' })
    const own = rebuildStoreLayout(base, 'playback', effective, new Map([[substitute.id, compiled]]))
    return { store: new ParameterStore(base), base, own }
}

describe('rebuildStoreLayout', () => {
    test('a local that becomes Linked to one declared after it is evaluated after it, in one pass', () => {
        const { store, base, own } = storeWith([local('k', 1), local('g', 40), linked('j', 'g')], linked('k', 'j'))

        store.useLayout(own)
        // A substitution used to be evaluated on the spot; now it waits for the next draw.
        store.draw(new SeededRNG(1))
        store.updateLinked(scope)

        expect(store.get('j')).toBeCloseTo(40, 6)
        expect(store.get('k')).toBeCloseTo(40, 6)
        expect(own.slots).toBe(base.slots)
    })

    test('a substituted local keeps its value until the next draw: a Linked one is not evaluated before it', () => {
        const { store, own } = storeWith([local('k', 1), local('g', 40)], linked('k', 'g'))

        store.useLayout(own)
        store.updateLinked(scope)
        const before = store.get('k')
        store.draw(new SeededRNG(1))
        store.updateLinked(scope)

        expect(before).toBe(1)
        expect(store.get('k')).toBeCloseTo(40, 6)
    })

    test('a substituted local keeps its value until the next draw: a Fixed one is written then', () => {
        const { store, own } = storeWith([local('j', 5)], local('j', 7))

        store.useLayout(own)
        const before = store.get('j')
        store.draw(new SeededRNG(1))

        expect(before).toBe(5)
        expect(store.get('j')).toBe(7)
    })

    test('a pinned local unpinned while it waits for the next draw keeps its value until that draw', () => {
        const { store, base, own } = storeWith([local('j', 5)], local('j', 7))
        const slot = base.slots.get('j') as number
        store.pin(slot, 9)

        store.useLayout(own)
        store.unpin(slot)
        const before = store.get('j')
        store.draw(new SeededRNG(1))

        expect(before).toBe(9)
        expect(store.get('j')).toBe(7)
    })

    test("a Random list keeps its memory when another local's strategy is substituted", () => {
        const list = { selectionMode: 'ordered', values: [{ value: 10 }, { value: 20 }, { value: 30 }] }
        const { store, own } = storeWith([local('l', list as never), local('j', 5)], local('j', 7))
        const rng = new SeededRNG(1)

        store.draw(rng)
        expect(store.get('l')).toBe(10)
        store.useLayout(own)
        store.draw(rng)

        expect(store.get('l')).toBe(20)
        expect(store.get('j')).toBe(7)
    })
})
