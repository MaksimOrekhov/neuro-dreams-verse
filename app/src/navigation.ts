import { defaults, encodeCriteria, readCriteria, type Criteria } from './filters'
import { computed, nextTick, onMounted, ref } from 'vue'
import { useEventListener } from '@vueuse/core'
import { artworks, themes, type Wallpaper } from './catalog'

const pages = ['Home','Wallpapers','Collections','Favorites']
export const slug = (name:string) => name.toLowerCase().replaceAll(' ','-')
type Route = { scope?:string, criteria:Criteria, page:string, tag:string, query:string, art?:Wallpaper, collection?:boolean }

function parse():Route {
  const [path,params] = location.hash.slice(1).replace(/^\//,'').split('?')
  const [section,sub] = path.toLowerCase().split('/')
  const page = pages.find(name=>slug(name)===section) || 'Home'
  const args = new URLSearchParams(params)
  const collection = page==='Collections' && !!sub
  const tag = themes.find(t=>slug(t)===(collection?sub:args.get('theme'))) || 'All'
  return {
    scope:page==='Favorites'?args.get('view')||'':'', criteria:readCriteria(args), page, collection:collection && tag!=='All', tag, query:args.get('q') || '',
    art:artworks.find(item=>slug(item.name)===args.get('art'))
  }
}

function href(route:Route){
  const args = new URLSearchParams()
  let path = '#/'+slug(route.page)
  if(route.collection) path+='/'+slug(route.tag)
  else if(route.tag!=='All') args.set('theme',slug(route.tag))
  if(route.scope)args.set('view',route.scope)
  encodeCriteria(args,route.criteria)
  if(route.query) args.set('q',route.query)
  if(route.art) args.set('art',slug(route.art.name))
  return path+(args.size?'?'+args.toString():'')
}

export function useNavigation(){
  history.scrollRestoration='manual'
  const route=ref(parse())
  const searching=ref(!!route.value.query)
  const page=computed(()=>route.value.page)
  const selected=computed(()=>route.value.art)
  const collection=computed(()=>route.value.collection?route.value.tag:'')
  const y=()=>history.state?.ndvY || 0
  const remember=()=>history.replaceState({...history.state,ndvY:window.scrollY},'')
  // Persist while the entry is active. pagehide can be too late for a reload.
  let restoring=true
  let pending:number | undefined
  function saveScroll(){
    if(restoring || pending!==undefined || selected.value)return
    pending=window.setTimeout(()=>{
      pending=undefined
      if(!restoring && !selected.value && y()!==window.scrollY)remember()
    },100)
  }
  useEventListener(window,'scroll',saveScroll,{passive:true})
  let generation=0
  const restore=async(top:number)=>{
    const version=++generation
    restoring=true
    window.clearTimeout(pending)
    pending=undefined
    await nextTick()
    if(version!==generation)return
    window.scrollTo(0,top)
    requestAnimationFrame(()=>{
      if(version!==generation)return
      window.scrollTo(0,top)
      restoring=false
    })
  }
  function commit(next:Route,replace=false,top=0){
    if(!replace)remember()
    const state={ndvY:top,ndvModal:!!next.art}
    if(replace)history.replaceState(state,'',href(next))
    else history.pushState(state,'',href(next))
    route.value=next
    void restore(top)
  }
  // Give a shared preview its own parent entry, even on a fresh tab.
  if(selected.value && !history.state?.ndvModal){
    history.replaceState({ndvY:0},'',href({...route.value,art:undefined}))
    history.pushState({ndvY:0,ndvModal:true},'',href(route.value))
  }
  onMounted(()=>restore(y()))
  useEventListener(window,'beforeunload',remember)
  useEventListener(window,'popstate',()=>{
    route.value=parse()
    searching.value=!!route.value.query
    void restore(y())
  })
  function navigate(name:string, tag='All'){
    searching.value=false
    const next={criteria:defaults(),page:name,tag,query:'',collection:name==='Collections'&&tag!=='All'}
    if(href(next)===href(route.value))return window.scrollTo(0,0)
    commit(next)
  }
  const query=computed({
    get:()=>route.value.query,
    set:(value:string)=>{
      const next={...route.value,query:value}
      commit(next,!!route.value.query)
    }
  })
  const filter=computed({
    get:()=>route.value.tag,
    set:(tag:string)=>{
      if(tag===route.value.tag)return
      if(collection.value && tag==='All')return navigate('Collections')
      commit({...route.value,tag},false,window.scrollY)
    }
  })
  const criteria=computed(()=>route.value.criteria)
  function apply(tag:string, options:Criteria, clearQuery=false){
    const next={...route.value,tag,criteria:options,query:clearQuery?'':route.value.query}
    if(href(next)!==href(route.value))commit(next,false,window.scrollY)
  }
  function open(art:Wallpaper){ commit({...route.value,art},!!selected.value,selected.value ? y() : window.scrollY) }
  function close(){ if(selected.value)history.back() }
  const scope=computed(()=>route.value.scope||'')
  function switchScope(value:string){
    searching.value=false
    commit({...route.value,scope:value,criteria:defaults(),query:'',tag:'All'})
  }
  return {scope,switchScope,criteria,apply,page,selected,collection,query,filter,searching,navigate,open,close}
}
