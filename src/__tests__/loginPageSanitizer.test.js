import { describe, it, expect, vi } from 'vitest'

// The app's Cloudinary cloud: the one place besides the site itself a login
// page may load pictures from (utils/loginResources.js).
vi.mock('../config/cloudinary', () => ({ CLOUDINARY_CLOUD_NAME: 'x' }))

import {
  sanitizeLoginHtml,
  sanitizeLoginCss,
  MAX_LOGIN_HTML_LENGTH,
  MAX_LOGIN_CSS_LENGTH,
} from '../utils/loginPageSanitizer'

describe('sanitizeLoginHtml', () => {
  it('strips script tags', () => {
    const out = sanitizeLoginHtml('<div>hi</div><script>alert(1)</script>')
    expect(out).toContain('hi')
    expect(out).not.toContain('script')
    expect(out).not.toContain('alert')
  })

  it('strips inline event handlers', () => {
    const out = sanitizeLoginHtml('<img src="x" onerror="alert(1)"><p onclick="alert(2)">hi</p>')
    expect(out).not.toContain('onerror')
    expect(out).not.toContain('onclick')
  })

  it('strips javascript: URLs', () => {
    const out = sanitizeLoginHtml('<a href="javascript:alert(1)">click</a>')
    expect(out).not.toContain('javascript:')
  })

  it('strips embedded browsing contexts', () => {
    const out = sanitizeLoginHtml(
      '<iframe src="https://evil.example"></iframe><object data="x"></object><embed src="x">'
    )
    expect(out).not.toContain('iframe')
    expect(out).not.toContain('object')
    expect(out).not.toContain('embed')
  })

  it('removes form elements so custom content cannot spoof the password field', () => {
    const out = sanitizeLoginHtml(
      '<form action="https://evil.example"><label>Password</label><input type="password"><button>Login</button></form><textarea></textarea><select></select>'
    )
    expect(out).not.toContain('<form')
    expect(out).not.toContain('<input')
    expect(out).not.toContain('<button')
    expect(out).not.toContain('<textarea')
    expect(out).not.toContain('<select')
    expect(out).not.toContain('<label')
  })

  it('removes style tags (CSS lives in its own sanitized field)', () => {
    const out = sanitizeLoginHtml('<style>.x{color:red}</style><p>hi</p>')
    expect(out).not.toContain('style>')
    expect(out).toContain('hi')
  })

  it('removes focus- and edit-hijacking attributes', () => {
    const out = sanitizeLoginHtml('<div contenteditable tabindex="1" autofocus>hi</div>')
    expect(out).not.toContain('contenteditable')
    expect(out).not.toContain('tabindex')
    expect(out).not.toContain('autofocus')
  })

  it('keeps the MySpace essentials: marquee, images, inline styles', () => {
    const out = sanitizeLoginHtml(
      '<marquee behavior="scroll" scrollamount="6">hi</marquee>' +
      '<img src="https://res.cloudinary.com/x/img.jpg" width="200">' +
      '<p style="color: hotpink">glam</p>'
    )
    expect(out).toContain('<marquee')
    expect(out).toContain('scrollamount="6"')
    expect(out).toContain('img')
    expect(out).toContain('res.cloudinary.com')
    expect(out).toContain('style=')
    expect(out).toContain('hotpink')
  })

  it('rewrites links to open safely in a new tab', () => {
    const out = sanitizeLoginHtml('<a href="/privacy-policy">site</a>')
    expect(out).toContain('target="_blank"')
    expect(out).toContain('rel="noopener noreferrer"')
  })

  it('truncates oversized input', () => {
    const big = '<p>' + 'a'.repeat(MAX_LOGIN_HTML_LENGTH * 2) + '</p>'
    const out = sanitizeLoginHtml(big)
    // Truncation happens on the input; the sanitizer may append a few chars
    // closing dangling tags afterwards.
    expect(out.length).toBeLessThanOrEqual(MAX_LOGIN_HTML_LENGTH + 16)
  })

  it('handles empty and non-string input', () => {
    expect(sanitizeLoginHtml('')).toBe('')
    expect(sanitizeLoginHtml(null)).toBe('')
    expect(sanitizeLoginHtml(undefined)).toBe('')
    expect(sanitizeLoginHtml(42)).toBe('')
  })
})

describe('what a login page may link to and load', () => {
  // Anyone can found a family, and its login page is served on kaydo.app:
  // links elsewhere made it a phishing page, and pictures from elsewhere told
  // another host the IP address of every visitor.
  it('keeps links within the site and drops the rest', () => {
    const out = sanitizeLoginHtml(
      '<a href="/family/x">home</a><a href="#top">up</a>' +
      '<a href="https://evil.example/login">sign in again</a>' +
      '<a href="//evil.example">a</a><a href="/\\evil.example">b</a><a href=" https://evil.example">c</a>' +
      '<svg><a xlink:href="https://evil.example"><text>d</text></a></svg>'
    )
    expect(out).toContain('href="/family/x"')
    expect(out).toContain('href="#top"')
    expect(out).not.toContain('evil.example')
    expect(out).toContain('sign in again')
  })

  it('loads pictures, video and sound only from the site, data: and the app\'s cloud', () => {
    const out = sanitizeLoginHtml(
      '<img src="https://res.cloudinary.com/x/image/upload/a.jpg">' +
      '<img src="/login-art/a.webp"><img src="data:image/png;base64,AAAA">' +
      '<img src="https://tracker.example/pixel.gif">' +
      '<img src="https://res.cloudinary.com/someone-else/image/upload/b.jpg">' +
      '<img srcset="/a.jpg 1x, https://tracker.example/b.jpg 2x">' +
      '<video poster="https://tracker.example/p.jpg" src="https://tracker.example/v.mp4"></video>' +
      '<svg><image href="https://tracker.example/i.png"></image><use href="https://tracker.example/s.svg#a"></use></svg>'
    )
    expect(out).toContain('res.cloudinary.com/x/image/upload/a.jpg')
    expect(out).toContain('/login-art/a.webp')
    expect(out).toContain('data:image/png')
    expect(out).not.toContain('tracker.example')
    expect(out).not.toContain('someone-else')
  })

  it('filters url() in inline styles and SVG attributes', () => {
    const out = sanitizeLoginHtml(
      '<p style="color:red;background:url(https://tracker.example/a.png)">x</p>' +
      '<svg><rect fill="url(https://tracker.example/f.svg#g)"></rect><rect fill="url(#g)"></rect></svg>'
    )
    expect(out).not.toContain('tracker.example')
    expect(out).toContain('color:red')
    expect(out).toContain('url(#g)')
  })

  it('lets no animation write an address, and no link ping anyone', () => {
    const out = sanitizeLoginHtml(
      '<svg><a><animate attributeName="href" to="https://evil.example"></animate><text>x</text></a></svg>' +
      '<a href="/x" ping="https://tracker.example">y</a>'
    )
    expect(out).not.toMatch(/attributename/i)
    expect(out).not.toContain('tracker.example')
  })
})

