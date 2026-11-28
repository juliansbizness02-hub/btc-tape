/* Tapeline v3: view-only live round tape + model signals. Public data only. No keys, no orders. */
(function(){
'use strict';
const CB_REST='https://api.exchange.coinbase.com',CB_WS='wss://ws-feed.exchange.coinbase.com',KR_WS='wss://ws.kraken.com/v2';
const GAMMA='https://gamma-api.polymarket.com',CLOB='https://clob.polymarket.com';
const ASSETS={btc:{sym:'BTC',cb:'BTC-USD',kr:'BTC/USD',dp:2},eth:{sym:'ETH',cb:'ETH-USD',kr:'ETH/USD',dp:2},sol:{sym:'SOL',cb:'SOL-USD',kr:'SOL/USD',dp:3},xrp:{sym:'XRP',cb:'XRP-USD',kr:'XRP/USD',dp:4},
  doge:{sym:'DOGE',cb:'DOGE-USD',kr:'DOGE/USD',dp:5},bnb:{sym:'BNB',cb:'BNB-USD',kr:null,dp:2},hype:{sym:'HYPE',cb:'HYPE-USD',kr:null,dp:3},zec:{sym:'ZEC',cb:'ZEC-USD',kr:'ZEC/USD',dp:2}};
const COIN={btc:{c:'#f7931a',dim:'rgba(247,147,26,.18)',ink:'#000'},eth:{c:'#7dd3fc',dim:'rgba(125,211,252,.18)',ink:'#000'},sol:{c:'#9945ff',dim:'rgba(153,69,255,.18)',ink:'#fff'},xrp:{c:'#1e6bff',dim:'rgba(30,107,255,.18)',ink:'#fff'},
  doge:{c:'#facc15',dim:'rgba(250,204,21,.18)',ink:'#000'},bnb:{c:'#ff5a1f',dim:'rgba(255,90,31,.18)',ink:'#fff'},hype:{c:'#00e8a8',dim:'rgba(0,232,168,.18)',ink:'#000'},zec:{c:'#e8c547',dim:'rgba(232,197,71,.18)',ink:'#000'}};
const TFS=[{k:'5m',len:300,l:'5 MIN',off:0},{k:'15m',len:900,l:'15 MIN',off:0},{k:'1h',len:3600,l:'1 HOUR',off:0},{k:'4h',len:14400,l:'4 HOUR',off:3600}];
const VIEWS=[{k:'round',l:'Round'},{k:'1m',l:'1m',w:60,fine:2},{k:'5m',l:'5m',w:300,fine:10},{k:'30m',l:'30m',w:1800,fine:60},{k:'24h',l:'24h',w:86400,fine:900}];
const FINE_ROUND={300:10,900:15,3600:60,14400:60},ZONE={300:30,900:60,3600:300,14400:600};
const TICK_CAP=9000,TICK_KEEP=45*60;
const $=id=>document.getElementById(id);
const store={get(k,d){try{const v=localStorage.getItem('tapeline.'+k);return v===null?d:JSON.parse(v);}catch(e){return d;}},set(k,v){try{localStorage.setItem('tapeline.'+k,JSON.stringify(v));}catch(e){}}};
const st={asset:store.get('asset','btc'),tf:store.get('tf','5m'),view:store.get('view','round'),tg:Object.assign({zones:true,levels:true,sigs:true,candles:false},store.get('tg',{}))};
if(!ASSETS[st.asset])st.asset='btc';if(!TFS.find(t=>t.k===st.tf))st.tf='5m';if(!VIEWS.find(v=>v.k===st.view))st.view='round';
let skew=0;const nowS=()=>(Date.now()+skew)/1000;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const fmtP=(p,d=2)=>p==null||isNaN(p)?'—':'$'+p.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const fmtCount=s=>{s=Math.max(0,Math.ceil(s));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return h?`${h}:${String(m).padStart(2,'0')}:${String(x).padStart(2,'0')}`:`${m}:${String(x).padStart(2,'0')}`;};
const cents=p=>p==null||isNaN(p)?'—':Math.round(p*100)+'¢';
function ncdf(z){const t=1/(1+0.2316419*Math.abs(z));const d=0.3989423*Math.exp(-z*z/2);const p=d*t*(0.3193815+t*(-0.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));return z>0?1-p:p;}
// write to DOM only when the value changed
const cache=new Map();
function setText(id,v){if(cache.get(id)===v)return;cache.set(id,v);$(id).textContent=v;}
function setCls(id,v){const k=id+'#c';if(cache.get(k)===v)return;cache.set(k,v);$(id).className=v;}
function setHtml(id,v){const k=id+'#h';if(cache.get(k)===v)return;cache.set(k,v);$(id).innerHTML=v;}

/* ================= rounds ================= */
const tfOf=k=>TFS.find(t=>t.k===k);
const roundStart=(tf,t=nowS())=>Math.floor((t-tf.off)/tf.len)*tf.len+tf.off;
window.TL={ASSETS,COIN,TFS,nowS,roundStart,fmtP,cents,fmtCount,st,setSel:null,D:null,rowInd:null,model:null,tfOf:null};

/* ================= data ================= */
function mkAsset(a){return{a,ticks:[],ids:new Set(),last:null,lastT:0,krLast:null,krT:0,c1:new Map(),c15:new Map(),dayH:null,dayL:null,weekH:null,ready:false,epoch:0,sig:null,sigT:0,seeded:false};}
const D={};for(const k in ASSETS)D[k]=mkAsset(ASSETS[k]);TL.D=D;
async function jget(url,ms=6000,opts){const ac=new AbortController();const to=setTimeout(()=>ac.abort(),ms);try{const r=await fetch(url,Object.assign({signal:ac.signal},opts));if(!r.ok)throw new Error('HTTP '+r.status);return r;}finally{clearTimeout(to);}}
const jj=async(u,ms,o)=>(await jget(u,ms,o)).json();
const parseT=s=>Date.parse(String(s).replace(/(\.\d{3})\d+/,'$1'))/1000;

function bump(map,step,t,p){
  const k=Math.floor(t/step)*step;let c=map.get(k);
  if(!c){let pk=-1;for(const key of map.keys())if(key>pk&&key<k)pk=key;const prev=pk>=0?map.get(pk):null;const o=prev?prev.close:p;c={time:k,open:o,high:Math.max(o,p),low:Math.min(o,p),close:p};map.set(k,c);}
  else{if(p>c.high)c.high=p;if(p<c.low)c.low=p;c.close=p;}
}
function addTick(A,p,t,v,buy,id,live){
  if(id!=null){if(A.ids.has(id))return false;A.ids.add(id);}
  const tk=A.ticks;tk.push({t,p,v,buy,id});
  if(tk.length>TICK_CAP){for(let i=0;i<tk.length-TICK_CAP+500;i++)A.ids.delete(tk[i].id);tk.splice(0,tk.length-TICK_CAP+500);}
  if(live){A.last=p;A.lastT=Date.now();bump(A.c1,60,t,p);if(A.c15.size)bump(A.c15,900,t,p);
    if(A.dayH==null||p>A.dayH)A.dayH=p;if(A.dayL==null||p<A.dayL)A.dayL=p;if(A.weekH==null||p>A.weekH)A.weekH=p;}
  return true;
}
function mergeCandles(map,rows){rows.forEach(c=>{const e=map.get(c[0]);if(!e)map.set(c[0],{time:c[0],open:c[3],high:c[2],low:c[1],close:c[4]});else{e.open=c[3];e.high=Math.max(e.high,c[2]);e.low=Math.min(e.low,c[1]);}});}
async function seedCandles(key){
  const A=D[key],cb=A.a.cb;
  const reqs=[jj(`${CB_REST}/products/${cb}/candles?granularity=60`)];if(!A.weekH)reqs.push(jj(`${CB_REST}/products/${cb}/candles?granularity=86400`));
  const [c1,dl]=await Promise.all(reqs);
  mergeCandles(A.c1,c1);
  if(dl&&dl.length){dl.sort((a,b)=>a[0]-b[0]);const w=dl.slice(-7),td=dl[dl.length-1];A.dayH=Math.max(td[2],A.dayH??0);A.dayL=Math.min(td[1],A.dayL??1e12);A.weekH=Math.max(...w.map(c=>c[2]),A.weekH??0);}
  if(A.last==null){const lk=Math.max(...c1.map(c=>c[0]));A.last=c1.find(c=>c[0]===lk)[4];A.lastT=Date.now();}
  A.ready=true;
}
async function seed15(key){const A=D[key];if(A.c15.size>40)return;try{mergeCandles(A.c15,await jj(`${CB_REST}/products/${A.a.cb}/candles?granularity=900`));cv.dirty=true;}catch(e){}}
async function seedTrades(key,ep){
  const A=D[key];let after=null;const seed=[];
  for(let i=0;i<5;i++){
    if(A.epoch!==ep)return;
    const arr=await jj(`${CB_REST}/products/${A.a.cb}/trades?limit=1000`+(after?`&after=${after}`:''));
    if(!arr.length)break;
    arr.forEach(x=>seed.push({id:x.trade_id,t:parseT(x.time),p:+x.price,v:+x.size,buy:x.side==='sell'}));
    after=arr[arr.length-1].trade_id;
  }
  if(A.epoch!==ep)return;
  seed.forEach(x=>{if(!A.ids.has(x.id)){A.ids.add(x.id);A.ticks.push({t:x.t,p:x.p,v:x.v,buy:x.buy,id:x.id});}});
  A.ticks.sort((a,b)=>a.t-b.t);
  if(A.ticks.length>TICK_CAP)A.ticks.splice(0,A.ticks.length-TICK_CAP);
  A.seeded=true;cv.dirty=true;
}
function activate(key){ // reset the trade buffer for the asset we now stream and re-seed it
  const A=D[key];A.epoch++;const ep=A.epoch;A.ticks=[];A.ids=new Set();A.seeded=false;A.sig=null;
  seedCandles(key).then(()=>{cv.dirty=true;}).catch(e=>console.warn('candles',e));
  seedTrades(key,ep).catch(e=>console.warn('trades',e));
  wsSwitch(key);
}

/* ---- websockets: only the active asset, ticks queued and drained once per frame ---- */
let cbWs=null,cbBack=1000,cbMsg=0,krWs=null,krBack=1000,wsWanted=true,subbed=null,krSubbed=null;const queue=[];
function cbSend(o){if(cbWs&&cbWs.readyState===1)cbWs.send(JSON.stringify(o));}
function krSend(o){if(krWs&&krWs.readyState===1)krWs.send(JSON.stringify(o));}
function wsSwitch(key){
  const a=ASSETS[key];
  if(subbed&&subbed!==a.cb)cbSend({type:'unsubscribe',product_ids:[subbed],channels:['matches']});
  cbSend({type:'subscribe',product_ids:[a.cb],channels:['matches']});subbed=a.cb;
  if(krSubbed&&krSubbed!==a.kr)krSend({method:'unsubscribe',params:{channel:'ticker',symbol:[krSubbed]}});
  if(a.kr){krSend({method:'subscribe',params:{channel:'ticker',symbol:[a.kr]}});krSubbed=a.kr;}else krSubbed=null;
}
function connectCB(){
  if(!wsWanted)return;
  try{cbWs=new WebSocket(CB_WS);}catch(e){return setTimeout(connectCB,3000);}
  const me=cbWs;
  me.onopen=()=>{cbBack=1000;subbed=null;cbSend({type:'subscribe',product_ids:[ASSETS[st.asset].cb],channels:['matches']});subbed=ASSETS[st.asset].cb;};
  me.onmessage=ev=>{cbMsg=Date.now();queue.push(ev.data);if(queue.length>2000)queue.splice(0,1000);};
  me.onclose=()=>{if(me===cbWs&&wsWanted){setTimeout(connectCB,cbBack);cbBack=Math.min(cbBack*2,15000);}};
  me.onerror=()=>{try{me.close();}catch(e){}};
}
function connectKR(){
  if(!wsWanted)return;
  try{krWs=new WebSocket(KR_WS);}catch(e){return setTimeout(connectKR,5000);}
  const me=krWs;
  me.onopen=()=>{krBack=1000;const a=ASSETS[st.asset];if(a.kr){krSend({method:'subscribe',params:{channel:'ticker',symbol:[a.kr]}});krSubbed=a.kr;}};
  me.onmessage=ev=>{let m;try{m=JSON.parse(ev.data);}catch(e){return;}
    if(m.channel==='ticker'&&m.data)m.data.forEach(d=>{const k=Object.keys(ASSETS).find(x=>ASSETS[x].kr===d.symbol);if(k&&d.last){D[k].krLast=+d.last;D[k].krT=Date.now();}});};
  me.onclose=()=>{if(me===krWs&&wsWanted){setTimeout(connectKR,krBack);krBack=Math.min(krBack*2,30000);}};
  me.onerror=()=>{try{me.close();}catch(e){}};
}
function drain(){
  if(!queue.length)return;
  const A=D[st.asset],prod=ASSETS[st.asset].cb;const batch=queue.splice(0,queue.length);
  for(const raw of batch){let m;try{m=JSON.parse(raw);}catch(e){continue;}
    if(m.product_id!==prod)continue;
    if(m.type==='match'||m.type==='last_match'){const p=+m.price,t=parseT(m.time);if(addTick(A,p,t,+m.size,m.side==='sell',m.trade_id,true))cvApply(p,t);}}
}
function pruneTicks(){const A=D[st.asset],cut=nowS()-TICK_KEEP;let i=0;const tk=A.ticks;while(i<tk.length&&tk[i].t<cut){A.ids.delete(tk[i].id);i++;}if(i)tk.splice(0,i);}

/* ================= model ================= */
function lineFor(tf,A){const c=A.c1.get(roundStart(tf));return c?c.open:A.last;}
function sigmaRel(A){
  const n=Date.now();if(A.sig&&n-A.sigT<2000)return A.sig;
  let s=null;const t=nowS(),tk=A.ticks;
  if(tk.length&&tk[0].t<t-150){
    const start=Math.floor((t-600)/5)*5,bins=new Map();
    for(let i=tk.length-1;i>=0;i--){if(tk[i].t<start-5)break;const b=Math.floor(tk[i].t/5)*5;if(!bins.has(b))bins.set(b,tk[i].p);}
    const ks=[...bins.keys()].sort((a,b)=>a-b),r=[];let prev=null;
    for(const k of ks){const p=bins.get(k);if(prev!=null&&k>=start)r.push(Math.log(p/prev));prev=p;}
    if(r.length>=20)s=Math.sqrt(r.reduce((a,x)=>a+x*x,0)/r.length/5);
  }
  if(s==null){const ks=[...A.c1.keys()].sort((a,b)=>a-b).slice(-31),r=[];for(let i=1;i<ks.length;i++)r.push(Math.log(A.c1.get(ks[i]).close/A.c1.get(ks[i-1]).close));
    s=r.length>=5?Math.sqrt(r.reduce((a,x)=>a+x*x,0)/r.length/60):0.00002;}
  A.sig=Math.max(s,2e-6);A.sigT=n;return A.sig;
}
// one pass over the last 60s of trades: pressure (30s), 30s avg price, price 60s ago
function flow(A){
  const t=nowS(),tk=A.ticks;let b=0,s=0,n=0,sum=0,cnt=0,p60=null;
  for(let i=tk.length-1;i>=0;i--){const x=tk[i];if(x.t<t-60){p60=x.p;break;}
    if(x.t>=t-30){n++;if(x.buy)b+=x.v;else s+=x.v;sum+=x.p;cnt++;}p60=x.p;}
  return{n,pct:b+s>0?b/(b+s):null,avg30:cnt?sum/cnt:null,p60};
}
function model(tf,A){
  if(!A.ready||A.last==null)return null;
  const t=nowS(),rs=roundStart(tf,t),re=rs+tf.len,R=Math.max(0.5,re-t),line=lineFor(tf,A),p=A.last,sR=p*sigmaRel(A)*Math.sqrt(R);
  const f=flow(A),slope=f.p60!=null?(p-f.p60)/60:0,drift=clamp(slope*R*0.25,-0.5*sR,0.5*sR);
  return{line,p,R,sR,mean:p+drift,up:clamp(ncdf((p-line)/sR),0.01,0.99),rs,re,flow:f};
}
function rsi14(A){const ks=[...A.c1.keys()].sort((a,b)=>a-b).slice(-120);if(ks.length<16)return null;const cl=ks.map(k=>A.c1.get(k).close);
  let g=0,l=0;for(let i=1;i<=14;i++){const d=cl[i]-cl[i-1];if(d>0)g+=d;else l-=d;}g/=14;l/=14;
  for(let i=15;i<cl.length;i++){const d=cl[i]-cl[i-1];g=(g*13+Math.max(d,0))/14;l=(l*13+Math.max(-d,0))/14;}
  return l===0?100:100-100/(1+g/l);}

/* ================= odds (active market only, every 4s) ================= */
const mkCache={};let odds=null,oddsBusy=false;
const slugFor=(key,tf,rs)=>`${ASSETS[key].sym.toLowerCase()}-updown-${tf.k}-${rs}`;
async function getMarket(slug,rs,len){
  const m=mkCache[slug];if(m&&(m.ok||Date.now()-m.t<6000))return m;
  const rec={t:Date.now(),ok:false};mkCache[slug]=rec;
  try{const ev=(await jj(`${GAMMA}/events?slug=${encodeURIComponent(slug)}`))[0];if(!ev)throw new Error('no market');const mk=ev.markets[0];
    const endT=Date.parse(mk.endDate||ev.endDate)/1000;if(mk.closed||mk.active===false||Math.abs(endT-(rs+len))>90)throw new Error('market not current');
    const ids=JSON.parse(mk.clobTokenIds),oc=JSON.parse(mk.outcomes);const ui=oc.findIndex(x=>/^up$/i.test(x)),di=oc.findIndex(x=>/^down$/i.test(x));
    rec.up=ids[ui<0?0:ui];rec.down=ids[di<0?1:di];rec.ok=true;
  }catch(e){rec.err=String(e);}
  return rec;
}
async function pollOdds(){
  if(oddsBusy||document.hidden)return;oddsBusy=true;
  const key=st.asset,tf=tfOf(st.tf),rs=roundStart(tf);
  try{const slug=slugFor(key,tf,rs),m=await getMarket(slug,rs,tf.len);
    if(!m.ok){odds={key,tf:tf.k,rs,src:'model',err:m.err,t:Date.now(),slug};return;}
    const body=JSON.stringify([{token_id:m.up,side:'SELL'},{token_id:m.up,side:'BUY'},{token_id:m.down,side:'SELL'},{token_id:m.down,side:'BUY'}]);
    const r=await jj(`${CLOB}/prices`,5000,{method:'POST',headers:{'content-type':'application/json'},body});
    const g=(id,s)=>{const v=r[id]&&r[id][s];return v==null?null:+v;};
    odds={key,tf:tf.k,rs,src:'pm',upAsk:g(m.up,'SELL'),upBid:g(m.up,'BUY'),downAsk:g(m.down,'SELL'),downBid:g(m.down,'BUY'),t:Date.now(),slug};
  }catch(e){odds={key,tf:tf.k,rs,src:'model',err:String(e),t:Date.now()};}
  finally{oddsBusy=false;}
}
function oddsNow(m){
  const o=odds,ok=o&&o.src==='pm'&&o.key===st.asset&&o.tf===st.tf&&o.rs===(m?m.rs:0)&&Date.now()-o.t<15000&&o.upAsk!=null&&o.downAsk!=null;
  const link='https://polymarket.com/event/'+(o&&o.slug?o.slug:slugFor(st.asset,tfOf(st.tf),roundStart(tfOf(st.tf))));
  if(ok){const mid=(o.upBid!=null?(o.upAsk+o.upBid)/2:o.upAsk);return{ok:true,upAsk:o.upAsk,upBid:o.upBid,downAsk:o.downAsk,downBid:o.downBid,mid,link};}
  return{ok:false,upAsk:m?m.up:null,downAsk:m?1-m.up:null,mid:m?m.up:null,link,why:(o&&o.src==='pm')?'Polymarket book empty':'no live Polymarket market'};
}

/* ================= chart view (incremental) ================= */
const chartEl=$('chart'),ovEl=$('overlay'),octx=ovEl.getContext('2d');const LW=window.LightweightCharts;
let chart,lineS,candleS,emaS;let extra=null;
const cv={key:'',step:60,t0:0,c:[],ema:[],dirty:true,from:0,round:false,ws:0,we:0,tfk:'',baseLen:0,rangeLen:-1,rs:0,re:0,line:null,asset:'',slideAt:0};
const tfmt=(t,step)=>{const d=new Date(t*1000);const h=String(d.getHours()).padStart(2,'0'),m=String(d.getMinutes()).padStart(2,'0');return step<60?`${h}:${m}:${String(d.getSeconds()).padStart(2,'0')}`:`${h}:${m}`;};
function initChart(){
  if(!LW){setText('chartMsg','chart library failed to load');return;}
  chart=LW.createChart(chartEl,{autoSize:true,layout:{background:{type:'solid',color:'#000000'},textColor:'#8b8398',fontSize:11},
    grid:{vertLines:{visible:false},horzLines:{color:'#141416'}},rightPriceScale:{borderVisible:false,scaleMargins:{top:0.16,bottom:0.14}},
    timeScale:{borderVisible:false,timeVisible:true,secondsVisible:true,rightOffset:0,tickMarkFormatter:t=>tfmt(t,cv.step)},
    localization:{timeFormatter:t=>tfmt(t,cv.step)},handleScroll:false,handleScale:false,crosshair:{mode:0,vertLine:{visible:false,labelVisible:false},horzLine:{visible:false,labelVisible:false}}});
  const asi=orig=>{const r=orig();if(!extra)return r;if(!r)return{priceRange:{minValue:extra[0],maxValue:extra[1]}};r.priceRange.minValue=Math.min(r.priceRange.minValue,extra[0]);r.priceRange.maxValue=Math.max(r.priceRange.maxValue,extra[1]);return r;};
  lineS=chart.addBaselineSeries({baseValue:{type:'price',price:1},topLineColor:'#22c55e',topFillColor1:'rgba(34,197,94,.28)',topFillColor2:'rgba(34,197,94,.02)',bottomLineColor:'#ef4444',bottomFillColor1:'rgba(239,68,68,.02)',bottomFillColor2:'rgba(239,68,68,.28)',lineWidth:2,autoscaleInfoProvider:asi,priceLineVisible:false,crosshairMarkerVisible:false});
  candleS=chart.addCandlestickSeries({upColor:'#22c55e',downColor:'#ef4444',borderUpColor:'#22c55e',borderDownColor:'#ef4444',wickUpColor:'#22c55e',wickDownColor:'#ef4444',autoscaleInfoProvider:asi,priceLineVisible:false});
  emaS=chart.addLineSeries({color:'rgba(245,158,11,.85)',lineWidth:1,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
  new ResizeObserver(()=>{sizeOverlay();drawOverlay();}).observe(chartEl);sizeOverlay();
}
function sizeOverlay(){const r=chartEl.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);ovEl.width=Math.round(r.width*dpr);ovEl.height=Math.round(r.height*dpr);octx.setTransform(dpr,0,0,dpr,0,0);}
const mainS=()=>st.tg.candles?candleS:lineS;

function gapFill(map,step,from,to){const out=[];let prev=null;for(let k=from;k<=to;k+=step){const c=map.get(k);if(c){out.push({time:c.time,open:c.open,high:c.high,low:c.low,close:c.close});prev=c;}else if(prev){out.push({time:k,open:prev.close,high:prev.close,low:prev.close,close:prev.close});}}return out;}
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
  const tf=tfOf(st.tf),A=D[st.asset],vw=VIEWS.find(v=>v.k===st.view),t=nowS(),round=vw.k==='round';
  const rs=roundStart(tf,t),re=rs+tf.len,w=round?tf.len:vw.w;let step=round?FINE_ROUND[tf.len]:vw.fine;
  const ws=round?rs:t-w,we=round?re:t+w*0.07;
  if(step<60&&w>=300&&(!A.ticks.length||A.ticks[0].t>ws+step*3))step=60;
  let candles;
  if(step<60)candles=tickCandles(A,step,ws,t);
  else if(step===60){const ks=[...A.c1.keys()];const from=Math.max(Math.floor(ws/60)*60,Math.min(...ks));candles=gapFill(A.c1,60,from,Math.floor(t/60)*60);}
  else{const ks=[...A.c15.keys()];const from=Math.max(Math.floor(ws/900)*900,ks.length?Math.min(...ks):0);candles=gapFill(A.c15,900,from,Math.floor(t/900)*900);}
  return{tf,A,round,rs,re,ws,we,step,candles};
}
const EMA_K=2/21;
function chartKey(){return st.asset+'|'+st.tf+'|'+st.view+'|'+(st.view==='round'?roundStart(tfOf(st.tf)):0)+'|'+(st.tg.candles?1:0);}
function rebuild(){
  if(!chart)return;const A=D[st.asset];
  if(!A.ready||A.last==null){setText('chartMsg','loading '+ASSETS[st.asset].sym+' data…');$('chartMsg').classList.remove('hide');return;}
  if(st.view==='24h')seed15(st.asset);
  const v=buildView();if(!v.candles.length){setText('chartMsg','waiting for data…');$('chartMsg').classList.remove('hide');cv.key='';return;}
  $('chartMsg').classList.add('hide');
  cv.key=chartKey();cv.dirty=false;cv.step=v.step;cv.c=v.candles;cv.t0=v.candles[0].time;cv.round=v.round;cv.ws=v.ws;cv.we=v.we;cv.rs=v.rs;cv.re=v.re;cv.tfk=v.tf.k;cv.asset=st.asset;
  cv.baseLen=v.candles.length;
  let e=null;cv.ema=cv.c.map(c=>e=(e==null?c.close:c.close*EMA_K+e*(1-EMA_K)));
  cv.line=lineFor(v.tf,A);
  lineS.applyOptions({baseValue:{type:'price',price:cv.line||A.last}});
  emaS.applyOptions({color:COIN[st.asset].c});
  if(st.tg.candles){candleS.setData(cv.c);lineS.setData([]);}else{candleS.setData([]);lineS.setData(cv.c.map(c=>({time:c.time,value:c.close})));}
  emaS.setData(cv.c.map((c,i)=>({time:c.time,value:cv.ema[i]})));
  cv.from=cv.c.length;cv.pending=false;setRange();setMarkers();
}
function Lx(t){return (t-cv.step/2-cv.t0)/cv.step;}
function setRange(){chart.timeScale().setVisibleLogicalRange({from:Lx(cv.ws)-0.2,to:Lx(cv.we)-0.5});cv.rangeLen=cv.c.length;}
// apply one trade to the last candle (no chart calls here, just memory)
function cvApply(p,t){
  if(!cv.c.length||cv.asset!==st.asset)return;
  const last=cv.c[cv.c.length-1],k=Math.floor(t/cv.step)*cv.step;
  if(k<last.time)return;
  if(k===last.time){if(p>last.high)last.high=p;if(p<last.low)last.low=p;last.close=p;cv.from=Math.min(cv.from,cv.c.length-1);cv.pending=true;}
  else{pushBuckets(k,p);}
}
function pushBuckets(k,p){
  let last=cv.c[cv.c.length-1];const cap=Math.floor((k-last.time)/cv.step);
  if(cap>400){cv.dirty=true;return;}
  for(let b=last.time+cv.step;b<=k;b+=cv.step){const o=last.close,price=(b===k&&p!=null)?p:o;
    const c={time:b,open:o,high:Math.max(o,price),low:Math.min(o,price),close:price};cv.c.push(c);cv.ema.push(c.close*EMA_K+cv.ema[cv.ema.length-1]*(1-EMA_K));last=c;}
  cv.from=Math.min(cv.from,cv.c.length-1-Math.max(0,cap));cv.pending=true;
}
function chartFlush(){
  if(!chart)return;
  if(cv.key!==chartKey()||cv.dirty||cv.asset!==st.asset){rebuild();drawOverlay();return;}
  if(!cv.c.length)return;
  const t=nowS(),nb=Math.floor(t/cv.step)*cv.step,last=cv.c[cv.c.length-1];
  if(nb>last.time)pushBuckets(nb,null);
  if(!cv.pending)return;cv.pending=false;
  if(cv.c.length>cv.baseLen*3+60){cv.dirty=true;return;}
  const n=cv.c.length;let i=Math.max(0,Math.min(cv.from,n-1));
  for(;i<n;i++){const c=cv.c[i];
    // keep EMA of the live bar in sync
    cv.ema[i]=i===0?c.close:c.close*EMA_K+cv.ema[i-1]*(1-EMA_K);
    if(st.tg.candles)candleS.update(c);else lineS.update({time:c.time,value:c.close});
    emaS.update({time:c.time,value:cv.ema[i]});}
  cv.from=n-1;
  if(!cv.round&&n!==cv.rangeLen){setRange();}
  if(cv.round&&cv.rs!==roundStart(tfOf(st.tf))){cv.dirty=true;}
}
/* ---- markers from the signal log ---- */
function setMarkers(){
  if(!chart||!cv.c.length)return;
  const out=[];
  if(st.tg.sigs){
    const lo=cv.c[0].time,hi=cv.c[cv.c.length-1].time+cv.step;
    for(const e of sigLog){if(e.asset!==st.asset||e.tf!==st.tf)continue;
      const bt=t=>Math.floor(t/cv.step)*cv.step;
      if(e.t>=lo&&e.t<hi)out.push({time:bt(e.t),position:e.side==='UP'?'belowBar':'aboveBar',color:e.side==='UP'?'#22c55e':'#ef4444',shape:e.side==='UP'?'arrowUp':'arrowDown',text:e.side==='UP'?'BUY UP':'BUY DOWN',size:2});
      if(e.exitT&&e.exitT>=lo&&e.exitT<hi)out.push({time:bt(e.exitT),position:'inBar',color:'#9ca3af',shape:'circle',text:'EXIT',size:1});}
    out.sort((a,b)=>a.time-b.time);
  }
  mainS().setMarkers(out);(st.tg.candles?lineS:candleS).setMarkers([]);
}

/* ================= overlay (cone, zone, levels, line) ================= */
function rr(c,x,y,w,h,r){c.beginPath();c.moveTo(x+r,y);c.arcTo(x+w,y,x+w,y+h,r);c.arcTo(x+w,y+h,x,y+h,r);c.arcTo(x,y+h,x,y,r);c.arcTo(x,y,x+w,y,r);c.closePath();}
let lastM=null;
function drawOverlay(){
  const r=chartEl.getBoundingClientRect();octx.clearRect(0,0,r.width,r.height);
  if(!chart||!cv.c.length||document.hidden)return;
  const A=D[st.asset],S=mainS(),m=lastM,line=m?m.line:cv.line;
  const ts=chart.timeScale(),n=cv.c.length,xa=ts.logicalToCoordinate(0),xb=ts.logicalToCoordinate(Math.max(0,n-1));
  const sp=n>1&&xa!=null&&xb!=null?(xb-xa)/(n-1):ts.options().barSpacing;
  const X=t=>xa==null?null:xa+Lx(t)*sp,Y=p=>S.priceToCoordinate(p);
  const plotW=ts.width(),plotH=r.height-(ts.height?ts.height():26),c=octx,dp=ASSETS[st.asset].dp;
  c.save();c.beginPath();c.rect(0,0,plotW,plotH);c.clip();
  const pill=(x,y,txt,bg,fg,al='center',font='700 10px -apple-system,Segoe UI,sans-serif')=>{c.font=font;const w=c.measureText(txt).width+12,h=17;let rx=al==='center'?x-w/2:al==='right'?x-w:x;rx=clamp(rx,2,plotW-w-2);const ry=clamp(y-h/2,2,plotH-h-2);c.fillStyle=bg;rr(c,rx,ry,w,h,8);c.fill();c.fillStyle=fg;c.textBaseline='middle';c.textAlign='left';c.fillText(txt,rx+6,ry+h/2+0.5);};
  const nowT=nowS();let lo=Infinity,hi=-Infinity;
  if(cv.round&&st.tg.zones){const zs=ZONE[tfOf(st.tf).len],x1=X(cv.re-zs),x2=X(cv.re);
    if(x1!=null&&x2!=null){c.fillStyle='rgba(59,130,246,0.08)';c.fillRect(x1,0,x2-x1,plotH);c.strokeStyle='rgba(59,130,246,0.3)';c.setLineDash([3,4]);c.beginPath();c.moveTo(x1,0);c.lineTo(x1,plotH);c.stroke();c.setLineDash([]);
      c.fillStyle='rgba(125,168,255,0.9)';c.font='700 9px -apple-system,sans-serif';c.textAlign='right';c.textBaseline='top';c.fillText('FINAL '+(zs>=60?zs/60+'m':zs+'s'),x2-3,4);}}
  if(cv.round&&st.tg.zones&&m){
    const x0=X(nowT),x1=X(cv.re),y0=Y(m.p);
    if(x0!=null&&x1!=null&&y0!=null&&x1>x0){const N=22,sg=sigmaRel(A),up1=[],lo1=[],up2=[],lo2=[],mid=[];
      for(let i=0;i<=N;i++){const f=i/N,t=nowT+(cv.re-nowT)*f,sd=m.p*sg*Math.sqrt(Math.max(0,t-nowT)),mu=m.p+(m.mean-m.p)*f,x=x0+(x1-x0)*f;
        up1.push([x,Y(mu+sd)]);lo1.push([x,Y(mu-sd)]);up2.push([x,Y(mu+2*sd)]);lo2.push([x,Y(mu-2*sd)]);mid.push([x,Y(mu)]);}
      const poly=(a,b,col)=>{c.beginPath();a.forEach((p,i)=>i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1]));for(let i=b.length-1;i>=0;i--)c.lineTo(b[i][0],b[i][1]);c.closePath();c.fillStyle=col;c.fill();};
      poly(up2,lo2,'rgba(59,130,246,0.07)');poly(up1,lo1,'rgba(59,130,246,0.18)');
      c.strokeStyle='rgba(147,197,253,0.5)';c.lineWidth=1;[up1,lo1].forEach(a=>{c.beginPath();a.forEach((p,i)=>i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1]));c.stroke();});
      c.strokeStyle='#e5edff';c.lineWidth=1.4;c.setLineDash([5,4]);c.beginPath();mid.forEach((p,i)=>i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1]));c.stroke();c.setLineDash([]);c.lineWidth=1;
      const e=mid[N];pill(e[0]-4,e[1],'proj '+fmtP(m.mean,dp>3?dp:0),m.mean>=m.line?'rgba(34,197,94,.9)':'rgba(239,68,68,.9)','#fff','right');
      const sd1=m.sR;lo=Math.min(lo,m.mean-sd1*1.15);hi=Math.max(hi,m.mean+sd1*1.15);}}
  if(st.tg.levels){const lv=[];if(A.weekH!=null)lv.push({p:A.weekH,l:'Week high',col:'#f59e0b'});if(A.dayH!=null)lv.push({p:A.dayH,l:'Day high',col:'#f472b6'});if(A.dayL!=null)lv.push({p:A.dayL,l:'Day low',col:'#60a5fa'});
    const used=[];lv.forEach(L=>{const y=Y(L.p);if(y==null)return;const out=y<14?-1:y>plotH-14?1:0,yy=clamp(y,12,plotH-14);
      if(!out){c.strokeStyle=L.col;c.globalAlpha=0.55;c.setLineDash([2,4]);c.beginPath();c.moveTo(0,yy);c.lineTo(plotW,yy);c.stroke();c.setLineDash([]);c.globalAlpha=1;}
      let ty=yy+(out?0:-9);if(used.some(u=>Math.abs(u-ty)<13))ty+=out>0?-14:14;used.push(ty);
      c.font='600 10px -apple-system,sans-serif';c.fillStyle=L.col;c.textAlign='left';c.textBaseline='middle';c.fillText((out<0?'▲ ':out>0?'▼ ':'')+L.l+' '+fmtP(L.p,dp>3?dp:0),out>0?58:6,ty);});}
  if(line){const y=Y(line);if(y!=null){const yy=clamp(y,9,plotH-9);c.strokeStyle='rgba(240,246,252,.85)';c.lineWidth=1.2;c.setLineDash([6,5]);c.beginPath();c.moveTo(0,yy);c.lineTo(plotW,yy);c.stroke();c.setLineDash([]);c.lineWidth=1;
    pill(plotW-3,yy,'TO BEAT '+fmtP(line,dp),COIN[st.asset].c,COIN[st.asset].ink,'right');}
    lo=Math.min(lo,line);hi=Math.max(hi,line);}
  c.restore();
  if(isFinite(lo)&&isFinite(hi)){
    // keep the line (and cone) inside the autoscale range, but never let a far-away line flatten trailing views
    let mn=Infinity,mx=-Infinity;for(const k of cv.c){if(k.low<mn)mn=k.low;if(k.high>mx)mx=k.high;}
    const rng=Math.max(mx-mn,A.last*0.0001);
    if(!cv.round&&line&&(line<mn-rng*0.6||line>mx+rng*0.6)){lo=Math.min(lo,mn);hi=Math.max(hi,mx);if(line>=mn-rng*0.6&&line<=mx+rng*0.6){lo=Math.min(lo,line);hi=Math.max(hi,line);}}
    const pad=(hi-lo)*0.04;extra=cv.round?[lo-pad,hi+pad]:((line&&line>=mn-rng*0.6&&line<=mx+rng*0.6)?[Math.min(lo,mn)-pad,Math.max(hi,mx)+pad]:null);}
}

