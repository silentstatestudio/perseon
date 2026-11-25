import { afterEach, describe, expect, test, vi } from 'vitest'
import { compileLocalDeclarations } from './localDeclarations'
import { ParameterCompiler } from './ParameterCompiler'
import { SeededRNG } from '../utils/SeededRNG'
import type { CustomParameterOption, CustomParameterSampleScope, ParticleAnimationOptions } from '../types'

// The root locals are compiled once and each instance scope gets its own store
// (`ParameterStore`). The signatures are assumed here as
//   compileLocalDeclarations(options: ParticleAnimationOptions): LocalDeclarations      // throws on a load error
//   declarations.order(scope): string[]                 // ids of that scope, topological order
//   declarations.createStore(scope): ParameterStore     // one slot per local of the scope; compiles nothing
//   store.draw(rng): void                               // draws the Range / List locals, in topological order
//   store.updateLinked(sources): void                   // evaluates the Linked locals, in topological order
//   store.get(id): number | string | undefined

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
    ],
    segmentBends: [0],
}
const local = (
    id: string,
    value: CustomParameterOption['value'],
    sampleScope: CustomParameterSampleScope = 'playback',
): CustomParameterOption => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 100 },
    value,
    sampleScope,
})
const linked = (id: string, source: string, sampleScope: CustomParameterSampleScope = 'playback') =>
    local(id, { sourceParameterId: source, transferFunction: identity }, sampleScope)

const optionsOf = (localParameters: CustomParameterOption[]) =>
    ({ formatVersion: 3, localParameters, emitters: [] }) as unknown as ParticleAnimationOptions

const sources = {} as never

afterEach(() => vi.restoreAllMocks())

describe('compileLocalDeclarations', () => {
    test('compiles every local exactly once, however many stores are created afterwards', () => {
        const spy = vi.spyOn(ParameterCompiler, 'compileGlobalParameterValue')
        const declarations = compileLocalDeclarations(
            optionsOf([local('r', { min: 1, max: 2 }), local('e', { min: 1, max: 2 }, 'emitter')]),
        )
        const onLoad = spy.mock.calls.length
        expect(onLoad).toBe(2)

        declarations.createStore('playback')
        declarations.createStore('playback')
        declarations.createStore('emitter')
        expect(spy.mock.calls.length).toBe(onLoad)
    })

    test('orders each scope topologically, whatever the declaration order', () => {
        const chain = (order: string) => {
            const all: Record<string, CustomParameterOption> = {
                a: linked('a', 'b'),
                b: linked('b', 'c'),
                c: local('c', 100),
            }
            return optionsOf(order.split('').map((id) => all[id]))
        }
        for (const order of ['abc', 'cba', 'bac']) {
            expect(compileLocalDeclarations(chain(order)).order('playback')).toEqual(['c', 'b', 'a'])
        }
    })

    test('keeps the scopes apart: each scope lists only its own locals', () => {
        const declarations = compileLocalDeclarations(
            optionsOf([local('p', 1), local('e', 2, 'emitter'), local('q', 3, 'particle')]),
        )
        expect(declarations.order('playback')).toEqual(['p'])
        expect(declarations.order('emitter')).toEqual(['e'])
        expect(declarations.order('particle')).toEqual(['q'])
    })

    test('a cycle between locals is a load error that names its path', () => {
        const cyclic = optionsOf([linked('a', 'b'), linked('b', 'c'), linked('c', 'a')])
        expect(() => compileLocalDeclarations(cyclic)).toThrow(/a.*b.*c.*a/)
    })

    test('a cycle through two scopes is rejected too, by the scope rule or by the cycle, with the path', () => {
        const options = optionsOf([linked('a', 'b', 'playback'), linked('b', 'a', 'emitter')])
        expect(() => compileLocalDeclarations(options)).toThrow(/a.*b/)
    })

    test('a playback local that reads an emitter field is a load error that names its path', () => {
        const options = optionsOf([linked('p', 'spawnRate')])
        expect(() => compileLocalDeclarations(options)).toThrow(/localParameters\['p'\].*spawnRate/)
    })
})

describe('the store of one scope', () => {
    test('evaluates a Linked chain in dependency order in a single pass', () => {
        for (const order of ['abc', 'cba']) {
            const all: Record<string, CustomParameterOption> = {
                a: linked('a', 'b'),
                b: linked('b', 'c'),
                c: local('c', 40),
            }
            const store = compileLocalDeclarations(optionsOf(order.split('').map((id) => all[id]))).createStore(
                'playback',
            )
            store.draw(new SeededRNG(1))
            store.updateLinked(sources)
            expect([store.get('a'), store.get('b'), store.get('c')]).toEqual([40, 40, 40])
        }
    })

    test('every store has its own slot: two instances of one declaration draw and hold different values', () => {
        const declarations = compileLocalDeclarations(optionsOf([local('r', { min: 0, max: 100 })]))
        const first = declarations.createStore('playback')
        const second = declarations.createStore('playback')

        first.draw(new SeededRNG(1))
        second.draw(new SeededRNG(2))
        const [one, two] = [first.get('r'), second.get('r')]
        expect(one).not.toBe(two)

        first.draw(new SeededRNG(3))
        expect(second.get('r')).toBe(two)
    })

    test('the same seed draws the same values from a fresh store, so a new instance replays an old one', () => {
        const declarations = compileLocalDeclarations(optionsOf([local('r', { min: 0, max: 100 })]))
        const first = declarations.createStore('playback')
        const second = declarations.createStore('playback')
        first.draw(new SeededRNG(7))
        second.draw(new SeededRNG(7))
        expect(first.get('r')).toBe(second.get('r'))
    })

    test('a Linked that the topological order moves ahead does not change the order of the draws', () => {
        // [L→r2, r1, r2] orders as r1, r2, L: r1 and r2 draw as they would without L.
        const range = { min: 0, max: 100 }
        const withLinked = compileLocalDeclarations(
            optionsOf([linked('L', 'r2'), local('r1', range), local('r2', range)]),
        ).createStore('playback')
        const without = compileLocalDeclarations(optionsOf([local('r1', range), local('r2', range)])).createStore(
            'playback',
        )
        withLinked.draw(new SeededRNG(5))
        withLinked.updateLinked(sources)
        without.draw(new SeededRNG(5))

        expect([withLinked.get('r1'), withLinked.get('r2')]).toEqual([without.get('r1'), without.get('r2')])
        expect(withLinked.get('L')).toBe(withLinked.get('r2'))
    })

    test('a store only holds the locals of its scope', () => {
        const declarations = compileLocalDeclarations(optionsOf([local('p', 1), local('e', 2, 'emitter')]))
        const playback = declarations.createStore('playback')
        const emitter = declarations.createStore('emitter')
        expect([playback.has('p'), playback.has('e')]).toEqual([true, false])
        expect([emitter.has('e'), emitter.has('p')]).toEqual([true, false])
    })
})
