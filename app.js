import { firebaseConfig } from './firebase-config.js';
const pending=new Set();
let editsRef, editsReady=false, itemEdits=new Map(), editing=null, savingEdit=false;
let connected=false, loaded=false, purchaseRef=null, additionsRef=null, firebaseSetDoc=null, firebaseAddDoc=null, makeDoc=null, stamp=null;
let originals=[], additions=[], recipients=[], overrides=new Map(), purchaseReady=false, addReady=false, savingNew=false;
const SHARED=3, SHARED_LABEL='Shared';
function sharedNames(x){return (x.sharedWith||[]).map(i=>recipients[i]).filter(Boolean);}
function kidLabel(x){
 if(!x.shared)return x.kid;
 const names=sharedNames(x);
 return 'Shared ('+names.map(n=>n[0]).join(', ')+')';
}
function sharedFor(x){const names=sharedNames(x);return names.length>=recipients.length?'For all kids: '+names.join(', '):'For '+names.join(' and ');}
function reconcile(){
 items=[...originals,...additions].map(applyItemEdit);
 connected=purchaseReady&&navigator.onLine;
 sync.textContent=connected?'Live checklist · changes sync for everyone with the link.':'Waiting for a connection · purchase buttons are paused.';
 byId('save-gift').disabled=!addReady||!navigator.onLine||savingNew;
 render();
}
function normalizeAdded(d){
 const v=d.data();
 const price=Number.isInteger(v.priceCents)?v.priceCents/100:null;
 const shared=v.recipient===SHARED;
 const withIdx=shared?(Array.isArray(v.sharedWith)?[...new Set(v.sharedWith.filter(i=>Number.isInteger(i)&&recipients[i]))].sort((a,b)=>a-b):recipients.map((_,i)=>i)):null;
 return {id:d.id,kid:shared?SHARED_LABEL:recipients[v.recipient],name:v.name,sku:'',savedPrice:null,note:'',offer:null,skip:false,
   initiallyPurchased:false,purchased:false,needs:false,original:v.url||null,locked:false,price,added:true,
   shared,sharedWith:shared?(withIdx.length?withIdx:recipients.map((_,i)=>i)):null,
   time:v.createdAt?.toMillis?.()??0};
}
async function addGift(event){
 event.preventDefault();
 if(!addReady||!navigator.onLine||savingNew)return;
 const name=byId('new-name').value.trim();
 const val=byId('new-recipient').value;
 const recipient=Number(val);
 const isShared=val==='shared';
 const price=byId('new-price').value;
 const feedback=byId('add-feedback');
 const entry=byId('new-link').value.trim();
 if(!name||val===''||(!isShared&&!recipients[recipient])){feedback.textContent='Choose a child or Shared, and enter a gift name.';return;}
 let sharedWith=[];
 if(isShared){
  sharedWith=[...byId('shared-with').querySelectorAll('input:checked')].map(c=>Number(c.value)).sort((a,b)=>a-b);
  if(sharedWith.length<2){feedback.textContent='A shared gift is for at least two kids. Pick two or three, or choose one child instead.';return;}
 }
 let url='';
 if(entry){
  try{const u=new URL(entry);if(u.protocol!=='https:'||u.username||u.password||u.href.length>1000)throw Error();url=u.href;}
  catch{feedback.textContent='Enter a regular HTTPS store link, or leave it blank.';return;}
 }
 if(price!==''&&(!Number.isFinite(Number(price))||Number(price)<0||Number(price)>10000)){
  feedback.textContent='Enter a price from $0 to $10,000, or leave it blank.';return;
 }
 savingNew=true;feedback.textContent='Saving…';reconcile();
 try {
   const data={recipient:isShared?SHARED:recipient,name,url,priceCents:price===''?null:Math.round(Number(price)*100),createdAt:stamp()};
   if(isShared)data.sharedWith=sharedWith;
   await firebaseAddDoc(additionsRef,data);
   event.target.reset();
   byId('new-recipient').value=val;
   updateSharedPicker();
   setTab('list');
   ui.mode.value='shop';ui.cap.value='';ui.query.value='';choose(isShared?SHARED_LABEL:recipients[recipient]);
   feedback.textContent=isShared?'Added '+name+' as a shared gift for '+sharedWith.map(i=>recipients[i]).join(', ')+'.':'Added '+name+' to '+recipients[recipient]+'’s list.';
 } catch {feedback.textContent='Could not add the gift. Check your connection and try again.';}
 finally {savingNew=false;reconcile();}
}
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
async function start(authenticatedApp){
 const token=location.hash.match(/^#\/h\/([a-f0-9]{64})$/)?.[1];
 if(!token){sync.textContent='The full family link is required to view or update this checklist.';return;}
 if(!firebaseConfig?.projectId){sync.textContent='The shared database is not configured yet.';return;}
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
 const id=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 try{
  const [{initializeApp},{initializeFirestore,doc,collection,getDocFromServer,onSnapshot,setDoc,addDoc,serverTimestamp}]=await Promise.all([
   import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'),
   import('https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js')
  ]);
  const db=initializeFirestore(authenticatedApp,{experimentalAutoDetectLongPolling:true});
  const board=doc(db,'giftBoards',id);
  const snapshot=await getDocFromServer(board);
  if(!snapshot.exists()){sync.textContent='This family link doesn’t point to an active board.';return;}
  const source=JSON.parse(snapshot.data().payload);
  originals=source.rows.map((row,i)=>normalize(row,i,source.offers));
  recipients=[...new Set(originals.map(x=>x.kid))];
  for(const [index,name] of recipients.entries()){
    const choice=elem('option',name);choice.value=String(index);byId('new-recipient').append(choice);
    const sk=elem('option',name);sk.value=name;byId('sheet-kid').append(sk);
    const b=elem('button',name);
    b.type='button';b.dataset.kid=name;b.setAttribute('aria-pressed','false');
    byId('kids').append(b);
  }
  {
    const choice=elem('option','Shared (more than one kid)');choice.value='shared';byId('new-recipient').append(choice);
    const sk=elem('option',SHARED_LABEL);sk.value=SHARED_LABEL;byId('sheet-kid').append(sk);
    const b=elem('button',SHARED_LABEL);b.type='button';b.dataset.kid=SHARED_LABEL;b.setAttribute('aria-pressed','false');byId('kids').append(b);
    const box=byId('shared-with');
    for(const [index,name] of recipients.entries()){
      const lab=elem('label',null,'shared-kid');const c=elem('input');c.type='checkbox';c.value=String(index);c.checked=true;
      lab.append(c,document.createTextNode(' '+name));box.append(lab);
    }
  }
  loaded=true;items=originals.slice();
  purchaseRef=collection(board,'purchases'); additionsRef=collection(board,'additions');editsRef=collection(board,'edits');
  firebaseSetDoc=setDoc;firebaseAddDoc=addDoc;makeDoc=doc;stamp=serverTimestamp;
  sync.textContent='Connecting to live purchase updates…';render();
  onSnapshot(purchaseRef,{includeMetadataChanges:true},status=>{
    overrides=new Map(status.docs.map(d=>[d.id,d.data().purchased]));
    purchaseReady=!status.metadata.fromCache;reconcile();
  },()=>{
    purchaseReady=false;reconcile();
    sync.textContent='Live purchase updates disconnected. Reload to reconnect.';
  });
  onSnapshot(additionsRef,{includeMetadataChanges:true},status=>{
    additions=status.docs.map(normalizeAdded).filter(x=>x.kid).sort((a,b)=>b.time-a.time);
    addReady=!status.metadata.fromCache;
    if(addReady)byId('add-gift').hidden=false;
    reconcile();
  },()=>{
    addReady=false;reconcile();
    byId('add-feedback').textContent='Could not connect to shared gifts. Reload to try again.';
  });
  onSnapshot(editsRef,{includeMetadataChanges:true},s=>{
    itemEdits=new Map(s.docs.map(d=>[d.id,d.data()]));editsReady=!s.metadata.fromCache;reconcile();
  },()=>{editsReady=false;reconcile();});
  window.addEventListener('offline',()=>{reconcile();sync.textContent='Offline · shared editing is paused.';});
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
 const meta=elem('div',null,'meta');meta.append(elem('span',kidLabel(x),x.shared?'person shared':'person'));
 const type=x.skip?'Skipped':x.purchased?'Purchased':x.added?'Added by family':x.offer?.[3]??(x.needs?'Needs a choice':x.savedPrice!==null?'Saved price only':'Price not verified');
 meta.append(elem('span',type,'tag '+(x.skip?'skip':x.locked?'exact':x.added?'added':x.offer?'other':'')));
 card.append(meta);
 const preferred=x.skip?null:(x.locked?x.offer?.[2]:x.original||x.offer?.[2]);
 const title=elem('h2'); const titleLink=anchor(x.name,preferred); if(titleLink)title.append(titleLink); else title.textContent=x.name;card.append(title);
 if(x.overridePrice!=null){
  card.append(elem('div',money(x.overridePrice),'price'),elem('p','Family-entered price','seller'));
 }else if(x.offer?.[0]!=null){
  card.append(elem('div',money(x.offer[0]),'price'));
  card.append(elem('p',x.offer[1],'seller'));
 }else if(x.added&&x.price!==null){
  card.append(elem('div',money(x.price),'price'));
  card.append(elem('p','Family-entered price · not verified live','seller'));
 }else if(x.savedPrice!=null&&!x.purchased){
  card.append(elem('div',money(x.savedPrice),'price'));
  card.append(elem('p','Giftster saved price · not verified live','seller'));
 } else if(!x.skip&&!x.purchased) {
  card.append(elem('p','No verified price','seller'));
 }
 if(x.savedPrice!=null&&(x.offer?.[0]!=null||x.purchased))card.append(elem('p','Giftster saved price: '+money(x.savedPrice),'baseline'));
 if(x.shared)card.append(elem('p',sharedFor(x),'shared-for'));
 const notes=[x.note.replace(/^Purchased(?:;\s*)?/,'').trim(),x.offer?.[4]].filter(Boolean).join(' ');if(notes)card.append(elem('p',notes,'note'));
 if(!x.skip){
  const actions=elem('div',null,'actions');
  if(x.offer){
   const label=x.offer[3]==='Tracked only'?'Price tracker':x.locked?'Shop at '+x.offer[1]:x.offer[3]==='Similar option'?'See alternative':'View '+x.offer[1];
   const a=anchor(label,x.offer[2],x.locked?'primary':null);if(a)actions.append(a);
  }
  const a=anchor(x.added?'Open store link':x.needs?'Original search':'Original listing',x.original,x.locked||x.purchased?null:'primary');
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
function safeHref(href){if(!href)return null;try{return new URL(href).protocol==='https:'?href:null;}catch{return null;}}
function makeRow(x){
 const row=elem('div',null,'row');
 row.append(elem('span',kidLabel(x),x.shared?'person shared':'person'));
 const preferred=x.skip?null:(x.locked?x.offer?.[2]:x.original||x.offer?.[2]);
 const name=elem('div',null,'rname');
 const link=anchor(x.name,preferred);if(link)name.append(link);else name.textContent=x.name;
 if(x.skip)name.append(elem('span','Skipped','rtag'));
 else if(x.added&&!x.purchased)name.append(elem('span','Added by family','rtag'));
 if(x.shared)name.append(elem('span',sharedFor(x),'rtag'));
 row.append(name);
 const price=elem('div',null,'rprice');
 if(x.skip)price.textContent='';
 else if(x.price!=null){price.append(document.createTextNode(money(x.price)));if(x.overridePrice!=null||x.offer?.[0]==null)price.append(elem('small',x.added||x.overridePrice!=null?'family price':'saved price'));}
 else if(x.savedPrice!=null){price.append(document.createTextNode(money(x.savedPrice)));price.append(elem('small','saved price'));}
 else price.append(elem('small','no price'));
 row.append(price);
 const href=x.skip?null:(safeHref(preferred)||safeHref(x.offer?.[2]));
 if(href){
  const a=elem('a',null,'rlink');a.href=href;a.target='_blank';a.rel='noopener noreferrer';
  a.setAttribute('aria-label','Open store link: '+x.name);a.title='Open store link';
  a.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
  row.append(a);
 } else row.append(elem('span',null,'nolink'));
 if(!x.skip){
  const mark=elem('button',pending.has(x.id)?'Saving…':x.purchased?'Undo purchased':'Mark purchased','mark');
  mark.type='button';mark.disabled=!connected||pending.has(x.id);
  mark.setAttribute('aria-label',(x.purchased?'Undo purchased: ':'Mark purchased: ')+x.name);
  mark.addEventListener('click',()=>setPurchased(x,!x.purchased));
  row.append(mark);
 } else row.append(elem('span',null,'nomark'));
 return row;
}
function itemBox(list){
 const box=elem('div',null,layout==='list'?'rows':'grid');
 box.append(...list.map(layout==='list'?makeRow:makeCard));
 return box;
}
function applyLayout(){
 for(const v of ['cards','list'])byId('view-'+v).setAttribute('aria-pressed',String(layout===v));
 ui.results.className=layout==='list'?'rows':'grid';
}
function setLayout(next){
 layout=next;try{localStorage.setItem(VIEW_KEY,layout);}catch{}
 applyLayout();render();
}
let tab='list';
const VIEW_KEY='holiday-gift-checklist-view';
let layout=(()=>{try{return localStorage.getItem(VIEW_KEY)==='list'?'list':'cards';}catch{return 'cards';}})();
function inKid(x){return kid==='All'||x.kid===kid;}
function renderPurchased(){
 const view=byId('purchased-view');
 const bought=items.filter(x=>x.purchased&&inKid(x));
 const groups=(kid==='All'?recipients:kid===SHARED_LABEL?[]:[kid]).map(name=>{
  const mine=bought.filter(x=>x.kid===name&&!x.shared);
  const g=elem('section',null,'kid-group');
  const h=elem('h2',name);const n=elem('span',String(mine.length),'n');h.append(n);g.append(h);
  if(mine.length)g.append(itemBox(mine));
  else g.append(elem('p',loaded?'Nothing marked purchased for '+name+' yet.':'','empty'));
  return g;
 });
 if(kid==='All'||kid===SHARED_LABEL){
  const mine=bought.filter(x=>x.shared);
  const g=elem('section',null,'kid-group shared-group');
  const h=elem('h2','Shared gifts');const n=elem('span',String(mine.length),'n');h.append(n);g.append(h);
  if(mine.length)g.append(itemBox(mine));
  else g.append(elem('p','No shared gifts marked purchased yet.','empty'));
  groups.push(g);
 }
 if(!loaded)view.replaceChildren(elem('p','Open the full family link to load gifts.','empty'));
 else if(!bought.length&&(kid==='All'||kid===SHARED_LABEL))view.replaceChildren(elem('p','No gifts are marked purchased yet. Use “Mark purchased” on a gift and it will show up here.','empty'));
 else view.replaceChildren(...groups);
}


function applyItemEdit(base){
 const e=itemEdits.get(base.id);
 const x={...base,purchased:overrides.get(base.id)??base.initiallyPurchased};
 if(!e||!Number.isInteger(e.recipient)||!(recipients[e.recipient]||e.recipient===SHARED))return x;
 x.name=e.name;x.shared=e.recipient===SHARED;
 x.kid=x.shared?SHARED_LABEL:recipients[e.recipient];x.sharedWith=x.shared?e.sharedWith:null;
 if(e.url!==null){x.original=e.url||null;x.offer=null;x.locked=false;x.price=x.savedPrice??(x.added?base.price:null);}
 x.overridePrice=e.priceCents===null?null:e.priceCents/100;
 if(x.overridePrice!==null||x.added)x.price=x.overridePrice;
 x.overrideSize=e.wrapSize;
 return x;
}
function appendScoreActions(li,x){
 const controls=elem('div',null,'score-item-actions');
 const edit=elem('button','Edit','secondary');edit.type='button';edit.disabled=!editsReady||!navigator.onLine;
 edit.setAttribute('aria-label','Edit gift: '+x.name);edit.dataset.scoreFocus='edit-'+x.id;
 edit.addEventListener('click',()=>openScoreEdit(x.id));
 const mark=elem('button',pending.has(x.id)?'Saving…':x.purchased?'Undo purchased':'Mark purchased','secondary');mark.type='button';
 mark.disabled=!connected||pending.has(x.id);
 mark.setAttribute('aria-label',(x.purchased?'Undo purchased: ':'Mark purchased: ')+x.name);
 mark.dataset.scoreFocus='purchase-'+x.id;
 mark.addEventListener('click',()=>setPurchased(x,!x.purchased));controls.append(edit,mark);li.append(controls);
}
function scoreEditRecipients(){byId('edit-shared-picker').hidden=Number(byId('edit-recipient').value)!==SHARED;}
function openScoreEdit(id){
 const x=items.find(y=>y.id===id);
 if(!x||x.skip||!editsReady||!navigator.onLine)return;
 const select=byId('edit-recipient');
 select.replaceChildren(...[...recipients,SHARED_LABEL].map((name,i)=>{const opt=elem('option',name);opt.value=String(i);return opt;}));
 select.value=String(x.shared?SHARED:recipients.indexOf(x.kid));
 const chosen=new Set(x.shared?x.sharedWith:recipients.map((_,i)=>i));
 byId('edit-shared-with').replaceChildren(...recipients.map((name,i)=>{
  const l=elem('label',null,'shared-kid');const c=elem('input');c.type='checkbox';c.value=String(i);c.checked=chosen.has(i);
  l.append(c,document.createTextNode(' '+name));return l;
 }));
 scoreEditRecipients();
 byId('edit-name').value=x.name;
 byId('edit-price').value=x.overridePrice??(x.added?x.price:null)??'';
 byId('edit-price').placeholder=scoreValue(x).cost.toFixed(2)+' estimated';
 byId('edit-size').value=x.overrideSize??'';
 byId('edit-url').value=x.original??'';
 byId('edit-feedback').textContent='';
 editing={id,startUrl:x.original??'',previousUrl:itemEdits.get(id)?.url??null};
 byId('score-edit').showModal();
}
async function saveScoreEdit(event){
 event.preventDefault();
 if(!editing||savingEdit||!editsReady||!navigator.onLine)return;
 const {id,startUrl,previousUrl}=editing;
 const feedback=byId('edit-feedback'), name=byId('edit-name').value.trim(), recipient=Number(byId('edit-recipient').value);
 const p=byId('edit-price').value, z=byId('edit-size').value, raw=byId('edit-url').value.trim();
 const sharedWith=recipient===SHARED?[...byId('edit-shared-with').querySelectorAll('input:checked')].map(c=>Number(c.value)):[];
 if(!name||(!recipients[recipient]&&recipient!==SHARED)){feedback.textContent='Enter a name and choose who the gift is for.';return;}
 if(recipient===SHARED&&sharedWith.length<2){feedback.textContent='Choose at least two recipients for a shared gift.';return;}
 if(p!==''&&(!Number.isFinite(Number(p))||Number(p)<0||Number(p)>10000)){feedback.textContent='Enter a price from $0 to $10,000, or leave it blank.';return;}
 let url=raw===startUrl?previousUrl:raw;
 if(url){
  try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.href.length>1000)throw Error();url=u.href;}
  catch{feedback.textContent='Enter a regular HTTPS link, or leave it blank.';return;}
 }
 savingEdit=true;byId('edit-save').disabled=true;byId('edit-cancel').disabled=true;feedback.textContent='Saving…';
 try{
  await firebaseSetDoc(makeDoc(editsRef,id),{name,recipient,sharedWith,url,priceCents:p===''?null:Math.round(Number(p)*100),wrapSize:z===''?null:Number(z),updatedAt:stamp()});
  byId('score-edit').close();notice.textContent='Updated gift: '+name;
 }catch{feedback.textContent='Could not save this edit. Check your connection and try again.';}
 finally{savingEdit=false;byId('edit-save').disabled=false;byId('edit-cancel').disabled=false;}
}
byId('edit-recipient').addEventListener('change',scoreEditRecipients);
byId('edit-gift-form').addEventListener('submit',saveScoreEdit);
byId('edit-cancel').addEventListener('click',()=>byId('score-edit').close());
byId('score-edit').addEventListener('cancel',e=>{if(savingEdit)e.preventDefault();});
byId('score-edit').addEventListener('close',()=>{
 const id=editing?.id;editing=null;
 const button=[...byId('score-content').querySelectorAll('[data-score-focus]')].find(e=>e.dataset.scoreFocus==='edit-'+id);
 (button??byId('score-scope')).focus({preventScroll:true});
});

const sizeLabels=['','Small','Medium','Large'];
const costRules=[
 [/\b(?:2|two)\s+.*sweatshirts\b/i,55],
 [/\b(sweatsuit|tracksuit|sweat set)\b/i,45],
 [/\b(learning laptop|toy laptop)\b/i,40],
 [/\b(keyboard)\b/i,90],
 [/\b(sheets|bedding|comforter|duvet)\b/i,45],
 [/\b(pjs|pajamas)\b.*\brobe\b/i,40],
 [/\b(sticker maker)\b/i,25],
 [/\b(be\s*dazzl\w*|jewel craft|rhinestone kit)\b/i,18],
 [/\b(underwear|makeup bag|trucker hat|baseball cap)\b/i,18],
 [/\b(body spray|body mist)\b/i,28],
 [/\b(barbie|fashion doll)\b/i,22],
 [/\b(pass the pigs|card set)\b/i,15],
 [/\b(catchphrase|party game)\b/i,22],
 [/\b(laptop|chromebook|ipad|macbook|iphone|smartphone|cell phone|gaming console|nintendo switch)\b/i,200],
 [/\b(keyboard piano|piano keyboard|electronic keyboard|bike|bicycle|trampoline|scooter|dollhouse|vanity|desk)\b/i,90],
 [/\b(airpods|wireless earbuds|headphones|ice skates|roller skates|instant camera|boots|sneakers)\b/i,55],
 [/\b(cash|gift card|gift certificate)\b/i,25],
 [/\b(backpack|hoodie|sweatshirt|blanket|bath sheet|lego|building set|water bottle|perfume|plush|stuffed animal)\b/i,30],
 [/\b(board game|headset|pajamas|doll|craft kit|slime kit|lamp|towel|puzzle|shirt)\b/i,25],
 [/\b(book|uno|cards|stickers|lip balm|keychain|hair clips|necklace|earrings|socks|bracelet|nail polish)\b/i,12]
];
function scoreValue(x){
 const name=x.name||'';
 const valid=n=>n!==null&&n!==''&&Number.isFinite(Number(n))&&Number(n)>=0;
 const stated=name.match(/\$\s*(\d+(?:\.\d{1,2})?)(?![\d.])/);
 let cost, source, guessed=false;
 if(valid(x.overridePrice)){cost=Number(x.overridePrice);source='Family-entered';}
 else if(x.added&&valid(x.price)){cost=Number(x.price);source='Family-entered';}
 else if(x.locked&&valid(x.offer?.[0])){cost=Number(x.offer[0]);source='Matched listing';}
 else if(valid(x.savedPrice)){cost=Number(x.savedPrice);source='Saved wishlist price';}
 else if(stated){cost=Number(stated[1]);source='Amount in gift name';}
 else if(valid(x.offer?.[0])){cost=Number(x.offer[0]);source='Comparable listing estimate';guessed=true;}
 else {cost=costRules.find(([pattern])=>pattern.test(name))?.[1]??25;source='Rough category estimate';guessed=true;}
 const size=x.overrideSize??(/\b(digital|download|gift card|gift certificate|giftcard|cash|subscription|tickets|experience)\b/i.test(name)?0
   :/\b(bike|bicycle|trampoline|keyboard piano|piano keyboard|electronic keyboard|keyboard|scooter|dollhouse|desk|vanity|bedding|comforter|sheets|floor lamp|ride on|bean bag|large plush|giant)\b/i.test(name)?3
   :/\b(book|uno|cards|stickers|lip balm|keychain|hair clips|necklace|earrings|socks|bracelet|nail polish|phone case|earbuds|mascara|passport holder|underwear|card set|pass the pigs)\b/i.test(name)?1:2);
 return {cost,size,source,guessed};
}
function scoreData(all,kids,includeWishlist){
 const eligible=all.filter(x=>!x.skip&&(includeWishlist||x.purchased));
 const byKid=new Map(kids.map(name=>[name,{name,own:0,cost:0,points:0,guesses:0,lines:[]}]));
 const shared={name:'Shared',own:0,cost:0,points:0,guesses:0,lines:[]};
 let total=0,guesses=0;
 for(const x of eligible){
  const v=scoreValue(x);
  const targets=x.shared?[...new Set((x.sharedWith||[]).map(i=>kids[i]).filter(Boolean))]:[x.kid].filter(n=>byKid.has(n));
  if(!targets.length)continue;
  total+=v.cost;guesses+=Number(v.guessed);
  const k=x.shared?shared:byKid.get(targets[0]);
  k.own++;
  k.cost+=v.cost;
  k.points+=v.size;
  k.guesses+=Number(v.guessed);
  k.lines.push({...v,x,targets});
 }
 return {rows:[...byKid.values()],shared,total,guesses,count:eligible.length};
}
const approxUsd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
function renderScore(){
 const zone=byId('score-content'), view=byId('score-view');
 const includeWishlist=byId('score-scope').value==='all';
 const open=new Set([...zone.querySelectorAll('details[open]')].map(d=>d.dataset.key));
 const prevFocus=view.contains(document.activeElement)?document.activeElement?.dataset?.scoreFocus:null;
 if(!loaded){
  zone.replaceChildren(elem('p','Open the full family link to load the scorecard.','empty'));
  return;
 }
 if(!connected||!addReady){
  zone.replaceChildren(elem('p','Waiting for the latest shared gifts and purchase marks…','empty'));
  return;
 }
 const {rows,shared,total,guesses,count}=scoreData(items,recipients,includeWishlist);
 const spread=key=>rows.length?Math.max(...rows.map(k=>k[key]))-Math.min(...rows.map(k=>k[key])):0;
 const top=elem('div',null,'score-summary');
 top.append(elem('strong',count+' '+(includeWishlist?'gifts on the list':'gifts marked purchased')+' · ≈'+approxUsd.format(total)));
 top.append(elem('span','Largest gaps between kids: '+spread('own')+' individual gifts · ≈'+approxUsd.format(spread('cost'))+' · '+spread('points')+' size points'));
 if(guesses)top.append(elem('span',guesses+' '+(guesses===1?'gift uses':'gifts use')+' a rough or comparable price estimate.'));
 const cards=elem('div',null,'score-cards');
 for(const [i,k] of [...rows,shared].entries()){
  const isShared=k===shared;
  const card=elem('article',null,isShared?'score-card score-shared-card':'score-card');
  card.append(elem('h3',k.name));
  const metrics=elem('dl',null,'score-metrics');
  const specs=[[isShared?'Shared gifts':'Individual gifts',k.own],['Estimated value','≈'+approxUsd.format(k.cost)],['Wrap size',k.points+' pts']];
  for(const [label,val] of specs){
   const box=elem('div');box.append(elem('dt',label),elem('dd',val));metrics.append(box);
  }
  card.append(metrics,elem('p',(isShared?'Not included in the kids’ totals · ':'')+k.guesses+' rough '+(k.guesses===1?'price':'prices'),'score-note'));
  const d=elem('details');d.dataset.key='kid-'+i;d.open=open.has(d.dataset.key);
  const summary=elem('summary','Gift-by-gift breakdown');summary.dataset.scoreFocus=d.dataset.key;d.append(summary);
  if(!k.lines.length)d.append(elem('p','No gifts in this view.','score-note'));
  else {
   const list=elem('ul',null,'score-lines');
   for(const line of k.lines){
    const li=elem('li');li.append(elem('strong',line.x.name),elem('span',(line.x.shared?line.targets.join(', ')+' · ':'')+'≈'+money(line.cost)+' · '+(sizeLabels[line.size]||'No wrap')+' · '+line.source));
    appendScoreActions(li,line.x);list.append(li);
   }
   d.append(list);
  }
  card.append(d);cards.append(card);
 }
 zone.replaceChildren(top,cards);
 if(!editsReady)zone.append(elem('p','Item edits are temporarily unavailable. You can still mark purchases.','score-note'));
 if(prevFocus)[...zone.querySelectorAll('[data-score-focus]')].find(s=>s.dataset.scoreFocus===prevFocus)?.focus({preventScroll:true});
}

function setTab(next){
 tab=next;
 for(const [id,name] of [['tab-list','list'],['tab-purchased','purchased'],['tab-score','score'],['tab-sheet','sheet']]){
  const b=byId(id);b.setAttribute('aria-selected',String(tab===name));b.tabIndex=tab===name?0:-1;
 }
 byId('list-view').hidden=tab!=='list';
 byId('purchased-view').hidden=tab!=='purchased';
 byId('sheet-view').hidden=tab!=='sheet';
 byId('score-view').hidden=tab!=='score';
  byId('kids').closest('fieldset').hidden=tab==='sheet'||tab==='score';
 document.querySelector('.viewtoggle').hidden=tab==='sheet'||tab==='score';
 document.querySelector('main.wrap').classList.toggle('wide',tab==='sheet');
 render();
}
function render(){
 const matches=getMatching({kid,mode:ui.mode.value,cap:ui.cap.value,sort:ui.sort.value,query:ui.query.value.trim()});
 ui.count.textContent=matches.length+' of '+items.length+' '+'entries';
 applyLayout();
 if(!matches.length)ui.results.replaceChildren(elem('p',loaded?'No gifts match those filters. Try a different search or reset the filters.':'Open the full family link to load gifts.','empty'));
 else if(kid==='All'&&matches.some(x=>x.shared)){
  const own=matches.filter(x=>!x.shared), sharedOnes=matches.filter(x=>x.shared);
  const parts=[];
  if(own.length)parts.push(itemBox(own));
  const g=elem('section',null,'kid-group shared-group');
  const h=elem('h2','Shared gifts');const n=elem('span',String(sharedOnes.length),'n');h.append(n);g.append(h);
  g.append(itemBox(sharedOnes));parts.push(g);
  ui.results.className='sections';
  ui.results.replaceChildren(...parts);
 } else ui.results.replaceChildren(...matches.map(layout==='list'?makeRow:makeCard));
 const p=items.filter(x=>!x.skip&&x.purchased).length;
 document.getElementById('progress').textContent=loaded?p+' marked purchased':'';
 byId('tab-list-count').textContent=loaded?String(items.filter(x=>!x.skip&&!x.purchased&&inKid(x)).length):'';
 byId('tab-purchased-count').textContent=loaded?String(items.filter(x=>x.purchased&&inKid(x)).length):'';
 byId('tab-sheet-count').textContent=loaded?String(items.length):'';
 if(tab==='purchased')renderPurchased();
 if(tab==='sheet')renderSheet();
  if(tab==='score')renderScore();
}
function choose(name){kid=name;document.querySelectorAll('[data-kid]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.kid===kid)));render();}
byId('kids').addEventListener('click',e=>{const b=e.target.closest('button[data-kid]');if(b)choose(b.dataset.kid);});
byId('new-gift').addEventListener('submit',addGift);
byId('tab-list').addEventListener('click',()=>setTab('list'));
byId('view-cards').addEventListener('click',()=>setLayout('cards'));
byId('view-list').addEventListener('click',()=>setLayout('list'));
byId('tab-purchased').addEventListener('click',()=>setTab('purchased'));
byId('tab-sheet').addEventListener('click',()=>setTab('sheet'));
byId('tab-score').addEventListener('click',()=>setTab('score'));
byId('score-scope').addEventListener('change',renderScore);
document.querySelector('.tabs').addEventListener('keydown',e=>{
 if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
 const order=['list','purchased','score','sheet'];const i=order.indexOf(tab);
 const next=order[(i+(e.key==='ArrowRight'?1:order.length-1))%order.length];setTab(next);byId('tab-'+next).focus();
});
byId('filters').addEventListener('submit',e=>e.preventDefault());
ui.query.addEventListener('input',render);
[ui.mode,ui.cap,ui.sort].forEach(x=>x.addEventListener('change',render));
byId('reset').addEventListener('click',()=>{byId('filters').reset();choose('All');});
render();

// ---- Spreadsheet view: all kids in one table ----
const sheetCols=[
 {key:'kid',label:'Kid',get:x=>kidLabel(x)},
 {key:'gift',label:'Gift',get:x=>x.name,cls:'gift'},
 {key:'status',label:'Status',get:x=>x.skip?'Skipped':x.purchased?'Purchased':'Wanted'},
 {key:'price',label:'Price',num:true,get:x=>x.skip?null:(x.price??x.savedPrice??null)},
 {key:'pricetype',label:'Price type',get:x=>{
   if(x.skip)return '';
   if(x.overridePrice!=null||x.added)return x.price!==null?'Family-entered':'';
   if(x.offer?.[0]!=null)return x.offer[3]||'Retailer price';
   if((x.savedPrice??null)!==null)return 'Giftster saved price';
   return '';
 }},
 {key:'store',label:'Store',get:x=>x.added?(safeHref(x.original)?new URL(x.original).hostname.replace(/^www\./,''):''):(x.offer?.[1]||(safeHref(x.original)&&x.original.includes('amazon.com')?'Amazon':''))},
 {key:'link',label:'Link',get:x=>x.skip?null:(safeHref(x.locked?x.offer?.[2]:x.original||x.offer?.[2])||safeHref(x.offer?.[2]))},
 {key:'saved',label:'Saved price',num:true,get:x=>x.savedPrice??null},
 {key:'notes',label:'Notes',cls:'notes',get:x=>[String(x.note||'').replace(/^Purchased(?:;\s*)?/,'').trim(),x.offer?.[4],x.needs?'Needs a choice':''].filter(Boolean).join(' ')},
 {key:'source',label:'Source',get:x=>x.added?'Added by family':'Wish list'},
 {key:'action',label:'Purchased?',sort:false,get:x=>x.purchased?1:0}
];
let sheetSort={key:null,dir:1};
function sheetStatus(x){return x.skip?'skipped':x.purchased?'purchased':'wanted';}
function renderSheet(){
 const table=byId('sheet-table');
 if(!loaded){
  table.replaceChildren();byId('sheet-count').textContent='';byId('sheet-totals').textContent='';
  if(!byId('sheet-empty')){const p=elem('p','Open the full family link to load gifts.','empty');p.id='sheet-empty';byId('sheet-view').append(p);}
  return;
 }
 byId('sheet-empty')?.remove();
 const fk=byId('sheet-kid').value, fs=byId('sheet-status').value;
 const words=byId('sheet-query').value.toLocaleLowerCase().replace(/[’']/g,'').split(/\s+/).filter(Boolean);
 let rows=items.filter(x=>{
  if(fk!=='All'&&x.kid!==fk)return false;
  if(fs!=='all'&&sheetStatus(x)!==fs)return false;
  const hay=[x.kid,x.shared?sharedFor(x):'',x.name,x.note,x.offer?.[1],x.offer?.[4],x.sku].join(' ').toLocaleLowerCase().replace(/[’']/g,'');
  return words.every(w=>hay.includes(w));
 });
 const col=sheetCols.find(c=>c.key===sheetSort.key);
 if(col){
  rows=rows.map((x,i)=>[x,i]).sort((a,b)=>{
   const va=col.get(a[0]), vb=col.get(b[0]);
   const ea=va===null||va===undefined||va==='', eb=vb===null||vb===undefined||vb==='';
   if(ea||eb)return ea&&eb?a[1]-b[1]:ea?1:-1;
   const c=col.num?va-vb:String(va).localeCompare(String(vb),undefined,{numeric:true,sensitivity:'base'});
   return c?c*sheetSort.dir:a[1]-b[1];
  }).map(p=>p[0]);
 } else {
  const order=n=>{const i=recipients.indexOf(n);return i<0?(n===SHARED_LABEL?recipients.length:99):i;};
  rows=rows.map((x,i)=>[x,i]).sort((a,b)=>order(a[0].kid)-order(b[0].kid)||a[1]-b[1]).map(p=>p[0]);
 }
 const thead=elem('thead'), hr=elem('tr');
 const corner=elem('th','#','rownum');corner.scope='col';hr.append(corner);
 for(const c of sheetCols){
  const th=elem('th',null,c.num?'num':null);th.scope='col';
  if(c.sort===false){th.textContent=c.label;}
  else{
   const active=sheetSort.key===c.key;
   th.setAttribute('aria-sort',active?(sheetSort.dir===1?'ascending':'descending'):'none');
   th.dataset.col=c.key;
   const b=elem('button');b.type='button';
   b.append(document.createTextNode(c.label),elem('span',active?(sheetSort.dir===1?' ▲':' ▼'):'','arrow'));
   b.setAttribute('aria-label','Sort by '+c.label+(active?(sheetSort.dir===1?', currently ascending':', currently descending'):''));
   b.addEventListener('click',()=>{
    if(sheetSort.key===c.key){if(sheetSort.dir===1)sheetSort.dir=-1;else sheetSort={key:null,dir:1};}
    else sheetSort={key:c.key,dir:1};
    renderSheet();
    byId('sheet-table').querySelector('th[data-col="'+c.key+'"] button')?.focus({preventScroll:true});
   });
   th.append(b);
  }
  hr.append(th);
 }
 thead.append(hr);
 const tbody=elem('tbody');
 rows.forEach((x,i)=>{
  const tr=elem('tr',null,x.purchased?'bought':null);
  tr.append(elem('td',String(i+1),'rownum'));
  for(const c of sheetCols){
   const td=elem('td',null,[c.cls,c.num?'num':null].filter(Boolean).join(' ')||null);
   const v=c.get(x);
   if(c.key==='kid' && x.shared){td.append(document.createTextNode(v));td.title=sharedFor(x);}
   if(c.key==='status'){td.append(elem('span',v,'st '+sheetStatus(x)));}
   else if(c.key==='gift'){
    const href=x.skip?null:(safeHref(x.locked?x.offer?.[2]:x.original||x.offer?.[2]));
    const a=anchor(x.name,href);if(a)td.append(a);else td.textContent=x.name;
   }
   else if(c.key==='link'){
    const a=anchor('Open',v);if(a){a.setAttribute('aria-label','Open store link: '+x.name);td.append(a);}
   }
   else if(c.key==='action'){
    if(!x.skip){
     const mark=elem('button',pending.has(x.id)?'Saving…':x.purchased?'Undo purchased':'Mark purchased','mark');
     mark.type='button';mark.disabled=!connected||pending.has(x.id);
     mark.setAttribute('aria-label',(x.purchased?'Undo purchased: ':'Mark purchased: ')+x.name);
     mark.addEventListener('click',()=>setPurchased(x,!x.purchased));
     td.append(mark);
    }
   }
   else if(c.num)td.textContent=v===null||v===undefined?'':money(v);
   else td.textContent=v??'';
   tr.append(td);
  }
  tbody.append(tr);
 });
 if(!rows.length){
  const tr=elem('tr'), td=elem('td','No gifts match those filters.','empty');td.colSpan=sheetCols.length+1;tr.append(td);tbody.append(tr);
 }
 table.replaceChildren(thead,tbody);
 byId('sheet-count').textContent=rows.length+' of '+items.length+' entries';
 const sum=list=>list.reduce((t,x)=>t+(x.skip?0:(x.price??x.savedPrice??0)),0);
 const bought=rows.filter(x=>x.purchased), wanted=rows.filter(x=>!x.purchased&&!x.skip);
 byId('sheet-totals').textContent=rows.length?'Wanted: '+wanted.length+' ('+money(sum(wanted))+') · Purchased: '+bought.length+' ('+money(sum(bought))+')'+(rows.some(x=>x.skip)?' · Skipped: '+rows.filter(x=>x.skip).length:''):'';
}
['sheet-kid','sheet-status'].forEach(id=>byId(id).addEventListener('change',renderSheet));
byId('sheet-query').addEventListener('input',renderSheet);


const TRACKER_EMAIL='gift-tracker@holiday-gift-checklist.firebaseapp.com';
const IDLE_MS=60000;
let lockTimer=0,idleUntil=0,unlocked=false,trackerAuth=null,trackerSignOut=null;
function hidePrivateBoard(){
 document.body.classList.remove('tracker-unlocked');
 document.querySelector('main.wrap').inert=true;
 if(byId('score-edit').open)byId('score-edit').close();
}
function lockBoard(){
 if(!unlocked)return;
 unlocked=false;clearTimeout(lockTimer);hidePrivateBoard();
 if(trackerAuth)void trackerSignOut(trackerAuth).catch(()=>{});
 location.reload();
}
function checkIdle(){if(unlocked&&Date.now()>=idleUntil)lockBoard();}
function recordActivity(event){
 if(!unlocked||(event&&!event.isTrusted))return;
 if(event&&Date.now()>=idleUntil){lockBoard();return;}
 idleUntil=Date.now()+IDLE_MS;
 clearTimeout(lockTimer);
 lockTimer=setTimeout(checkIdle,IDLE_MS);
}
for(const e of ['pointerdown','pointermove','keydown','touchstart','touchmove','wheel','scroll']){
 window.addEventListener(e,recordActivity,{passive:true,capture:true});
}
document.addEventListener('visibilitychange',checkIdle);
window.addEventListener('focus',checkIdle);
window.addEventListener('pagehide',hidePrivateBoard);
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
byId('lock-now').addEventListener('click',lockBoard);
async function bindUnlock(){
 const help=byId('unlock-status'), form=byId('unlock-form'), submit=byId('unlock-submit'), input=byId('tracker-password');
 if(!/^#\/h\/[a-f0-9]{64}$/.test(location.hash)){help.textContent='Open the full family link to unlock the tracker.';return;}
 if(!firebaseConfig?.projectId){help.textContent='The tracker isn’t configured yet.';return;}
 try{
  const [{initializeApp},{initializeAuth,inMemoryPersistence,signInWithEmailAndPassword,signOut}]=await Promise.all([
   import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'),
   import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js')
  ]);
  const app=initializeApp(firebaseConfig);
  trackerAuth=initializeAuth(app,{persistence:inMemoryPersistence});
  trackerSignOut=signOut;
  form.hidden=false;help.textContent='';input.focus();
  form.addEventListener('submit',async e=>{
   e.preventDefault();
   if(submit.disabled||!input.value)return;
   submit.disabled=true;help.textContent='Unlocking…';
   try{
    await signInWithEmailAndPassword(trackerAuth,TRACKER_EMAIL,input.value);
    input.value='';
    document.querySelector('main.wrap').inert=false;
    document.body.classList.add('tracker-unlocked');
    unlocked=true;recordActivity();
    await start(app);
    if(unlocked)byId('lock-now').focus({preventScroll:true});
   }catch(err){
    const code=err?.code;
    help.textContent=code==='auth/network-request-failed'?'Can’t reach the tracker. Check your connection and try again.'
     :code==='auth/too-many-requests'?'Too many attempts. Wait a bit and try again.'
     :'That password didn’t unlock the tracker.';
    input.select();
   }finally{submit.disabled=false;}
  });
 }catch{help.textContent='Could not load the lock screen. Check your connection and reload.';}
}

bindUnlock();

function updateSharedPicker(){
 const on=byId('new-recipient').value==='shared';
 byId('shared-picker').hidden=!on;
}
byId('new-recipient').addEventListener('change',updateSharedPicker);
byId('new-gift').addEventListener('reset',()=>setTimeout(updateSharedPicker,0));
