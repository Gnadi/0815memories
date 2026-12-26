// @vitest-environment node
/* Video and voice memo titles sat in clear next to encrypted text — and a voice
   memo uploaded from a file is titled with the file's name. These cover the
   items' own mark, and the journal fields that were in clear beside them. */
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { webcrypto } from 'node:crypto'

vi.mock('../demo/demoMode', () => ({ isDemoMode: vi.fn(() => false) }))
vi.mock('../config/firebase', () => ({ db: {}, auth: null }))

import { isDemoMode } from '../demo/demoMode'
import { decryptText, generateEncryptionKey } from '../utils/encryption'
import {
  decryptMediaTitles,
  encryptMediaTitles,
  hasMediaTitlesInClear,
} from '../services/mediaTitles'
import { decryptJournal, encryptJournal } from '../services/journals'
import { decryptBoxContent } from '../services/blackbox'
import { decryptMemory, encryptMemoryData } from '../services/memories'
import { decryptMomentText, encryptMomentText } from '../services/moments'

let key

beforeAll(async () => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
  }
  ;({ key } = await generateEncryptionKey())
})

describe('media titles', () => {
  it('are encrypted and marked, item by item', async () => {
    const [video, photoUrl] = await encryptMediaTitles(key, [{ url: 'v.enc', title: 'Bath time' }, 'p.enc'])
    expect(video).toMatchObject({ url: 'v.enc', titleEncrypted: true })
    expect(video.title).not.toBe('Bath time')
    expect(await decryptText(key, video.title)).toBe('Bath time')
    expect(photoUrl).toBe('p.enc')
  })

  it('are not encrypted twice when a stored list is written back', async () => {
    const once = await encryptMediaTitles(key, [{ url: 'v.enc', title: 'Bath time' }])
    expect(await encryptMediaTitles(key, once)).toEqual(once)
  })

  it('come back readable and unmarked, so an edited one is encrypted again', async () => {
    const stored = await encryptMediaTitles(key, [{ url: 'v.enc', title: 'Bath time' }])
    const [shown] = await decryptMediaTitles(key, stored)
    expect(shown).toEqual({ url: 'v.enc', title: 'Bath time' })
    const [again] = await encryptMediaTitles(key, [{ ...shown, title: 'Bath' }])
    expect(await decryptText(key, again.title)).toBe('Bath')
  })

  it('from before stay as they were until written again', async () => {
    const legacy = [{ url: 'v.enc', title: 'Bath time' }]
    expect(await decryptMediaTitles(key, legacy)).toEqual(legacy)
    expect(hasMediaTitlesInClear(legacy)).toBe(true)
    expect(hasMediaTitlesInClear(await encryptMediaTitles(key, legacy), undefined)).toBe(false)
  })

  it('are left alone, unmarked, in the demo, which has no key', async () => {
    isDemoMode.mockReturnValueOnce(true)
    expect(await encryptMediaTitles(null, [{ url: 'blob:x', title: 'Demo' }])).toEqual([{ url: 'blob:x', title: 'Demo' }])
  })

  it('are encrypted by every write path that stores them', async () => {
    const videos = [{ url: 'v.enc', title: 'Bath time' }]
    const voiceMemos = [{ url: 'a.enc', title: 'Emma first words' }]
    const memory = await encryptMemoryData(key, { title: 'Beach', videos, voiceMemos })
    expect(memory.videos[0].titleEncrypted).toBe(true)
    expect(memory.voiceMemos[0].titleEncrypted).toBe(true)
    expect((await decryptMemory(key, memory)).voiceMemos[0].title).toBe('Emma first words')

    // A moment's media list written on its own still has its titles encrypted.
    const moment = await encryptMomentText(key, { videos })
    expect(moment.videos[0].titleEncrypted).toBe(true)
    expect((await decryptMomentText(key, moment)).videos[0].title).toBe('Bath time')
  })
})

describe('a journal entry', () => {
  const form = { title: 'First tooth', emotion: 'proud', volume: 'Volume 1', content: 'It wobbled for a week' }

  it('is written with title, mood and volume encrypted, and marked', async () => {
    const stored = await encryptJournal(key, { ...form, voiceMemos: [{ url: 'a.enc', title: 'Giggles' }] })
    expect(stored.textEncrypted).toBe(true)
    for (const field of ['title', 'emotion', 'volume']) {
      expect(stored[field]).not.toBe(form[field])
      expect(await decryptText(key, stored[field])).toBe(form[field])
    }
    expect(await decryptJournal(key, stored)).toMatchObject({ ...form, voiceMemos: [{ url: 'a.enc', title: 'Giggles' }] })
  })

  it('from before the mark is read with those fields as they are', async () => {
    const { content } = await encryptJournal(key, { content: form.content })
    const legacy = { title: 'First tooth', emotion: 'proud', content }
    expect(await decryptJournal(key, legacy)).toMatchObject({ title: 'First tooth', emotion: 'proud', content: form.content })
  })
})

describe('a capsule', () => {
  it('has the titles of its videos and voice note decrypted when it opens', async () => {
    const [video] = await encryptMediaTitles(key, [{ url: 'v.enc', title: 'For you' }])
    const [voiceNote] = await encryptMediaTitles(key, [{ url: 'a.enc', title: 'Happy 18th' }])
    const content = await decryptBoxContent(key, { videos: [video], voiceNote })
    expect(content.videos[0].title).toBe('For you')
    expect(content.voiceNote.title).toBe('Happy 18th')
  })
})
