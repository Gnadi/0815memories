/**
 * Reading a print file's page count and size — functions/printFileShape.js.
 *
 * The files are made the way the app makes them, with jsPDF, so the check
 * meets the PDFs it will really see.
 */
import { describe, it, expect } from 'vitest'
import { jsPDF as JsPDF } from 'jspdf'
import { pdfShape, printFileShape } from '../../functions/printFileShape.js'

function book(pages, format = [297, 210]) {
  const [width, height] = format
  const pdf = new JsPDF({ orientation: width > height ? 'landscape' : 'portrait', unit: 'mm', format, compress: true })
  for (let i = 1; i < pages; i += 1) pdf.addPage(format, width > height ? 'landscape' : 'portrait')
  return new Uint8Array(pdf.output('arraybuffer'))
}

describe('pdfShape', () => {
  it('reads the page count and size in millimetres', async () => {
    const shape = await pdfShape(book(24))
    expect(shape.pages).toBe(24)
    expect(shape.widthMm).toBeCloseTo(297, 1)
    expect(shape.heightMm).toBeCloseTo(210, 1)

    const poster = await pdfShape(book(1, [297, 420]))
    expect(poster.pages).toBe(1)
    expect(poster.widthMm).toBeCloseTo(297, 1)
    expect(poster.heightMm).toBeCloseTo(420, 1)
  })

  it('refuses pages of different sizes', async () => {
    const pdf = new JsPDF({ orientation: 'landscape', unit: 'mm', format: [297, 210] })
    pdf.addPage([420, 297], 'landscape')
    await expect(pdfShape(new Uint8Array(pdf.output('arraybuffer')))).rejects.toThrow(/differ/)
  })

  it('refuses what is not a PDF', async () => {
    await expect(pdfShape(new TextEncoder().encode('not a pdf at all'))).rejects.toThrow()
    await expect(pdfShape(new Uint8Array(0))).rejects.toThrow()
  })
})

describe('printFileShape', () => {
  it('reads the file from the bucket', async () => {
    const file = { download: async () => [book(4)] }
    expect(await printFileShape(file)).toMatchObject({ pages: 4 })
  })
})
