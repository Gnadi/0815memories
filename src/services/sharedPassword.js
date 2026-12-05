/**
 * The family's shared password, the one viewers sign in with.
 *
 * Only the setSharedPassword function writes it: it stores a bcrypt hash in
 * families/{id}/secrets/auth, which no client can read, and ends every viewer
 * session signed in with the previous password.
 */
import { callFunction } from './callable'

/** Mirrors MIN_SHARED_PASSWORD_LENGTH in functions/index.js. */
export const MIN_SHARED_PASSWORD_LENGTH = 8

export async function setSharedPassword(familyId, password) {
  await callFunction('setSharedPassword', { familyId, password })
}

/** Whether the family has a shared password yet. Admins only; the server checks. */
export async function hasSharedPassword(familyId) {
  const { set } = await callFunction('sharedPasswordStatus', { familyId })
  return !!set
}
