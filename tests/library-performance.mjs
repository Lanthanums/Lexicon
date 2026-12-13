// Run after npm run build. Optionally point at an archived Vite build for comparison.
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium } from 'playwright'
const server = await preview({ build: { outDir: process.argv[2] || 'dist' }, preview: {host:'127.0.0.1',port:0} })
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const browser = await chromium.launch()
try {
  const page = await browser.newPage({viewport:{width:1360,height:900},reducedMotion:'no-preference'})
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort())
  await page.addInitScript(() => {
    localStorage.setItem('lexicon-guide-v3','complete')
    const words = {}, groups = {}
    for(let i=0; i<10000; i++){
      const id = 'word'+i
      words[id] = {id,text:id,gloss:'用于测试的词义'.repeat(i%4+1),meanings:[],source:'manual',groupId:id,addedAt:i}
      groups[id] = {id,wordIds:[id],manual:false,createdAt:i}
    }
    localStorage.setItem('lexicon-state-v1',JSON.stringify({words,groups,synonymSets:{},stats:{}}))
  })
  await page.goto(origin)
  await page.locator('[data-guide=nav-manage]').click()
  await page.locator('article').first().waitFor()
  await page.getByText('10000 词',{exact:true}).waitFor()
  await page.waitForTimeout(500)
  const measures = await page.evaluate(async () => {
    const frame = () => new Promise(resolve=>requestAnimationFrame(resolve))
    const measure = async (run, valid) => {
      const times = []
      for(let i=0;i<16;i++){
        await frame()
        const start = performance.now()
        run(i)
        for(let n=0;!valid(i);n++){
          if(n>60) throw new Error('UI did not settle')
          if(n===0) await Promise.resolve()
          else await frame()
        }
        // Include the layout required by the new result, not the display refresh interval.
        document.body.getBoundingClientRect()
        if(i>=2) times.push(performance.now()-start)
        await frame()
      }
      return times.map(n=>+n.toFixed(2))
    }
    const view = await measure(i=>document.querySelector('[aria-label="'+(i%2?'瀑布流视图':'列表视图')+'"]').click(),
      i=>!!document.querySelector(i%2?'article':'[data-list-drop-target]'))
    document.querySelector('[aria-label="瀑布流视图"]').click()
    await new Promise(resolve=>setTimeout(resolve,450))
    document.querySelector('[aria-label="搜索词库"]').click()
    await new Promise(resolve=>setTimeout(resolve,350))
    const input=document.querySelector('input[aria-label="搜索关键词"]')
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
    const search = await measure(i=>{
      setter.call(input, i%2?'word999':'word9999')
      input.dispatchEvent(new Event('input',{bubbles:true}))
    },i=>document.querySelectorAll('[data-search-result]').length===(i%2?11:1))
    return {search,view}
  })
  assert.deepEqual(errors,[])
  function median(times) {
    const sorted = [...times].sort((a,b)=>a-b)
    const mid = Math.floor(sorted.length/2)
    return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2
  }
  // Each direction has seven samples after warm-up, measured separately.
  console.log(JSON.stringify({
    words:10000, searchMedianMs:median(measures.search),
    toListMedianMs:median(measures.view.filter((_,i)=>i%2===0)),
    toCardsMedianMs:median(measures.view.filter((_,i)=>i%2!==0)),
    ...measures,
  }))
} finally {
  await browser.close()
  await server.close()
}
