export default function GuideTerms({ children }: { children: string }) {
  return children.split(/([a-z]+)/).map((part, i) =>
    i % 2 ? (
      <span key={i} lang="en" className="font-word">
        {part}
      </span>
    ) : (
      part
    ),
  )
}
