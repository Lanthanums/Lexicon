import {useCallback,useEffect,useMemo,useRef,useState,type KeyboardEvent as ReactKeyboardEvent} from 'react'
import type React from 'react'
import {createPortal,flushSync} from 'react-dom'
import {LayoutGrid,List,Pencil,Plus,Refresh,Search,LibraryBig,Unlink} from '@/components/ui/icons'
import {toast} from 'sonner'
import {notifyManagementChange} from './managementFeedback'
import {useLibrary} from '@/store/libraryContext'
import {guideBoard, wrongDrop, type GuidePractice} from '@/sections/tutorial'
import {RELATION_KINDS,type DragItem,type GroupKind,type GroupRef,type WordSnapshot} from '@/types'
import {managementPage,pageContaining,memberGroups,membershipsOf,deriveManagementView,filterManagementCards,managementWords,createManagementSearch,sortManagementCards,type ManagementView,type ManagementCard,type ManagementFilters,type ManagementSort,type RelationFilter} from '@/lib/managementView'
import {mergeGroups,removeGroupMember,sameGroup} from '@/lib/grouping'
import {needsDefinitionRetry} from '@/platform/dictionary'
import {useDefinitionRetry} from './useDefinitionRetry'
import {RELATION_LABELS,cardHeading,groupTitle} from '@/lib/groupNames'
import {RelationTag} from './RelationTag'
import { useManagementDrag } from './useManagementDrag'
import UnifiedEntry from '@/sections/UnifiedEntry'
import ManagementEditor,{type ManagementEditorTarget} from '@/sections/ManagementEditor'
import MasteryControl from '@/sections/MasteryControl'
import CollapsibleGloss from '@/sections/CollapsibleGloss'
import MasonryCards from '@/sections/MasonryCards'
import DropZoneOverlay from '@/sections/DropZoneOverlay'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {readRelation} from '@/lib/relations'
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog'
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger} from '@/components/ui/dropdown-menu'
import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select'

const allFilters:ManagementFilters={shape:true,synonym:true,custom:true,isolated:true}
const timeOrders = { newest: '晚 → 早', oldest: '早 → 晚' } as const
const key=(ref:GroupRef)=>ref.kind+':'+ref.id
function Highlight({text,query}:{text:string;query:string}){
 const needle = query.trim().toLocaleLowerCase()
 if (!needle) return <>{text}</>
 const lower = text.toLocaleLowerCase(), parts: React.ReactNode[] = []
 let from = 0
 for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
  parts.push(text.slice(from, at), <mark key={at} className="search-match">{text.slice(at, at + needle.length)}</mark>)
  from = at + needle.length
 }
 return parts.length ? <>{parts}{text.slice(from)}</> : <>{text}</>
}
function PageControls({page,pages,onChange}:{page:number;pages:number;onChange:(page:number)=>void}) {
 return <div className="flex items-center justify-center gap-3 py-2" aria-label="分页">
  <Button variant="outline" size="sm" disabled={page === 0} onClick={() => onChange(page - 1)}>上一页</Button>
  <span className="text-sm tabular-nums text-muted-foreground">{page + 1} / {pages}</span>
  <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => onChange(page + 1)}>下一页</Button>
 </div>
}
function excerpt(text:string,query:string){const at=text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());return at>80?'…'+text.slice(at-35,at+110):text.slice(0,145)+(text.length>145?'…':'')}

