import { openSeededLibrary, withBrowser } from './browserFixture.mjs'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { checkManagementToolbar, out } from './pageFixture.cjs'

await mkdir(out, {recursive:true})
await withBrowser(async (page, origin) => {
  const library = await page.evaluate(() => {
    const state = {words:{},groups:{},stats:{},activity:{},synonymSets:{}}
    const examples = [
      ['lucid','清晰的，易懂的；神志清醒的'],['lurid','鲜艳夺目的；骇人听闻的'],
      ['serene','宁静的，安详的'],['tranquil','平静的，安宁的'],
      ['perspective','视角；观点；透视法；从不同的角度观察事物、判断事物之间的相对重要性及其内在关联的能力'],
      ['resolve','决心；解决，化解'],['converge','汇聚，趋于一致'],['ambient','周围的，环境的'],
      ['clarity','清晰，明晰'],['echo','回声；回响'],['resemble','看起来像'],['tactile','触觉的'],
      ['horizon','地平线；眼界'],['abundant','充足的，丰富的'],['subtle','微妙的，细微的'],['luminous','发光的，明亮的'],
      ['distinct','独特的；清楚的'],['restore','恢复；修复'],['vivid','生动的，鲜明的'],['mellow','柔和的，醇厚的'],
      ['notion','概念，想法'],['sustain','维持，支撑'],['notable','显著的，值得注意的'],
    ]
    for(let i=0;i<1500;i++){
      const [text,gloss]=examples[i%examples.length]
      const id='w'+i,groupId=i===1?'w0':id
      state.words[id]={id,text:i<examples.length?text:text+' '+i,gloss,meanings:[],addedAt:2000-i,groupId,source:'manual'}
      state.groups[groupId]??={id:groupId,manual:false,wordIds:[],createdAt:1}
      state.groups[groupId].wordIds.push(id)
      state.stats[id]={level:i%6,correct:2,wrong:0,lastSeen:Date.now()-86400000,dueAt:Date.now()}
    }
    // A provider entry with no pronunciation or English evidence also has a retry button.
    state.words.w5.source = 'api'
    state.synonymSets.quiet={id:'quiet',name:'平静',nameSource:'manual',wordIds:['w2','w3'],notes:'',createdAt:1}
    for(let i=0;i<14;i++){
      const d=new Date()
      d.setDate(d.getDate()-i)
      state.activity[d.toLocaleDateString('sv-SE')]={added:(i*7+3)%12,reviewed:(i*9+5)%21}
    }
    return state
  })
  await page.addInitScript(() => {
    localStorage.setItem('lexicon-daily-'+new Date().toLocaleDateString('sv-SE'),JSON.stringify({
      wotd:{word:'serene',partOfSpeech:'adj.',definition:'Calm and peaceful.',example:'The lake was serene in the early morning.'},
      data:{text:'serene',phonetic:'/səˈriːn/',gloss:'宁静的',meanings:[{pos:'adj.',en:'Calm and peaceful.'}]},
    }))
  })
  await openSeededLibrary(page, origin, library)
  await page.locator('.activity [role=img]').waitFor()
  const home = await page.evaluate(()=>{
    const grid = document.querySelector('.today-grid')
    const book = document.querySelector('.topbar h1 svg.reicon')
    const styles = getComputedStyle(grid)
    return {
      gap:styles.gap,
      width:getComputedStyle(document.querySelector('main')).maxWidth,
      bare:[...grid.children].every(node=>{
        const s=getComputedStyle(node)
        return s.borderWidth==='0px' && s.backgroundColor==='rgba(0, 0, 0, 0)' &&
          s.backgroundImage==='none' && s.boxShadow==='none'
      }),
      book:[book.getBoundingClientRect().width,book.getBoundingClientRect().height,
        book.getAttribute('viewBox'),getComputedStyle(book).backgroundColor],
    }
  })
  assert.deepEqual(home,{gap:'56px 64px',width:'1400px',bare:true,book:[24,24,'-4 -4 32 32','rgba(0, 0, 0, 0)']})
  const viewports=[[320,800,2],[390,844,2],[780,800,2],[1024,768,2],[1119,800,2],[1120,800,3],[1360,900,3],[1440,900,3],[1839,1080,3],[1840,1080,4],[1920,1080,4],[2560,1440,4]]
  for(const mode of ['today','manage']){
    await page.locator('[data-guide=nav-'+mode+']').click()
    if(mode==='manage')await page.locator('.management-masonry[data-packed]').waitFor()
    for(const [width,height,columns] of viewports){
      await page.setViewportSize({width,height})
      await page.evaluate(async () => {
        await document.fonts.ready
        const visible = document.querySelector('[data-page]:not([hidden])')
        await Promise.allSettled(visible.getAnimations().map(animation => animation.finished))
      })
      if (mode === 'manage') await checkManagementToolbar(page)
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const audit = await page.evaluate(()=>{
        const frame = document.querySelector('.management-masonry')
        const sort = document.querySelector('.management-sort [data-slot=select-value]')
        const rects = [...document.querySelectorAll('[data-card-id]')].map(c=>c.getBoundingClientRect())
        const right = [...document.querySelectorAll('button,[aria-current=date],.management-card')].filter(el=>el.getBoundingClientRect().right>innerWidth+1)
        return {sortOverflow:sort ? sort.scrollWidth - sort.clientWidth : 0, overflow:document.documentElement.scrollWidth-innerWidth, right:right.length, count:rects.length,
          columns:new Set(rects.map(r=>r.x)).size,
          gap:frame?getComputedStyle(frame).gap:null,
          padding:frame?getComputedStyle(frame.firstElementChild).padding:null,
          overlap:rects.some((r,i)=>rects.slice(i+1).some(s=>r.top<s.bottom&&s.top<r.bottom&&r.left<s.right&&s.left<r.right))}
      })
      console.log(mode,width,audit)
      await page.screenshot({path:out+'/'+mode+'-'+width+'.png'})
      assert.equal(audit.overflow,0)
      assert.equal(audit.right,0)
      assert.equal(audit.overlap,false)
      if(mode==='manage'){
        assert.equal(audit.sortOverflow,0, 'sort text clipped at '+width+'px')
        assert.equal(audit.columns,columns)
        const retry = page.getByRole('button', { name: '重试 resolve 的释义', exact: true })
        const label = await retry.evaluate(button => {
          const word = button.closest('.management-card').querySelector('.word-headword')
          const text = word.getBoundingClientRect()
          const tools = button.closest('.row-tools').getBoundingClientRect()
          return {
            lines: word.getClientRects().length,
            overlap: text.left < tools.right && tools.left < text.right && text.top < tools.bottom && tools.top < text.bottom,
          }
        })
        assert.deepEqual(label, { lines: 1, overlap: false }, 'isolated word with retry at ' + width + 'px')
        if (width === 320) {
          const sort = page.getByRole('combobox', { name: '排序方式' })
          for (const direction of ['早 → 晚', '晚 → 早']) {
            await sort.click()
            const option = page.getByRole('option').filter({ hasText: direction })
            assert.equal(await option.innerText(), '添加时间：' + direction)
            await option.click()
            assert.equal(await sort.innerText(), direction)
          }
        }
        assert.equal(audit.count,60)
        assert.equal(audit.gap,'24px')
        assert.equal(audit.padding,'24px')
      }
    }
  }
  const tags=await page.locator('.management-card .relation-tag').evaluateAll(nodes=>
    [...new Set(nodes.map(node=>getComputedStyle(node).color))])
  assert.deepEqual(tags,['rgb(142, 142, 147)'])
  await page.locator('[data-guide=nav-settings]').click()
  const radio=page.locator('.provider-row > button:first-child').nth(1)
  await radio.waitFor()
  assert.equal(await radio.evaluate(el=>getComputedStyle(el).borderColor),'rgb(142, 142, 147)')
  await page.locator('[data-guide=nav-quiz]').click()
  const axis = page.locator('.review-charts .recharts-yAxis text')
  await axis.first().waitFor()
  for (const width of [780,1120,1840]) {
    await page.setViewportSize({width,height:900})
    await page.waitForTimeout(300)
    const ticks = await axis.evaluateAll(nodes=>nodes.map(node=>{
      const bounds = node.getBoundingClientRect()
      const svg = node.ownerSVGElement.getBoundingClientRect()
      return {text:node.textContent,inset:bounds.left-svg.left,top:bounds.top-svg.top,bottom:svg.bottom-bounds.bottom}
    }))
    assert.ok(ticks.some(t=>t.text==='1500'))
    assert.ok(ticks.every(t=>t.inset>=8 && t.top>=0 && t.bottom>=0),JSON.stringify(ticks))
    assert.equal(await page.locator('.quiz-start-panel > button').evaluate(b=>getComputedStyle(b).color),'rgb(24, 24, 24)')
  }
  await page.locator('[data-guide=nav-manage]').click()
  assert.equal(await page.locator('.management-filters [aria-pressed=true]').innerText(),'全部')
  assert.equal(await page.locator('[data-card-kind=isolated] .relation-tag,[data-card-kind=shape] h3').count(),0)
  // content-visibility:auto can skip a remounted card until the next rendering update.
  const title = '[data-card-kind=synonym] h3'
  await page.waitForFunction(selector => document.querySelector(selector)?.checkVisibility({ contentVisibilityAuto: true }), title)
  assert.equal(await page.locator(title).innerText(), '平静')
  await page.locator('.management-filters button').nth(1).click()
  assert.equal(await page.locator('[data-card-id]').count(),1)
  await page.locator('.management-filters button').first().click()
  await page.locator('.management-sticky input').fill('lucid')
  await page.locator('.management-sticky input').press('Enter')
  await page.getByText('「lucid」已在词库中').waitFor()
  await page.setViewportSize({width:1360,height:900})
  await page.waitForTimeout(320)
  const motion=await page.evaluate(async()=>{
    const frame=()=>new Promise(requestAnimationFrame)
    const bar=document.querySelector('.masthead')
    const sticky=document.querySelector('.management-sticky-inner')
    const card=document.querySelector('.management-card')
    const first=card.getBoundingClientRect().top+scrollY
    const errors=[]
    for(const y of [80,16]){
      scrollTo(0,y)
      let previous=bar.getBoundingClientRect().height
      const start=performance.now()
      do {
        await frame()
        const {height, bottom}=bar.getBoundingClientRect()
        if(Math.abs(sticky.getBoundingClientRect().top-bottom)>1 ||
          Math.abs(card.getBoundingClientRect().top+scrollY-first)>1 ||
          (y===80 ? height>previous : height<previous)) errors.push({y,height,previous})
        previous=height
      } while(performance.now()-start<300)
    }
    return errors
  })
  assert.deepEqual(motion,[])
  for(const y of [70,75,45,25,20,45,530]){
    await page.evaluate(y=>scrollTo(0,y),y)
    await page.waitForTimeout(300)
    const sample=await page.evaluate(()=>({
      y:scrollY,header:document.querySelector('header').getBoundingClientRect().bottom,
      controls:document.querySelector('.management-sticky-inner').getBoundingClientRect().top,
    }))
    console.log(y,sample)
    assert.equal(sample.y,y)
    assert.equal(sample.header,sample.controls)
  }
  await page.waitForTimeout(400)
  await page.screenshot({path:out+'/compact.png'})
  const frames=await page.evaluate(async()=>{
    const times=[]
    for(let i=0;i<100;i++){
      times.push(await new Promise(requestAnimationFrame))
      scrollBy(0,9)
    }
    return times.slice(1).map((v,i)=>v-times[i])
  })
  console.log('Scroll frame timing', {
    fps:Math.round(1000*frames.length/frames.reduce((sum,ms)=>sum+ms,0)),
    p95ms:frames.sort((a,b)=>a-b)[Math.floor(frames.length*.95)].toFixed(1),
  })
}, { pageOptions: { colorScheme: 'dark' } })

