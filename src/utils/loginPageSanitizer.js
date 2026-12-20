import createDOMPurify from 'dompurify'
import { isAllowedLink, isAllowedResource } from './loginResources'

// Hard caps keep the world-readable family doc small and are mirrored in
// firestore.rules — change both together.
export const MAX_LOGIN_HTML_LENGTH = 64 * 1024
export const MAX_LOGIN_CSS_LENGTH = 32 * 1024

let purifier = null

// Lazy init: vite-react-ssg prerenders '/' at build time where window is
// undefined, so DOMPurify can only be constructed in the browser.
function getPurifier() {
  if (typeof window === 'undefined') return null
  if (!purifier) {
    purifier = createDOMPurify(window)
    purifier.addHook('uponSanitizeAttribute', limitAddresses)
    purifier.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank')
        node.setAttribute('rel', 'noopener noreferrer')
      }
    })
  }
  return purifier
}

// Attributes a browser loads something from. href and xlink:href are a link
// on <a> and <area>, and a resource on SVG's <image>, <use>, <feImage>.
const RESOURCE_ATTRIBUTES = ['src', 'poster', 'background', 'lowsrc', 'dynsrc', 'longdesc']
const LINKING_ELEMENTS = ['a', 'area']

const allowedSrcset = (value) =>
  value.split(',').every((candidate) => isAllowedResource(candidate.trim().split(/\s+/)[0] || ''))

// Keeps the founder's HTML to the site and the app's own pictures
// (utils/loginResources.js): a link elsewhere loses its href, an address to
// load from elsewhere is removed, and url() in a style or an SVG presentation
// attribute (fill, filter, mask, …) is filtered as in the stylesheet.
function limitAddresses(node, data) {
  const name = data.attrName
  const value = data.attrValue ?? ''
  const tag = node.nodeName.toLowerCase()
  let allowed = true
  if (name === 'href' || name === 'xlink:href') {
    allowed = LINKING_ELEMENTS.includes(tag) ? isAllowedLink(value) : isAllowedResource(value)
  } else if (RESOURCE_ATTRIBUTES.includes(name)) {
    allowed = isAllowedResource(value)
  } else if (name === 'srcset') {
    allowed = allowedSrcset(value)
  } else if (name === 'attributename') {
    // <animate>/<set> could write a new address into an attribute later.
    allowed = !/^(?:xlink:)?href$|^src$|^style$/i.test(value.trim())
  } else if (value.includes('(')) {
    data.attrValue = limitCssAddresses(value)
  }
  if (!allowed) data.keepAttr = false
}

const PURIFY_CONFIG = {
  USE_PROFILES: { html: true, svg: true },
  // MySpace-era niceties. marquee/blink render as inline elements in modern
  // browsers but CSS can still animate them; audio/video for ambience.
  ADD_TAGS: ['marquee', 'blink', 'audio', 'video', 'source'],
  ADD_ATTR: [
    'behavior', 'direction', 'scrollamount', 'scrolldelay', 'loop',
    'controls', 'autoplay', 'muted', 'playsinline', 'poster', 'preload',
  ],
  // No <style> (custom CSS lives in its own field and is scoped separately),
  // nothing that looks like or hosts a form (the login page has a real
  // password field — custom content must not be able to spoof one), and
  // nothing that embeds a foreign browsing context.
  FORBID_TAGS: [
    'style', 'form', 'input', 'textarea', 'select', 'option', 'optgroup',
    'button', 'label', 'fieldset', 'datalist', 'output', 'dialog',
    'iframe', 'frame', 'frameset', 'object', 'embed', 'base', 'link', 'meta',
  ],
  // on* handlers are stripped by default; additionally block focus- and
  // shadow-DOM-related attributes that could interfere with the login form.
  FORBID_ATTR: [
    'contenteditable', 'autofocus', 'tabindex', 'formaction', 'form',
    'slot', 'part', 'exportparts',
    // A request to any address each time a link is followed.
    'ping',
  ],
}

export function sanitizeLoginHtml(html) {
  const p = getPurifier()
  if (!p || !html || typeof html !== 'string') return ''
  return p.sanitize(html.slice(0, MAX_LOGIN_HTML_LENGTH), PURIFY_CONFIG)
}

// The CSS is injected via `styleElement.textContent` inside a shadow root:
// textContent never goes through the HTML parser (no </style><script>
// breakout) and shadow scoping stops any selector from reaching the login
// form. @import is removed and url() limited to what the page may load
// (utils/loginResources.js), so that no other host learns who opens the
// page; the rest is belt-and-braces for legacy engines.
// An at-keyword may be written with CSS escapes (`@\69mport`, `@im\70ort`),
// which a plain-text match misses but the browser still reads as @import. So
// each at-keyword is decoded before it is compared. Escapes elsewhere in the
// stylesheet (like `.md\:flex`) are left alone.
const AT_KEYWORD = /@((?:\\[0-9a-f]{1,6}[ \t\n\r\f]?|\\[^\n\r\f0-9a-f]|[a-z0-9_-])+)/gi

