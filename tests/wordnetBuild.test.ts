import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sensesFor, WORDNET } from '../src/lib/wordnet'

test('the offline generator accepts only pinned inputs and emits runtime-readable lemmas', t => {
  const base = fileURLToPath(new URL('..', import.meta.url))
  const scratch = path.join(base, 'verification')
  mkdirSync(scratch, { recursive: true })
  const project = mkdtempSync(path.join(scratch, 'wordnet-'))
  t.after(() => rmSync(project, { recursive: true, force: true }))
  const script = 'scripts/build-wordnet.cjs'
  for (const file of [script, 'src/lib/wordnet.ts']) {
    mkdirSync(path.join(project, path.dirname(file)), { recursive: true })
    copyFileSync(path.join(base, file), path.join(project, file))
  }
  const inputs = {
    'LICENSE.md': 'license',
    'WNDB_License.txt': 'license',
    'src/yaml/noun.all.yaml': JSON.stringify({
      one: { members: ['Test__Term', 'Constructor'], partOfSpeech: 'n', definition: ['example'] },
    }),
  }
  const files: Record<string, string> = {}
  for (const [name, data] of Object.entries(inputs)) {
    const file = path.join(project, 'source', name)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, data)
    files[name] = createHash('sha256').update(data).digest('hex')
  }
  writeFileSync(path.join(project, 'source/src/yaml/noun.unpinned.yaml'), 'untrusted')
  writeFileSync(path.join(project, 'scripts/wordnet-source.json'), JSON.stringify({ commit: 'test', files }))
  // The disposable project has no test runner or relative test tsconfig.
  const build = () => spawnSync(process.execPath, [script, 'source'], {
    cwd: project, encoding: 'utf8', env: { ...process.env, TSX_TSCONFIG_PATH: undefined },
  })
  const generated = build()
  assert.equal(generated.status, 0, generated.stderr)
  const fromOutput = (name: string) => JSON.parse(readFileSync(path.join(project, 'public/wordnet', name), 'utf8'))
  const manifest = fromOutput('manifest.json')
  assert.equal(manifest.edition, WORDNET.edition)
  assert.equal(manifest.terms, 2)
  assert.equal(manifest.commit, 'test')
  assert.equal(sensesFor('Test term', fromOutput('t.json'))[0].id, 'one')
  assert.equal(sensesFor('constructor', fromOutput('c.json'))[0].id, 'one')
  writeFileSync(path.join(project, 'source/src/yaml/noun.all.yaml'), 'changed')
  const invalid = build()
  assert.notEqual(invalid.status, 0)
  assert.match(invalid.stderr, /differs from pinned source/)
  assert.deepEqual(fromOutput('manifest.json'), manifest)
})
