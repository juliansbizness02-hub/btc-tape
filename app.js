/* Tapeline: view-only live round tape. Public data only. No keys, no orders. */
(function(){
'use strict';
const CB_REST='https://api.exchange.coinbase.com', CB_WS='wss://ws-feed.exchange.coinbase.com', KR_WS='wss://ws.kraken.com/v2';
const GAMMA='https://gamma-api.polymarket.com', CLOB='https://clob.polymarket.com';
const ASSETS={btc:{sym:'BTC',cb:'BTC-USD',kr:'BTC/USD',name:'bitcoin',short:'btc'},eth:{sym:'ETH',cb:'ETH-USD',kr:'ETH/USD',name:'ethereum',short:'eth'}};
const TABS=[
 {k:'btc5',a:'btc',len:300,label:'BTC 5 MIN'},{k:'btc15',a:'btc',len:900,label:'BTC 15 MIN'},{k:'btc1h',a:'btc',len:3600,label:'BTC 1 HOUR'},
 {k:'eth5',a:'eth',len:300,label:'ETH 5 MIN'},{k:'eth15',a:'eth',len:900,label:'ETH 15 MIN'}];
const VIEWS=[{k:'round',l:'This round'},{k:'30s',l:'30s',w:30,fine:1},{k:'1m',l:'1m',w:60,fine:2},{k:'2m',l:'2m',w:120,fine:5},{k:'5m',l:'5m',w:300,fine:10},
 {k:'10m',l:'10m',w:600,fine:15},{k:'30m',l:'30m',w:1800,fine:60},{k:'60m',l:'60m',w:3600,fine:60},{k:'24h',l:'24h',w:86400,fine:900}];
const FINE_ROUND={300:10,900:15,3600:60}, ZONE={300:30,900:60,3600:300};
const $=id=>document.getElementById(id);
const store={get(k,d){try{const v=localStorage.getItem('tapeline.'+k);return v===null?d:JSON.parse(v);}catch(e){return d;}},set(k,v){try{localStorage.setItem('tapeline.'+k,JSON.stringify(v));}catch(e){}}};
const st={tab:store.get('tab','btc5'),view:store.get('view','round'),tg:store.get('tg',{zones:true,levels:true,chart:true}),spend:store.get('spend',5)};
if(!TABS.find(t=>t.k===st.tab))st.tab='btc5'; if(!VIEWS.find(v=>v.k===st.view))st.view='round';

let skew=0; const nowS=()=>(Date.now()+skew)/1000;
function mkAsset(a){return{a,cb:a.cb,ticks:[],ids:new Set(),last:null,lastT:0,krLast:null,krT:0,c1:new Map(),c15:new Map(),dayH:null,dayL:null,weekH:null,ready:false,seeded:false,sig:null,sigT:0};}
const D={btc:mkAsset(ASSETS.btc),eth:mkAsset(ASSETS.eth)};

/* ---------- formatting ---------- */
const fmtP=(p,d=2)=>p==null||isNaN(p)?'—':'$'+p.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const fmtCount=s=>{s=Math.max(0,Math.ceil(s));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return h?`${h}:${String(m).padStart(2,'0')}:${String(x).padStart(2,'0')}`:`${m}:${String(x).padStart(2,'0')}`;};
const cents=p=>p==null?'—':Math.round(p*100)+'¢';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function ncdf(z){const t=1/(1+0.2316419*Math.abs(z));const d=0.3989423*Math.exp(-z*z/2);let p=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));return z>0?1-p:p;}

/* ---------- data ---------- */
async function jget(url,ms=6000,opts){const ac=new AbortController();const to=setTimeout(()=>ac.abort(),ms);try{const r=await fetch(url,Object.assign({signal:ac.signal},opts));if(!r.ok)throw new Error('HTTP '+r.status);return r;}finally{clearTimeout(to);}}
const jj=async(u,ms)=>(await jget(u,ms)).json();
function parseT(s){return Date.parse(String(s).replace(/(\.\d{3})\d+/,'$1'))/1000;}

