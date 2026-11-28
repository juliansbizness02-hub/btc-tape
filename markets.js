/* Tapeline markets list: Polymarket (Gamma + CLOB, live from the browser) and Kalshi (public data published to a data branch). View-only. */
(function(){
'use strict';
const TL=window.TL,$=id=>document.getElementById(id);
const GAMMA='https://gamma-api.polymarket.com',CLOB='https://clob.polymarket.com';
// GitHub's contents API is CORS-open and cached ~60s (fresher than raw.githubusercontent.com, which caches ~5 min); raw is the fallback if the unauthenticated API rate limit is hit.
const KALSHI_API='https://api.github.com/repos/juliansbizness02-hub/btc-tape/contents/kalshi.json?ref=data';
const KALSHI_RAW='https://raw.githubusercontent.com/juliansbizness02-hub/btc-tape/data/kalshi.json';
const PM_ASSETS=['btc','eth','sol','xrp','doge','bnb','hype','zec'];
const NAMES={btc:'bitcoin',eth:'ethereum',sol:'solana',xrp:'xrp'};
const HOURLY_ABOVE=['btc','eth'],DAILY_ABOVE=['btc','eth','sol','xrp'];
const AORDER=['BTC','ETH','SOL','XRP'],KORDER={'5m':0,'15m':1,'1h':2,'4h':3,'abv':4};
const flt={asset:'all',src:'all',more:false};
const rows=new Map(),meta=new Map(),els=new Map();let kAsof=0,kOk=null,orderSig='';
const now=()=>TL.nowS();
const symOf=k=>TL.ASSETS[k]?TL.ASSETS[k].sym:k.toUpperCase();
async function jj(url,opts,ms=7000){const ac=new AbortController(),to=setTimeout(()=>ac.abort(),ms);try{const r=await fetch(url,Object.assign({signal:ac.signal},opts));if(!r.ok)throw new Error('HTTP '+r.status);return await r.json();}finally{clearTimeout(to);}}

/* ---- slugs ---- */
function etParts(t){const p=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'long',day:'numeric',year:'numeric',hour:'numeric',hour12:true}).formatToParts(new Date(t*1000));const g=x=>p.find(y=>y.type===x).value;
  return{mon:g('month').toLowerCase(),day:g('day'),year:g('year'),hr:+g('hour'),ap:(p.find(y=>y.type==='dayPeriod')||{value:'AM'}).value.toLowerCase()};}
function aboveSlugs(){
  const t=now(),out=[],endH=Math.ceil(t/3600)*3600,eh=etParts(endH);
  HOURLY_ABOVE.forEach(a=>out.push({asset:a,slug:`${NAMES[a]}-above-on-${eh.mon}-${eh.day}-${eh.year}-${eh.hr}${eh.ap}-et`,tag:'hour'}));
  const e0=etParts(t),dd=etParts(e0.ap==='pm'||e0.hr===12?t+86400:t);
  DAILY_ABOVE.forEach(a=>out.push({asset:a,slug:`${NAMES[a]}-above-on-${dd.mon}-${dd.day}-${dd.year}`,tag:'day'}));
  return out;
}
function updownSlugs(){const t=now(),out=[];PM_ASSETS.forEach(a=>TL.TFS.forEach(tf=>{const rs=TL.roundStart(tf,t);out.push({asset:a,tf,slug:`${a}-updown-${tf.k}-${rs}`,endT:rs+tf.len,id:`pm:${a}:${tf.k}`});}));return out;}

/* ---- Polymarket metadata + prices ---- */
async function fetchEvents(slugs){
  const out=[];for(let i=0;i<slugs.length;i+=24){const q=slugs.slice(i,i+24).map(s=>'slug='+encodeURIComponent(s)).join('&');try{out.push(...await jj(`${GAMMA}/events?${q}`));}catch(e){}}return out;}
