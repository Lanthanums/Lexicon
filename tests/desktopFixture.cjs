/** Import a small fixture and wait until its new snapshot is visible in the browser mirror. */
async function importBrowserFixture(page, name, fixture) {
  const raw = typeof fixture === 'string' ? fixture : JSON.stringify(fixture)
  const { words } = typeof fixture === 'string' ? JSON.parse(raw) : fixture
  const expected = Object.entries(words).map(([id, word]) => [id, word.text])
  const previousAt = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('lexicon-state-v1'))?.snapshotAt ?? 0)
  await page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(raw) })
  await page.getByRole('alertdialog').getByRole('button', { name: '确认导入', exact: true }).click()
  await page.waitForFunction(({ previousAt, expected }) => {
    const copy = JSON.parse(localStorage.getItem('lexicon-state-v1'))
    return copy?.snapshotAt > previousAt && Object.keys(copy.words).length === expected.length &&
      expected.every(([id, text]) => copy.words[id]?.text === text)
  }, { previousAt, expected })
}

module.exports = { importBrowserFixture }
