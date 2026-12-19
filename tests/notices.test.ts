import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { packageDirectories, thirdPartyNotices } from '../scripts/third-party-notices'

test('notice collection visits each installed package directory once across paths and transforms', () => {
  const roots = packageDirectories([
    'C:\\work\\node_modules\\one\\index.js',
    'C:/work/node_modules/one/extra.js?import',
    'C:/work/node_modules/@suite/two/index.js',
    'C:/work/node_modules/@suite/two/styles.css?inline',
    'C:/work/node_modules/@suite/two/node_modules/one/index.js',
    'C:/work/src/entry.ts?from=/node_modules/nope/main.js',
    '\0C:/work/node_modules/virtual/file.js',
  ])
  assert.deepEqual(
    [...roots],
    [
      ['C:/work/node_modules/one', 'one'],
      ['C:/work/node_modules/@suite/two', '@suite/two'],
      ['C:/work/node_modules/@suite/two/node_modules/one', 'one'],
    ],
  )
})

function notices(ids: string[]) {
  const generate = thirdPartyNotices().generateBundle
  assert.ok(typeof generate === 'function')
  const assets: { fileName: string; source: string }[] = []
  Reflect.apply(
    generate,
    {
      getModuleIds: () => ids.values(),
      emitFile: (asset: (typeof assets)[number]) => assets.push(asset),
      error(message: string) {
        throw new Error(message)
      },
    },
    [],
  )
  assert.equal(assets.length, 1)
  assert.equal(assets[0].fileName, 'THIRD_PARTY_NOTICES.txt')
  return assets[0].source
}

test('notices retain nested versions, prefer packaged texts, and reject unknown missing licenses', (t) => {
  const sandbox = mkdtempSync(path.join(tmpdir(), 'lexicon-notices-'))
  t.after(() => rmSync(sandbox, { recursive: true, force: true }))

  function install(name: string, version: string, files: Record<string, string>, parent = sandbox) {
    const root = path.join(parent, 'node_modules', name)
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name, version, license: 'MIT' }))
    for (const [file, text] of Object.entries(files)) writeFileSync(path.join(root, file), text)
    return path.join(root, 'index.js')
  }

  const main = install('one', '1', { LICENCE: 'first text', 'NOTICE.md': 'first notice' })
  const other = install('one', '2', { 'COPYING-alt': 'second text' }, path.dirname(main))
  const bundled = install('@radix-ui/test', '3', { 'LICENSE.txt': 'packaged text' })
  const fallback = install('reicon-react', '4', {})
  const text = notices([main, main + '?transform', other, bundled, fallback])
  assert.equal(text, notices([fallback, other, bundled, main]))
  assert.equal(text.split('one@1').length, 2)
  for (const expected of ['one@2', 'first text', 'first notice', 'second text', 'packaged text']) {
    assert.ok(text.includes(expected), expected)
  }
  const license = readFileSync(new URL('../docs/licenses/reicon-react-LICENSE.txt', import.meta.url), 'utf8')
  assert.ok(text.includes(license.trim()))
  const variant = install('one', '1', { LICENSE: 'variant text' }, path.dirname(other))
  const duplicate = install(
    'one',
    '1',
    { LICENCE: 'first text', 'NOTICE.md': 'first notice' },
    path.dirname(variant),
  )
  const merged = notices([main, variant, duplicate])
  assert.equal(merged.split('one@1').length, 2)
  for (const expected of ['variant text', 'first text', 'first notice']) {
    assert.equal(merged.split(expected).length, 2, expected)
  }
  assert.equal(merged, notices([variant, duplicate, main]))
  const unlicensed = install('unknown', '5', {})
  assert.throws(() => notices([main, unlicensed, unlicensed + '?raw']), /Missing license texts: unknown$/)
})
