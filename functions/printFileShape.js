/**
 * What a print file really is: its page count and page size, read from the
 * PDF itself.
 *
 * Peecho prices a book by the page count its listing names, and the listing
 * is made from what the browser says. Read from the file instead, a caller
 * who sends a 400-page book as two pages is refused before Peecho is asked,
 * whatever Peecho's prepress would make of it later.
 *
 * pdf-lib parses the object tree without decoding the page images, so a book
 * of tens of megabytes loads in a moment; createPrintCheckout gets the memory
 * for the largest file storage.rules let through.
 */
import { PDFDocument } from 'pdf-lib'

const MM_PER_POINT = 25.4 / 72

/**
 * @param {Uint8Array} bytes  the whole PDF
 * @returns {Promise<{ pages: number, widthMm: number, heightMm: number }>}
 * @throws when the bytes are not a PDF pdf-lib can read, it has no pages, or
 *   its pages differ in size
 */
export async function pdfShape(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true })
  const pages = doc.getPageCount()
  if (pages < 1) throw new Error('The PDF has no pages')
  // printBook and posterExport make every page the same size. A file whose
  // pages differ was not made by them, and has no one size to order it in.
  const sizes = doc.getPages().map((page) => page.getSize())
  const [{ width, height }] = sizes
  if (sizes.some((size) => Math.abs(size.width - width) > 1 || Math.abs(size.height - height) > 1)) {
    throw new Error('The pages of the PDF differ in size')
  }
  return { pages, widthMm: width * MM_PER_POINT, heightMm: height * MM_PER_POINT }
}

/**
 * The shape of a print file in the bucket.
 *
 * @param {{ download: () => Promise<[Uint8Array]> }} file
 */
export async function printFileShape(file) {
  const [bytes] = await file.download()
  return pdfShape(bytes)
}
