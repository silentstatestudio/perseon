import { readFileSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineConfig } from 'tsup'

/**
 * The license notice every built JavaScript file starts with. The license asks that whoever receives a
 * copy of any part of the software also receives its terms (or their URL) and the `Required Notice:`
 * line, and a bundle of the engine is such a copy. The text is read from `LICENSE.md` and `package.json`
 * instead of being written here, so a change of holder, license or version reaches the build by itself.
 * The `/*!` form is the one bundlers and minifiers keep when they drop the other comments.
 */
const buildNotice = (): string => {
    const license = readFileSync('LICENSE.md', 'utf8').split(/\r?\n/)
    const { name, version } = JSON.parse(readFileSync('package.json', 'utf8')) as { name: string; version: string }
    const required = license.filter((line) => line.startsWith('Required Notice:'))
    const title = license
        .find((line) => line.startsWith('# '))
        ?.slice(2)
        .trim()
    const url = license.map((line) => /^<(https?:\/\/[^>\s]+)>$/.exec(line.trim())?.[1]).find((match) => match)
    if (required.length !== 1) {
        throw new Error(
            `LICENSE.md must have exactly one line starting with "Required Notice:", found ${required.length}`,
        )
    }
    if (!title || !url) {
        throw new Error('LICENSE.md must start with a "# <license name>" title and have a "<https://...>" line')
    }
    const lines = [`${name} v${version}`, required[0].trim(), `${title} <${url}>`]
    if (lines.some((line) => line.includes('*/'))) {
        throw new Error('The license notice cannot contain a comment terminator')
    }
    return ['/*!', ...lines.map((line) => ` * ${line}`), ' */'].join('\n')
}

const notice = buildNotice()

export default defineConfig({
    entry: {
        index: 'src/index.ts',
        'core/index': 'src/core/index.ts',
        'pixi-v8/index': 'src/pixi-v8/index.ts',
        'pixi-v7/index': 'src/pixi-v7/index.ts',
        'pixi-v6/index': 'src/pixi-v6/index.ts',
        'phaser/index': 'src/phaser/index.ts',
        'webgl/index': 'src/webgl/index.ts',
        'dom/index': 'src/dom/index.ts',
        'authoring/index': 'src/authoring/index.ts',
        'testing/index': 'src/testing/index.ts',
        // The command line: built, but not an entry of `exports`. `bin/perseon.mjs` loads it.
        'cli/index': 'src/cli/index.ts',
    },
    format: ['esm', 'cjs'],
    /**
     * `stripInternal`: the members the engine reaches across its own classes are
     * public in the source and `@internal` in the comment; the declarations a host
     * reads leave them out. Only the emit is affected: `typecheck`
     * and the tests still see them.
     */
    dts: { compilerOptions: { stripInternal: true } },
    sourcemap: true,
    /**
     * The ESM maps stay, without the source they were built from: they point at `../src`
     * and the package does not ship it, so an embedded copy would only add weight.
     *
     * The notice enters the ESM files as an esbuild banner, not prepended afterwards: esbuild shifts
     * the maps by the lines it adds, whereas text added after the maps are written would leave them
     * off by the height of the notice. The CJS files are not given it here because sucrase writes
     * them and puts its own prologue ahead of a banner; `onSuccess` does it for them.
     */
    esbuildOptions(options, { format }) {
        options.sourcesContent = false
        if (format === 'esm') options.banner = { js: notice }
    },
    /**
     * The CJS maps are not published. With `splitting` tsup writes that format through
     * sucrase, so its maps describe the chunk itself rather than the source, and they carry
     * the absolute path of the machine that built them. Dropped here, after every file is
     * written, together with the comment that references them. The license notice goes to the top of
     * each of these files here too; the CJS files ship no maps, so nothing shifts.
     */
    async onSuccess() {
        const entries = await readdir('dist', { recursive: true })
        await Promise.all(
            entries
                .filter((entry) => entry.endsWith('.cjs'))
                .map((entry) => join('dist', entry))
                .map(async (file) => {
                    await rm(`${file}.map`, { force: true })
                    const code = await readFile(file, 'utf8')
                    const stripped = code.replace(/\/\/# sourceMappingURL=[^\r\n]*(?:\r?\n)?/g, '')
                    const text = stripped.startsWith(notice) ? stripped : `${notice}\n${stripped}`
                    if (text !== code) {
                        await writeFile(file, text)
                    }
                }),
        )
    },
    clean: true,
    external: ['pixi.js'],
    /**
     * Required, not a size tweak. Since `pixi-v8` gained `Perseon`, an adapter
     * entry pulls the engine in, and without shared chunks an app importing both
     * `@silentstatestudio/perseon` and `@silentstatestudio/perseon/pixi-v8` — a typical host does — would bundle two
     * copies of it: 200KB twice, and two `PerseonPlayback` classes, so a playback
     * built through the integration fails `instanceof` against the one the host
     * imported. Verified: with splitting off, that check returns false.
     *
     * It costs something, and only in CJS: tsup chunks that format through
     * sucrase, which downlevels every `?.` / `??` into helper calls (144 sites,
     * zero with splitting off, and no `target` avoids it). Taken deliberately —
     * the build a game ships in the browser is the ESM one, which comes out
     * clean, and a CJS consumer is better served slower than silently holding
     * two engines.
     */
    splitting: true,
})