/* ================= signal engine ================= */
const sigLog=store.get('log',[]);let sig={call:'WAIT',edge:null,conf:null,why:'Waiting for data…',pend:{call:null,n:0},exitN:0};
let alertsOn=false,actx=null;
const saveLog=()=>store.set('log',sigLog.slice(0,40));
function evalSignal(m,o){
  if(!m)return{call:'WAIT',why:'Loading data…'};
  if(!o.ok)return{call:'WAIT',why:'No live Polymarket price for this market, so there is nothing to compare the model with.'};
  const t=nowS(),R=m.re-t,el=t-m.rs,pm=m.up;
  const eU=pm-o.upAsk,eD=(1-pm)-o.downAsk;const side=eU>=eD?'UP':'DOWN',edge=Math.max(eU,eD);
  const ask=side==='UP'?o.upAsk:o.downAsk,bid=side==='UP'?o.upBid:o.downBid,spread=bid!=null?ask-bid:0;
  const base={side,edge,ask,bid,pm,eU,eD};
  const modelTxt=`Model ${Math.round(pm*100)}% up vs market ${cents(o.upAsk)}`;
  if(R<=30)return Object.assign(base,{call:'WAIT',why:`Final 30s of the round: no new signals. ${modelTxt}.`});
  if(el<20)return Object.assign(base,{call:'WAIT',why:'Round just opened: waiting 20s for a stable read.'});
  if(spread>0.06)return Object.assign(base,{call:'WAIT',why:`Spread is ${cents(spread)} (wide), so a fill would be unreliable.`});
  if(ask>0.92||ask<0.08)return Object.assign(base,{call:'WAIT',why:`${side} costs ${cents(ask)}: too extreme to offer a meaningful payout.`});
  if(edge<0.05)return Object.assign(base,{call:'WAIT',why:`${modelTxt}. Best edge is ${Math.max(0,Math.round(edge*100))}¢, below the 5¢ minimum.`});
  const f=m.flow,A=D[st.asset],sg=A.last*sigmaRel(A);
  const mv=f.p60!=null?(m.p-f.p60)/(sg*Math.sqrt(60)):0,aboveAvg=f.avg30!=null?m.p>=f.avg30:true;
  const momOK=side==='UP'?(mv>0&&aboveAvg):(mv<0&&!aboveAvg||mv<0&&f.avg30==null);
  if(!momOK)return Object.assign(base,{call:'WAIT',why:`${side} has a ${Math.round(edge*100)}¢ edge but the last minute's move disagrees.`});
  const pr=f.pct;
  if(f.n<5||pr==null)return Object.assign(base,{call:'WAIT',why:`${side} has a ${Math.round(edge*100)}¢ edge but there are too few recent trades to read order flow.`});
  const flowOK=side==='UP'?pr>=0.52:pr<=0.48;
  if(!flowOK)return Object.assign(base,{call:'WAIT',why:`${side} has a ${Math.round(edge*100)}¢ edge but order flow (${Math.round(pr*100)}% buyers) disagrees.`});
  const conf=Math.round(100*(0.5*clamp(edge/0.15,0,1)+0.25*clamp(Math.abs(mv)/2,0,1)+0.25*clamp(Math.abs(pr-0.5)/0.25,0,1)));
  return Object.assign(base,{call:side,conf,why:`${modelTxt}; ${side} at ${cents(ask)} is worth ~${cents(side==='UP'?pm:1-pm)}. +${Math.round(edge*100)}¢ edge, ${side==='UP'?'rising':'falling'} over the last minute, ${Math.round(pr*100)}% buyers.`});
}
function openPos(){return sigLog.find(e=>e.asset===st.asset&&e.tf===st.tf&&e.rs===cv.rs&&e.status==='open'&&!e.exitT);}
function signalStep(m,o){
  const s=evalSignal(m,o);sig.cur=s;
  if(s.call!=='WAIT'){if(sig.pend.call===s.call)sig.pend.n++;else sig.pend={call:s.call,n:1};}else sig.pend={call:null,n:0};
  if(!m||!o.ok)return;
  const pos=openPos(),entries=sigLog.filter(e=>e.asset===st.asset&&e.tf===st.tf&&e.rs===m.rs);
  if(!pos){
    if(sig.pend.n>=3&&entries.length<2&&!entries.some(e=>e.side===s.call)){
      const e={id:Date.now()+''+Math.floor(Math.random()*99),asset:st.asset,tf:st.tf,rs:m.rs,re:m.re,side:s.call,ask:s.ask,edge:s.edge,conf:s.conf,pm:s.pm,line:m.line,t:Math.floor(nowS()),status:'open',why:s.why};
      sigLog.unshift(e);saveLog();setMarkers();renderLog();fireAlert('BUY '+s.call,s.call==='UP'?'up':'dn',s.call);sig.exitN=0;}
  }else{
    const pSide=pos.side==='UP'?m.up:1-m.up,aSide=pos.side==='UP'?o.upAsk:o.downAsk,ePos=pSide-aSide;
    const flip=s.call!=='WAIT'&&s.call!==pos.side&&sig.pend.n>=3;
    if(ePos<0.01||flip)sig.exitN++;else sig.exitN=0;
    if(sig.exitN>=6||flip){pos.exitT=Math.floor(nowS());pos.exitBid=pos.side==='UP'?o.upBid:o.downBid;saveLog();setMarkers();renderLog();
      fireAlert('EXIT '+pos.side+(flip?' · signal flipped':' · edge gone'),'ex',null);sig.exitN=0;}
  }
}
function resolveLog(){
  let ch=false;const t=nowS();
  for(const e of sigLog){if(e.status!=='open'||t<e.re+3)continue;const A=D[e.asset];const c=A&&A.c1.get(e.re-60);if(!c)continue;
    e.end=c.close;const hit=e.side==='UP'?c.close>=e.line:c.close<e.line;e.status=hit?'hit':'miss';e.pl=hit?1-e.ask:-e.ask;ch=true;}
  if(ch){saveLog();renderLog();}
}
function fireAlert(text,cls,side){
  const b=$('banner');if(!alertsOn)return;
  b.textContent=text+' · '+ASSETS[st.asset].sym+' '+tfOf(st.tf).l.toLowerCase();b.className='banner '+cls+' show';clearTimeout(b._t);b._t=setTimeout(()=>b.classList.remove('show'),7000);
  try{if(navigator.vibrate)navigator.vibrate(side?[120,60,120]:[200]);}catch(e){}
  try{if(actx){const o=actx.createOscillator(),g=actx.createGain();o.connect(g);g.connect(actx.destination);o.frequency.value=side==='UP'?880:side==='DOWN'?440:600;g.gain.setValueAtTime(0.0001,actx.currentTime);g.gain.exponentialRampToValueAtTime(0.25,actx.currentTime+0.02);g.gain.exponentialRampToValueAtTime(0.0001,actx.currentTime+0.4);o.start();o.stop(actx.currentTime+0.42);}}catch(e){}
}
$('alertBtn').onclick=()=>{
  alertsOn=!alertsOn;
  if(alertsOn){try{actx=actx||new (window.AudioContext||window.webkitAudioContext)();actx.resume();}catch(e){}
    $('alertBtn').textContent='🔔 Alerts on';$('alertBtn').classList.add('on');fireAlertTest();}
  else{$('alertBtn').textContent='🔔 Alerts off';$('alertBtn').classList.remove('on');}
};
function fireAlertTest(){const b=$('banner');b.textContent='Alerts on: you will get a beep, vibration and banner on new signals';b.className='banner ex show';clearTimeout(b._t);b._t=setTimeout(()=>b.classList.remove('show'),3500);
  try{if(actx){const o=actx.createOscillator(),g=actx.createGain();o.connect(g);g.connect(actx.destination);o.frequency.value=660;g.gain.setValueAtTime(0.0001,actx.currentTime);g.gain.exponentialRampToValueAtTime(0.2,actx.currentTime+0.02);g.gain.exponentialRampToValueAtTime(0.0001,actx.currentTime+0.25);o.start();o.stop(actx.currentTime+0.27);}}catch(e){}
  try{if(navigator.vibrate)navigator.vibrate(80);}catch(e){}}
