/** An element of a page with inline styles: an HTML element, or an SVG one. */
export type StyledElement = Element & ElementCSSInlineStyle

/**
 * Whether `value` is an element with inline styles, of this window or of another one (an `iframe`), which an
 * `instanceof` would not see.
 */
export const isElement = (value: unknown): value is StyledElement =>
    typeof value === 'object' &&
    value !== null &&
    (value as Node).nodeType === 1 &&
    typeof (value as StyledElement).style === 'object'