function bump(map,step,t,p){
  const k=Math.floor(t/step)*step; let c=map.get(k);
  if(!c){let pk=-1;for(const key of map.keys())if(key>pk&&key<k)pk=key; const prev=pk>=0?map.get(pk):null;const o=prev?prev.close:p;c={time:k,open:o,high:Math.max(o,p),low:Math.min(o,p),close:p};map.set(k,c);}
  else{if(p>c.high)c.high=p;if(p<c.low)c.low=p;c.close=p;}
}
function addTick(A,p,t,v,buy,id,live){
  if(id!=null){if(A.ids.has(id))return;A.ids.add(id);}
  A.ticks.push({t,p,v,buy,id});
  if(live){A.last=p;A.lastT=Date.now();bump(A.c1,60,t,p);bump(A.c15,900,t,p);
    if(A.dayH==null||p>A.dayH)A.dayH=p; if(A.dayL==null||p<A.dayL)A.dayL=p; if(A.weekH==null||p>A.weekH)A.weekH=p;}
}
async function seedAsset(key){
  const A=D[key];
  try{
    const [c1,c15,dl]=await Promise.all([jj(`${CB_REST}/products/${A.cb}/candles?granularity=60`),jj(`${CB_REST}/products/${A.cb}/candles?granularity=900`),jj(`${CB_REST}/products/${A.cb}/candles?granularity=86400`)]);
    c1.forEach(c=>{if(!A.c1.has(c[0]))A.c1.set(c[0],{time:c[0],open:c[3],high:c[2],low:c[1],close:c[4]});else{const e=A.c1.get(c[0]);e.open=c[3];e.high=Math.max(e.high,c[2]);e.low=Math.min(e.low,c[1]);}});
    c15.forEach(c=>{const e=A.c15.get(c[0]);if(!e)A.c15.set(c[0],{time:c[0],open:c[3],high:c[2],low:c[1],close:c[4]});else{e.open=c[3];e.high=Math.max(e.high,c[2]);e.low=Math.min(e.low,c[1]);}});
    dl.sort((a,b)=>a[0]-b[0]);const w=dl.slice(-7);
    if(w.length){const td=dl[dl.length-1];A.dayH=Math.max(td[2],A.dayH??0);A.dayL=Math.min(td[1],A.dayL??1e12);A.weekH=Math.max(...w.map(c=>c[2]),A.weekH??0);}
    if(A.last==null){const lk=Math.max(...c1.map(c=>c[0]));A.last=c1.find(c=>c[0]===lk)[4];A.lastT=Date.now();}
    A.ready=true;
  }catch(e){console.warn('seed candles',key,e);}
  // trade history for sub-minute candles + pressure
  try{
    let after=null;const seed=[];
    for(let i=0;i<5;i++){
      const r=await jget(`${CB_REST}/products/${A.cb}/trades?limit=1000`+(after?`&after=${after}`:''));
      const arr=await r.json(); if(!arr.length)break;
      arr.forEach(x=>seed.push({id:x.trade_id,t:parseT(x.time),p:+x.price,v:+x.size,buy:x.side==='sell'}));
      after=arr[arr.length-1].trade_id;
    }
    seed.forEach(x=>{if(!A.ids.has(x.id)){A.ids.add(x.id);A.ticks.push({t:x.t,p:x.p,v:x.v,buy:x.buy,id:x.id});}});
    A.ticks.sort((a,b)=>a.t-b.t);
  }catch(e){console.warn('seed trades',key,e);}
  A.seeded=true;
}
function pruneTicks(){for(const k in D){const A=D[k];const cut=nowS()-45*60;let i=0;while(i<A.ticks.length&&A.ticks[i].t<cut){A.ids.delete(A.ticks[i].id);i++;}if(i)A.ticks.splice(0,i);}}

/* ---------- websockets ---------- */
let cbWs,cbBack=1000,cbMsg=0;
function connectCB(){
  try{cbWs=new WebSocket(CB_WS);}catch(e){return setTimeout(connectCB,3000);}
  cbWs.onopen=()=>{cbBack=1000;cbWs.send(JSON.stringify({type:'subscribe',product_ids:[ASSETS.btc.cb,ASSETS.eth.cb],channels:['ticker','matches']}));};
  cbWs.onmessage=ev=>{cbMsg=Date.now();let m;try{m=JSON.parse(ev.data);}catch(e){return;}
    const A=m.product_id===ASSETS.btc.cb?D.btc:m.product_id===ASSETS.eth.cb?D.eth:null;if(!A)return;
    if(m.type==='match'||m.type==='last_match'){addTick(A,+m.price,parseT(m.time),+m.size,m.side==='sell',m.trade_id,true);}
    else if(m.type==='ticker'&&m.price){A.last=+m.price;A.lastT=Date.now();}};
  cbWs.onclose=()=>{setTimeout(connectCB,cbBack);cbBack=Math.min(cbBack*2,15000);};
  cbWs.onerror=()=>{try{cbWs.close();}catch(e){}};
}
let krWs,krBack=1000;
function connectKR(){
  try{krWs=new WebSocket(KR_WS);}catch(e){return setTimeout(connectKR,5000);}
  krWs.onopen=()=>{krBack=1000;krWs.send(JSON.stringify({method:'subscribe',params:{channel:'ticker',symbol:[ASSETS.btc.kr,ASSETS.eth.kr]}}));};
  krWs.onmessage=ev=>{let m;try{m=JSON.parse(ev.data);}catch(e){return;}
    if(m.channel==='ticker'&&m.data)m.data.forEach(d=>{const A=d.symbol===ASSETS.btc.kr?D.btc:d.symbol===ASSETS.eth.kr?D.eth:null;if(A&&d.last){A.krLast=+d.last;A.krT=Date.now();}});};
  krWs.onclose=()=>{setTimeout(connectKR,krBack);krBack=Math.min(krBack*2,30000);};
  krWs.onerror=()=>{try{krWs.close();}catch(e){}};
}
setInterval(()=>{if(cbWs&&cbWs.readyState===1&&Date.now()-cbMsg>20000)try{cbWs.close();}catch(e){}},5000);

