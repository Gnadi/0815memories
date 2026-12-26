/**
 * The collection of the markers familyDeletion.js writes when a family's
 * deletion has begun, named after the family. Admin SDK only.
 *
 * Its own module because familyDeletion.js imports most of the modules that
 * check for a marker, which therefore could not import it from there. They
 * each kept a copy of the name, and a rename in one would have let uploads,
 * print orders and slugs go on for a family being deleted.
 */
export const FAMILY_DELETIONS = 'familyDeletions'
