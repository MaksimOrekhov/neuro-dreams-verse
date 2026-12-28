import {chromium} from 'playwright'
const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']})
console.log(browser.version())
for(const width of [1440,390]){
 const page=await browser.newPage({viewport:{width,height:width===1440?900:844}})
 page.on('pageerror',err=>console.log(err.message))
 await page.addInitScript(()=>{Date.now=()=>Date.parse('2026-12-28T12:00:00Z')})
 await page.addInitScript(()=>{window.lcp=0;new PerformanceObserver(l=>window.lcp=l.getEntries().at(-1).startTime).observe({type:'largest-contentful-paint',buffered:true})})
 await page.goto('http://127.0.0.1:418'+process.argv[2]+'/neuro-dreams-verse/#/home')
 await page.waitForSelector('.seat',{timeout:5000})
 await page.waitForTimeout(1700)
 
 console.log("initial",width,await page.evaluate(()=>[window.lcp,performance.getEntriesByType('resource').filter(r=>r.name.includes('.webp')).reduce((a,r)=>a+r.encodedBodySize,0),document.querySelector('.position').textContent]))
 for (const kind of ['auto','manual','swipe']){
 console.log(width,kind,await page.evaluate(async kind=>{
 const deck=document.querySelector('.deck'),fan=document.querySelector('.fan')
 const tick=()=>new Promise(requestAnimationFrame)
 const samples=[]
 for(let i=0;i<(kind==='auto'?2:5);i++){
 let start=await tick(),last=start
 if(kind==='auto'){
 while(!deck.classList.contains('running')&&last-start<7100)last=await tick()
 }else if(kind==='manual')deck.querySelector('.next').click()
 else{
 const send=(el,type,x)=>el.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerType:'touch',pointerId:8,isPrimary:true,clientX:x,clientY:180}))
 send(fan,'pointerdown',300)
 for(let j=1;j<=7;j++){send(window,'pointermove',300-30*j);const t=await tick();samples.push(t-last);last=t}
 send(window,'pointerup',90)
 }
 do{const t=await tick();samples.push(t-last);last=t}while(deck.classList.contains('running')&&last-start<8500)
 await new Promise(r=>setTimeout(r,260))
 }
 samples.sort((a,b)=>a-b)
 if(samples.length<8)throw new Error("Missing transitions: "+kind);return [samples.length, Math.round(10000*samples.length/samples.reduce((a,b)=>a+b,0))/10,samples[Math.floor(.95*samples.length)],samples.reduce((a,b)=>a+Math.max(0,Math.round(b/16.667)-1),0),deck.dataset.slide]
 },kind))
 }
 await page.close()
}
await browser.close()