function decodeCssIdent(ident) {
  return ident.replace(/\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|([^\n\r\f]))/gi, (_, hex, char) => {
    if (char) return char
    const code = parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\uFFFD'
  })
}

function stripImportsOnce(css) {
  let out = ''
  let from = 0
  AT_KEYWORD.lastIndex = 0
  let m
  while ((m = AT_KEYWORD.exec(css))) {
    if (decodeCssIdent(m[1]).toLowerCase() !== 'import') continue
    // The rule runs to its semicolon, or to the end of the text without one.
    const semicolon = css.indexOf(';', AT_KEYWORD.lastIndex)
    const end = semicolon === -1 ? css.length : semicolon + 1
    out += css.slice(from, m.index)
    from = end
    AT_KEYWORD.lastIndex = end
  }
  return out + css.slice(from)
}

function stripImports(css) {
  // Repeated until stable: removing one rule can join the text around it
  // into a new one ("@imp@import;ort").
  let previous
  do {
    previous = css
    css = stripImportsOnce(css)
  } while (css !== previous)
  return css
}

// Functions that load what they name: url() and its newer spelling src(), and
// those that take addresses as strings or url()s.
const ADDRESS_FUNCTIONS = ['url', 'src']
const LIST_FUNCTIONS = ['image-set', '-webkit-image-set', 'image', 'cross-fade', '-webkit-cross-fade']
// A function name, escapes and all: `u\72l(` is url( to the browser.
const FUNCTION = /((?:\\[0-9a-f]{1,6}[ \t\n\r\f]?|\\[^\n\r\f0-9a-f]|[a-z0-9_-])+)\(/gi
const QUOTED = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g

// Where the argument list opened at `from` closes: its ")" outside strings and
// escapes, or the end of the text.
function closingParen(css, from) {
  let depth = 1
  for (let i = from; i < css.length; i++) {
    const c = css[i]
    if (c === '\\') i++
    else if (c === '"' || c === "'") {
      for (i++; i < css.length && css[i] !== c; i++) if (css[i] === '\\') i++
    } else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return css.length
}

// An address as the browser reads it out of CSS: an escaped line break is
// nothing (a string's line continuation), any other escape its character.
const cssAddress = (text) => decodeCssIdent(text.replace(/\\(?:\r\n|[\n\r\f])/g, ''))

const unquote = (text) => {
  const t = text.trim()
  return /^(["']).*\1$/s.test(t) ? t.slice(1, -1) : t
}

function allowedArguments(name, args) {
  if (ADDRESS_FUNCTIONS.includes(name)) return isAllowedResource(cssAddress(unquote(args)))
  const strings = args.match(QUOTED) || []
  return strings.every((s) => isAllowedResource(cssAddress(s.slice(1, -1)))) && limitCssAddresses(args) === args
}

/** `css` with every function that loads from elsewhere replaced by `none`. */
function limitCssAddresses(css) {
  // Its own copy: image-set() is checked by calling this again on its inside.
  const functions = new RegExp(FUNCTION.source, 'gi')
  let out = ''
  let from = 0
  let m
  while ((m = functions.exec(css))) {
    const name = decodeCssIdent(m[1]).toLowerCase()
    if (!ADDRESS_FUNCTIONS.includes(name) && !LIST_FUNCTIONS.includes(name)) continue
    const open = functions.lastIndex
    const close = closingParen(css, open)
    if (!allowedArguments(name, css.slice(open, close))) {
      // Everything up to where it seems to close goes: too much, if the
      // browser would close it sooner, never too little.
      out += css.slice(from, m.index) + 'none'
      from = Math.min(close + 1, css.length)
      functions.lastIndex = from
    }
    // An allowed one is read on into: where it closes is a guess (a quote in
    // an unquoted url() ends it for the browser, not here), and a url() after
    // it must not be passed over with it.
  }
  return out + css.slice(from)
}

export function sanitizeLoginCss(css) {
  if (!css || typeof css !== 'string') return ''
  // Comments stay. A comment ends a token for the browser (`ur/**/l(` is no
  // url()), and the search above finds every name( whether in a comment, a
  // string or neither: it can block too much, never miss one.
  return limitCssAddresses(stripImports(css.slice(0, MAX_LOGIN_CSS_LENGTH)))
    .replace(/expression\s*\(/gi, 'blocked(')
    .replace(/javascript\s*:/gi, 'blocked:')
}
