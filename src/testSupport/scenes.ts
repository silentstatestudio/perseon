import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { parseAnimationOptions } from '../core/serialization/parseAnimationOptions'
import type { ParticleAnimationOptions } from '../core/types'

const SCENES_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), 'scenes')

/** A scene file of `scenes/`, by its name without the `.perseon-runtime.json` suffix. */
export const readSceneFile = (name: string): ParticleAnimationOptions =>
    parseAnimationOptions(readFileSync(join(SCENES_DIRECTORY, `${name}.perseon-runtime.json`), 'utf8'))
