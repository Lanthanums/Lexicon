import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

/** Keep nested installations separate, even when their package names coincide. */
export function packageDirectories(moduleIds: Iterable<string>) {
  const directories = new Map<string, string>()
  const marker = '/node_modules/'
  for (const raw of moduleIds) {
    if (raw.includes('\0')) continue
    const id = raw.replaceAll('\\', '/').split('?')[0]
    const index = id.lastIndexOf(marker)
    if (index < 0) continue
    const prefix = id.slice(0, index + marker.length)
    const suffix = id.slice(prefix.length).split('/', 2)
    const name = suffix[0].startsWith('@') ? suffix.join('/') : suffix[0]
    directories.set(prefix + name, name)
  }
  return directories
}

function checkedInLicense(name: string) {
  return readFileSync(path.resolve('docs/licenses', name + '-LICENSE.txt'), 'utf8').trim()
}

function licenseTexts(root: string, name: string) {
  const files = readdirSync(root, { withFileTypes: true }).filter(
    (file) => file.isFile() && /^(licen[cs]e|copying|notice)(\.|$|-)/i.test(file.name),
  )
  if (files.length) return files.map((file) => readFileSync(path.join(root, file.name), 'utf8').trim())

  if (name.startsWith('@radix-ui/')) return [checkedInLicense('radix-ui')]
  if (['reicon-react', 'victory-vendor', 'react-remove-scroll-bar'].includes(name)) {
    return [checkedInLicense(name)]
  }
  return []
}

/** Ship the license texts for the packages seen by the browser build. */
export function thirdPartyNotices(): Plugin {
  return {
    name: 'third-party-notices',
    generateBundle() {
      const packages = new Map([
        ['shadcn/ui (component templates)', new Set([checkedInLicense('shadcn-ui')])],
      ])
      const missing = new Set<string>()
      for (const [root, name] of packageDirectories(this.getModuleIds())) {
        try {
          const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
          const texts = licenseTexts(root, name)
          if (!texts.length) {
            missing.add(name)
            continue
          }
          const license = typeof pkg.license === 'string' ? pkg.license : 'See license text'
          // Identically versioned installations can carry different bundled notices.
          const key = `${pkg.name}@${pkg.version}`
          const variants = packages.get(key) ?? new Set<string>()
          variants.add(`License: ${license}\n\n${texts.join('\n\n')}`)
          packages.set(key, variants)
        } catch (error) {
          const detail =
            error instanceof Error
              ? error.message.replaceAll(root, name).replaceAll(path.normalize(root), name)
              : 'read failed'
          this.error(`Cannot collect license for ${name}: ${detail}`)
        }
      }
      if (missing.size) this.error(`Missing license texts: ${[...missing].join(', ')}`)

      const line = '='.repeat(72)
      const content = [...packages.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, variants]) => `${line}\n${name}\n${line}\n${[...variants].sort().join('\n\n')}\n`)
        .join('\n')
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD_PARTY_NOTICES.txt',
        source:
          'Third-party software bundled with Lexicon.\nCopyrights and license terms remain with their respective authors.\n\n' +
          content,
      })
    },
  }
}