/* ---------- rounds, stats ---------- */
const tabOf=k=>TABS.find(t=>t.k===k);
const roundStart=(len,t=nowS())=>Math.floor(t/len)*len;
function lineFor(tab){const A=D[tab.a];const rs=roundStart(tab.len);const c=A.c1.get(rs);return c?c.open:(A.last);}
function sigmaRel(A){ // per sqrt(second), relative to price
  const n=Date.now();if(A.sig&&n-A.sigT<1000)return A.sig;
  let s=null;const t=nowS(),tk=A.ticks;
  if(tk.length&&tk[0].t<t-150){
    const start=Math.floor((t-600)/5)*5,bins=new Map();
    for(let i=tk.length-1;i>=0;i--){if(tk[i].t<start-5)break;const b=Math.floor(tk[i].t/5)*5;if(!bins.has(b))bins.set(b,tk[i].p);} // last price of each bin (iterating backwards keeps latest)
    const ks=[...bins.keys()].sort((a,b)=>a-b),r=[];let prev=null;
    for(const k of ks){const p=bins.get(k);if(prev!=null&&k>=start)r.push(Math.log(p/prev));prev=p;}
    if(r.length>=20)s=Math.sqrt(r.reduce((a,x)=>a+x*x,0)/r.length/5);
  }
  if(s==null){const ks=[...A.c1.keys()].sort((a,b)=>a-b).slice(-31);const r=[];for(let i=1;i<ks.length;i++)r.push(Math.log(A.c1.get(ks[i]).close/A.c1.get(ks[i-1]).close));
    s=r.length>=5?Math.sqrt(r.reduce((a,x)=>a+x*x,0)/r.length/60):0.00002;}
  A.sig=Math.max(s,2e-6);A.sigT=n;return A.sig;
}
function slope60(A){const t=nowS(),tk=A.ticks;if(!tk.length)return 0;let j=tk.length-1;while(j>0&&tk[j].t>t-60)j--;return(A.last-tk[j].p)/Math.max(10,t-tk[j].t);}
function model(tab){
  const A=D[tab.a];if(A.last==null||!A.ready)return null;const t=nowS(),rs=roundStart(tab.len),re=rs+tab.len,R=Math.max(0.5,re-t);
  const line=lineFor(tab),p=A.last,sR=p*sigmaRel(A)*Math.sqrt(R);
  const drift=clamp(slope60(A)*R*0.25,-0.5*sR,0.5*sR),mean=p+drift;
  return{line,p,R,sR,mean,up:clamp(ncdf((mean-line)/sR),0.01,0.99),rs,re};
}
function pressure(A){const t=nowS();let b=0,s=0,n=0;for(let i=A.ticks.length-1;i>=0;i--){const x=A.ticks[i];if(x.t<t-30)break;n++;if(x.buy)b+=x.v;else s+=x.v;}return{b,s,n,pct:b+s>0?b/(b+s):null};}
function rsi14(A){const ks=[...A.c1.keys()].sort((a,b)=>a-b).slice(-120);if(ks.length<16)return null;const cl=ks.map(k=>A.c1.get(k).close);
  let g=0,l=0;for(let i=1;i<=14;i++){const d=cl[i]-cl[i-1];if(d>0)g+=d;else l-=d;}g/=14;l/=14;
  for(let i=15;i<cl.length;i++){const d=cl[i]-cl[i-1];g=(g*13+Math.max(d,0))/14;l=(l*13+Math.max(-d,0))/14;}
  return l===0?100:100-100/(1+g/l);}

