import Phaser from 'phaser'
import { afterEach } from 'vitest'
import type { IParticleVisualState, ITextureRef } from '../core/rendering'

/*
 * Test support for the Phaser adapter. It boots a real `Phaser.Game` in `HEADLESS` mode on jsdom, which is
 * how the tests run against real Phaser 3 and 4 without a browser. Importing Phaser needs a `window`, and
 * booting needs a 2D context, an `Image` that fires `load`, and a `screen`: jsdom has none of them, so
 * `installDomDoubles` supplies the minimum. `HEADLESS` has no renderer, so nothing is drawn; a game is
 * advanced with `step`, which is `game.headlessStep`.
 *
 * Tests only: nothing in the adapter imports this file.
 */

/** A booted headless game and its scene. */
export interface HeadlessGame {
    readonly game: Phaser.Game
    /** The scene the game booted with. */
    readonly scene: Phaser.Scene
    /** Runs `frames` steps of `deltaMs` each: the scene's `update` and the `postupdate` listeners run in each. */
    step(frames?: number, deltaMs?: number): void
    /** Destroys the game, and with it the scene and the objects it holds. Also done after every test; calling it first is harmless. */
    destroy(): void
}

/** What a test may change about the game it boots. */
export interface BootOptions {
    /** Extra scene members, such as an `update` method, merged over the scene's `create`. */
    readonly scene?: Record<string, unknown>
    /** Extra game configuration. */
    readonly config?: Record<string, unknown>
    /** What the scene's `create` does besides the test support's own, every time it runs: again on each restart. */
    readonly onCreate?: (scene: Phaser.Scene) => void
}

/** Phaser destroys a game on its next step, not when asked, so the step is taken here: the scene and its objects are gone when this returns. */
function destroyNow(game: Phaser.Game): void {
    game.destroy(true)
    game.headlessStep(0, 0)
}

const live = new Set<Phaser.Game>()
let counter = 0
let clock = 0

/**
 * Boots a `Phaser.Game` of type `HEADLESS` and resolves with it once its first scene has been created. The
 * game has no renderer (`scene.sys.renderer` is `null`), so there is no drawing: the tests read the state of
 * the game objects instead.
 */
export function bootHeadless(options: BootOptions = {}): Promise<HeadlessGame> {
    return new Promise((resolve) => {
        counter += 1
        const key = `test-scene-${counter}`
        let game: Phaser.Game | undefined
        const handle = {
            get game() {
                return game as Phaser.Game
            },
            scene: undefined as unknown as Phaser.Scene,
            step(frames = 1, deltaMs = 16) {
                for (let frame = 0; frame < frames; frame += 1) {
                    clock += deltaMs
                    ;(game as Phaser.Game).headlessStep(clock, deltaMs)
                }
            },
            destroy() {
                if (game === undefined || !live.delete(game)) return
                destroyNow(game)
            },
        }
        const scene = {
            key,
            ...options.scene,
            create(this: Phaser.Scene) {
                handle.scene = this
                game = this.sys.game
                live.add(game)
                // The game would otherwise keep stepping itself on the timer, in between the awaits of a test.
                game.loop.stop()
                options.onCreate?.(this)
                resolve(handle)
            },
        }
        new Phaser.Game({
            type: Phaser.HEADLESS,
            width: 800,
            height: 600,
            banner: false,
            audio: { noAudio: true },
            scene,
            ...options.config,
        })
    })
}

/** The major version of the Phaser that `import 'phaser'` resolved to in this test project (3 or 4). */
export const PHASER_MAJOR: number = Number.parseInt(Phaser.VERSION, 10)

afterEach(() => {
    for (const game of live) destroyNow(game)
    live.clear()
})

/**
 * An image the way the browser reports a decoded one: `complete`, with a size. It has no pixels, which
 * headless Phaser never reads. It is what the tests hand to a texture, and to the atlas as its image.
 */
export function loadedImage(width: number, height: number, complete = true): HTMLImageElement {
    return { width, height, naturalWidth: width, naturalHeight: height, complete } as unknown as HTMLImageElement
}

/** Adds a texture of one frame, `width` by `height`, to the game under `key`, as the game's own loader would. */
export function addGameTexture(scene: Phaser.Scene, key: string, width = 16, height = 16): void {
    scene.sys.textures.addImage(key, loadedImage(width, height))
}

/** The atlas JSON (TexturePacker `JSON hash`, as the editor writes it) for frames of the sizes given, laid out left to right. */
export function atlasJson(frames: Record<string, [width: number, height: number]>, extra: object = {}): never {
    let x = 0
    const entries = Object.entries(frames).map(([id, [w, h]]) => {
        const entry = { frame: { x, y: 0, w, h } }
        x += w
        return [id, entry]
    })
    return { frames: Object.fromEntries(entries), meta: { scale: 1 }, ...extra } as never
}

/** A particle with every field at its neutral value, over `texture`. */
export function particleOf(texture: ITextureRef, overrides: Partial<IParticleVisualState> = {}): IParticleVisualState {
    return {
        x: 0,
        y: 0,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        alpha: 1,
        tint: 0xffffff,
        anchorX: 0.5,
        anchorY: 0.5,
        texture,
        ...overrides,
    }
}
