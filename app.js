import { firebaseConfig } from './firebase-config.js';
const pending=new Set();
let connected=false, loaded=false, purchaseRef=null, firebaseSetDoc=null, makeDoc=null, stamp=null;
const sync=document.getElementById('sync');
const notice=document.getElementById('notice');
async function setPurchased(x,value){
 if(!connected||pending.has(x.id))return;
 pending.add(x.id);notice.textContent='';render();
 try {
  await firebaseSetDoc(makeDoc(purchaseRef,x.id),{purchased:value,updatedAt:stamp()});
  notice.textContent=value?'Marked purchased: '+x.name:'Purchase mark removed: '+x.name;
 } catch {
  notice.textContent='Could not save the change. Check your connection and try again.';
 } finally {pending.delete(x.id);render();}
}
async function start(){
 const token=location.hash.match(/^#\/h\/([a-f0-9]{64})$/)?.[1];
 if(!token){sync.textContent='The full family link is required to view or update this checklist.';return;}
 if(!firebaseConfig?.projectId){sync.textContent='The shared database is not configured yet.';return;}
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
 const id=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 try{
  const [{initializeApp},{initializeFirestore,doc,collection,getDocFromServer,onSnapshot,setDoc,serverTimestamp}]=await Promise.all([
   import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'),
   import('https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js')
  ]);
  const db=initializeFirestore(initializeApp(firebaseConfig),{experimentalAutoDetectLongPolling:true});
  const board=doc(db,'giftBoards',id);
  const snapshot=await getDocFromServer(board);
  if(!snapshot.exists()){sync.textContent='This family link doesn’t point to an active board.';return;}
  const source=JSON.parse(snapshot.data().payload);
  items=source.rows.map((row,i)=>normalize(row,i,source.offers));
  for(const name of new Set(items.map(x=>x.kid))){
    const b=elem('button',name);
    b.type='button';b.dataset.kid=name;b.setAttribute('aria-pressed','false');
    byId('kids').append(b);
  }
  loaded=true;
  purchaseRef=collection(board,'purchases');firebaseSetDoc=setDoc;makeDoc=doc;stamp=serverTimestamp;
  sync.textContent='Connecting to live purchase updates…';render();
  onSnapshot(purchaseRef,{includeMetadataChanges:true},status=>{
    const overrides=new Map(status.docs.map(d=>[d.id,d.data().purchased]));
    for(const x of items)x.purchased=overrides.get(x.id)??x.initiallyPurchased;
    connected=!status.metadata.fromCache&&navigator.onLine;
    sync.textContent=connected?'Live checklist · changes sync for everyone with the link.':'Waiting for a connection · purchase buttons are paused.';
    render();
  },()=>{
    connected=false;sync.textContent='Live updates disconnected. Reload to reconnect.';render();
  });
  window.addEventListener('offline',()=>{connected=false;sync.textContent='Offline · purchase buttons are paused.';render();});
  window.addEventListener('online',()=>{if(!connected)location.reload();});
 } catch(e){
  sync.textContent=e?.code==='permission-denied'?'This family link is unavailable. Ask for the current link.':'Could not load the checklist. Check your internet connection and reload.';
 }
}

'use strict';

const byId=id=>document.getElementById(id), ui={query:byId('query'),mode:byId('mode'),cap:byId('cap'),sort:byId('sort'),results:byId('results'),count:byId('count')};
const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const money=x=>dollars.format(x);
let kid='All';
function normalize(row,index,offers){
 const [kid,name,sku,saved,note='']=row;
 const offer=offers[sku]??null;
 const skip=saved==='!Skip', purchased=note.startsWith('Purchased'), needs=saved==='!Needs choice';
 const savedPrice=/^\d+(\.\d+)?$/.test(saved)?Number(saved):null;
 const original=sku.startsWith('https://')?sku:sku?'https://www.amazon.com/dp/'+sku:needs?'https://www.amazon.com/s?k=kids+small+phone':null;
 const locked=offer?.[3]==='Retailer price';
 return {id:'gift-'+String(index+1).padStart(3,'0'),kid,name,sku,savedPrice,note,offer,skip,initiallyPurchased:purchased,purchased,needs,original,locked,price:offer?.[0]??savedPrice};
}
let items=[];
function getMatching({kid,mode,cap,sort,query}){
 const amount=cap===''?Infinity:Number(cap);
 const words=query.toLocaleLowerCase().replace(/[’']/g,'').split(/\s+/).filter(Boolean);
 const filtered=items.filter(x=>{
  if(kid!=='All'&&x.kid!==kid)return false;
  if(mode==='shop'&&(x.skip||x.purchased))return false;
  if(mode==='retailer'&&(!x.locked||x.skip||x.purchased))return false;
  if(mode==='check'&&(x.locked||x.skip||x.purchased))return false;
  if(mode==='purchased'&&!x.purchased)return false;
  if(mode==='skipped'&&!x.skip)return false;
  if(Number.isFinite(amount)&&(x.price===null||x.price>amount))return false;
  const searchable=[x.name,x.note,x.offer?.[1],x.offer?.[4],x.sku].join(' ').toLocaleLowerCase().replace(/[’']/g,'');
  return words.every(w=>searchable.includes(w));
 });
 if(sort==='name')return filtered.sort((a,b)=>a.name.localeCompare(b.name));
 if(sort==='low'||sort==='high')return filtered.sort((a,b)=>a.price===null?(b.price===null?0:1):b.price===null?-1:(a.price-b.price)*(sort==='low'?1:-1));
 return filtered;
}
function elem(tag,text,cls){
 const el=document.createElement(tag);
 if(text!==null&&text!==undefined)el.textContent=text;
 if(cls)el.className=cls;
 return el;
}
function anchor(label,href,cls){
 if(!href)return null;
 try { if(new URL(href).protocol!=='https:')return null; } catch { return null; }
 const a=elem('a',label,cls);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a;
}
function makeCard(x){
 const card=elem('article',null,'card');
 const meta=elem('div',null,'meta');meta.append(elem('span',x.kid,'person'));
 const type=x.skip?'Skipped':x.purchased?'Purchased':x.offer?.[3]??(x.needs?'Needs a choice':x.savedPrice!==null?'Saved price only':'Price not verified');
 meta.append(elem('span',type,'tag '+(x.skip?'skip':x.locked?'exact':x.offer?'other':'')));
 card.append(meta);
 const preferred=x.skip?null:(x.locked?x.offer?.[2]:x.original||x.offer?.[2]);
 const title=elem('h2'); const titleLink=anchor(x.name,preferred); if(titleLink)title.append(titleLink); else title.textContent=x.name;card.append(title);
 if(x.offer?.[0]!=null){
  card.append(elem('div',money(x.offer[0]),'price'));
  card.append(elem('p',x.offer[1],'seller'));
 }else if(x.savedPrice!=null&&!x.purchased){
  card.append(elem('div',money(x.savedPrice),'price'));
  card.append(elem('p','Giftster saved price · not verified live','seller'));
 } else if(!x.skip&&!x.purchased) {
  card.append(elem('p','No verified price','seller'));
 }
 if(x.savedPrice!=null&&(x.offer?.[0]!=null||x.purchased))card.append(elem('p','Giftster saved price: '+money(x.savedPrice),'baseline'));
 const notes=[x.note.replace(/^Purchased(?:;\s*)?/,'').trim(),x.offer?.[4]].filter(Boolean).join(' ');if(notes)card.append(elem('p',notes,'note'));
 if(!x.skip){
  const actions=elem('div',null,'actions');
  if(x.offer){
   const label=x.offer[3]==='Tracked only'?'Price tracker':x.locked?'Shop at '+x.offer[1]:x.offer[3]==='Similar option'?'See alternative':'View '+x.offer[1];
   const a=anchor(label,x.offer[2],x.locked?'primary':null);if(a)actions.append(a);
  }
  const a=anchor(x.needs?'Original search':'Original listing',x.original,x.locked||x.purchased?null:'primary');
  if(a)actions.append(a);
  const alt=anchor('Compare listing',x.offer?.[5]);if(alt)actions.append(alt);
  if(actions.childElementCount)card.append(actions);
  const mark=elem('button',pending.has(x.id)?'Saving…':x.purchased?'Undo purchased':'Mark purchased','mark');
  mark.type='button';
  mark.disabled=!connected||pending.has(x.id);
  mark.setAttribute('aria-label',(x.purchased?'Undo purchased: ':'Mark purchased: ')+x.name);
  mark.addEventListener('click',()=>setPurchased(x,!x.purchased));
  card.append(mark);
 }
 return card;
}
function render(){
 const matches=getMatching({kid,mode:ui.mode.value,cap:ui.cap.value,sort:ui.sort.value,query:ui.query.value.trim()});
 ui.count.textContent=matches.length+' of '+items.length+' '+'entries';
 ui.results.replaceChildren(...(matches.length?matches.map(makeCard):[elem('p',loaded?'No gifts match those filters. Try a different search or reset the filters.':'Open the full family link to load gifts.','empty')]));
 const p=items.filter(x=>!x.skip&&x.purchased).length;
 document.getElementById('progress').textContent=loaded?p+' marked purchased':'';

}
function choose(name){kid=name;document.querySelectorAll('[data-kid]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.kid===kid)));render();}
byId('kids').addEventListener('click',e=>{const b=e.target.closest('button[data-kid]');if(b)choose(b.dataset.kid);});
byId('filters').addEventListener('submit',e=>e.preventDefault());
ui.query.addEventListener('input',render);
[ui.mode,ui.cap,ui.sort].forEach(x=>x.addEventListener('change',render));
byId('reset').addEventListener('click',()=>{byId('filters').reset();choose('All');});
render();

start();