function renderLog(){
  const res=sigLog.filter(e=>e.status!=='open'),hits=res.filter(e=>e.status==='hit').length,pl=res.reduce((a,e)=>a+(e.pl||0),0);
  setText('logSum',res.length?`${hits}/${res.length} hit (${Math.round(100*hits/res.length)}%) · ${pl>=0?'+':'−'}$${Math.abs(pl).toFixed(2)}/share if held`:(sigLog.length?'waiting for round end':'no signals yet'));
  const rows=sigLog.slice(0,20).map(e=>{const d=new Date(e.t*1000),tm=d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
    const cls=e.status==='hit'?'hit':e.status==='miss'?'miss':'open',lab=e.status==='hit'?'HIT':e.status==='miss'?'MISS':(e.exitT?'EXITED':'OPEN');
    const pls=e.pl==null?'':`<span class="pl ${e.pl>=0?'g':'r'}">${e.pl>=0?'+':'−'}${Math.abs(Math.round(e.pl*100))}¢</span>`;
    return `<div class="lrow"><span class="pill ${e.side==='UP'?'up':'dn'}">${e.side}</span><span><b>${ASSETS[e.asset].sym} ${e.tf}</b> @ ${cents(e.ask)} <span class="t">· ${Math.round(e.edge*100)}¢ edge · ${tm}</span></span>${pls||'<span></span>'}<span class="res ${cls}">${lab}</span></div>`;}).join('');
  setHtml('log',rows||'<div class="empty">Signals appear here when the model sees an edge, and are scored at round end.</div>');
}

