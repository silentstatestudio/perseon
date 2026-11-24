import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { describeDist, distPath } from './distSupport'

/*
 * The published package ships sourcemaps without the source and without paths of the machine that built it:
 * the ESM maps point at `../src` and carry no `sourcesContent`, and the CJS build ships no maps at all.
 */

const distRoot = distPath('')
const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)))
const packageRoot = resolve(distRoot, '..')

const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
        const full = join(dir, name)
        return statSync(full).isDirectory() ? walk(full) : [full]
    })

const text = (file: string): string => readFileSync(file, 'utf8')
const isMap = (file: string): boolean => file.endsWith('.map')
const isCjs = (file: string): boolean => file.endsWith('.cjs')
const isEsm = (file: string): boolean => file.endsWith('.js')
const label = (file: string): string => relative(distRoot, file).replace(/\\/g, '/')

const sourceMappingUrls = (file: string): string[] =>
    [...text(file).matchAll(/\/\/# sourceMappingURL=(\S+)/g)].map((match) => match[1].trim())

/** The absolute repo path and the user name, spelled with `\`, `\\` and `/`, in lower and original case. */
const forbiddenStrings = (): string[] => {
    const user = basename(homedir())
    const paths = [repoRoot, packageRoot]
    const spellings = paths.flatMap((path) => {
        const slashes = path.replace(/\\/g, '/')
        return [path, path.replace(/\\/g, '\\\\'), slashes, slashes.replace(/\//g, '\\')]
    })
    return [...new Set([...spellings, user])].filter((value) => value.length > 0)
}

describeDist('dist sourcemaps', { timeout: 30_000 }, () => {
    const files = walk(distRoot)
    const maps = files.filter(isMap)

    it('has maps to check', () => {
        expect(maps.length).toBeGreaterThan(0)
    })

    it('ships no map with source content', () => {
        const withContent = maps.filter((file) => {
            const content = (JSON.parse(text(file)) as { sourcesContent?: unknown[] }).sourcesContent
            return Array.isArray(content) && content.some((entry) => typeof entry === 'string' && entry.length > 0)
        })
        expect(withContent.map(label)).toEqual([])
    })

    it('lists only relative sources that point outside dist', () => {
        const bad: string[] = []
        for (const file of maps) {
            const { sources } = JSON.parse(text(file)) as { sources: string[] }
            for (const source of sources) {
                const resolved = resolve(dirname(file), source)
                const outside = relative(distRoot, resolved).startsWith('..')
                if (isAbsolute(source) || /^[a-zA-Z]:[\\/]/.test(source) || !source.startsWith('..') || !outside) {
                    bad.push(`${label(file)}: ${source}`)
                }
            }
        }
        expect(bad).toEqual([])
    })

    it('contains no absolute repo path or user name in any file', () => {
        const forbidden = forbiddenStrings()
        const leaks: string[] = []
        for (const file of files) {
            const content = text(file)
            for (const value of forbidden) {
                if (content.includes(value)) {
                    leaks.push(`${label(file)} contains a machine-specific string`)
                    break
                }
            }
        }
        expect(leaks).toEqual([])
    })

    it('points every sourceMappingURL at a file that exists', () => {
        const missing: string[] = []
        for (const file of files.filter((candidate) => !isMap(candidate))) {
            for (const url of sourceMappingUrls(file)) {
                if (!existsSync(resolve(dirname(file), url))) {
                    missing.push(`${label(file)} -> ${url}`)
                }
            }
        }
        expect(missing).toEqual([])
    })

    it('gives every ESM file a map and no CJS file a map or a sourceMappingURL', () => {
        const esmWithoutMap = files
            .filter(isEsm)
            .filter((file) => text(file).trim().length > 0 && !existsSync(`${file}.map`))
        expect(esmWithoutMap.map(label)).toEqual([])

        const cjs = files.filter(isCjs)
        expect(cjs.length).toBeGreaterThan(0)
        expect(files.filter((file) => file.endsWith('.cjs.map')).map(label)).toEqual([])
        expect(cjs.filter((file) => sourceMappingUrls(file).length > 0).map(label)).toEqual([])
    })
})
