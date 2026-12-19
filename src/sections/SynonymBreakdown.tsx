import type { SynonymEvaluation, SynonymVerdict } from '@/lib/quizRules'

const VERDICTS = {
  correct: { label: '写对', color: 'text-primary' },
  wrong: { label: '错写', color: 'text-destructive' },
  missing: { label: '漏写', color: 'text-foreground' },
} satisfies Record<SynonymVerdict, { label: string; color: string }>

export default function SynonymBreakdown({ evaluation, review = false }: {
  evaluation: SynonymEvaluation
  review?: boolean
}) {
  const { entries, duplicates, extraWrong } = evaluation
  return (
    <>
      <ul className={review ? 'space-y-1' : 'grid gap-x-6 gap-y-2 sm:grid-cols-2'}>
        {entries.map(entry => {
          const { label, color } = VERDICTS[entry.verdict]
          return (
            <li key={entry.wordId} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
              <span className={`inline-block min-w-8 ${color}`}>{label}</span>
              <span className="font-word text-sm">{entry.expected}</span>
              {entry.verdict === 'wrong' && entry.given ? (
                <span className="text-muted-foreground">
                  {!review && '你的拼写：'}<span className="line-through">{entry.given}</span>
                </span>
              ) : null}
            </li>
          )
        })}
      </ul>
      {duplicates.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {review ? '重复只计一次：' : '重复填写只计一次：'}{duplicates.join('、')}
        </p>
      ) : null}
      {extraWrong.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {review ? '未能对应：' : '未能对应到成员：'}{extraWrong.join('、')}
        </p>
      ) : null}
    </>
  )
}