export default function Management({practice,active=true,locateRequest}:{practice?:GuidePractice;active?:boolean;locateRequest?:{id:string}|null}){
 const {state,getCurrentState,managementTransaction, librarySignal}=useLibrary()
 const guideTask=practice?.id
 const board=practice?.screen==='board'?practice:undefined
 const editHintShown=useRef(false)
 const [choosing,setChoosing]=useState(false)
 const surfaceRef=useRef<HTMLDivElement>(null)
 const toolbarRef=useRef<HTMLDivElement>(null)
 const stickyFrame=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  const frame=stickyFrame.current,controls=toolbarRef.current
  if(!frame||!controls)return
  // Reserve the expanded height to prevent scroll anchoring feedback.
  let settle: number | undefined
  const size=new ResizeObserver(([entry])=>{
   clearTimeout(settle)
   const height=entry.borderBoxSize[0].blockSize
   if(!height||document.documentElement.hasAttribute('data-compact'))return
   const reserve=()=>{frame.style.minHeight=height+'px'}
   // During expansion ResizeObserver reports every intermediate frame.
   // Only reduce the reservation after a real reflow (resize, progress text).
   if(height>=parseFloat(frame.style.minHeight||'0'))reserve()
   else settle=window.setTimeout(reserve,220)
  })
  size.observe(controls,{box:'border-box'})
  return()=>{size.disconnect();clearTimeout(settle)}
 },[])
 const entryInput=useRef<HTMLInputElement>(null)
 const resumeInput=useCallback(()=>{
  requestAnimationFrame(()=>{
   const input=entryInput.current
   if(!input?.getClientRects().length || document.activeElement===input) return
   if(document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [data-slot="select-content"][data-state="open"], [role="menu"][data-state="open"]')) return
   input.focus({preventScroll:true})
  })
 },[])
 const restoreFocus=(event:Event)=>{event.preventDefault();resumeInput()}
 useEffect(()=>{if(active)resumeInput()},[active,resumeInput])

 const [filters,setFilters]=useState<ManagementFilters>(allFilters)
 const [view,setView]=useState<'cards'|'list'>('cards')
 const [pageIndex, setPageIndex] = useState(0)
 const [sort,setSort]=useState<ManagementSort>('newest')
 const [editor,setEditor]=useState<ManagementEditorTarget|null>(null)
 const [focusWord,setFocusWord]=useState<string|undefined>()
 const [searchOpen,setSearchOpen]=useState(false)
 const closeSearch=useCallback(()=>setSearchOpen(false),[])
 const [locate,setLocate]=useState<{id:string;group?:GroupRef}|null>(null)
 useEffect(()=>{
  if(!active||!locate)return
  // Measure after the page change and the masonry layout. Highlight exactly
  // the same occurrence we scroll to, even if a word has several relations.
  const scroll=window.setTimeout(()=>{
   const {id,group}=locate
   const selector=`[data-management-word="${CSS.escape(id)}"]`
   const preferred=group&&surfaceRef.current?.querySelector(`[data-card-kind="${group.kind}"][data-card-id="${CSS.escape(group.id)}"] ${selector}`)
   const row=preferred||surfaceRef.current?.querySelector(selector)
   if(row?.getClientRects().length) {
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches
    row.scrollIntoView({behavior:reduced?'instant':'smooth',block:'center'})
   }
  },80)
  const clear=window.setTimeout(()=>setLocate(null),2280)
  return ()=>{window.clearTimeout(scroll);window.clearTimeout(clear)}
 },[active,locate])
 const [editHint,setEditHint]=useState<string|null>(null)
 useEffect(()=>{
  if(!editHint)return
  const timer=window.setTimeout(()=>setEditHint(null),5000)
  return ()=>window.clearTimeout(timer)
 },[editHint])
 const { words: records, groups, synonymSets, customSets } = state
 const model = useMemo(() => deriveManagementView({
  words: records, groups, synonymSets, customSets,
 }), [records, groups, synonymSets, customSets])
 const cards=useMemo(()=>sortManagementCards(filterManagementCards(model.cards,filters),sort),[model.cards,filters,sort])
 const words=useMemo(()=>view === 'list' ? managementWords(cards,sort) : [],[view,cards,sort])
 const listing = useMemo(() => view === 'cards'
  ? { view, ...managementPage(cards, pageIndex) } as const
  : { view, ...managementPage(words, pageIndex) } as const, [view, cards, words, pageIndex])
 // Forget an invalid page when rows disappear so later additions do not jump backwards.
 if (listing.page !== pageIndex) setPageIndex(listing.page)
 const checked=Object.values(filters).filter(Boolean).length
 const allChecked=checked===4
 function filterBy(kind?:RelationFilter){
  setPageIndex(0)
  if(!kind || (checked===1 && filters[kind]))setFilters(allFilters)
  else if(allChecked)setFilters({shape:false,synonym:false,custom:false,isolated:false,[kind]:true})
  else setFilters({...filters,[kind]:!filters[kind]})
  window.scrollTo({top:0,behavior:'instant'})
 }
 const handledLocate = useRef<typeof locateRequest>(null)
 const locateWord = useCallback((id:string,group?:GroupRef)=>{
  const current = getCurrentState()
  const nextView = group && group.kind !== 'isolated' ? 'cards' : view
  const nextSort = nextView === 'cards' && (sort === 'az' || sort === 'za') ? 'newest' : sort
  const allCards = sortManagementCards(current === state ? model.cards : deriveManagementView(current).cards, nextSort)
  const index = nextView === 'list' ? managementWords(allCards, nextSort).findIndex(word => word.id === id) :
    allCards.findIndex(card => (!group || (card.kind === group.kind && card.id === group.id)) && card.words.some(word => word.id === id))
  setView(nextView);setSort(nextSort)
  setPageIndex(pageContaining(index))
  const card=nextView==='cards'?allCards[index]:undefined
  setFilters(allFilters);closeSearch()
  setLocate({id,group:card?{kind:card.kind,id:card.id}:undefined})
  resumeInput()
 },[getCurrentState, state, model.cards, sort, view, resumeInput, closeSearch])
 useEffect(() => {
  if (!active || !locateRequest || handledLocate.current === locateRequest) return
  const frame = requestAnimationFrame(() => {
   handledLocate.current = locateRequest
   locateWord(locateRequest.id)
  })
  return () => cancelAnimationFrame(frame)
 }, [active, locateRequest, locateWord])
 const notifyUndo=useCallback((title:string,undo:()=>void)=>{
  if(guideTask)return
  notifyManagementChange(librarySignal, title, () => { undo(); resumeInput() })
 },[guideTask,resumeInput,librarySignal])
 const {retryWord, retrying} = useDefinitionRetry(notifyUndo)
 function retryButton(suspect:WordSnapshot[]){
  if(!suspect.length)return null
  const word=suspect[0]
  if(suspect.length===1){
   const busy=retrying.includes(word.id)
   const label=busy?`正在重试 ${word.text} 的释义`:`重试 ${word.text} 的释义`
   return <Button variant="ghost" size="icon-sm" aria-label={label} data-hint={label} disabled={busy} onClick={()=>void retryWord(word)}>
    <Refresh className={busy?'animate-spin':''}/>
   </Button>
  }
  return <DropdownMenu>
   <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="重试组内单词的释义" data-hint="重试组内单词的释义"><Refresh/></Button></DropdownMenuTrigger>
   <DropdownMenuContent align="end" onCloseAutoFocus={restoreFocus}>
    {suspect.map(word=><DropdownMenuItem key={word.id} disabled={retrying.includes(word.id)} onSelect={()=>void retryWord(word)}>
     {retrying.includes(word.id)?'正在重试':'重试'} <span className="font-word text-base">{word.text}</span>
    </DropdownMenuItem>)}
   </DropdownMenuContent>
  </DropdownMenu>
 }
 const { drag, hover, dragProps, dropProps, detachHint } = useManagementDrag({
  surface: surfaceRef,
  active,
  startPractice: practice ? item => {
   setChoosing(false)
   if (board?.id === 'card' && item.wordId) {
    practice.report(false, board.wordDragHint)
    return false
   }
   return true
  } : undefined,
  onDetach(ref, wordId) {
   try {
    const word = getCurrentState().words[wordId]
    const { undo } = managementTransaction(draft => removeGroupMember(draft, ref, wordId))
    setFilters(current => ({ ...current, isolated: true }))
    notifyUndo(`已将「${word.text}」移出本组`, undo)
   } catch (error) {
    toast.error(error instanceof Error ? error.message : '未能移出本组')
   }
   resumeInput()
  },
  onDrop(source, current) {
   resumeInput()
   if (!current) return
   if (practice) {
    practiceDrop(source, current.target, current.kind)
    return
   }
   const {kind,target,plans,snapshot}=current
   const plan=plans[kind]
   if(!plan.allowed){toast.info(plan.preview);return}
   try{
    if(getCurrentState()!==snapshot)throw new Error('词库已变化，请重新拖放')
    const {value:result,undo}=managementTransaction(draft=>mergeGroups(draft,source,target,kind))
    const resultKey=key(result)
    const nextFilters=filters[kind]?filters:{...filters,[kind]:true}
    if(nextFilters!==filters)setFilters(nextFilters)
    if(view==='cards'){
     const nextCards=sortManagementCards(filterManagementCards(deriveManagementView(getCurrentState()).cards,nextFilters),sort)
     const index=nextCards.findIndex(card=>key(card)===resultKey)
     if (index >= 0 && pageContaining(index) !== listing.page) setPageIndex(pageContaining(index))
     if(!editHintShown.current){editHintShown.current=true;setEditHint(resultKey)}
    }
    notifyUndo(
     plan.action==='join'||plan.action==='extend' ? `已加入${RELATION_LABELS[kind]}` :
     plan.action==='merge' ? `已合并为${RELATION_LABELS[kind]}` : `已创建${RELATION_LABELS[kind]}`,
     undo,
    )
   }catch(error){toast.error(error instanceof Error?error.message:'分组未完成')}
  },
 })
 // Both input methods use the production transaction, scoped to the temporary provider.
 function practiceDrop(source:DragItem, target:GroupRef, kind:GroupKind){
  if(!board)return
  if(kind!==board.kind){
   board.report(false,wrongDrop(board,kind))
   return
  }
  managementTransaction(draft=>mergeGroups(draft,source,target,kind))
  setChoosing(false)
  board.report(true,board.success)
 }
 function dropOverlay(target:GroupRef){
  return hover && sameGroup(hover.target, target)
    ? <DropZoneOverlay active={hover.kind} plans={hover.plans} recommended={hover.recommended} toolbar={toolbarRef}/>
    : null
 }
 function wordBody(word:WordSnapshot,card?:ManagementCard){
  const ref:GroupRef=card?{kind:card.kind,id:card.id}:{kind:'isolated',id:word.id}
  const item:DragItem={ref,wordId:word.id}
  const relation=model.relations[word.id]
  const located=locate?.id===word.id && (!card || (locate.group?.kind===card.kind && locate.group.id===card.id))
  return <div data-located={located||undefined} data-management-word={word.id} data-drag-word={word.id} draggable={!board || word.id===board.dragWord || (!board.dragWord && card?.id===board.from)} {...dragProps(item)}
    className={'management-word min-w-0 px-2 py-3 '+(drag?.wordId===word.id?'is-dragging':'')}>
   <div className="flex min-w-0 items-center justify-between gap-3">
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
     <span className="font-word min-w-0 [overflow-wrap:anywhere] text-xl"><span className="word-headword">{word.text}</span></span>
     {word.phonetic&&<span className="font-word min-w-0 [overflow-wrap:anywhere] text-sm text-muted-foreground">{word.phonetic}</span>}
     {!card&&<span className="flex flex-wrap gap-1">
      {membershipsOf(relation).map(kind => <RelationTag key={kind} kind={kind}/>)}
     </span>}
    </div>
    <MasteryControl value={state.stats[word.id]?.level??0}/>
   </div>
   <CollapsibleGloss text={word.gloss} className="mt-2"/>
   {!card&&!relation?.isolated&&<div className="mt-1 flex min-w-0 flex-wrap gap-x-3 gap-y-1">
    {memberGroups(relation).map(group=><button key={key(group)} type="button" onClick={()=>locateWord(word.id,group)}
      className="min-w-0 break-words text-left text-xs text-muted-foreground hover:text-primary hover:underline">
      {groupTitle(state,group)}
    </button>)}
   </div>}
  </div>
 }
 function renderCard(card:ManagementCard){
  const ref:GroupRef={kind:card.kind,id:card.id}
  const hint=editHint===key(ref),isSource=drag && !drag.wordId && sameGroup(drag.ref, ref)
  const title = cardHeading(readRelation(state, ref), card.name)
  return <article key={key(ref)} data-card-id={card.id} data-card-kind={card.kind} draggable={!board || (!board.dragWord && card.id===board.from)}
   {...dragProps({ref})}
   {...dropProps(ref)}
   className={'management-card drop-zone-surface min-w-0 rounded-2xl bg-muted '+(isSource?'is-dragging':'')}>
   <div className="card-heading">
    {card.kind!=='isolated'&&<RelationTag kind={card.kind}/>}
    {title&&<h3 className="line-clamp-2 break-words" data-hint-overflow="" data-hint={title}>{title}</h3>}
    <div className="row-tools flex shrink-0 gap-1">{retryButton(card.words.filter(needsDefinitionRetry))}<Button variant="ghost" size="icon-sm" data-edit-hint={hint||undefined} className={hint?'text-primary':undefined} data-hint={card.kind==='isolated'?'编辑单词':'编辑词组'} aria-label={'编辑 '+card.name} onClick={()=>{setFocusWord(undefined);setEditor(ref)}}><Pencil/></Button></div></div>
   <div className="card-words space-y-6">{card.words.map(word=><div key={word.id}>{wordBody(word,card)}</div>)}</div>
   {dropOverlay(ref)}
  </article>
 }
 if(practice?.screen==='members'){
  return <ManagementEditor target={practice.target} practice={practice}
   relations={model.relations} onClose={()=>{}}/>
 }
 if(board){
  const {from,to,result}=guideBoard(board,cards)
  if(result)return <div className="guide-result" inert>{renderCard(result)}</div>
  if(!from||!to)return null
  const pick=(kind:GroupKind)=>practiceDrop({ref:from,wordId:board.dragWord},to,kind)
  const choose=()=>{
   setChoosing(value=>!value)
   board.report(false,'')
  }
  return <div className="guide-board" ref={surfaceRef}>
   <div data-guide-source role="button" tabIndex={0} aria-pressed={choosing}
     aria-label={board.selection}
     onClick={choose} onKeyDown={event=>{
      if(event.key==='Enter'||event.key===' '){event.preventDefault();choose()}
     }}>{renderCard(from)}</div>
   <div data-guide-destination>
    {renderCard(to)}
    {!drag&&(choosing||board.preview)&&<div className="guide-choices" aria-label="选择关系类型" role="group">
     {RELATION_KINDS.map(kind=><button type="button" key={kind}
      data-demo={board.preview&&kind===board.kind||undefined}
      onClick={()=>pick(kind)}>{RELATION_LABELS[kind]}</button>)}
    </div>}
   </div>
  </div>
 }
 return <div ref={surfaceRef} className="library-surface space-y-8" onClick={event=>{
  // Delegate row clicks to the real keyboard-accessible control. Keep
  // editor actions, relation links, drag handles and portal events separate.
  const target=event.target
  if(target instanceof Element && event.currentTarget.contains(target) &&
    !target.closest('input, textarea, [contenteditable]') && window.getSelection()?.isCollapsed!==false){
   if(!target.closest('button')){
    const row=target.closest('[data-management-word], [data-card-kind="isolated"]')
    const toggle=row?.querySelector<HTMLButtonElement>('.management-gloss-toggle')
    if(toggle){toggle.click();return}
   }
   resumeInput()
  }
 }}>
  <div ref={stickyFrame} className="management-sticky"><div ref={toolbarRef} className="management-sticky-inner"><UnifiedEntry visible={active} onLocateWord={locateWord} inputRef={entryInput} onResumeInput={resumeInput}/>
  <section className="management-toolbar" aria-label="词汇管理工具" data-tutor="management">
   <div className="management-heading-copy"><h2>词库</h2><span className="text-sm text-muted-foreground">{model.words.length} 词</span></div>
   <div className="management-filters" role="group" aria-label="筛选词库">
    <button type="button" aria-pressed={allChecked} onClick={()=>filterBy()}>全部</button>
    {(Object.keys(RELATION_LABELS) as RelationFilter[]).map(kind=>
     <button key={kind} type="button" aria-pressed={!allChecked&&filters[kind]} onClick={()=>filterBy(kind)}>{RELATION_LABELS[kind]}</button>)}
   </div>
   <div className="management-actions">
    <Button variant="ghost" size="sm" className="new-group" onClick={() => setEditor({ kind: 'shape' })}>
     <Plus />新建词组
    </Button>
    <Button variant="ghost" size="icon-sm" aria-label="搜索词库" data-hint="搜索词库" onClick={() => setSearchOpen(true)}>
     <Search />
    </Button>
    <Select value={sort} onValueChange={value => { setPageIndex(0); setSort(value as ManagementSort) }}>
     <SelectTrigger size="sm" aria-label="排序方式" className="management-sort"><SelectValue /></SelectTrigger>
     <SelectContent onCloseAutoFocus={restoreFocus}>
      {Object.entries(timeOrders).map(([value, direction]) =>
       <SelectItem key={value} value={value}>
        <span><span className="sort-context">添加时间：</span>{direction}</span>
       </SelectItem>)}
      {view === 'list' && <>
       <SelectItem value="az">A → Z</SelectItem>
       <SelectItem value="za">Z → A</SelectItem>
      </>}
     </SelectContent>
    </Select>
    <div className="view-toggle flex shrink-0 rounded-lg bg-muted p-1">
     <Button size="icon-sm" variant={view === 'cards' ? 'outline' : 'ghost'} data-hint="瀑布流视图"
       aria-label="瀑布流视图" aria-pressed={view === 'cards'} onClick={() => {
        setPageIndex(0)
        setView('cards')
        if (sort === 'az' || sort === 'za') setSort('newest')
       }}><LayoutGrid /></Button>
     <Button size="icon-sm" variant={view === 'list' ? 'outline' : 'ghost'} data-hint="列表视图"
       aria-label="列表视图" aria-pressed={view === 'list'} onClick={() => { setPageIndex(0); setView('list') }}>
      <List />
     </Button>
    </div>
   </div>
  </section></div></div>
  {!listing.items.length?<div className="py-16 text-center"><LibraryBig className="mx-auto text-muted-foreground"/><p className="mt-3 text-sm text-muted-foreground">{model.words.length?'无匹配单词':'词库为空'}</p></div>:listing.view==='cards'?<MasonryCards cards={listing.items} renderCard={renderCard}/>:<div className="space-y-4">
   {listing.items.map(word=>{
    const ref:GroupRef={kind:'isolated',id:word.id}
    return <div key={word.id} data-list-drop-target={word.id} className="drop-zone-surface flex min-w-0 items-center gap-2"
     {...dropProps(ref)}>
     <div className="min-w-0 flex-1">{wordBody(word)}</div>
     {needsDefinitionRetry(word)&&retryButton([word])}
     <Button variant="ghost" size="icon-sm" data-hint="编辑单词" aria-label={'编辑 '+word.text} onClick={()=>{setFocusWord(word.id);setEditor(memberGroups(model.relations[word.id])[0] ?? { kind: 'isolated', id: word.id })}}><Pencil/></Button>
     {dropOverlay(ref)}
    </div>
   })}
  </div>}
  {detachHint && createPortal(
   <div ref={detachHint} hidden aria-hidden="true" className="ui-hint detach-hint">
    <Unlink/>松开移出本组
   </div>,document.body)}
  {listing.pages > 1 && <PageControls page={listing.page} pages={listing.pages} onChange={next => {
    setPageIndex(next)
    window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  }} />}
  <LibrarySearch open={searchOpen} onClose={closeSearch} resumeInput={resumeInput}
    model={model} locateWord={locateWord}/>
  {editor&&<ManagementEditor key={editor.kind+':'+(editor.id??'new')} target={editor} relations={model.relations} focusWordId={focusWord} onCloseAutoFocus={restoreFocus} onClose={()=>setEditor(null)}/>}
 </div>
}

