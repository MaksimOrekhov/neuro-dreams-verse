const {createApp,ref,computed} = Vue
createApp({
  setup(){
    const names = ['Moonveil','Crimson Rose','Verdant Crown','Foxfire','Solar Bloom','Frostfall','Red Eclipse','Astral Veil']
    const tags = ['All','Celestial','Gothic','Nature','Myth']
    const themes = [1,2,3,4,1,3,2,4]
    const mode = new URLSearchParams(location.search).get('design')
    const src = n => './art'+n+'.webp'
    const current = ref(0), saved = ref(false), likes = ref([]), filter = ref('All')
    const selected = ref(null), preview = ref(null), position = ref(50), clock = ref(true)
    try {likes.value = JSON.parse(localStorage.getItem('ndv.saved') || '[]')} catch {}
    const visible = computed(()=>themes.map((_,n)=>n).filter(n=>
      (!saved.value || likes.value.includes(n)) && (filter.value==='All'||tags[themes[n]]===filter.value)))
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
      mode:['B','C'].includes(mode)?mode:'A',step:d=>current.value=(current.value+d+8)%8}
  }
}).mount('#app')