async function refreshUpDown(){
  const want=updownSlugs(),missing=want.filter(w=>{const m=meta.get(w.slug);return !m||(!m.ok&&Date.now()-m.t>8000);});
  if(missing.length){
    const evs=await fetchEvents(missing.map(m=>m.slug)),bySlug=new Map(evs.map(e=>[e.slug,e]));
    missing.forEach(w=>{const ev=bySlug.get(w.slug),rec={t:Date.now(),ok:false};
      try{const mk=ev.markets[0],ids=JSON.parse(mk.clobTokenIds),oc=JSON.parse(mk.outcomes);const ui=oc.findIndex(x=>/^up$/i.test(x));
        rec.up=ids[ui<0?0:ui];rec.down=ids[ui<0?1:1-ui];const op=mk.outcomePrices?JSON.parse(mk.outcomePrices).map(Number):[];rec.upP=op[ui<0?0:ui];rec.dnP=op[ui<0?1:1-ui];rec.ok=!mk.closed;}catch(e){}
      meta.set(w.slug,rec);});
  }
  // rows for the current round of every asset/timeframe
  const keep=new Set();
  want.forEach(w=>{const m=meta.get(w.slug);if(!m||!m.ok)return;keep.add(w.id);
    let r=rows.get(w.id);if(!r){r={id:w.id,src:'pm',asset:w.asset,kind:w.tf.k,title:w.tf.l.toLowerCase().replace('hour','hr')+' up / down',link:'https://polymarket.com/event/'+w.slug,chart:w.tf.k};rows.set(w.id,r);}
    if(r.slug!==w.slug){r.slug=w.slug;r.link='https://polymarket.com/event/'+w.slug;r.up=m.upP;r.dn=m.dnP;}
    r.endT=w.endT;r.tokU=m.up;r.tokD=m.down;});
  for(const [id,r] of rows)if(r.src==='pm'&&r.kind!=='abv'&&!keep.has(id))rows.delete(id);
}
async function refreshPrices(){
  const reqs=[],map=[];
  for(const r of rows.values()){if(r.src!=='pm'||r.kind==='abv'||!r.tokU)continue;reqs.push({token_id:r.tokU,side:'SELL'},{token_id:r.tokD,side:'SELL'});map.push(r);}
  if(!reqs.length)return;
  try{const res=await jj(`${CLOB}/prices`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(reqs)});
    map.forEach(r=>{const u=res[r.tokU]&&res[r.tokU].SELL,d=res[r.tokD]&&res[r.tokD].SELL;if(u!=null)r.up=+u;if(d!=null)r.dn=+d;});}catch(e){}
}
async function refreshAbove(){
  const list=aboveSlugs(),evs=await fetchEvents(list.map(l=>l.slug)),bySlug=new Map(evs.map(e=>[e.slug,e])),keep=new Set();
  list.forEach(l=>{const ev=bySlug.get(l.slug);if(!ev||ev.closed)return;
    const ms=(ev.markets||[]).filter(m=>!m.closed&&m.outcomePrices).map(m=>({m,y:+JSON.parse(m.outcomePrices)[0],strike:parseFloat(String(m.groupItemTitle||'').replace(/[^0-9.]/g,''))})).filter(x=>isFinite(x.y)&&isFinite(x.strike));
    ms.sort((a,b)=>Math.abs(a.y-0.5)-Math.abs(b.y-0.5));
    ms.slice(0,3).forEach(x=>{const id='pm:abv:'+x.m.slug;keep.add(id);
      const endT=Date.parse(x.m.endDate||ev.endDate)/1000;
      const dp=TL.ASSETS[l.asset]&&TL.ASSETS[l.asset].dp>3?4:(x.strike<10?3:0);
      rows.set(id,{id,src:'pm',asset:l.asset,kind:'abv',title:'above '+TL.fmtP(x.strike,dp),sub:(l.tag==='hour'?'hourly · ':'daily · ')+'ends '+new Date(endT*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}),strike:x.strike,up:x.y,dn:1-x.y,endT,link:'https://polymarket.com/event/'+l.slug,yn:true});});});
  for(const [id,r] of rows)if(r.src==='pm'&&r.kind==='abv'&&!keep.has(id))rows.delete(id);
}
/* ---- Kalshi (published JSON; Kalshi's API has no CORS) ---- */
async function refreshKalshi(){
  try{let d;try{d=await jj(KALSHI_API,{headers:{Accept:'application/vnd.github.raw+json'}});}catch(e){d=await jj(KALSHI_RAW+'?t='+Math.floor(Date.now()/60000));}
    kAsof=d.asof;kOk=true;const keep=new Set();
    (d.markets||[]).forEach(k=>{if(k.ct<now()-30)return;const a=k.a.toLowerCase(),id='ka:'+k.t;keep.add(id);
      const up=k.k==='15m';const dp=k.strike<10?(k.strike<1?4:3):(k.strike<1000?2:0);
      rows.set(id,{id,src:'ka',asset:a,kind:up?'15m':'abv',title:up?'15 min up / down':'above '+TL.fmtP(k.strike,dp),sub:up?'target '+TL.fmtP(k.strike,dp):'',strike:k.strike,
        up:k.ya,dn:k.na,endT:k.ct,link:'https://kalshi.com/markets/'+String(k.s).toLowerCase(),yn:!up,chart:up?'15m':undefined});});
    for(const [id,r] of rows)if(r.src==='ka'&&!keep.has(id))rows.delete(id);
  }catch(e){kOk=false;}
}