describe('what a login stylesheet may load', () => {
  const blocked = (css) => expect(sanitizeLoginCss(css)).not.toMatch(/tracker\.example/)

  it('keeps url()s to the site, data: and the app\'s cloud', () => {
    const css = '.a{background:url(/login-art/a.webp)}.b{background:url("https://res.cloudinary.com/x/image/upload/b.jpg")}' +
      ".c{background-image:url('data:image/svg+xml;utf8,<svg/>')}.d{fill:url(#g)}"
    expect(sanitizeLoginCss(css)).toBe(css)
  })

  it('replaces any other with none', () => {
    expect(sanitizeLoginCss('.a{background:url(https://tracker.example/a.png) no-repeat}'))
      .toBe('.a{background:none no-repeat}')
    blocked('@font-face{font-family:f;src:url("https://tracker.example/f.woff2")}')
    blocked('.a{cursor:url(//tracker.example/c.png),auto}')
    blocked('.a{background:image-set("https://tracker.example/a.png" 1x)}')
    blocked('.a{background:-webkit-image-set(url(https://tracker.example/a.png) 1x)}')
    blocked('.a{background:src("https://tracker.example/a.png")}')
    blocked('.a{background:var(--x, url(https://tracker.example/a.png))}')
  })

  it('reads the address as the browser does: escapes, case, line breaks', () => {
    blocked('.a{background:u\\72l(https://tracker.example/a.png)}')
    blocked('.a{background:\\75 rl(https://tracker.example/a.png)}')
    blocked('.a{background:URL(https://tracker.example/a.png)}')
    blocked('.a{background:url(\\68ttps://tracker.example/a.png)}')
    blocked('.a{background:url("http\\\ns://tracker.example/a.png")}')
    blocked('.a{background:url("ht\ttps://tracker.example/a.png")}')
  })

  it('does not pass over a url() behind one it cannot read to the end', () => {
    // A quote ends an unquoted url() for the browser, so the second url() is real.
    blocked('.a{background:url(a.png"), url(https://tracker.example/b.png)}')
  })
})

describe('sanitizeLoginCss', () => {
  it('strips @import rules', () => {
    const out = sanitizeLoginCss('@import url("https://evil.example/x.css"); .a{color:red}')
    expect(out).not.toContain('@import')
    expect(out).toContain('.a{color:red}')
  })

  it('strips @import written with CSS escapes', () => {
    for (const css of [
      '@\\69mport url("https://evil.example/x.css"); .a{color:red}',
      '@im\\70ort url("https://evil.example/x.css"); .a{color:red}',
      '@\\000069 mport "https://evil.example/x.css"; .a{color:red}',
      '@i\\mport "https://evil.example/x.css"; .a{color:red}',
      '@IMPORT "https://evil.example/x.css"; .a{color:red}',
    ]) {
      const out = sanitizeLoginCss(css)
      expect(out).not.toContain('evil.example')
      expect(out.trim()).toBe('.a{color:red}')
    }
  })

  it('strips an @import that sits after another at-rule or reassembles itself', () => {
    expect(sanitizeLoginCss('@media print{.a{color:red}}@import "https://evil.example/x.css";'))
      .not.toContain('evil.example')
    expect(sanitizeLoginCss('@imp@import "https://evil.example/a.css";ort "https://evil.example/b.css";'))
      .not.toMatch(/@import/i)
  })

  it('leaves ordinary CSS, including escapes and other at-rules, unchanged', () => {
    const css = '.md\\:flex{display:flex}@media (min-width:600px){.a{color:red}}@font-face{font-family:x}.b::after{content:"\\201C"}@keyframes k{from{opacity:0}to{opacity:1}}'
    expect(sanitizeLoginCss(css)).toBe(css)
  })

  it('neutralizes expression() and javascript:', () => {
    const out = sanitizeLoginCss('.a{width:expression(alert(1));background:url(javascript:alert(2))}')
    expect(out).not.toContain('expression(')
    expect(out).not.toContain('javascript:')
  })

  it('truncates oversized input', () => {
    const out = sanitizeLoginCss('a'.repeat(MAX_LOGIN_CSS_LENGTH * 2))
    expect(out.length).toBeLessThanOrEqual(MAX_LOGIN_CSS_LENGTH)
  })

  it('handles empty and non-string input', () => {
    expect(sanitizeLoginCss('')).toBe('')
    expect(sanitizeLoginCss(null)).toBe('')
    expect(sanitizeLoginCss({})).toBe('')
  })
})
