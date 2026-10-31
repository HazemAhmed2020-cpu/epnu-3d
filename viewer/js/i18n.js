import dictionary from './translations.js?v=tour-building-checkpoint-r29-20261031';
const STORAGE = 'epnu.language.v1';
let language = 'ar';
try { const saved=localStorage.getItem(STORAGE); if(saved==='ar'||saved==='en') language=saved; else if(new URLSearchParams(location.search).get('lang')==='en') language='en'; } catch {}
export const getLanguage = () => language;
function savedPreference(key, fallback) { try { const value=localStorage.getItem(key); return ['ar','en'].includes(value)?value:fallback; } catch { return fallback; } }
let timetableLanguage=savedPreference('epnu.timetable.language.v1',language);
let voiceLanguage=savedPreference('epnu.voice.language.v1',language);
export const getTimetableLanguage=()=>timetableLanguage;
export const getMapLanguage=()=>timetableLanguage;
export const pickMapName=obj=>timetableLanguage==='en'?(obj?.name_en||english(obj?.name_ar||'')):(obj?.name_ar||obj?.name_en||'');
export const getVoiceLanguage=()=>voiceLanguage;
const languageFor=el=>el?.closest?.('#sched,.label3d,.room-label,.door-sign,#floor-rail,#building-list,#tooltip,#view-tabs,#legend,#compass')?timetableLanguage:(el?.closest?.('#tour-card,#route-panel')?voiceLanguage:language);
export function setTimetableLanguage(next) {
 if(!['ar','en'].includes(next)||next===timetableLanguage)return;
 timetableLanguage=next;try{localStorage.setItem('epnu.timetable.language.v1',next);}catch{}
 syncDirection();window.dispatchEvent(new CustomEvent('epnu:timetable-language',{detail:{language:next}}));localizeDOM();
}
export function setVoiceLanguage(next) {
 if(!['ar','en'].includes(next)||next===voiceLanguage)return;
 voiceLanguage=next;try{localStorage.setItem('epnu.voice.language.v1',next);}catch{}
 syncDirection();window.dispatchEvent(new CustomEvent('epnu:voice-language',{detail:{language:next}}));localizeDOM(document.getElementById('tour-card'));localizeDOM(document.getElementById('route-panel'));
}
const escapeRE = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pattern = new RegExp(Object.keys(dictionary).sort((a,b)=>b.length-a.length).map(escapeRE).join('|'), 'g');
export function english(value) {
 let s=String(value??'');
 if(dictionary[s]) return dictionary[s];
 s=s.replace(/جدول (.+?) لسه منزلش رسميًا/g,(_,term)=>`${english(term)} timetable has not been published yet`)
  .replace(/بعد (\d+) دقيقة/g,'In $1 minutes').replace(/بعد (\d+) (?:أيام|يوم)/g,'In $1 days')
  .replace(/(\d+) لجان/g,'$1 exam rooms').replace(/الخطوة (\d+) من (\d+)/g,'Step $1 of $2')
  .replace(/سرعة الحركة: ([\d.]+)× — اضغط للتغيير/g,'Movement speed: $1× — tap to change')
  .replace(/حوالي (\d+) م · (\d+) دقيقة مشي/g,'About $1 m · $2 min walk')
  .replace(/([\d:]+) ص\b/g,'$1 AM').replace(/([\d:]+) م\b/g,'$1 PM');
 s=s.replace(pattern,m=>dictionary[m]);
 s=s.replace(/([\d:]+)\s*ص(?=\s|$|–)/g,'$1 AM').replace(/([\d:]+)\s*م(?=\s|$|–)/g,'$1 PM');
 return s.replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/،/g,',').replace(/[\u200e\u200f]/g,'');
}
export const t = value => language==='en'?english(value):String(value??'');
export const pickName = obj => language==='en'?(obj?.name_en||english(obj?.name_ar||'')):(obj?.name_ar||obj?.name_en||'');
const records=new WeakMap();
function translateText(node) {
 const current=node.nodeValue, previous=records.get(node);
 let source=(previous&&current===previous.last)?previous.source:current;
 const next=languageFor(node.parentElement)==='en'?english(source):source;
 if(next!==current)node.nodeValue=next;
 records.set(node,{source,last:next});
}
const attrRecords=new WeakMap();
function translateAttributes(el){
 let attrs=attrRecords.get(el);if(!attrs){attrs={};attrRecords.set(el,attrs);}
 for(const name of ['title','placeholder','aria-label','alt']){
  if(!el.hasAttribute(name))continue;
  const current=el.getAttribute(name),prev=attrs[name];const source=prev&&current===prev.last?prev.source:current;
  const next=languageFor(el)==='en'?english(source):source;
  if(next!==current)el.setAttribute(name,next);attrs[name]={source,last:next};
 }
}
export function localizeDOM(root=document.body){
 if(!root)return;
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement?.closest('script,style,[data-language-switch]')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
 const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);nodes.forEach(translateText);
 if(root.nodeType===1)translateAttributes(root);
 root.querySelectorAll?.('[title],[placeholder],[aria-label],[alt]').forEach(translateAttributes);
 root.querySelectorAll?.('[data-name-en]').forEach(el=>{
  const code=languageFor(el);const value=code==='en'?el.dataset.nameEn:el.dataset.nameAr||el.dataset.nameEn;
  if(el.textContent!==value){el.textContent=value;records.delete(el.firstChild);}
  if(el.getAttribute('title')!==value)el.setAttribute('title',value);
  el.lang=code;el.dir=code==='ar'?'rtl':'ltr';
 });
}
function syncButtons(){
 for(const [attribute,selected] of [['data-set-language',language],['data-set-timetable-language',timetableLanguage],['data-set-voice-language',voiceLanguage]]) {
  document.querySelectorAll('['+attribute+']').forEach(b=>{const active=b.getAttribute(attribute)===selected;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});
 }
 document.getElementById('sched')?.setAttribute('data-table-language',timetableLanguage);
 document.getElementById('voice-row')?.setAttribute('data-voice-language',voiceLanguage);
}
function syncDirection(){
 document.documentElement.lang=language;document.documentElement.dir=language==='ar'?'rtl':'ltr';
 document.querySelectorAll('#exam').forEach(el=>{el.lang=language;el.dir=language==='ar'?'rtl':'ltr';});
 document.querySelectorAll('#tour-card,#route-panel,#voice-row').forEach(el=>{el.lang=voiceLanguage;el.dir=voiceLanguage==='ar'?'rtl':'ltr';});
 document.querySelectorAll('#view-tabs,#floor-rail,#legend,#compass').forEach(el=>{el.lang=timetableLanguage;el.dir=timetableLanguage==='ar'?'rtl':'ltr';});
 const table=document.getElementById('sched');if(table){table.lang=timetableLanguage;table.dir=timetableLanguage==='ar'?'rtl':'ltr';}
 syncButtons();
}
export function setLanguage(next){
 if(!['ar','en'].includes(next)||next===language)return;
 language=next;try{localStorage.setItem(STORAGE,next);}catch{}
 syncDirection();window.dispatchEvent(new CustomEvent('epnu:language',{detail:{language:next}}));localizeDOM();
}
let observer,queued=false;
function init(){
 syncDirection();localizeDOM();
 document.addEventListener('click',e=>{
  const table=e.target.closest('[data-set-timetable-language]');if(table){setTimetableLanguage(table.dataset.setTimetableLanguage);return;}
  const voice=e.target.closest('[data-set-voice-language]');if(voice){setVoiceLanguage(voice.dataset.setVoiceLanguage);return;}
  const btn=e.target.closest('[data-set-language]');if(btn)setLanguage(btn.dataset.setLanguage);
 });
 observer=new MutationObserver(()=>{if(queued)return;queued=true;queueMicrotask(()=>{queued=false;observer.disconnect();localizeDOM();observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','placeholder','aria-label','alt']});});});
 observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['title','placeholder','aria-label','alt']});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
