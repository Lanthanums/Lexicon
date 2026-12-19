import { meaningOf, type AnswerRec } from '@/lib/quizRound'
import { SPELL_HINT_LIMIT } from '@/lib/quizRules'
import { useLibrary } from '@/store/libraryContext'
import { Button } from '@/components/ui/button'
import { GlossCompact } from './QuizGloss'
import SynonymBreakdown from './SynonymBreakdown'

interface Props {
  answers: AnswerRec[]
  retryCount: number
  notice: string
  onRetry: () => void
  onContinue: () => void
  onExit: () => void
}

export default function QuizSummary({ answers, retryCount, notice, onRetry, onContinue, onExit }: Props) {
  const { state } = useLibrary()
  const answered = answers.filter((answer) => !answer.skipped)
  const skipped = answers.length - answered.length
  const correct = answered.filter((answer) => answer.correct).length
  const pct = answered.length ? Math.round((correct / answered.length) * 100) : 0
  return (
    <div className="space-y-6">
      <div className="py-6 text-center">
        <p className="text-sm text-muted-foreground">本轮成绩</p>
        <p className="font-word mt-2 text-5xl tracking-tight">
          {correct}
          <span className="text-2xl text-muted-foreground">/{answered.length}</span>
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          正确率 {pct}%{answered.some(answer => answer.hintUsed) ? ' · 含提示后完成' : pct === 100 ? ' · 完美' : pct >= 80 ? ' · 很不错' : pct >= 60 ? ' · 继续加油' : ' · 错题值得重练'}
        </p>
        {skipped > 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            另有 {skipped} 题因词库内容变动跳过，不计分。
          </p>
        ) : null}
        <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
          <Button
            className="pressable"
            onClick={onRetry}
            disabled={retryCount === 0}
          >
            错题重练（{retryCount}）
          </Button>
          <Button className="pressable" onClick={onContinue}>
            再来一轮
          </Button>
          <Button variant="outline" className="pressable" onClick={onExit}>
            返回
          </Button>
        </div>
        {notice ? (
          <p
            role="alert"
            className="mx-auto mt-4 max-w-xl text-left text-sm leading-5 text-muted-foreground"
          >
            {notice}
          </p>
        ) : null}
        <p className="mt-3 text-xs text-muted-foreground">
          再来一轮沿用当前模式、题量与范围；错题保留在「错题重练」中。
        </p>
      </div>

      <div>
        <p className="mb-3 text-sm font-medium text-muted-foreground">逐题回顾</p>
        <div className="columns-1 gap-4 sm:columns-2 xl:columns-3">
          {answers.map((answer, i) => {
            const word = answer.q.mode === 'synonym' ? undefined : state.words[answer.q.wordId]
            const title =
              answer.q.mode === 'synonym'
                ? answer.q.prompt || '近义组'
                : word?.text ?? answer.q.answer
            const status = answer.skipped
              ? '已跳过'
              : answer.correct
                ? answer.q.mode === 'synonym'
                  ? '通过'
                  : '答对'
                : answer.q.mode === 'synonym'
                  ? '未通过'
                  : '答错'
            return (
              <div
                key={`${answer.q.key}-${i}`}
                className="mb-8 break-inside-avoid"
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`inline-block size-2 shrink-0 rounded-full ${
                      answer.skipped
                        ? 'bg-muted-foreground'
                        : answer.correct
                          ? 'bg-primary'
                          : 'bg-destructive'
                    }`}
                  />
                  <span className="font-word min-w-0 flex-1 truncate text-lg">{title}</span>
                  <span
                    className={`shrink-0 text-xs ${
                      answer.skipped
                        ? 'text-foreground'
                        : answer.correct
                          ? 'text-primary'
                          : 'text-destructive'
                    }`}
                  >
                    {status}
                  </span>
                </div>

                {answer.q.mode === 'synonym' ? (
                  <SynonymReview answer={answer} />
                ) : (
                  <>
                    {word ? (
                      <GlossCompact gloss={meaningOf(word)} meanings={word.meanings} className="quiz-review-gloss" />
                    ) : (
                      <p className="mt-2 text-sm text-muted-foreground">（该词已从词库删除）</p>
                    )}
                    {answer.skipped ? (
                      <p className="mt-2 pt-2 text-xs text-muted-foreground">
                        题目内容在作答前已变动，本题不计分。
                      </p>
                    ) : !answer.correct ? (
                      <div className="mt-2 space-y-1 pt-2 text-xs">
                        <p className="break-words text-muted-foreground">
                          你的答案：
                          <span className="text-destructive line-through decoration-destructive/60">
                            {answer.given || '（未作答）'}
                          </span>
                        </p>
                        <p className="break-words text-muted-foreground">
                          正确答案：
                          <span className="font-word text-sm text-foreground">{answer.q.answer}</span>
                        </p>
                        {answer.hintUsed ? (
                          <p className="text-muted-foreground">本题使用过 {answer.hintUsed}/{SPELL_HINT_LIMIT} 级提示，提示后作答不提升掌握度</p>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function SynonymReview({ answer }: { answer: AnswerRec }) {
  const evaluation = answer.synonym
  if (answer.skipped || !evaluation) {
    return (
      <p className="mt-2 pt-2 text-xs text-muted-foreground">
        {answer.skipped
          ? '题目内容在作答前已变动，本题不计分。'
          : '本题没有可显示的近义组作答详情。'}
      </p>
    )
  }
  return (
    <div className="mt-2 space-y-2 pt-2 text-xs">
      <p
        className={
          evaluation.passed
            ? 'text-primary'
            : 'text-destructive'
        }
      >
        {evaluation.passed ? '通过' : '未通过'} · 写对 {evaluation.correct}/{evaluation.total}，需 ≥{' '}
        {evaluation.required}
      </p>
      <SynonymBreakdown evaluation={evaluation} review />
    </div>
  )
}
