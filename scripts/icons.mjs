import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const asset = name => new URL('../assets/' + name, import.meta.url)
const svg = await readFile(asset('icon.svg'))
const sizes = [16, 24, 32, 48, 64, 128, 256, 512]
const browser = await chromium.launch({ executablePath: process.env.LEXICON_TEST_BROWSER })
const images = new Map()
try {
  const page = await browser.newPage()
  for (const size of sizes) {
    const data = await page.evaluate(async ({source, size}) => {
      const img = new Image()
      img.src = source
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, size, size)
      return canvas.toDataURL().split(',')[1]
    }, {source:'data:image/svg+xml;base64,' + svg.toString('base64'), size})
    images.set(size, Buffer.from(data,'base64'))
  }
} finally {
  await browser.close()
}

// ICO directory entries point at independently rendered 32-bit PNG frames.
// A zero dimension in this format denotes 256 pixels.
function ico(dimensions) {
  const header = Buffer.alloc(6 + dimensions.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(dimensions.length, 4)
  let offset = header.length
  const frames = dimensions.map((size, i) => {
    const png = images.get(size)
    const at = 6 + 16 * i
    header[at] = header[at + 1] = size % 256
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(png.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += png.length
    return png
  })
  return Buffer.concat([header, ...frames])
}
await writeFile(asset('lexicon.ico'), ico(sizes.slice(0,-1)))
await writeFile(asset('icon.png'), images.get(512))
await writeFile(new URL('../public/favicon.ico', import.meta.url), ico([16,24,32,48,64]))
