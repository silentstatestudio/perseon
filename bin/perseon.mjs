#!/usr/bin/env node
/*!
 * @silentstatestudio/perseon
 * Required Notice: Copyright 2026 Jesús Pérez de Miguel, trading as Silent State Studio (https://perseon.dev)
 * PolyForm Perimeter License 1.0.1 <https://polyformproject.org/licenses/perimeter/1.0.1>
 */
// The command line of the package. It is written by hand, not built: the notice the build puts at the top
// of every file would land above the shebang line, and a shebang has to come first. It also says where the
// schema the package ships is, which the command reads to warn about unknown keys.
import('../dist/cli/index.js')
    .then(({ run }) => run(process.argv.slice(2), new URL('../schema/perseon-animation.schema.json', import.meta.url)))
    .then(
        (code) => {
            process.exitCode = code
        },
        (error) => {
            console.error(`perseon: cannot start: ${error instanceof Error ? error.message : String(error)}`)
            process.exitCode = 2
        },
    )