/* ================= UI ================= */
const gC=238.8;
function paintCoin(){
  const c=COIN[st.asset]||COIN.btc,r=document.documentElement;
  r.style.setProperty('--coin',c.c);r.style.setProperty('--coin-dim',c.dim);r.style.setProperty('--coin-ink',c.ink);r.dataset.asset=st.asset;
}
function buildLegend(){
  const el=$('legend');if(!el)return;el.hidden=false;el.innerHTML='';
  for(const k in COIN){const s=document.createElement('span');s.innerHTML=`<i style="background:${COIN[k].c};color:${COIN[k].c}"></i>${ASSETS[k].sym}`;el.appendChild(s);}
}
function buildSelectors(){
  const ac=$('assets');ac.innerHTML='';
  for(const k in ASSETS){const b=document.createElement('button');b.textContent=ASSETS[k].sym;b.dataset.k=k;b.onclick=()=>setSel(k,st.tf);ac.appendChild(b);}
  buildLegend();
  const tc=$('tfs');tc.innerHTML='';TFS.forEach(t=>{const b=document.createElement('button');b.textContent=t.l;b.dataset.k=t.k;b.onclick=()=>setSel(st.asset,t.k);tc.appendChild(b);});
  const vc=$('views');VIEWS.forEach(v=>{const b=document.createElement('button');b.textContent=v.l;b.dataset.k=v.k;b.onclick=()=>{st.view=v.k;store.set('view',v.k);syncUI();cv.dirty=true;};vc.appendChild(b);});
  document.querySelectorAll('#toggles button').forEach(b=>b.onclick=()=>{const k=b.dataset.t;st.tg[k]=!st.tg[k];store.set('tg',st.tg);syncUI();if(k==='candles')cv.dirty=true;if(k==='sigs')setMarkers();drawOverlay();});
}
function syncUI(){
  paintCoin();
  $('assets').querySelectorAll('button').forEach(b=>b.classList.toggle('act',b.dataset.k===st.asset));
  $('tfs').querySelectorAll('button').forEach(b=>b.classList.toggle('act',b.dataset.k===st.tf));
  $('views').querySelectorAll('button').forEach(b=>b.classList.toggle('act',b.dataset.k===st.view));
  document.querySelectorAll('#toggles button').forEach(b=>b.classList.toggle('on',!!st.tg[b.dataset.t]));
}
function setSel(asset,tf){
  const changedAsset=asset!==st.asset;st.asset=asset;st.tf=tf;store.set('asset',asset);store.set('tf',tf);
  if(changedAsset){activate(asset);}
  odds=null;cache.clear();syncUI();cv.dirty=true;pollOdds();window.scrollTo&&window.scrollTo({top:0,behavior:'smooth'});
}
TL.setSel=setSel;