/* ---------- odds (Polymarket) ---------- */
const markets={},odds={},oddsBusy={},oddsAt={};
function slugFor(tab,rs){
  const a=ASSETS[tab.a];
  if(tab.len===3600){const p=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'long',day:'numeric',hour:'numeric',hour12:true}).formatToParts(new Date(rs*1000));
    const g=t=>p.find(x=>x.type===t).value;return`${a.name}-up-or-down-${g('month').toLowerCase()}-${g('day')}-${g('hour')}${g('dayPeriod').toLowerCase()}-et`;}
  return`${a.short}-updown-${tab.len/60}m-${rs}`;
}
async function getMarket(slug,rs,len){
  const m=markets[slug];if(m&&(m.ok||Date.now()-m.t<6000))return m;
  const rec={t:Date.now(),ok:false};markets[slug]=rec;
  try{const ev=(await jj(`${GAMMA}/events?slug=${encodeURIComponent(slug)}`))[0];if(!ev)throw new Error('no market');const mk=ev.markets[0];
    const endT=Date.parse(mk.endDate||ev.endDate)/1000;if(mk.closed||mk.active===false||Math.abs(endT-(rs+len))>90)throw new Error('market not current');
    const ids=JSON.parse(mk.clobTokenIds),oc=JSON.parse(mk.outcomes);const ui=oc.findIndex(x=>/^up$/i.test(x)),di=oc.findIndex(x=>/^down$/i.test(x));
    rec.up=ids[ui<0?0:ui];rec.down=ids[di<0?1:di];rec.title=ev.title;rec.prices=mk.outcomePrices?JSON.parse(mk.outcomePrices).map(Number):null;rec.ok=true;
  }catch(e){rec.err=String(e);}
  return rec;
}
async function bestAsk(tok){const b=await jj(`${CLOB}/book?token_id=${tok}`,5000);const a=(b.asks||[]).map(x=>+x.price).filter(x=>x>0);const bd=(b.bids||[]).map(x=>+x.price);return{ask:a.length?Math.min(...a):null,bid:bd.length?Math.max(...bd):null};}
async function pollOdds(tab,force){
  const k=tab.k;if(oddsBusy[k])return;const gap=(k===st.tab)?2000:8000;if(!force&&Date.now()-(oddsAt[k]||0)<gap)return;
  oddsBusy[k]=true;oddsAt[k]=Date.now();
  try{const rs=roundStart(tab.len),slug=slugFor(tab,rs),m=await getMarket(slug,rs,tab.len);
    if(!m.ok){odds[k]={src:'model',slug,t:Date.now(),err:m.err};return;}
    const [u,d]=await Promise.all([bestAsk(m.up),bestAsk(m.down)]);
    odds[k]={src:'pm',slug,up:u.ask,down:d.ask,upBid:u.bid,downBid:d.bid,t:Date.now(),title:m.title,rs};
  }catch(e){odds[k]={src:'model',slug:null,t:Date.now(),err:String(e)};}
  finally{oddsBusy[k]=false;}
}
function oddsFor(tab){ // {up,down,src,link,modelUp}
  const md=model(tab),o=odds[tab.k],fresh=o&&o.src==='pm'&&Date.now()-o.t<15000&&o.rs===roundStart(tab.len)&&o.up!=null&&o.down!=null;
  if(fresh)return{up:o.up,down:o.down,src:'pm',link:'https://polymarket.com/event/'+o.slug,modelUp:md&&md.up};
  return{up:md?md.up:null,down:md?1-md.up:null,src:'model',why:(o&&o.src==='pm')?'Polymarket book empty':'no live Polymarket market',link:'https://polymarket.com/crypto/'+(tab.len===300?'5M':tab.len===900?'15M':'hourly'),modelUp:md&&md.up};
}

/* ---------- UI: tabs, views, toggles, chips ---------- */
const tabsEl=$('tabs');
TABS.forEach(t=>{const b=document.createElement('button');b.className='tab';b.id='tab-'+t.k;b.innerHTML=`<span>${t.label}</span><span class="c"></span>`;b.onclick=()=>{st.tab=t.k;store.set('tab',t.k);syncUI();pollOdds(t,true);updateChart(true);frame();};tabsEl.appendChild(b);});
const viewsEl=$('views');
VIEWS.forEach(v=>{const b=document.createElement('button');b.textContent=v.l;b.dataset.k=v.k;b.onclick=()=>{st.view=v.k;store.set('view',v.k);syncUI();updateChart(true);};viewsEl.appendChild(b);});
document.querySelectorAll('#toggles button').forEach(b=>b.onclick=()=>{const k=b.dataset.t;st.tg[k]=!st.tg[k];store.set('tg',st.tg);syncUI();updateChart(true);});
const chipsEl=$('chips');[[0.05,'5¢'],[0.25,'25¢'],[0.5,'50¢'],[1,'$1'],[5,'$5'],[10,'$10']].forEach(([v,l])=>{const b=document.createElement('button');b.textContent=l;b.dataset.v=v;b.onclick=()=>{st.spend=v;store.set('spend',v);$('spend').value=v;syncUI();frame();};chipsEl.appendChild(b);});
$('spend').value=st.spend;
$('spend').addEventListener('input',e=>{const v=parseFloat(e.target.value.replace(/[^0-9.]/g,''));st.spend=isNaN(v)?0:v;store.set('spend',st.spend);syncUI();frame();});
function syncUI(){
  TABS.forEach(t=>$('tab-'+t.k).classList.toggle('act',t.k===st.tab));
  viewsEl.querySelectorAll('button').forEach(b=>b.classList.toggle('act',b.dataset.k===st.view));
  document.querySelectorAll('#toggles button').forEach(b=>b.classList.toggle('on',!!st.tg[b.dataset.t]));
  chipsEl.querySelectorAll('button').forEach(b=>b.classList.toggle('act',Math.abs(+b.dataset.v-st.spend)<1e-9));
}

