import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeGroups } from '../src/lib/grouping'
import { editLibrary } from '../src/lib/libraryEdits'
import { deriveManagementView } from '../src/lib/managementView'
import { createGuideLibrary, guideBoard, LESSONS, memberFeedback, wrongDrop } from '../src/sections/tutorial'

test('every guide scenario works against a new temporary library through production edits', () => {
  assert.equal(new Set(LESSONS.map(lesson => lesson.id)).size, LESSONS.length)
  for (const lesson of LESSONS) {
    const initial = createGuideLibrary()
    if (lesson.screen === 'board') {
      const { from, to, result } = guideBoard(lesson, deriveManagementView(initial).cards)
      assert.ok(from && to && !result)
      assert.match(wrongDrop(lesson, 'synonym'), /已选择「近义组」/)
      const { after } = editLibrary(initial, draft =>
        mergeGroups(draft, { ref: from, wordId: lesson.dragWord }, to, lesson.kind))
      const completed = guideBoard(lesson, deriveManagementView(after).cards).result
      assert.ok(completed)
      assert.equal(completed.kind, lesson.kind)
      assert.equal(completed.words.length, lesson.id === 'word' ? 3 : 4)
      assert.deepEqual(initial, createGuideLibrary())
    } else {
      const ids = initial.groups[lesson.target.id].wordIds
      assert.equal(memberFeedback(lesson.id, ids, false), undefined)
      if (lesson.id === 'sort') {
        assert.equal(memberFeedback(lesson.id, ids, true)?.[0], false)
        assert.equal(memberFeedback(lesson.id, [...ids].reverse(), true)?.[0], true)
      } else {
        assert.ok(ids.includes(lesson.masteryId))
        const level = initial.stats[lesson.masteryId].level
        assert.equal(memberFeedback(lesson.id, ids, false, level)?.[0], false)
        assert.equal(memberFeedback(lesson.id, ids, false, level + 1)?.[0], true)
      }
    }
  }
})
