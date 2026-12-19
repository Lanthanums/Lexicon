const assert = require('node:assert/strict')

/** Input methods own these events. The application must leave them unhandled. */
async function checkComposition(locator, key = 'Enter') {
  for (const detail of [{ isComposing: true }, { keyCode: 229 }]) {
    const result = await locator.evaluate((target, { key, detail }) => {
      const event = new globalThis.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...detail })
      target.dispatchEvent(event)
      return { prevented: event.defaultPrevented, code: event.keyCode, composing: event.isComposing }
    }, { key, detail })
    assert.deepEqual(result, { prevented: false, code: detail.keyCode ?? 0, composing: detail.isComposing ?? false })
  }
}

module.exports = { checkComposition }
