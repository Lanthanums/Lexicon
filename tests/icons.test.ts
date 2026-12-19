import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as icons from '../src/components/ui/icons'

test('each shared icon has distinct artwork in the same accessible frame', () => {
  const names = new Map<string, string>()
  for (const [name, icon] of Object.entries(icons)) {
    const svg = renderToStaticMarkup(createElement(icon))
    assert.match(svg, /^<svg /, name)
    assert.match(svg, / width="24"/, name)
    assert.match(svg, / height="24"/, name)
    assert.match(svg, / viewBox="-4 -4 32 32"/, name)
    assert.match(svg, / aria-hidden="true"/, name)
    assert.ok(!names.has(svg), `${name} duplicates ${names.get(svg)}`)
    names.set(svg, name)
  }
})
