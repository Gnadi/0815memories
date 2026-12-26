/**
 * What a signed upload's public id looks like: the one place that says so.
 *
 * mediaSigning.js names every upload with signedPublicId, and the clean-up
 * knows a file as the family's by SIGNED_ID (mediaRefs.js, mediaInventory.js).
 * The browser finds the ids in what it writes with patterns of its own in
 * src/services/mediaRefs.js, which cannot import this file; mediaIds.test.js
 * runs ids made here through those. Each module used to keep its own copy, and
 * a change to one would have left new uploads in no document's refs, pending
 * until the clean-up deleted them.
 *
 * A leaf module: it imports nothing, so any functions module can use it
 * without an import cycle.
 */

// What the browser may ask for. Family content is ciphertext, which Cloudinary
// cannot decode, so it goes up as `raw`. The exception is a picture shown
// without the family key — the login page's header above all (UploadWidget's
// `unencrypted`): a plain image, kept under its own prefix so it can never be
// mistaken for family content.
export const UPLOAD_KINDS = {
  encrypted: { resourceType: 'raw', prefix: 'kaydo' },
  public: { resourceType: 'image', prefix: 'kaydo/public' },
}

export const FAMILY_ID = /^[A-Za-z0-9_-]{1,100}$/

/** The ledger id of a signed upload: 16 random bytes in hex. */
export const ASSET_ID = /^[0-9a-f]{32}$/

/** `kaydo/<familyId>/<asset id>`, or under `kaydo/public/`. */
export const signedPublicId = (prefix, familyId, assetId) => `${prefix}/${familyId}/${assetId}`

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const prefixes = [...new Set(Object.values(UPLOAD_KINDS).map((kind) => kind.prefix))]
  .sort((a, b) => b.length - a.length)
  .map(escape)

/** A whole public id that signedPublicId made; the first group is its asset id. */
export const SIGNED_ID = new RegExp(
  `^(?:${prefixes.join('|')})\\/${FAMILY_ID.source.slice(1, -1)}\\/(${ASSET_ID.source.slice(1, -1)})$`,
)
