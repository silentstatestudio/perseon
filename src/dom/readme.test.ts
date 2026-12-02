import { describe, expect, test, vi } from 'vitest'
import { Perseon, DomParticleAtlas, parseAnimationOptions } from '../dom'
import { useDom } from './domTestSupport'

/**
 * The code of the DOM section of `perseon-library/README.md`, on jsdom: each test holds one fragment of the README
 * between `── README ──` and `── end ──`, with the names it assumes declared above it. It lives in this folder
 * because it needs the page that jsdom gives; `src/acceptance/readme.sync.test.ts` reads it with the acceptance
 * test of the other sections and checks that every fragment is, line by line, a block of the README. What runs
 * is the README's code on the real adapter; the browser around it (the files of a page, the decoding of an image,
 * the animation frames) is the double of `domTestSupport.ts`.
 */
const env = useDom()

const EXPLOSION = {
    formatVersion: 3,
    emitters: [{ id: 'burst', emission: { count: 4 }, particles: { texture: 'spark', lifetime: 1 } }],
}
const CONFETTI = {
    formatVersion: 3,
    emitters: [
        { id: 'parties', emission: { count: 3 }, particles: { texture: 'party', lifetime: 1 } },
        { id: 'stars', emission: { count: 2 }, particles: { texture: 'star', lifetime: 1 } },
    ],
}
const ATLAS = { frames: { spark: { frame: { x: 0, y: 0, w: 16, h: 16 } } }, meta: { scale: 1 } }

/** Answers the files of a page as JSON or text, and the images as the double does. */
const serve = (files: Record<string, unknown>) => {
    vi.stubGlobal('fetch', async (url: unknown) => {
        const body = files[String(url)]
        if (body === undefined) return env.fetch(url)
        return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
    })
}

describe('README: elements of the page', () => {
    test('a page: an element, a stage, the atlas, an effect, played where the visitor clicks', async () => {
        document.body.innerHTML = '<div id="fx" style="width: 800px; height: 600px"></div>'
        serve({
            'effects/particles.json': ATLAS,
            'effects/explosion.perseon-runtime.json': EXPLOSION,
        })

        // ── README ──
        // <div id="fx" style="width: 800px; height: 600px"></div>
        const host = document.querySelector<HTMLElement>('#fx')!
        const perseon = new Perseon()
        const stage = perseon.createStage(host)

        // The atlas the editor exports next to the effect, loaded before the effect first draws.
        const atlasData = await fetch('effects/particles.json').then((response) => response.json())
        const atlas = new DomParticleAtlas()
        await atlas.load('effects/particles.png', atlasData)

        const text = await fetch('effects/explosion.perseon-runtime.json').then((response) => response.text())
        const explosion = perseon.createAnimation(parseAnimationOptions(text))

        host.addEventListener('click', (event) => {
            const box = host.getBoundingClientRect()
            explosion.play({ parent: stage, x: event.clientX - box.left, y: event.clientY - box.top })
        })
        // ── end ──

        host.dispatchEvent(new MouseEvent('click', { clientX: 120, clientY: 80 }))
        env.frame(1000)
        env.frame(1050)
        const particles = host.querySelectorAll<HTMLElement>(':scope > div > div > div > div > *')
        expect(particles).toHaveLength(4)
        expect([...particles].every((particle) => particle.style.backgroundImage !== '')).toBe(true)
        expect(atlas.frameIds).toEqual(['spark'])
        expect(host.style.position).toBe('relative')
        perseon.destroy()
        atlas.destroy()
        expect(host.style.position).toBe('')
        expect(host.childElementCount).toBe(0)
    })

    test('elements the page defines: an emoji and an SVG, with no atlas', () => {
        document.body.innerHTML = '<div id="fx" style="width: 800px; height: 600px"></div>'
        const host = document.querySelector<HTMLElement>('#fx')!
        const perseon = new Perseon()
        const stage = perseon.createStage(host)
        const confettiText = JSON.stringify(CONFETTI)

        // ── README ──
        // The `perseon`, `stage` and `parseAnimationOptions` of the example above, and the
        // text of an effect (`confettiText`) whose textures are the ids `party` and `star`.
        perseon.defineElement('party', '🎉', { width: 28, height: 28 })

        const star = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        star.setAttribute('viewBox', '0 0 24 24')
        star.innerHTML = '<path fill="currentColor" d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/>'
        perseon.defineElement('star', star, { width: 24, height: 24 })

        const confetti = perseon.createAnimation(parseAnimationOptions(confettiText))
        confetti.play({ parent: stage, x: 120, y: 80 })
        // ── end ──

        env.frame(1000)
        env.frame(1050)
        const particles = [...host.querySelectorAll<HTMLElement>(':scope > div > div > div > div > *')]
        expect(particles.filter((particle) => particle.textContent === '🎉')).toHaveLength(3)
        expect(particles.filter((particle) => particle.querySelector('path') !== null)).toHaveLength(2)
        expect(star.parentNode).toBeNull()
        perseon.destroy()
    })
})