function header(){
  const tf=tfOf(st.tf),A=D[st.asset],t=nowS();
  const live=Date.now()-cbMsg<10000;setCls('live','live '+(live?'on':'off'));setText('liveT',live?'live':'connecting');
  const m=model(tf,A);lastM=m;
  setText('hTitle',`${ASSETS[st.asset].sym} · ${tf.l}`);
  if(!m){setText('delta','loading…');return;}
  const dp=ASSETS[st.asset].dp,diff=A.last-m.line,g=diff>=0;
  setText('delta',(g?'+':'−')+fmtP(Math.abs(diff),dp));setCls('delta','delta '+(g?'g':'r'));setText('deltaSub',g?'above the line':'below the line');
  const R=m.re-t;setText('count',fmtCount(R));setCls('count','cnum'+(R<=ZONE[tf.len]?' hot':''));
  $('prog').style.width=clamp((t-m.rs)/tf.len*100,0,100).toFixed(1)+'%';
  const ex=(A.krLast!=null&&Date.now()-A.krT<20000)?(A.last+A.krLast)/2:A.last;
  setText('sBeat',fmtP(m.line,dp));setText('sNow',fmtP(A.last,dp));setText('sEx',fmtP(ex,dp));
  const o=oddsNow(m),up=o.mid!=null?o.mid:0.5;
  $('gArc').style.strokeDasharray=`${(up*gC).toFixed(1)} 239`;setText('gPct',o.mid!=null?Math.round(up*100)+'%':'—');
  setText('pUp','UP '+cents(o.upAsk));setText('pDn','DOWN '+cents(o.downAsk));$('pUp').href=$('pDn').href=o.link;
  setHtml('oSrc',o.ok?`<b class="pm">Polymarket live</b> · model says ${Math.round(m.up*100)}% up`:`<b class="md">Model odds</b> · ${o.why}`);
}
function currentInd(){
  const s=sig.cur||{call:'WAIT'},pos=openPos();
  if(s.call==='UP'||s.call==='DOWN')return{mode:'buy',side:s.call,edge:s.edge,label:'BUY '+s.call};
  if(pos&&!pos.exitT)return{mode:'sell',side:pos.side,edge:s.edge,label:'SELL'};
  return{mode:'wait',side:null,edge:s.edge,label:'WAIT'};
}
function rowInd(r){
  if(!r||r.yn||r.kind==='abv')return{mode:'dash',label:'—'};
  const key=String(r.asset||'').toLowerCase();if(key!==st.asset)return{mode:'dash',label:'—'};
  const tfk=r.chart||r.kind;if(tfk===st.tf)return currentInd();
  const tf=tfOf(tfk);if(!tf||!D[key]||!D[key].ready)return{mode:'dash',label:'—'};
  const m=model(tf,D[key]);if(!m||r.up==null)return{mode:'dash',label:'—'};
  const eU=m.up-r.up,eD=(1-m.up)-(r.dn!=null?r.dn:1-r.up),edge=Math.max(eU,eD),side=eU>=eD?'UP':'DOWN';
  if(edge>=0.05)return{mode:'buy',side,edge,label:'BUY '+side};
  return{mode:'wait',edge,label:'WAIT'};
}
function paintInd(){
  const i=currentInd(),o=oddsNow(lastM);
  setCls('indBuy','indBtn buy'+(i.mode==='buy'?' on':''));
  setCls('indWait','indBtn wait'+(i.mode==='wait'?' on':''));
  setCls('indSell','indBtn sell'+(i.mode==='sell'?' on':''));
  setText('indBuy',i.mode==='buy'?i.label:'BUY');
  setText('indEdge',i.edge!=null?(i.edge>=0?'+':'−')+Math.abs(Math.round(i.edge*100))+'¢ edge':'edge —');
  if(o&&o.link)$('indBuy').href=o.link;
  $('indBuy').title='Opens the market page. Indicator only — Tapeline never places orders.';
}
function signalUI(){
  const m=lastM,o=oddsNow(m);signalStep(m,o);const s=sig.cur||{call:'WAIT',why:''};
  const call=s.call==='UP'?'BUY UP':s.call==='DOWN'?'BUY DOWN':'WAIT';
  setText('sigCall',call);setCls('sigCall','call '+(s.call==='UP'?'up':s.call==='DOWN'?'dn':'wait'));
  setText('sigEdge',s.edge!=null?(s.edge>=0?'+':'−')+Math.abs(Math.round(s.edge*100))+'¢':'—');setText('sigConf',s.conf!=null?s.conf+'%':'—');
  const pos=openPos();setText('sigWhy',s.why+(pos?` Open: ${pos.side} @ ${cents(pos.ask)}.`:''));
  paintInd();
  const f=m&&m.flow;if(f&&f.pct!=null){const b=Math.round(f.pct*100);$('pBuy').style.width=b+'%';$('pSell').style.width=(100-b)+'%';
    setText('pLbl',(b>=70?'strong buying':b>=57?'buying':b>43?'balanced':b>30?'selling':'strong selling')+' · '+b+'% buyers');setCls('pLbl',b>=57?'g':b<=43?'r':'');}
  else setText('pLbl','no recent trades');
  const A=D[st.asset],rv=rsi14(A);if(rv!=null){setText('rsi','RSI '+Math.round(rv));setCls('rsi','rsi'+(rv>=70?' hi':rv<=30?' lo':''));}
  resolveLog();
}