await withBrowser(async (page, origin) => {
  const library = { words: {}, groups: {}, stats: {} }
  for (let i = 0; i < 12; i++) {
    const id = 'g' + i
    const wordIds = ['east' + i, 'west' + i]
    library.groups[id] = { id, wordIds, manual: true, createdAt: i + 1 }
    for (const text of wordIds) {
      library.words[text] = { id: text, text, gloss: text, meanings: [], groupId: id, source: 'manual', addedAt: 1 }
    }
  }
  await openSeededLibrary(page, origin, library)
  await page.getByRole('button', { name: '综合抽查' }).click()
  // Change the design tokens without editing the parent offset or the list height.
  const row = 52, padding = 12
  await page.addStyleTag({ content: `:root { --menu-row-height: ${row}px; --menu-padding: ${padding}px; }` })
  const more = page.getByRole('button', { name: '更多操作' })
  const parent = page.getByRole('menuitem', { name: '词库设置' })
  const submenu = page.getByRole('menu', { name: '词库设置' })
  const list = page.getByRole('listbox')
  for (const [width, height] of [[1280, 950], [372, 650]]) {
    await page.setViewportSize({ width, height })
    await more.click()
    await parent.click()
    const child = await submenu.getByRole('menuitem').first().boundingBox()
    assert.equal(child.height, row)
    if (width === 1280) {
      assert.equal(child.y, (await parent.boundingBox()).y)
    } else {
      const menu = await page.getByRole('menu', { name: '更多操作' }).boundingBox()
      assert.equal((await submenu.boundingBox()).y, menu.y + menu.height)
    }
    await more.click()
    await page.locator('#quiz-scope').click()
    await list.locator('[data-slot=select-scroll-down-button]').waitFor()
    // Measure layout independently of the opening transform.
    const sizes = await list.evaluate(panel => ({
      item: panel.querySelector('[role=option]').offsetHeight,
      down: panel.querySelector('[data-slot=select-scroll-down-button]').offsetHeight,
      viewport: panel.querySelector('[data-slot=select-viewport]').offsetHeight,
      panel: panel.offsetHeight,
    }))
    assert.equal(sizes.down, row)
    assert.equal(sizes.item, row)
    assert.equal(sizes.viewport % row, 0)
    assert.equal(sizes.panel, sizes.viewport + row + 2 * padding)
    if (width === 1280) assert.equal(sizes.viewport, 7 * row)
    else assert.ok(sizes.viewport >= row && sizes.viewport < 7 * row)
    await page.keyboard.press('Escape')
    await list.waitFor({ state: 'detached' })
  }
}, { pageOptions: { reducedMotion: 'reduce' } })
