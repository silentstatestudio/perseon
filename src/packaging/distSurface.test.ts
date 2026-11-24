import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { describeDist, distPath as dist } from './distSupport'

/*
 * What the built `.d.ts` files show a host: the classes the engine builds cannot be built with `new`,
 * the members the engine reaches across its own classes are not declared, and no public signature
 * reaches one of the engine's own classes, so none of them is declared at all. Reads `dist`, so it runs
 * only under `pnpm test:dist`.
 */

const CORE_CLASSES = [
    'PerseonIntegration',
    'PerseonAnimation',
    'PerseonPlayback',
    'EmitterView',
    'ParticleLayerView',
    'ParameterHandle',
    'LocalDefaultHandle',
    'LocalParameterHandle',
]
const BUILT_BY_THE_ENGINE = [
    'EmitterView',
    'ParticleLayerView',
    'ParameterHandle',
    'LocalDefaultHandle',
    'LocalParameterHandle',
]

/**
 * Engine classes that public signatures used to reach (a hook's `emitter` and `rng`, the integration's
 * registry, the animation's constructor, `ParticleItem.init`). No `.d.ts` may declare them, under their
 * name or under the `Name$1` a declaration bundler gives a name that collides with another.
 */
const INTERNAL_CLASSES = [
    'DeferredOperations',
    'EmissionScheduler',
    'EventBus',
    'EventListeners',
    'ExternalForces',
    'FrameGate',
    'GlobalParameterRegistry',
    'GlobalParameterTable',
    'Modulator',
    'ParameterStore',
    'ParticlePool',
    'PlaybackInstance',
    'PointForce',
    'PointForceRegistry',
    'Region',
    'RegionRegistry',
    'SeededRNG',
    'SimulationClock',
]

/**
 * The two public names an internal class also has: the engine's own `Emitter` and `ParticleLayer`, and
 * the views a playback hands out, declared as `EmitterView` and `ParticleLayerView` and exported as
 * `Emitter` and `ParticleLayer`. Each public name must be declared exactly once, by its view.
 */
const PUBLIC_VIEWS: Record<string, string> = { Emitter: 'EmitterView', ParticleLayer: 'ParticleLayerView' }

/** The one `Compiled*` declaration a `.d.ts` may carry: what the public `compileCurveSegments` returns. */
const PUBLIC_COMPILED = ['CompiledCurveSegment']

/** Every `.d.ts` of `dist`, relative to it. */
const declarationFiles = (): string[] =>
    (readdirSync(dist('.'), { recursive: true }) as string[]).filter((file) => file.endsWith('.d.ts'))

/** A top-level declaration of a `.d.ts`: its file, its kind and its name without the bundler's `$N` suffix. */
interface Declared {
    file: string
    kind: 'class' | 'interface' | 'type'
    name: string
}

/** Every class, interface and type alias declared at the top level of any `.d.ts` of `dist`. */
const declarations = (): Declared[] => {
    const declared: Declared[] = []
    for (const file of declarationFiles()) {
        const path = join(dist('.'), file)
        const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ES2022, true)
        source.forEachChild((node) => {
            const push = (kind: Declared['kind'], name: ts.Identifier | undefined) => {
                if (name !== undefined) declared.push({ file, kind, name: name.text.replace(/\$\d+$/, '') })
            }
            if (ts.isClassDeclaration(node)) push('class', node.name)
            else if (ts.isInterfaceDeclaration(node)) push('interface', node.name)
            else if (ts.isTypeAliasDeclaration(node)) push('type', node.name)
        })
    }
    return declared
}

/** Every class declared in any `.d.ts` of `dist`, by name. */
const declaredClasses = (): Map<string, ts.ClassDeclaration> => {
    const classes = new Map<string, ts.ClassDeclaration>()
    for (const file of declarationFiles()) {
        const path = join(dist('.'), file)
        const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.ES2022, true)
        source.forEachChild((node) => {
            if (ts.isClassDeclaration(node) && node.name !== undefined) classes.set(node.name.text, node)
        })
    }
    return classes
}

/** The name of the class declaration a root export resolves to, through every alias. */
const rootExportClassName = (exportName: string): string | undefined => {
    const file = dist('index.d.ts')
    const program = ts.createProgram([file], {
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ES2022,
        skipLibCheck: true,
        noEmit: true,
        types: [],
    })
    const checker = program.getTypeChecker()
    const source = program.getSourceFile(file)
    const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source)
    if (moduleSymbol === undefined) return undefined
    const symbol = checker.getExportsOfModule(moduleSymbol).find((candidate) => candidate.name === exportName)
    if (symbol === undefined) return undefined
    const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    const declaration = resolved.declarations?.find(ts.isClassDeclaration)
    return declaration?.name?.text
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
    ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind)