/* ================= main loop (rAF, throttled, paused when hidden) ================= */
const CHART_EVERY=2;let timer=null,frameN=0,tSig=0,tSlow=0;
// 5 Hz scheduler: the timer only requests a frame when work is due, so an idle page does not repaint at 60 fps
function frame(ts){
  if(document.hidden)return;
  drain();frameN++;
  header();                                         // ~5x/sec
  if(frameN%CHART_EVERY===0){chartFlush();drawOverlay();} // chart + overlay, only touches the last bar
  if(ts-tSig>=500){tSig=ts;signalUI();}
  if(ts-tSlow>=10000){tSlow=ts;pruneTicks();}
}
function startLoop(){if(!timer)timer=setInterval(()=>{if(!document.hidden)requestAnimationFrame(frame);},200);}
function stopLoop(){clearInterval(timer);timer=null;}
function pauseNet(){wsWanted=false;try{cbWs&&cbWs.close();}catch(e){}try{krWs&&krWs.close();}catch(e){}subbed=null;krSubbed=null;}
function resumeNet(){wsWanted=true;connectCB();connectKR();activate(st.asset);odds=null;pollOdds();}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){pauseNet();stopLoop();}
  else{resumeNet();cv.dirty=true;startLoop();}
});

async function boot(){
  buildSelectors();syncUI();initChart();renderLog();
  try{const r=await jj(`${CB_REST}/time`,4000);skew=r.epoch*1000-Date.now();}catch(e){}
  connectCB();connectKR();activate(st.asset);pollOdds();
  setInterval(()=>{if(!document.hidden)pollOdds();},4000);
  startLoop();
  TL.rowInd=rowInd;TL.currentInd=currentInd;TL.model=model;TL.tfOf=tfOf;
  window.__tape={D,st,cv,fireAlert,get odds(){return odds;},sigLog,get sig(){return sig;},get chart(){return chart;},get lineS(){return lineS;},get candleS(){return candleS;},get M(){return lastM;}};
  // lazy-load the markets list after first paint
  const lazy=()=>{const s=document.createElement('script');s.src='markets.js';document.body.appendChild(s);};
  if('requestIdleCallback' in window)requestIdleCallback(lazy,{timeout:2500});else setTimeout(lazy,1200);
}
boot();
})();
