const {createApp,ref,computed} = Vue
const icons = {
  Home:'M3 10 12 3 21 10V21H15V14H9V21H3Z',
  Wallpapers:'M3 4H21V20H3ZM3 17 9 11 14 16 17 13 21 17M16 8h.1',
  Collections:'M2 8 12 3 22 8 12 13ZM2 12 12 17 22 12M2 16 12 21 22 16',
  Favorites:'M12 21 3 12C-3 5 6-1 12 6 18-1 27 5 21 12Z',
  search:'M17 17 22 22M19 11A8 8 0 1 1 3 11 8 8 0 1 1 19 11',
  panel:'M2 4H22V20H2ZM9 4V20'
}
createApp({
  components:{Icon:{props:['name'],setup:()=>({icons}),template:'<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path :d="icons[name]"/></svg>'}},
  setup(){
    const names = ['Moonveil','Crimson Rose','Verdant Crown','Foxfire','Solar Bloom','Frostfall','Red Eclipse','Astral Veil']
    const tags = ['All','Celestial','Gothic','Nature','Myth']
    const themes = [1,2,3,4,1,3,2,4]
    const pages = ['Home','Wallpapers','Collections','Favorites']
    const dense = ref(false), start = ref(0)
    function toggle(){
      compact.value=!compact.value
      try { localStorage.setItem('ndv.compact',String(compact.value)) } catch {}
    }
    function step(d){
      current.value=(current.value+d+names.length)%names.length
    }
    function swipe(end){
      if(Math.abs(end-start.value)>55) step(end<start.value?1:-1)
    }
    const readPage = ()=>pages.find(p=>location.hash==='#'+p)||'Home'
    const page = ref(readPage()), compact = ref(false), searching = ref(false), query = ref('')
    try {compact.value=localStorage.getItem('ndv.compact')==='true'} catch {}
    const saved = computed(()=>page.value==='Favorites')
    function reset(){
      filter.value='All'
      query.value=''
      searching.value=false
      window.scrollTo(0,0)
    }
    function collection(tag){
      location.hash='Wallpapers'
      page.value='Wallpapers'
      reset()
      filter.value=tag
    }
    window.addEventListener('hashchange',()=>{
      if(page.value!==readPage()) reset()
      page.value=readPage()
    })
    const src = n => './art'+n+'.webp'
    const current = ref(0), likes = ref([]), filter = ref('All')
    const selected = ref(null), preview = ref(null), position = ref(50), clock = ref(true)
    try {likes.value = JSON.parse(localStorage.getItem('ndv.saved') || '[]')} catch {}
    const visible = computed(()=>themes.map((_,n)=>n).filter(n=>
      (names[n]+" "+tags[themes[n]]).toLowerCase().includes(query.value.trim().toLowerCase()) && (!saved.value || likes.value.includes(n)) && (filter.value==='All'||tags[themes[n]]===filter.value)))
    function like(n){
      likes.value = likes.value.includes(n)?likes.value.filter(id=>id!==n):[...likes.value,n]
      try {localStorage.setItem('ndv.saved',JSON.stringify(likes.value))} catch {}
    }
    function open(n){
      selected.value = n
      position.value = 50
      preview.value.showModal()
    }
    async function download(){
      const img = preview.value.querySelector('img')
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.height = img.naturalHeight
      canvas.width = Math.round(canvas.height*9/19.5)
      const x = (img.naturalWidth-canvas.width)*position.value/100
      canvas.getContext('2d').drawImage(img,-x,0)
      const link = document.createElement('a')
      link.download = names[selected.value]+'.jpg'
      link.href = canvas.toDataURL('image/jpeg',.96)
      link.click()
    }
    return {names,tags,src,current,saved,likes,filter,selected,preview,position,clock,visible,like,open,download,
      pages,page,themes,compact,searching,query,reset,collection,step,dense,start,swipe,toggle}
  }
}).mount('#app')