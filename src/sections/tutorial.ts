import { RELATION_LABELS } from '@/lib/groupNames'
import { emptyLibrary } from '@/lib/libraryDefaults'
import type { ManagementCard } from '@/lib/managementView'
import type { GroupKind, LibraryState } from '@/types'

const examples = {
  scout: '侦察；侦察员', stout: '结实的', spout: '喷口；喷出', adapt: '适应',
  adopt: '采用；收养', accept: '接受', receive: '收到',
}
const wordId = (text: keyof typeof examples) => 'guide-' + text
const letters = 'guide-letters', shape = 'guide-shape', near = 'guide-near'
const editTarget = { kind: 'shape', id: letters } as const
export const GUIDE_INITIAL_LEVEL = 2

export const LESSONS = [
  {
    id: 'word', title: '单词分组', goal: '将 scout 加入形近组',
    instruction: '拖动 scout 至 stout 词卡左侧的「形近组」区域。', hint: '也可点击 scout，再选择「形近组」。',
    screen: 'board', from: wordId('scout'), to: letters, dragWord: wordId('scout'), kind: 'shape',
    selection: '选择单词 scout', success: 'scout 已加入形近组。',
  },
  {
    id: 'card', title: '合并词组', goal: '将两个词组合并为自定义组',
    instruction: '按住 adapt 词卡顶部的空白区域，拖动至 accept 词卡右侧的「自定义组」。',
    hint: '也可以点击 adapt 词卡顶部，然后选择「自定义组」。',
    screen: 'board', from: shape, to: near, dragWord: undefined, kind: 'custom',
    wordDragHint: '请从词卡顶部的空白区域开始拖动。',
    selection: '选择词组 adapt 和 adopt', success: '已创建自定义组，包含 4 个单词。',
  },
  {
    id: 'sort', title: '成员排序', goal: '将 stout 移动至 spout 下方',
    instruction: '按住 stout 左侧的排序手柄，拖动至第二行下半部分。', hint: '也可以选中排序手柄，使用方向键 ↓ 调整。',
    screen: 'members', target: editTarget, masteryId: undefined,
  },
  {
    id: 'mastery', title: '熟练度', goal: '调整 stout 的熟练度',
    instruction: '点击 stout 右侧的五个圆点，拖动滑块或使用左右方向键。',
    hint: '在个人词库中，调整熟练度后需要保存修改。',
    screen: 'members', target: editTarget, masteryId: wordId('stout'),
  },
] as const

export type GuideLesson = (typeof LESSONS)[number]
type Board = Extract<GuideLesson, { screen: 'board' }>
export type GuideTask = GuideLesson['id']
export type GuidePractice = GuideLesson & {
  report: (completed: boolean, feedback: string) => void
  preview: boolean
  previewLevel?: number
}
export type MemberPractice = Extract<GuidePractice, { screen: 'members' }>

export function guideBoard(lesson: Board, cards: ManagementCard[]) {
  const from = cards.find(card => card.id === lesson.from)
  const to = cards.find(card => card.id === lesson.to)
  const result = lesson.dragWord
    ? to?.words.some(word => word.id === lesson.dragWord) && to
    : cards.find(card => card.kind === lesson.kind)
  return { from, to, result }
}

export function wrongDrop(lesson: Board, kind: GroupKind) {
  const side = lesson.kind === 'shape' ? '左侧' : '右侧'
  return `已选择「${RELATION_LABELS[kind]}」。请选择${side}的「${RELATION_LABELS[lesson.kind]}」。`
}

export function memberFeedback(
  task: MemberPractice['id'], ids: string[], reordered: boolean, level?: number,
): [boolean, string] | undefined {
  if (task === 'sort' && reordered) {
    const sorted = ids[0] === wordId('spout')
    return [sorted, sorted ? 'stout 已移动至第二位。' : '请将 stout 移动至 spout 下方。']
  }
  if (task === 'mastery' && level !== undefined) {
    return level === GUIDE_INITIAL_LEVEL ? [false, '请选择其他熟练度。'] : [true, `熟练度已调整为 ${level} 级。`]
  }
}

/** Temporary examples for the real management UI. They never enter a personal snapshot. */
export function createGuideLibrary(): LibraryState {
  const state = emptyLibrary()
  state.settings.dictProviders = []
  state.learning.enabled = false
  const texts = Object.keys(examples) as (keyof typeof examples)[]
  for (const [i, text] of texts.entries()) {
    const id = wordId(text)
    const groupId = ['stout', 'spout'].includes(text) ? letters : ['adapt', 'adopt'].includes(text) ? shape : id
    state.words[id] = { id, text, gloss: examples[text], meanings: [], source: 'manual', groupId, addedAt: 100 - i }
    state.groups[groupId] ??= { id: groupId, wordIds: [], manual: true, createdAt: 100 - i }
    state.groups[groupId].wordIds.push(id)
    state.stats[id] = { level: GUIDE_INITIAL_LEVEL, correct: 0, wrong: 0 }
  }
  state.synonymSets[near] = {
    id: near, name: '接受与接收', notes: '', wordIds: [wordId('accept'), wordId('receive')], createdAt: 90,
  }
  return state
}