/* ---------- chart ---------- */
const chartEl=$('chart'),ov=$('overlay'),octx=ov.getContext('2d');
const LW=window.LightweightCharts;
let chart,candleS,lineS,emaS,V=null,extra=null;
const tfmt=(t,step)=>{const d=new Date(t*1000);const h=String(d.getHours()).padStart(2,'0'),m=String(d.getMinutes()).padStart(2,'0');return step<60?`${h}:${m}:${String(d.getSeconds()).padStart(2,'0')}`:`${h}:${m}`;};
function initChart(){
  if(!LW){$('chartMsg').textContent='chart library failed to load';return;}
  chart=LW.createChart(chartEl,{autoSize:true,layout:{background:{type:'solid',color:'#0c1018'},textColor:'#8a94a6',fontSize:11},
    grid:{vertLines:{color:'#121823'},horzLines:{color:'#121823'}},rightPriceScale:{borderColor:'#1e2633',scaleMargins:{top:0.14,bottom:0.14}},
    timeScale:{borderColor:'#1e2633',timeVisible:true,secondsVisible:true,rightOffset:0,tickMarkFormatter:t=>tfmt(t,V?V.step:60)},
    localization:{timeFormatter:t=>tfmt(t,V?V.step:60)},handleScroll:false,handleScale:false,crosshair:{mode:0}});
  const asi=orig=>{const r=orig();if(!extra)return r;if(!r)return{priceRange:{minValue:extra[0],maxValue:extra[1]}};r.priceRange.minValue=Math.min(r.priceRange.minValue,extra[0]);r.priceRange.maxValue=Math.max(r.priceRange.maxValue,extra[1]);return r;};
  candleS=chart.addCandlestickSeries({upColor:'#22c55e',downColor:'#ef4444',borderUpColor:'#22c55e',borderDownColor:'#ef4444',wickUpColor:'#22c55e',wickDownColor:'#ef4444',autoscaleInfoProvider:asi,priceLineVisible:false});
  lineS=chart.addLineSeries({color:'#cbd5e1',lineWidth:2,autoscaleInfoProvider:asi,priceLineVisible:false,lastValueVisible:true,crosshairMarkerVisible:false});
  emaS=chart.addLineSeries({color:'#f59e0b',lineWidth:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
  new ResizeObserver(()=>{sizeOverlay();drawOverlay();}).observe(chartEl);
  sizeOverlay();
}
function sizeOverlay(){const r=chartEl.getBoundingClientRect(),dpr=window.devicePixelRatio||1;ov.width=Math.round(r.width*dpr);ov.height=Math.round(r.height*dpr);octx.setTransform(dpr,0,0,dpr,0,0);}

function gapFill(map,step,from,to){const out=[];let prev=null;for(let k=from;k<=to;k+=step){const c=map.get(k);if(c){out.push(c);prev=c;}else if(prev){out.push({time:k,open:prev.close,high:prev.close,low:prev.close,close:prev.close});}}return out;}
function tickCandles(A,step,ws,t){
  const tk=A.ticks;if(!tk.length)return[];
  const start=Math.floor(Math.max(ws,tk[0].t)/step)*step;
  let lo=0,hi=tk.length;while(lo<hi){const m=(lo+hi)>>1;if(tk[m].t<start)lo=m+1;else hi=m;}
  const map=new Map();let prevClose=lo>0?tk[lo-1].p:null,cur=null;
  for(let i=lo;i<tk.length;i++){const x=tk[i],k=Math.floor(x.t/step)*step;
    if(!cur||cur.time!==k){if(cur)prevClose=cur.close;const o=prevClose==null?x.p:prevClose;cur={time:k,open:o,high:Math.max(o,x.p),low:Math.min(o,x.p),close:x.p};map.set(k,cur);}
    else{if(x.p>cur.high)cur.high=x.p;if(x.p<cur.low)cur.low=x.p;cur.close=x.p;}}
  return gapFill(map,step,start,Math.floor(t/step)*step);
}
function buildView(){
  const tab=tabOf(st.tab),A=D[tab.a],vw=VIEWS.find(v=>v.k===st.view),t=nowS(),round=vw.k==='round';
  const rs=roundStart(tab.len),re=rs+tab.len;
  const w=round?tab.len:vw.w;let step=round?FINE_ROUND[tab.len]:vw.fine;
  const ws=round?rs:t-w,we=round?re:t+w*0.07;
  if(step<60&&w>=300&&(!A.ticks.length||A.ticks[0].t>ws+step*3))step=60;
  let candles;
  if(step<60)candles=tickCandles(A,step,ws,t);
  else if(step===60){const from=Math.max(Math.floor(ws/60)*60,Math.min(...A.c1.keys()));candles=gapFill(A.c1,60,from,Math.floor(t/60)*60);}
  else{const from=Math.max(Math.floor(ws/900)*900,Math.min(...A.c15.keys()));candles=gapFill(A.c15,900,from,Math.floor(t/900)*900);}
  return{tab,A,vw,round,rs,re,ws,we,step,candles,t0:candles.length?candles[0].time:0};
}
function ema(vals,n){const k=2/(n+1);let e=null;return vals.map(v=>e=(e==null?v:v*k+e*(1-k)));}
function tagsFor(v){
  const c=v.candles,out=[];if(c.length<3||!v.line)return out;const price=v.A.last,minBody=price*0.00004;
  const start=Math.max(1,c.length-14);
  const bodies=c.slice(-20).map(x=>Math.abs(x.close-x.open)).filter(b=>b>=minBody);const avg=bodies.length?bodies.reduce((a,b)=>a+b,0)/bodies.length:0;
  for(let i=start;i<c.length;i++){
    const x=c[i],p=c[i-1],body=Math.abs(x.close-x.open),pb=Math.abs(p.close-p.open);let txt=null,dir=0;
    if(pb>=minBody&&body>=minBody){
      if(p.close<p.open&&x.close>x.open&&x.open<=p.close&&x.close>=p.open){txt='BULL ENGULF ▲ LONG';dir=1;}
      else if(p.close>p.open&&x.close<x.open&&x.open>=p.close&&x.close<=p.open){txt='BEAR ENGULF ▼ SHORT';dir=-1;}
    }
    if(!txt&&avg>0&&body>=minBody&&body>=avg*2.4){if(x.close>x.open){txt='BIG BUY ▲ LONG';dir=1;}else{txt='BIG SELL ▼ SHORT';dir=-1;}}
    if(!txt)continue;
    const crossed=x.low<=v.line&&x.high>=v.line,near=Math.abs(x.close-v.line)<=price*0.0004;
    out.push({i,txt:txt+(crossed?' · CROSSED LINE':near?' · NEAR LINE':''),dir});
  }
  return out.slice(-2);
}
let lastData=0;
function updateChart(force){
  if(!chart)return;const A=D[tabOf(st.tab).a];
  if(!A.ready||A.last==null){$('chartMsg').textContent='loading '+tabOf(st.tab).a.toUpperCase()+' data…';$('chartMsg').classList.remove('hide');candleS.setData([]);lineS.setData([]);emaS.setData([]);V=null;return;}
  const v=buildView();if(!v.candles.length){$('chartMsg').textContent='waiting for data…';return;}
  const m=model(v.tab);v.line=lineFor(v.tab);v.m=m;v.sigR=A.last*sigmaRel(A);v.rsi=rsi14(A);
  v.tags=st.tg.chart?tagsFor(v):[];V=v;$('chartMsg').classList.add('hide');
  chart.applyOptions({timeScale:{tickMarkFormatter:t=>tfmt(t,v.step)}});
  const cs=v.candles;
  if(st.tg.chart){candleS.setData(cs);lineS.setData([]);}else{candleS.setData([]);lineS.setData(cs.map(c=>({time:c.time,value:c.close})));}
  const em=ema(cs.map(c=>c.close),20);emaS.setData(cs.map((c,i)=>({time:c.time,value:em[i]})));
  // autoscale extras
  let mn=Infinity,mx=-Infinity;cs.forEach(c=>{if(c.low<mn)mn=c.low;if(c.high>mx)mx=c.high;});
  const rng=Math.max(mx-mn,A.last*0.0001);let lo=mn,hi=mx;
  if(v.line&&(v.round||(v.line>mn-rng*0.6&&v.line<mx+rng*0.6))){lo=Math.min(lo,v.line);hi=Math.max(hi,v.line);}
  if(v.round&&st.tg.zones&&m){lo=Math.min(lo,m.mean-m.sR*1.15);hi=Math.max(hi,m.mean+m.sR*1.15);}
  const pad=(hi-lo)*0.04;extra=[lo-pad,hi+pad];
  const L=t=>(t-v.step/2-v.t0)/v.step;
  chart.timeScale().setVisibleLogicalRange({from:L(v.ws)-0.2,to:L(v.we)-0.5});
  drawOverlay();
}

/* ---------- overlay drawing ---------- */
function rr(c,x,y,w,h,r){c.beginPath();c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath();}
function drawOverlay(){
  const r=chartEl.getBoundingClientRect();octx.clearRect(0,0,r.width,r.height);
  if(!V||!chart)return;const v=V,S=st.tg.chart?candleS:lineS;
  const plotW=chart.timeScale().width(),plotH=r.height-(chart.timeScale().height?chart.timeScale().height():26);
  const ts=chart.timeScale(),n=v.candles.length,xa=ts.logicalToCoordinate(0),xb=ts.logicalToCoordinate(Math.max(0,n-1));
  const sp=n>1&&xa!=null&&xb!=null?(xb-xa)/(n-1):ts.options().barSpacing;
  const X=t=>xa==null?null:xa+((t-v.step/2-v.t0)/v.step)*sp;
  const Y=p=>S.priceToCoordinate(p);
  const c=octx;c.save();c.beginPath();c.rect(0,0,plotW,plotH);c.clip();
  const pill=(x,y,txt,bg,fg,al='center',font='700 10px -apple-system,Segoe UI,sans-serif')=>{c.font=font;const w=c.measureText(txt).width+12,h=17;let rx=al==='center'?x-w/2:al==='right'?x-w:x;rx=clamp(rx,2,plotW-w-2);const ry=clamp(y-h/2,2,plotH-h-2);c.fillStyle=bg;rr(c,rx,ry,w,h,8);c.fill();c.fillStyle=fg;c.textBaseline='middle';c.textAlign='left';c.fillText(txt,rx+6,ry+h/2+0.5);return{x:rx,y:ry,w,h};};
  const nowT=nowS();
  // final zone
  if(v.round&&st.tg.zones){const zs=ZONE[v.tab.len],x1=X(v.re-zs),x2=X(v.re);if(x1!=null&&x2!=null){c.fillStyle='rgba(139,92,246,0.10)';c.fillRect(x1,0,x2-x1,plotH);c.strokeStyle='rgba(139,92,246,0.35)';c.setLineDash([3,4]);c.beginPath();c.moveTo(x1,0);c.lineTo(x1,plotH);c.stroke();c.setLineDash([]);
    c.fillStyle='rgba(180,160,255,0.85)';c.font='700 9px -apple-system,sans-serif';c.textAlign='right';c.textBaseline='top';c.fillText('FINAL '+(zs>=60?zs/60+'m':zs+'s'),x2-3,4);}}
  // cone
  if(v.round&&st.tg.zones&&v.m){const m=v.m,x0=X(nowT),x1=X(v.re),y0=Y(m.p);
    if(x0!=null&&x1!=null&&y0!=null&&x1>x0){const N=28,up1=[],lo1=[],up2=[],lo2=[],mid=[];
      for(let i=0;i<=N;i++){const f=i/N,t=nowT+(v.re-nowT)*f,sd=m.p*sigmaRel(v.A)*Math.sqrt(Math.max(0,t-nowT)),mu=m.p+(m.mean-m.p)*f,x=x0+(x1-x0)*f;
        up1.push([x,Y(mu+sd)]);lo1.push([x,Y(mu-sd)]);up2.push([x,Y(mu+2*sd)]);lo2.push([x,Y(mu-2*sd)]);mid.push([x,Y(mu)]);}
      const poly=(a,b,col)=>{c.beginPath();a.forEach((p,i)=>i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1]));for(let i=b.length-1;i>=0;i--)c.lineTo(b[i][0],b[i][1]);c.closePath();c.fillStyle=col;c.fill();};
      poly(up2,lo2,'rgba(79,140,255,0.10)');poly(up1,lo1,'rgba(79,140,255,0.24)');
      c.strokeStyle='rgba(120,170,255,0.55)';c.lineWidth=1;[up1,lo1].forEach(a=>{c.beginPath();a.forEach((p,i)=>i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1]));c.stroke();});
      c.strokeStyle='#dbe7ff';c.lineWidth=1.5;c.setLineDash([5,4]);c.beginPath();mid.forEach((p,i)=>i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1]));c.stroke();c.setLineDash([]);c.lineWidth=1;
      const e=mid[N];pill(e[0]-4,e[1],'proj '+fmtP(m.mean,0),m.mean>=m.line?'#14532d':'#7f1d1d','#fff','right');}}
  // levels
  const lvls=[];
  if(st.tg.levels){const A=v.A;if(A.weekH!=null)lvls.push({p:A.weekH,l:'Week high',col:'#f59e0b',dash:[2,4]});if(A.dayH!=null)lvls.push({p:A.dayH,l:'Day high',col:'#f472b6',dash:[6,4]});if(A.dayL!=null)lvls.push({p:A.dayL,l:'Day low',col:'#38bdf8',dash:[6,4]});}
  const used=[];
  lvls.forEach(L=>{const y=Y(L.p);if(y==null)return;const out=y<14?-1:y>plotH-14?1:0;const yy=clamp(y,10,plotH-34);
    if(!out){c.strokeStyle=L.col;c.globalAlpha=0.85;c.setLineDash(L.dash);c.beginPath();c.moveTo(0,yy);c.lineTo(plotW,yy);c.stroke();c.setLineDash([]);c.globalAlpha=1;}
    let ty=yy+(out?0:-9);if(used.some(u=>Math.abs(u-ty)<13))ty=ty+(out>0?-14:14);used.push(ty);
    c.font='700 10px -apple-system,sans-serif';c.fillStyle=L.col;c.textAlign='left';c.textBaseline='middle';c.fillText((out<0?'▲ ':out>0?'▼ ':'')+L.l+' '+fmtP(L.p,0),6,ty);});
  // line to beat
  if(v.line){const y=Y(v.line);if(y!=null){const yy=clamp(y,9,plotH-9);c.strokeStyle='#f1f5f9';c.lineWidth=1.3;c.setLineDash([7,5]);c.beginPath();c.moveTo(0,yy);c.lineTo(plotW,yy);c.stroke();c.setLineDash([]);c.lineWidth=1;
    pill(plotW-3,yy,'TO BEAT '+fmtP(v.line),'#f1f5f9','#0b0e14','right');}}
  // tags
  if(v.tags&&v.tags.length){const placed=[];v.tags.forEach(tg=>{const cd=v.candles[tg.i],x=X(cd.time+v.step/2);if(x==null)return;const y=Y(tg.dir<0?cd.high:cd.low);if(y==null)return;
    let ty=y+(tg.dir<0?-16:16);for(let k=0;k<4;k++){if(placed.some(p=>Math.abs(p-ty)<19))ty+=tg.dir<0?-19:19;}
    placed.push(ty);c.strokeStyle=tg.dir<0?'rgba(239,68,68,.6)':'rgba(34,197,94,.6)';c.beginPath();c.moveTo(x,y);c.lineTo(x,ty);c.stroke();
    pill(x,ty,tg.txt,tg.dir<0?'#7f1d1d':'#14532d','#fff','center','700 9px -apple-system,sans-serif');});}
  c.restore();
}