describeDist('built declarations hide what a host must not use', { timeout: 60_000 }, () => {
    const classes = declaredClasses()

    for (const name of CORE_CLASSES) {
        it(`${name} declares no protected member starting with an underscore`, () => {
            const declaration = classes.get(name)
            expect(declaration, `${name} is declared`).toBeDefined()
            const leaked = (declaration?.members ?? [])
                .filter((member) => hasModifier(member, ts.SyntaxKind.ProtectedKeyword))
                .map((member) => member.name?.getText() ?? '')
                .filter((memberName) => memberName.startsWith('_'))
            expect(leaked).toEqual([])
        })
    }

    for (const name of BUILT_BY_THE_ENGINE) {
        it(`${name} has a private constructor without parameters`, () => {
            const constructors: ts.ConstructorDeclaration[] = []
            for (const member of classes.get(name)?.members ?? []) {
                if (ts.isConstructorDeclaration(member)) constructors.push(member)
            }
            expect(constructors).toHaveLength(1)
            expect(hasModifier(constructors[0], ts.SyntaxKind.PrivateKeyword)).toBe(true)
            expect(constructors[0].parameters).toHaveLength(0)
        })
    }

    it('the internal classes SharedTicker and TransformFacade are not declared', () => {
        expect(classes.has('SharedTicker')).toBe(false)
        expect(classes.has('TransformFacade')).toBe(false)
    })

    it('no internal engine class is declared', () => {
        const classNames = new Set(
            declarations()
                .filter((declared) => declared.kind === 'class')
                .map((declared) => declared.name),
        )
        expect(INTERNAL_CLASSES.filter((name) => classNames.has(name))).toEqual([])
    })

    it('no Compiled* interface or type is declared, but what compileCurveSegments returns', () => {
        const compiled = declarations()
            .filter((declared) => declared.name.startsWith('Compiled'))
            .map((declared) => `${declared.kind} ${declared.name}`)
        expect(compiled).toEqual(PUBLIC_COMPILED.map((name) => `type ${name}`))
    })

    for (const [publicName, view] of Object.entries(PUBLIC_VIEWS)) {
        it(`${publicName} is declared once, as ${view}, and the root exports that class as ${publicName}`, () => {
            const named = declarations()
                .filter((declared) => declared.kind === 'class')
                .filter((declared) => declared.name === publicName || declared.name === view)
                .map((declared) => declared.name)
            expect(named).toEqual([view])
            expect(rootExportClassName(publicName)).toBe(view)
        })
    }

    it('ParticleItem declares the engine methods only as reserved, so a subclass cannot redeclare them', () => {
        const reserved: string[] = []
        for (const member of classes.get('ParticleItem')?.members ?? []) {
            if (!ts.isMethodDeclaration(member)) continue
            const [parameter] = member.parameters
            const isReserved =
                member.parameters.length === 1 &&
                parameter.dotDotDotToken !== undefined &&
                parameter.type?.getText() === 'never[]' &&
                member.type?.kind === ts.SyntaxKind.NeverKeyword
            if (isReserved) reserved.push(member.name.getText())
        }
        expect(reserved.sort()).toEqual(['init', 'updateEnvironment', 'updatePhysics', 'updateTexture'])
    })

    it('ParticleItem declares the engine state as private members without a type, so a subclass cannot redeclare them', () => {
        const reserved = ['bornX', 'bornY', 'layer', 'mem']
        const declared = (classes.get('ParticleItem')?.members ?? [])
            .filter((member) => reserved.includes(member.name?.getText() ?? ''))
            .map((member) => ({
                name: member.name?.getText(),
                private: hasModifier(member, ts.SyntaxKind.PrivateKeyword),
                typed: ts.isPropertyDeclaration(member) && member.type !== undefined,
            }))
            .sort((a, b) => String(a.name).localeCompare(String(b.name)))
        expect(declared).toEqual(reserved.map((name) => ({ name, private: true, typed: false })))
    })

    it('ParticleItem declares no other signature of a reserved method', () => {
        const names = new Set(['init', 'updateEnvironment', 'updatePhysics', 'updateTexture'])
        const signatures = (classes.get('ParticleItem')?.members ?? []).filter(
            (member) => ts.isMethodDeclaration(member) && names.has(member.name.getText()),
        )
        expect(signatures).toHaveLength(4)
    })

    it('ParticleItem keeps its protected members, as a host subclasses it', () => {
        const protectedNames = (classes.get('ParticleItem')?.members ?? [])
            .filter((member) => hasModifier(member, ts.SyntaxKind.ProtectedKeyword))
            .map((member) => member.name?.getText() ?? '')
        expect(protectedNames.length).toBeGreaterThan(0)
        expect(protectedNames.some((memberName) => memberName.startsWith('_'))).toBe(true)
    })
})
