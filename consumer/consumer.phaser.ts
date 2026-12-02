// What a host on Phaser writes against the built package: `phaser` resolves to the installed copy through
// `tsconfig.phaser.json`, and `@silentstatestudio/perseon/phaser` through `package.json#exports`. The
// declarations of Phaser itself do not pass a library check, so this one runs with `skipLibCheck`; that the
// built `.d.ts` of the entry name no Phaser type is checked by `src/packaging/distPhaser.test.ts`. The same
// code compiles against Phaser 3 and 4, which is the point of an entry that describes the scene it is given
// with interfaces of its own: a real `Phaser.Scene` and `Phaser.GameObjects.Container` go in with no cast.
import type Phaser from 'phaser'
import { Perseon, PhaserParticleAtlas, PARTICLE_ATLAS_TEXTURE_KEY } from '@silentstatestudio/perseon/phaser'
import type { PerseonOptions, PhaserParticleAtlasData } from '@silentstatestudio/perseon/phaser'

declare const scene: Phaser.Scene
declare const image: HTMLImageElement
declare const world: Phaser.GameObjects.Container
declare const layer: Phaser.GameObjects.Layer

// The atlas JSON the editor writes, as the game's loader hands it over.
const data: PhaserParticleAtlasData = {
    frames: { spark: { frame: { x: 0, y: 0, w: 8, h: 8 } } },
    meta: { scale: 1 },
}

const atlas = new PhaserParticleAtlas(scene)
atlas.load(image, data)
atlas.load('fx', data)
export const key: string | undefined = atlas.textureKey
export const defaultKey: string = PARTICLE_ATLAS_TEXTURE_KEY
export const frames: string[] = atlas.frameIds
export const hasSpark: boolean = atlas.hasFrame('spark')
atlas.destroy()

const options: PerseonOptions = { scene, diagnostics: 'warn' }
const perseon = new Perseon(options)
export const animation = perseon.createAnimation({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture: 'spark', lifetime: 1 } }],
})
export const onScene = animation.play({ parent: scene, x: 400, y: 300 })
export const inContainer = animation.play({ parent: world, x: 0, y: 0 })
export const inLayer = animation.play({ parent: layer })