/* ---------- per-frame text UI ---------- */
function frame(){
  const t=nowS(),tab=tabOf(st.tab),A=D[tab.a];
  // live badge
  const live=Date.now()-cbMsg<8000;const lv=$('live');lv.textContent=live?'● LIVE':'● connecting';lv.className='live '+(live?'on':'off');
  // tabs
  TABS.forEach(tb=>{const o=oddsFor(tb),el=$('tab-'+tb.k).querySelector('.c');const R=roundStart(tb.len)+tb.len-t;
    el.innerHTML=(o.up!=null?`<span class="u ${o.up>=0.5?'g':'r'}">▲${cents(o.up)}</span> `:'')+fmtCount(R);});
  const m=model(tab);if(!m){$('delta').textContent='loading…';return;}
  const exRaw=(A.krLast!=null&&Date.now()-A.krT<20000)?(A.last+A.krLast)/2:A.last;
  const diff=A.last-m.line;const g=diff>=0;
  $('delta').textContent=(g?'+':'−')+fmtP(Math.abs(diff));$('delta').className='delta '+(g?'g':'r');
  $('deltaSub').textContent=g?'above the line':'below the line';
  const R=m.re-t;$('count').textContent=fmtCount(R);$('count').classList.toggle('hot',R<=ZONE[tab.len]);
  $('sBeat').textContent=fmtP(m.line);$('sNow').textContent=fmtP(A.last);$('sEx').textContent=fmtP(exRaw);
  const o=oddsFor(tab);
  $('oUp').textContent=cents(o.up);$('oDown').textContent=cents(o.down);
  const src=$('oSrc');if(o.src==='pm'){src.textContent=`Polymarket live · model ${Math.round(o.modelUp*100)}% up`;src.className='src pm';}else{src.textContent='model odds · '+o.why;src.className='src model';}
  // card
  $('cTitle').textContent=tab.label;const prog=clamp((t-m.rs)/tab.len,0,1);$('prog').style.width=(prog*100)+'%';
  $('cSub').textContent='ends '+new Date(m.re*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  const pr=pressure(A);
  if(pr.pct==null){$('pBuy').style.width='50%';$('pSell').style.width='50%';$('pBuyT').textContent='';$('pSellT').textContent='';$('pLbl').textContent='no trades';$('pLbl').className='plbl';}
  else{const b=Math.round(pr.pct*100);$('pBuy').style.width=b+'%';$('pSell').style.width=(100-b)+'%';$('pBuyT').textContent=b>=12?b+'%':'';$('pSellT').textContent=100-b>=12?(100-b)+'%':'';
    const l=b>=70?'strong buying':b>=57?'buying':b>43?'balanced':b>30?'selling':'strong selling';$('pLbl').textContent=l;$('pLbl').className='plbl '+(b>=57?'g':b<=43?'r':'');}
  $('pSub').textContent=`${tab.a.toUpperCase()} exchanges · 30 s · ${pr.n} trades`;
  // buy calculators
  const calc=(p)=>{if(!p||p<=0||!st.spend)return{sh:0,win:0};const sh=Math.floor(st.spend/p*100)/100;return{sh,win:sh};};
  const f=n=>n>=10?Math.floor(n).toLocaleString('en-US'):n.toFixed(2);
  const fw=n=>n>=10?'$'+Math.floor(n).toLocaleString('en-US'):'$'+n.toFixed(2);
  const cu=calc(o.up),cd=calc(o.down);
  $('buyUp').innerHTML=`BUY ▲ UP ${cents(o.up)}<small>${f(cu.sh)} shares · wins ${fw(cu.win)}</small>`;
  $('buyDown').innerHTML=`BUY ▼ DOWN ${cents(o.down)}<small>${f(cd.sh)} shares · wins ${fw(cd.win)}</small>`;
  $('buyUp').href=$('buyDown').href=o.link;
  // rsi
  if(V&&V.rsi!=null){const e=$('rsi');e.textContent='RSI '+Math.round(V.rsi);e.className='rsi'+(V.rsi>=70?' hi':V.rsi<=30?' lo':'');}
  drawOverlay();
}

/* ---------- boot ---------- */
async function boot(){
  syncUI();initChart();
  try{const r=await jj(`${CB_REST}/time`,4000);skew=r.epoch*1000-Date.now();}catch(e){}
  connectCB();connectKR();
  seedAsset('btc');seedAsset('eth');
  TABS.forEach(t=>pollOdds(t,true));
  setInterval(()=>TABS.forEach(t=>pollOdds(t)),1000);
  setInterval(frame,250);setInterval(()=>updateChart(),500);setInterval(pruneTicks,10000);
  window.__tape={D,st,odds,get chart(){return chart;},get V(){return V;},model,oddsFor};
}
boot();
})();