// Keep keystrokes and result pagination local to the dialog. The library
// behind it can contain hundreds of measured cards and stays mounted.
function LibrarySearch({open,onClose,resumeInput,model,locateWord}:{
 open:boolean
 onClose:()=>void
 resumeInput:()=>void
 model:ManagementView
 locateWord:(id:string,group?:GroupRef)=>void
}){
 const {state}=useLibrary()
 const [query,setQuery]=useState('')
 const [resultPage,setResultPage]=useState(0)
 const searchInput=useRef<HTMLInputElement>(null)
 const searchList=useRef<HTMLDivElement>(null)
 // Release the index after the exit fade, keeping the last query for reopening.
 const [exited,setExited]=useState(true)
 const [settled,setSettled]=useState('')
 useEffect(()=>{
  if(!open||query===settled)return
  const timer=setTimeout(()=>setSettled(query),150)
  return ()=>clearTimeout(timer)
 },[open,query,settled])
 const pending=settled!==query
 const hasQuery=(open||!exited)&&!!settled.trim()
 const search = useMemo(() => hasQuery ? createManagementSearch(model) : null, [model, hasQuery])
 const results=useMemo(()=>pending?[]:search?.(settled)??[],[search,settled,pending])
 const matches = managementPage(results, resultPage)
 // A closed dialog releases its index. Only a completed search can invalidate a saved page.
 if (hasQuery && !pending && matches.page !== resultPage) setResultPage(matches.page)
 function searchKeys(event:ReactKeyboardEvent){
  if(event.nativeEvent.isComposing)return
  if(pending && (event.key==='Enter'||event.key==='ArrowDown')){
   event.preventDefault()
   flushSync(()=>setSettled(query))
  }
  const items=[...(searchList.current?.querySelectorAll<HTMLButtonElement>('[data-search-result]')??[])]
  if(!items.length)return
  const index=items.indexOf(document.activeElement as HTMLButtonElement)
  if(event.key==='Enter'&&index<0){event.preventDefault();items[0].click();return}
  if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return
  event.preventDefault()
  if(event.key==='ArrowUp'&&index<=0){searchInput.current?.focus();return}
  items[Math.min(items.length-1,index+(event.key==='ArrowDown'?1:-1))].focus()
 }
 return (
  <Dialog open={open} onOpenChange={next=>{if(!next)onClose()}}>
   <DialogContent className="library-search flex min-w-0 flex-col overflow-hidden sm:max-w-xl"
    onCloseAutoFocus={event=>{event.preventDefault();setExited(true);resumeInput()}}
    onOpenAutoFocus={event=>{
     event.preventDefault()
     setExited(false)
     searchInput.current?.focus()
     searchInput.current?.select()
    }}>
    <DialogHeader>
     <DialogTitle>搜索词库</DialogTitle>
     <DialogDescription className="sr-only">搜索组名、英文单词或释义。↑↓ 选择，回车定位。</DialogDescription>
    </DialogHeader>
    <Input ref={searchInput} aria-label="搜索关键词" placeholder="单词、释义或组名" value={query}
     onKeyDown={searchKeys} onChange={event=>{setQuery(event.target.value);setResultPage(0)}}/>
    {query.trim()&&results.length>0&&<p className="text-sm text-muted-foreground" role="status">找到 {results.length} 个单词</p>}
    {query.trim()&&!pending&&<div ref={searchList} className="search-results" onKeyDown={searchKeys}>
     {!results.length ? <p className="py-8 text-center text-sm text-muted-foreground">没有找到匹配单词。</p> :
      <ul className="space-y-1">{matches.items.map(word=>{
       const groups=memberGroups(model.relations[word.id]).map(ref=>({ref,title:groupTitle(state,ref)}))
       const matching=groups.find(group=>group.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
       const groupText=groups.map(group=>group.title).join(' · ')
       const groupOnly=matching&&![word.text,word.gloss].some(value=>value.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
       return <li key={word.id}>
        <button data-search-result className="w-full min-w-0 text-left"
         onClick={()=>locateWord(word.id,matching?.ref)}>
         <span className="font-word text-lg"><Highlight text={word.text} query={query}/></span>
         <span className="mt-1 block break-words font-word text-sm text-muted-foreground"><Highlight text={excerpt(word.gloss,query)} query={query}/></span>
         {groups.length>0&&<span className="mt-1 block break-words text-sm text-muted-foreground">{groupOnly?<Highlight text={groupText} query={query}/>:groupText}</span>}
        </button>
       </li>
      })}</ul>}
    </div>}
    {matches.pages > 1 && <PageControls page={matches.page} pages={matches.pages} onChange={next=>{
     setResultPage(next)
     searchList.current?.scrollTo(0,0)
    }}/>}
   </DialogContent>
  </Dialog>
 )
}
