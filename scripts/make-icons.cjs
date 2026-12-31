// Renders the app icons in build/ from assets/brand/. Run `pnpm icons` after changing the logo.
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

const root = join(__dirname, '..')
const dataUrl = (name) =>
  `data:image/svg+xml;base64,${readFileSync(join(root, 'assets/brand', name)).toString('base64')}`

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false })
  await window.loadURL('about:blank')

  // Drawn on a canvas so sizes are exact, whatever the display scaling.
  const render = async (name, size, scale = 1) => {
    const png = await window.webContents.executeJavaScript(`(async () => {
      const image = new Image()
      image.src = ${JSON.stringify(dataUrl(name))}
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = ${size}
      const side = ${size * scale}
      const offset = (${size} - side) / 2
      canvas.getContext('2d').drawImage(image, offset, offset, side, side)
      return canvas.toDataURL('image/png')
    })()`)
    return Buffer.from(png.split(',')[1], 'base64')
  }

  mkdirSync(join(root, 'build'), { recursive: true })
  writeFileSync(join(root, 'build/icon.png'), await render('icon.svg', 1024))
  // macOS icons sit inside a margin, like other Dock icons.
  writeFileSync(join(root, 'build/icon-mac.png'), await render('icon.svg', 1024, 824 / 1024))
  const images = []
  for (const size of [16, 24, 32, 48, 64, 128, 256]) {
    images.push({
      size,
      png: await render(size <= 32 ? 'icon-small.svg' : 'icon.svg', size),
    })
  }
  writeFileSync(join(root, 'build/icon.ico'), ico(images))
  // The app window uses this smaller copy, to keep the bundle light.
  writeFileSync(join(root, 'build/icon-window.png'), images.at(-1).png)
  app.quit()
})

/** Packs PNG images into a Windows .ico file. */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i
    // A width or height of 256 is stored as 0.
    header.writeUInt8(size % 256, entry)
    header.writeUInt8(size % 256, entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map((image) => image.png)])
}
