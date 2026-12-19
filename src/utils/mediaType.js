// What a media file is, from its URL and its first bytes. Shared by the media
// hook, which shows files, and the export, which names them; the export must
// not pull in the hook and its React and auth imports to get at these.

/**
 * Is this URL known to hold ciphertext?
 *
 * Every media blob this app uploads goes to Cloudinary as a *raw* resource, and
 * utils/encryptedUpload.js has no path that puts a plaintext file under
 * `/raw/upload/`. Everything else on Cloudinary — `/image/upload/`, the login
 * header art, uploads from before encryption existed — is plaintext. sw.js
 * already splits its caching rules on exactly this line.
 *
 * Telling the two apart matters because letting ciphertext reach an <img> is
 * worse than a broken picture. The element issues a no-cors request for the
 * same URL the decrypt path fetches with CORS, and iOS Safari serves that
 * cached no-cors response back to the later fetch, which then fails the CORS
 * check. One stray <img> takes the photo out for the rest of the session —
 * which is what "photos stopped decrypting after the first login" was.
 *
 * So a URL on this list is never handed to an element as-is. When there is no
 * key, the answer is "not yet", never the raw bytes.
 */
export function isCiphertextUrl(url) {
  return (
    typeof url === 'string' &&
    /^https:\/\/res\.cloudinary\.com\//i.test(url) &&
    url.includes('/raw/upload/')
  )
}

// Callers pass a category hint like 'image/*', which is not a real MIME type
// and leaves the browser to content-sniff the blob. Reading the magic bytes of
// the plaintext is cheap and gives the blob an honest type.
export function sniffMimeType(header) {
  const b = header
  if (b.length < 4) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm'
  // RIFF....WEBP
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b.length >= 12) {
    if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  }
  // ....ftyp<brand>
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11])
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
    if (brand.startsWith('hei') || brand.startsWith('mif')) return 'image/heic'
    return 'video/mp4'
  }
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'audio/ogg'
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'audio/mpeg'
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'audio/mpeg'
  return null
}

const EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/heic': '.heic',
  'video/webm': '.webm',
  'video/mp4': '.mp4',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
}

/**
 * The file extension for a file starting with these bytes, or '' when they
 * say nothing known. A little finer than sniffMimeType where a player cares:
 * a voice memo recorded on an iPhone is an M4A, a video from one a MOV.
 */
export function sniffExtension(header) {
  const b = header
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11])
    if (brand === 'M4A ') return '.m4a'
    if (brand === 'qt  ') return '.mov'
  }
  // RIFF....WAVE
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) return '.wav'
  return EXTENSIONS[sniffMimeType(b)] ?? ''
}
