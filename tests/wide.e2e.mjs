import { chromium } from 'playwright'
import { preview } from 'vite'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

const out = process.env.LEXICON_ARTIFACT_DIR || 'verification'
await mkdir(out, {recursive:true})
const server = await preview({preview:{host:'127.0.0.1',port:0}})
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const browser = await chromium.launch({executablePath:process.env.LEXICON_TEST_BROWSER})
try {
  const page = await browser.newPage({colorScheme:'dark'})
  const errors = []
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort())
  await page.addInitScript(()=>{
    localStorage.setItem('lexicon-guide-v3','complete')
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
      state.stats[id]={level:i%6,correct:2,wrong:0}
    }
    state.synonymSets.quiet={id:'quiet',name:'平静',nameSource:'manual',wordIds:['w2','w3'],notes:'',createdAt:1}
    for(let i=0;i<14;i++){
      const d=new Date()
      d.setDate(d.getDate()-i)
      state.activity[d.toLocaleDateString('sv-SE')]={added:(i*7+3)%12,reviewed:(i*9+5)%21}
    }
    localStorage.setItem('lexicon-daily-'+new Date().toLocaleDateString('sv-SE'),JSON.stringify({
      wotd:{word:'serene',partOfSpeech:'adj.',definition:'Calm and peaceful.',example:'The lake was serene in the early morning.'},
      data:{text:'serene',phonetic:'/səˈriːn/',gloss:'宁静的',meanings:[{pos:'adj.',en:'Calm and peaceful.'}]},
    }))
    localStorage.setItem('lexicon-state-v1',JSON.stringify(state))
  })
  await page.goto(origin)
  await page.locator('.activity [role=img]').waitFor()
  const viewports=[[390,844,1],[780,800,2],[1024,768,3],[1360,900,3],[1440,900,4],[1920,1080,4],[2560,1440,5]]
  for(const mode of ['today','manage']){
    await page.locator('[data-guide=nav-'+mode+']').click()
    if(mode==='manage')await page.locator('.management-masonry[data-packed]').waitFor()
    for(const [width,height,columns] of viewports){
      await page.setViewportSize({width,height})
      await page.waitForTimeout(400)
      const audit = await page.evaluate(()=>{
        const frame = document.querySelector('.management-masonry')
        const rects = [...document.querySelectorAll('[data-card-id]')].map(c=>c.getBoundingClientRect())
        const right = [...document.querySelectorAll('button,[aria-current=date],.management-card')].filter(el=>el.getBoundingClientRect().right>innerWidth+1)
        return {overflow:document.documentElement.scrollWidth-innerWidth, right:right.length, count:rects.length,
          columns:frame?Number(getComputedStyle(frame).getPropertyValue('--masonry-columns')):null,
          overlap:rects.some((r,i)=>rects.slice(i+1).some(s=>r.top<s.bottom&&s.top<r.bottom&&r.left<s.right&&s.left<r.right))}
      })
      console.log(mode,width,audit)
      await page.screenshot({path:out+'/'+mode+'-'+width+'.png'})
      assert.equal(audit.overflow,0)
      assert.equal(audit.right,0)
      assert.equal(audit.overlap,false)
      if(mode==='manage'){
        assert.equal(audit.columns,columns)
        assert.equal(audit.count,60)
      }
    }
  }
  assert.equal(await page.locator('.management-filters [aria-pressed=true]').innerText(),'全部')
  assert.equal(await page.locator('[data-card-kind=isolated] .relation-tag,[data-card-kind=shape] h3').count(),0)
  assert.equal(await page.locator('[data-card-kind=synonym] h3').innerText(),'平静')
  await page.locator('.management-filters button').nth(1).click()
  assert.equal(await page.locator('[data-card-id]').count(),1)
  await page.locator('.management-filters button').first().click()
  await page.locator('.management-sticky input').fill('lucid')
  await page.locator('.management-sticky input').press('Enter')
  await page.getByText('「lucid」已在词库中').waitFor()
  await page.setViewportSize({width:1360,height:900})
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
  assert.deepEqual(errors,[])
} finally {
  await browser.close()
  await server.close()
}