/* ---- render ---- */
const tlFmt=s=>{if(s<=0)return 'ended';if(s<3600){const m=Math.floor(s/60),x=Math.floor(s%60);return m+':'+String(x).padStart(2,'0');}if(s<86400)return Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m';return Math.floor(s/86400)+'d '+Math.floor(s%86400/3600)+'h';};
function visibleRows(){
  const list=[...rows.values()].filter(r=>(flt.asset==='all'||(flt.asset==='oth'?!AORDER.includes(symOf(r.asset)):symOf(r.asset)===flt.asset))&&(flt.src==='all'||r.src===flt.src)&&r.endT>now());
  const ai=r=>{const i=AORDER.indexOf(symOf(r.asset));return i<0?9:i;};
  list.sort((a,b)=>ai(a)-ai(b)||symOf(a.asset).localeCompare(symOf(b.asset))||KORDER[a.kind]-KORDER[b.kind]||(a.src<b.src?1:a.src>b.src?-1:0)||(a.strike||0)-(b.strike||0));
  return list;
}
function coinOf(asset){const k=String(asset||'').toLowerCase();return (TL.COIN&&TL.COIN[k])||{c:'#8b8398',dim:'rgba(139,131,152,.18)',ink:'#fff'};}
function mkEl(r){
  const a=document.createElement('a');a.className='mrow';a.target='_blank';a.rel='noopener';a.href=r.link;
  const sym=symOf(r.asset),col=coinOf(r.asset);
  a.style.setProperty('--c',col.c);a.style.setProperty('--cdim',col.dim);
  a.innerHTML=`<span class="ab${sym==='BNB'?' bnb':''}">${sym}</span><div class="mt"><b></b><small><span class="src ${r.src==='pm'?'pm':'ka'}">${r.src==='pm'?'POLY':'KALSHI'}</span><span class="sm"></span><span class="mind dash">—</span></small></div><div class="mp"><div><span class="pl2 u"></span><span class="pl2 d"></span></div><span class="tl"></span></div>`;
  const ab=a.firstChild;
  if(r.chart&&TL.ASSETS[r.asset]){ab.title='Open chart';ab.style.cursor='pointer';ab.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();TL.setSel(r.asset,r.chart);});}
  a._r={b:a.querySelector('b'),sm:a.querySelector('.sm'),u:a.querySelector('.pl2.u'),d:a.querySelector('.pl2.d'),tl:a.querySelector('.tl'),mind:a.querySelector('.mind')};
  return a;
}
function setT(el,k,v){if(el['_'+k]!==v){el['_'+k]=v;el.textContent=v;}}
function updateEl(a,r){const x=a._r,t=now();a.href=r.link;
  setT(x.b,'t',r.title);
  setT(x.sm,'t',r.sub||('ends '+new Date(r.endT*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})));
  setT(x.u,'t',(r.yn?'Y ':'▲ ')+TL.cents(r.up));setT(x.d,'t',(r.yn?'N ':'▼ ')+TL.cents(r.dn));setT(x.tl,'t',tlFmt(r.endT-t));
  const ind=TL.rowInd?TL.rowInd(r):{mode:'dash',label:'—'};
  const cls='mind '+ind.mode,lab=ind.mode==='buy'?(ind.side==='DOWN'?'BUY DN':(ind.label||'BUY')):ind.label||'—';
  if(x.mind._cls!==cls){x.mind._cls=cls;x.mind.className=cls;}
  setT(x.mind,'t',lab);
}
function render(){
  const list=visibleRows(),box=$('mList'),narrow=window.innerWidth<900,lim=narrow&&!flt.more?12:9999,shown=list.slice(0,lim);
  const sig=shown.map(r=>r.id).join(',');
  if(sig!==orderSig){orderSig=sig;box.textContent='';
    if(!shown.length){box.innerHTML='<div class="empty">'+(rows.size?'no markets for this filter':'loading markets…')+'</div>';}
    else{const fr=document.createDocumentFragment();shown.forEach(r=>{let e=els.get(r.id);if(!e){e=mkEl(r);els.set(r.id,e);}fr.appendChild(e);});box.appendChild(fr);}}
  shown.forEach(r=>{const e=els.get(r.id);if(e)updateEl(e,r);});
  for(const id of [...els.keys()])if(!rows.has(id))els.delete(id);
  const more=$('mMore');more.hidden=!(narrow&&list.length>12);more.textContent=flt.more?'Show fewer':'Show all '+list.length;
  const ka=$('kAsof');
  if(kOk===false&&!kAsof)ka.textContent='Kalshi data unavailable';
  else if(kAsof){const age=now()-kAsof,txt=age<90?'just now':age<5400?Math.round(age/60)+' min ago':Math.round(age/3600)+' h ago';ka.textContent='Kalshi as of '+txt;ka.style.color=age>1200?'#f59e0b':'';}
}
function buildFilters(){
  const ac=$('mAsset');[['all','All'],['BTC','BTC'],['ETH','ETH'],['SOL','SOL'],['XRP','XRP'],['oth','Other']].forEach(([k,l])=>{const b=document.createElement('button');b.textContent=l;b.dataset.k=k;b.onclick=()=>{flt.asset=k;flt.more=false;sync();render();};ac.appendChild(b);});
  const sc=$('mSrc');[['all','All'],['pm','Polymarket'],['ka','Kalshi']].forEach(([k,l])=>{const b=document.createElement('button');b.textContent=l;b.dataset.k=k;b.onclick=()=>{flt.src=k;flt.more=false;sync();render();};sc.appendChild(b);});
  $('mMore').onclick=()=>{flt.more=!flt.more;render();};
  function sync(){ac.querySelectorAll('button').forEach(b=>b.classList.toggle('act',b.dataset.k===flt.asset));sc.querySelectorAll('button').forEach(b=>b.classList.toggle('act',b.dataset.k===flt.src));}
  sync();
}
/* ---- schedule (all paused while the tab is hidden) ---- */
let busy={};
function every(name,ms,fn){setInterval(async()=>{if(document.hidden||busy[name])return;busy[name]=true;try{await fn();render();}catch(e){}busy[name]=false;},ms);}
async function first(){await Promise.all([refreshUpDown().then(refreshPrices),refreshAbove(),refreshKalshi()].map(p=>p.catch(()=>{})));render();}
buildFilters();first();
every('meta',6000,refreshUpDown);every('px',5000,refreshPrices);every('abv',20000,refreshAbove);every('kal',120000,refreshKalshi);
setInterval(()=>{if(!document.hidden)render();},1000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)first();});
window.__markets={rows,flt};
})();
