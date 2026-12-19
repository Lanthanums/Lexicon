/** Original line art for the introduction and completion pages. */
export default function GuideBook() {
  return <svg className="guide-book" viewBox="0 0 320 212" aria-hidden="true" fill="none">
    <g stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M28 114q72-10 132 24 56-35 132-24l11 70q-80-8-130 8-12 10-26 0-52-16-130-8Z" fill="var(--guide-paper)"/>
      <path d="M25 179q75-8 125 10h20q50-18 125-10l-12-69-120 20-123-20Z" fill="var(--guide-paper)"/>
      <path d="M160 186Q111 161 32 173l11-69q78-5 117 28 39-33 117-28l11 69q-79-12-128 13Z" fill="var(--guide-paper)"/>
      <path d="M39 167q74-10 121 19 47-29 121-19M44 161q70-8 116 25 46-33 116-25" opacity=".5"/>
      <path d="M160 186Q116 146 44 155l12-68q66-6 104 42 38-48 104-42l12 68q-72-9-116 31Z" fill="var(--guide-paper)"/>
      <path d="M160 129v57M238 96l8 82-10-8-8 11-6-78" fill="hsl(var(--primary))"/>
      <g opacity=".45" strokeWidth="1.2">
        {[0,1,2,3,4].map(i=><path key={i} transform={'translate(' + (-i) + ' ' + i*8 + ')'} d="M70 102q47-1 76 29"/>)}
        <path d="M178 129q14-14 34-20M178 137q14-14 34-20M178 145q14-14 34-20M178 153q14-14 34-20"/>
      </g>
      <g className="guide-sprig">
        <path d="M156 149C175 94 161 69 202 34M170 94Q158 68 137 51M182 63q18-6 33-24"/>
        <g fill="hsl(var(--primary))">
          <path d="M188 51Q183 19 220 10q-4 29-32 41ZM161 79q-38 0-46-40 33 5 46 40Z"/>
          <path d="M191 59q20-29 51-15-21 22-51 15ZM168 105q14-36 52-31-11 28-52 31Z"/>
          <path d="M163 119q-25-10-27-32 26 6 27 32Z" fill="var(--guide-paper)"/>
        </g>
        <path d="m188 51 18-24m-45 52-31-28m61 8 35-11m-58 57 33-23m-38 37-17-20" strokeWidth="1.2"/>
      </g>
      <g strokeWidth="1.2"><path d="M80 50v16m-8-8h16M248 68v8m-4-4h8M155 18v8m-4-4h8"/></g>
    </g>
  </svg>
}
