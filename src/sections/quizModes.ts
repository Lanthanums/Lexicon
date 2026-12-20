import type { AnswerRec, Question, QuizMode } from '@/lib/quizRound'

// Mixed and progressive select questions. Only concrete prompts have answer instructions.
type ModeText = Record<QuizMode, { label: string; description: string }> &
  Record<Question['mode'], { instruction: string }>

export const QUIZ_MODES = {
  zh2en: { label: '看中文 · 选英文', description: '再认练习', instruction: '选出对应的英文单词' },
  en2zh: { label: '看英文 · 选中文', description: '再认练习', instruction: '选出正确的中文释义' },
  spell: { label: '听义拼写', description: '主动回忆', instruction: '拼出这个单词' },
  mixed: { label: '混合模式', description: '三种现有题型轮换' },
  progressive: { label: '渐进掌握', description: '先认出 · 再写出' },
  synonym: { label: '近义组回忆', description: '每组一题 · 按词计分', instruction: '写出这个近义组里的英文单词，顺序不限' },
} as const satisfies ModeText

/** A paused question may resume after undo. Keep drafts until this question unmounts. */
export interface ResponseProps<Q extends Question> {
  q: Q
  paused: boolean
  pending: AnswerRec | null
  score: (record: AnswerRec) => void
  nextNow: () => void
  nextLabel: string
}
