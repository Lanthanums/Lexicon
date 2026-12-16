import type { LibraryState } from '@/types'

const KEY = 'lexicon-guide-v3'
export function tourDone() { try { return !!localStorage.getItem(KEY) } catch { return true } }
export function markTourDone(completed = true) { try { localStorage.setItem(KEY, completed ? 'complete' : 'dismissed') } catch { /* optional preference */ } }
export const LESSONS = [
  { id: 'word', title: '单词分组', goal: '将 scout 加入形近组', instruction: '拖动 scout 至 stout 词卡左侧的「形近组」区域。', hint: '也可点击 scout，再选择「形近组」。' },
  { id: 'card', title: '合并词组', goal: '将两个词组合并为自定义组', instruction: '按住 adapt 词卡顶部的空白区域，拖动至 accept 词卡右侧的「自定义组」。', hint: '也可以点击 adapt 词卡顶部，然后选择「自定义组」。' },
  { id: 'sort', title: '成员排序', goal: '将 stout 移动至 spout 下方', instruction: '按住 stout 左侧的排序手柄，拖动至第二行下半部分。', hint: '也可以选中排序手柄，使用方向键 ↓ 调整。' },
  { id: 'mastery', title: '熟练度', goal: '调整 stout 的熟练度', instruction: '点击 stout 右侧的五个圆点，拖动滑块或使用左右方向键。', hint: '在个人词库中，调整熟练度后需要保存修改。' },
] as const

export type GuideTask = typeof LESSONS[number]['id']
export type GuidePractice = {
  id: GuideTask
  report: (completed: boolean, feedback: string) => void
  preview: boolean
  previewLevel?: number
}

/** Temporary examples for the real management UI; never saved or imported. */
export function createGuideLibrary(): LibraryState {
  const state: LibraryState = { words:{},groups:{},synonymSets:{},customSets:{},stats:{},activity:{},settings:{threshold:0.7,synonymMode:'offline',dictProviders:[]},learning:{enabled:false,addCount:0,traces:[]} }
  const definitions: Record<string,string> = { scout:'侦察；侦察员', stout:'结实的', spout:'喷口；喷出', adapt:'适应', adopt:'采用；收养', accept:'接受', receive:'收到' }
  for (const [i,text] of Object.keys(definitions).entries()) {
    const id='guide-'+text, gid=['stout','spout'].includes(text)?'guide-letters':['adapt','adopt'].includes(text)?'guide-shape':id
    state.words[id]={id,text,gloss:definitions[text],meanings:[],source:'manual',groupId:gid,addedAt:100-i}
    state.groups[gid]??={id:gid,wordIds:[],manual:true,createdAt:100-i}
    state.groups[gid].wordIds.push(id)
    state.stats[id]={level:2,correct:0,wrong:0}
  }
  state.synonymSets['guide-near']={id:'guide-near',name:'接受与接收',notes:'',wordIds:['guide-accept','guide-receive'],createdAt:90}
  return state
}
