const { desktopFixture } = require('./desktopFixture.cjs')
const { importAndWaitForMirror, out } = require('./pageFixture.cjs')
const { launchDesktop } = desktopFixture('motion-guide', { continuousFrames: true })
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict')

const report={checks:[],screenshots:[],errors:[]};let app,page
const guide=()=>page.locator('.guided-tour'),panel=()=>page.locator('.guide-panel')
const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('lexicon-state-v1')))
const button = name => guide().getByRole('button', {name, exact:true})
async function arrive(id){
 await page.locator(`.guided-tour[data-guide-step="${id}"]`).waitFor()
 if (['word','card'].includes(id)) await guide().locator('[data-guide-source]').waitFor()
 const layout = await panel().evaluate(async el => {
  await document.fonts.ready
  const transitions = el.getAnimations({ subtree: true }).filter(animation =>
   animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime))
  await Promise.allSettled(transitions.map(animation => animation.finished))
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  return {
   viewport: [innerWidth, innerHeight], panel: [el.clientWidth, el.clientHeight],
   overflow: [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight],
  }
 })
 assert.deepEqual(layout.overflow, [0, 0], id + ' controls fit without clipping ' + JSON.stringify(layout))
}
async function shot(name){await page.screenshot({path:path.join(out,name+'.png'),animations:'allow'});report.screenshots.push(name+'.png')}
async function beginFrames(){await page.evaluate(()=>{cancelAnimationFrame(window._guideRAF);window._frames=[];window._recording=true;function tick(){if(!window._recording)return;const root=document.querySelector('.guided-tour'),panel=document.querySelector('.guide-panel'),dialog=document.querySelector('[data-slot="dialog-content"]');if(root&&panel){const s=getComputedStyle(panel),r=panel.getBoundingClientRect(),d=dialog?.getBoundingClientRect();window._frames.push({step:root.dataset.guideStep,phase:root.dataset.state,visibility:s.visibility,opacity:Number(s.opacity),x:r.x,y:r.y,w:r.width,h:r.height,viewport:[innerWidth,innerHeight],dialog:d?{x:d.x,y:d.y,w:d.width,h:d.height}:null})}window._guideRAF=requestAnimationFrame(tick)}window._guideRAF=requestAnimationFrame(tick)})}
async function endFrames(label){const frames=await page.evaluate(()=>{window._recording=false;cancelAnimationFrame(window._guideRAF);return window._frames});assert.ok(frames.length>10);for(const f of frames){if(f.visibility==='hidden'||f.opacity<.02)continue;assert.ok(Math.abs(f.x+f.w/2-f.viewport[0]/2)<2, 'dialog remains centered');assert.ok(f.x>=0&&f.y>=0&&f.x+f.w<=f.viewport[0]+1&&f.y+f.h<=f.viewport[1]+1,'frame stays on screen');}
await fs.writeFile(path.join(out,'frames-'+label+'.json'),JSON.stringify(frames,null,2));return frames}
async function drag(source,target,card=false,inspect){
 const a=await source.boundingBox(),sx=a.x+20,sy=a.y+(card?8:15)
 const {tx,ty}=await target.evaluate((element,fraction)=>{
  const bounds=element.getBoundingClientRect(),tx=bounds.left+bounds.width*fraction
  const ty=[20,bounds.height*.35,bounds.height*.6,bounds.height*.8]
   .map(offset=>bounds.top+offset).find(y=>element.contains(document.elementFromPoint(tx,y)))
  if(ty===undefined)throw new Error('Guide destination is covered')
  return {tx,ty}
 },card ? .9 : .1)
 assert.equal(await source.evaluate((element,{sx,sy})=>element.contains(document.elementFromPoint(sx,sy)),{sx,sy}),true)
 await page.mouse.move(sx,sy);await page.mouse.down()
 try{
  await page.mouse.move(sx+12,sy,{steps:3});await page.mouse.move(tx,ty,{steps:14});await page.mouse.move(tx+1,ty+1,{steps:2})
  await inspect?.()
 }finally{await page.mouse.up()}
}
async function completed(){
 await guide().locator('.guide-response [data-success="true"]').waitFor()
 await page.waitForTimeout(160)
}
async function next(){await button('下一项').click()}
async function gestureCourse({keyboard=false,capture=false}={}){
 if(keyboard)await button('功能概览').click()
 await arrive('overview')
 assert.equal(await guide().getByRole('heading',{level:3}).count(),4)
 if(capture)await shot('motion-'+page.viewportSize().width+'-overview')
 await button('操作练习').click()
 await arrive('directory')
 assert.equal(await guide().locator('.guide-directory button').count(),4)
 await button('开始练习').click()
 await arrive('word')
 assert.equal(await guide().locator('[data-drag-word]').count(),3)
 await button('查看演示').click()
 await guide().locator('.guide-gesture path').first().waitFor()
 await page.waitForTimeout(1500)
 assert.equal(await guide().locator('[data-done=true]').count(),0)
 if(capture)await shot('gesture-'+page.viewportSize().width)
 await button('停止演示').click()
 const scout=page.locator('[data-drag-word="guide-scout"]'),letters=page.locator('[data-card-id="guide-letters"]')
 await drag(scout,letters,false,keyboard?async()=>{
  const live=letters.locator('[data-drop-overlay][data-active-kind=shape]')
  await live.waitFor({timeout:5000})
  assert.equal(await live.locator('.drop-zone-grid').evaluate(el=>getComputedStyle(el).transitionProperty),'none')
  assert.ok(await live.locator('[data-drop-zone]').evaluateAll(zones=>zones.every(el=>{
   const text=el.querySelector('span')
   return text.getBoundingClientRect().width <= el.clientWidth
  })))
  if(capture)await shot('drop-zones-dark-390')
 }:undefined)
 await page.locator('[data-card-id="guide-letters"] [data-drag-word="guide-scout"]').waitFor()
 await completed();if(capture)await shot('motion-'+page.viewportSize().width+'-word-drag')
 await next();await arrive('card')
 await drag(page.locator('[data-card-id="guide-shape"]'),page.locator('[data-card-id="guide-near"]'),true)
 await page.locator('[data-card-kind="custom"] [data-drag-word="guide-adapt"]').waitFor();await page.waitForTimeout(250)
 await completed();if(capture)await shot('motion-'+page.viewportSize().width+'-card-merge')
 await next();await arrive('sort')
 const grip=page.locator('[data-editor-row-id="guide-stout"] .management-grip'),row=page.locator('[data-editor-row-id="guide-spout"]')
 if(keyboard){await grip.focus();await grip.press('ArrowDown')}else{const a=await grip.boundingBox(),b=await row.boundingBox();await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(b.x+45,b.y+b.height-5,{steps:10});await page.mouse.up()}
 await page.waitForFunction(()=>document.querySelector('[data-editor-row-id]')?.dataset.editorRowId==='guide-spout')
 await completed();if(capture)await shot('motion-'+page.viewportSize().width+'-hold-sort')
 await next();await arrive('mastery')
 await button('查看演示').click()
 await page.locator('[data-preview] [role=slider][aria-valuenow="4"]').waitFor()
 assert.equal(await guide().locator('[data-done=true]').count(),3)
 await button('停止演示').click()
 await page.locator('.management-mastery-popover').waitFor({state:'detached'})
 assert.ok(await guide().getByRole('button',{name:/调整 stout 的熟练度，当前 2/}).count())
 await page.locator('[data-editor-row-id="guide-stout"] .management-mastery-trigger').click();const slider=page.locator('.management-mastery-popover [role="slider"]');await slider.waitFor();await page.waitForTimeout(240)
 if(keyboard){await slider.focus();await slider.press('ArrowRight')}else{const a=await slider.boundingBox(),track=await page.locator('.management-mastery-slider').boundingBox();await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await page.mouse.move(track.x+track.width*.8,a.y+a.height/2,{steps:8});await page.mouse.up()}
 await page.waitForFunction(()=>document.querySelector('.management-mastery-popover [role="slider"]')?.getAttribute('aria-valuenow')!=='2')
 await completed();if(capture)await shot('motion-'+page.viewportSize().width+'-mastery')
 await page.getByRole('button',{name:'完成',exact:true}).click()
 await button('查看结果').click()
 await arrive('finish')
 await guide().getByText('已完成全部练习',{exact:true}).waitFor()
 if(capture)await shot('finish-'+page.viewportSize().width)
 await button('结束教学').click();await guide().waitFor({state:'detached'});assert.equal(await page.getByRole('dialog').count(),0)
}
async function replay(){await page.getByRole('navigation').getByRole('button',{name:'设置与备份',exact:true}).click();await page.getByRole('button',{name:'互动使用教学',exact:true}).click();await arrive('directory')}
;(async()=>{
 app=await launchDesktop()
 page=await app.firstWindow();page.setDefaultTimeout(7000);page.on('pageerror',e=>report.errors.push(e.message));await page.setViewportSize({width:1440,height:1000});await page.waitForFunction(()=>localStorage.getItem('lexicon-state-v1'));const blank=await state();await arrive('overview');await page.setViewportSize({width:390,height:900});await page.waitForFunction(()=>{const r=document.querySelector('.guide-panel').getBoundingClientRect();return r.x>=0&&r.y>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1});await page.setViewportSize({width:1440,height:1000});await page.waitForFunction(()=>{const r=document.querySelector('.guide-panel').getBoundingClientRect();return Math.abs(r.x+r.width/2-innerWidth/2)<1.5});await beginFrames();await gestureCourse({capture:true});await endFrames('desktop');assert.deepEqual(await state(),blank)
 assert.equal(await page.locator('[data-card-id^="guide-"]').count(),0);assert.equal(await page.locator('h1').innerText(),'Lexicon');report.checks.push('One four-module overview plus four hidden gestures use the real management UI; actual word/card drags, held-mouse sorting and mastery slider succeed; practice provider never changes empty personal data')
 await page.getByRole('navigation').getByRole('button',{name:'设置与备份',exact:true}).click();const fixture=structuredClone(blank);fixture.words.personal={id:'personal',text:'personal',gloss:'合成个人词库',meanings:[],source:'manual',groupId:'personal',addedAt:1};fixture.groups.personal={id:'personal',wordIds:['personal'],manual:false,createdAt:1}
 await importAndWaitForMirror(page,'synthetic-motion.json',fixture);const populated=await state();await page.getByRole('button',{name:/^深色 /}).click();await page.setViewportSize({width:390,height:900});await page.emulateMedia({reducedMotion:'reduce'});await replay();await beginFrames();await gestureCourse({keyboard:true,capture:true});await endFrames('narrow');assert.deepEqual(await state(),populated)
 report.checks.push('390px dark reduced-motion course keeps overview and targets usable; keyboard reorder/mastery work; populated personal library remains identical and temporary words vanish on exit')
 await page.setViewportSize({width:780,height:620})
 await replay()
 await button('开始练习').click()
 await arrive('word')
 await button('选择单词 scout').press('Enter')
 await button('近义组').press('Space')
 await guide().getByText(/已选择「近义组」/).waitFor()
 assert.equal(await guide().locator('[data-done=true]').count(),0)
 await button('形近组').press('Enter')
 await completed()
 await button('重新练习').click()
 await arrive('word')
 assert.equal(await guide().locator('[data-done=true]').count(),0)
 await button('跳过练习').click()
 await arrive('card')
 await shot('short-card')
 await button('选择词组 adapt 和 adopt').click()
 await button('自定义组').click()
 await completed()
 await next()
 await arrive('sort')
 await button('上一项').click()
 await arrive('card')
 await button('练习目录').click()
 await arrive('directory')
 await button('成员排序').click()
 await arrive('sort')
 await page.locator('[data-editor-row-id="guide-stout"] .management-grip').press('ArrowDown')
 await completed()
 await page.keyboard.press('Escape')
 await guide().waitFor({state:'detached'})
 assert.ok(await page.getByRole('button',{name:'互动使用教学',exact:true}).isVisible())
 await page.waitForFunction(()=>document.activeElement.textContent==='互动使用教学')
 assert.deepEqual(await state(),populated)
 report.checks.push('Wrong relation, keyboard grouping, retry, previous lesson, directory navigation, short window and return to Settings')
 await page.reload();await page.locator('header').waitFor()
 assert.equal(await guide().count(),0)
 // A new app session flushes once on mount. Compare the whole mirror again
 // from that point, including the timestamp, to detect any practice writes.
 await page.waitForFunction(t=>JSON.parse(localStorage.getItem('lexicon-state-v1')).snapshotAt > t, populated.snapshotAt)
 const reloaded=await state()
 assert.deepEqual(reloaded,{...populated,snapshotAt:reloaded.snapshotAt})
 await page.locator('[data-guide=nav-manage]').click()
 const input=page.getByRole('textbox',{name:'录入英文单词'})
 await input.fill('draft')
 await page.getByRole('button',{name:'更多操作'}).click()
 await page.getByRole('menuitem',{name:'互动使用教学'}).click()
 await arrive('directory')
 await button('熟练度').click()
 await arrive('mastery')
 await button('跳过练习').click()
 await arrive('finish')
 await guide().getByText(/已完成 0 \/ 4/).waitFor()
 await button('结束教学').click()
 await guide().waitFor({state:'detached'})
 assert.equal(await input.inputValue(),'draft')
 assert.deepEqual(await state(),reloaded)
 report.checks.push('Skipping gestures and Escape from a dirty temporary editor leave no confirmation window, no personal writes, no persisted practice data; dismissed guide stays dismissed')
 assert.deepEqual(report.errors,[]);report.passed=true
})().catch(async e=>{report.passed=false;report.failure=e.stack;console.error(e);if(page)await shot('motion-guide-failure').catch(()=>{});process.exitCode=1}).finally(async()=>{if(app){await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy())).catch(()=>{});await app.close().catch(()=>{})};await fs.writeFile(path.join(out,'guide-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))})
