import { Button } from '@/components/ui/button'

export default function PageControls({
  page,
  pages,
  onChange,
}: {
  page: number
  pages: number
  onChange: (page: number) => void
}) {
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-center gap-3 py-2" aria-label="分页">
      <Button variant="outline" size="sm" disabled={page === 0} onClick={() => onChange(page - 1)}>
        上一页
      </Button>
      <span className="text-sm tabular-nums text-muted-foreground">
        {page + 1} / {pages}
      </span>
      <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => onChange(page + 1)}>
        下一页
      </Button>
    </div>
  )
}
