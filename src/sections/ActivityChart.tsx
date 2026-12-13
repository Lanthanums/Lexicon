import {useEffect,useMemo,useState} from 'react'
import {Bar,BarChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts'
import type {LibraryState} from '@/types'
import {dayKey} from '@/lib/localCalendar'
import {useReducedMotion} from '@/hooks/useReducedMotion'

export default function ActivityChart({state}:{state:LibraryState}){
  const [range,setRange]=useState(14),reduced=useReducedMotion()
  const [now,setNow]=useState(()=>Date.now())
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60_000);return()=>clearInterval(timer)},[])
  const today=dayKey(new Date(now))
  const days=useMemo(()=>Array.from({length:range},(_,index)=>{
    const date=new Date(today+'T12:00:00');date.setDate(date.getDate()-(range-1-index))
    const key=dayKey(date)
    return {key,label:index===range-1?'今天':`${date.getMonth()+1}/${date.getDate()}`,...(state.activity[key]??{added:0,reviewed:0})}
  }),[range,state.activity,today])
  // Fixed spacing counted back from today: every 2nd day over 14 days, every 5th over 30.
  // Letting the chart drop overlapping labels produced uneven gaps (11/8, 11/10, 11/12…).
  const ticks=useMemo(()=>{const step=range<=14?2:5;return days.filter((_,index)=>(range-1-index)%step===0).map(day=>day.label)},[days,range])
  const totalAdded=days.reduce((sum,d)=>sum+d.added,0), totalReviewed=days.reduce((sum,d)=>sum+d.reviewed,0)
  const activeDays=days.filter(d=>d.added||d.reviewed).length
  // A series with nothing in range is left out, so each day's bar sits on its own date.
  const showReviewed=totalReviewed>0, showAdded=totalAdded>0||!showReviewed
  return <section className="activity" data-testid="home-activity">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2>学习足迹</h2>
      <div className="segment" role="group" aria-label="统计时间范围">{[14,30].map(n=>
        <button key={n} aria-pressed={range===n} onClick={()=>setRange(n)}>近 {n} 天</button>)}
      </div>
    </div>
    <dl className="metrics">
      <div><dt><i className="bg-primary"/>录入单词</dt><dd>{totalAdded}</dd></div>
      <div><dt><i className="bg-muted-foreground"/>完成复习</dt><dd>{totalReviewed}</dd></div>
      <div><dt>学习天数</dt><dd>{activeDays}</dd></div>
    </dl>
    <div className="h-44 min-w-0 w-full" role="img" aria-label={`近${range}天录入${totalAdded}词，复习${totalReviewed}次，学习${activeDays}天`}>
      <ResponsiveContainer width="100%" height="100%" debounce={80}><BarChart data={days} margin={{top:8,right:8,left:-12,bottom:8}} barGap={4}>
        <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5"/>
        <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{fontSize:14,fill:'hsl(var(--muted-foreground))'}} ticks={ticks} minTickGap={8} interval="preserveEnd" tickMargin={8}/>
        <YAxis interval={0} tickCount={4} allowDecimals={false} axisLine={false} tickLine={false} width={48} tick={{fontSize:14,fill:'hsl(var(--muted-foreground))'}}/>
        <Tooltip cursor={{fill:'hsl(var(--muted))',opacity:.5}} content={({active,payload,label})=>active&&payload?.length?<div className="rounded-xl border bg-card px-4 py-3 shadow-lg text-xs"><p className="mb-2 font-medium">{label}</p>{payload.map(p=><p key={p.dataKey} className="my-1 flex gap-5"><span style={{color:p.color}}>{p.name}</span><span className="ml-auto tabular-nums">{p.value} {p.dataKey==='added'?'词':'次'}</span></p>)}</div>:null}/>
        {showAdded&&<Bar dataKey="added" name="录入" fill="hsl(var(--primary))" radius={[3,3,0,0]} maxBarSize={16} isAnimationActive={!reduced} animationDuration={500}/>}
        {showReviewed&&<Bar dataKey="reviewed" name="复习" fill="hsl(var(--muted-foreground))" radius={[3,3,0,0]} maxBarSize={16} isAnimationActive={!reduced} animationDuration={500}/>}
      </BarChart></ResponsiveContainer>
    </div>
  </section>
}
