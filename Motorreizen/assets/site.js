// Gedeelde code: escapen, beheerdersstatus en de lijst met reizen
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function authStatus(){try{const r=await fetch('/api/auth',{cache:'no-store'});return await r.json()}catch{return {admin:null}}}
function toast(t){let d=document.querySelector('.toast');if(!d){d=document.createElement('div');d.className='toast';d.setAttribute('role','status');document.body.appendChild(d)}d.textContent=t;d.classList.add('on');clearTimeout(d._t);d._t=setTimeout(()=>d.classList.remove('on'),3500)}
const VAST=[{href:'/alpen-passenparade/',titel:'Alpen Passenparade',meta:'MTR Motorreizen · 11 dagen · Oostenrijk · Zwitserland · Italië',foto:'/alpen-passenparade/img/selva.jpg',tag:'Met 3D-weergave'}];
async function toonReizen(el,{admin=false}={}){
  const kaart=(x)=>`<div class="reis-wrap">${x.id&&admin?`<button class="del" data-id="${esc(x.id)}" data-t="${esc(x.titel)}" aria-label="Verwijder ${esc(x.titel)}">Verwijderen</button>`:''}<a class="reis" href="${esc(x.href)}"><div class="img"${x.foto?` style="background-image:url('${esc(x.foto)}')"`:''}><span class="tag${x.nieuw?' new':''}">${esc(x.tag)}</span></div><div class="t"><h3>${esc(x.titel)}</h3><div class="m">${esc(x.meta)}</div></div></a></div>`;
  el.innerHTML=VAST.map(kaart).join('');
  let lijst=[];try{const r=await fetch('/api/reizen',{cache:'no-store'});if(r.ok)lijst=await r.json()}catch{}
  el.insertAdjacentHTML('beforeend',lijst.map(x=>kaart({id:x.id,href:'/reis?id='+encodeURIComponent(x.id),titel:x.titel,foto:/^https:\/\/upload\.wikimedia\.org\//.test(x.foto||'')?x.foto:null,meta:[x.organisator,x.dagen?x.dagen+' dagen':'',x.regio].filter(Boolean).join(' · '),tag:'Reisgids',nieuw:true})).join(''));
  el.querySelectorAll('.del').forEach(b=>b.onclick=async()=>{
    if(b.dataset.zeker!=='1'){b.dataset.zeker='1';b.textContent='Zeker? Klik nogmaals';setTimeout(()=>{b.dataset.zeker='';b.textContent='Verwijderen'},4000);return}
    b.disabled=true;const r=await fetch('/api/reizen?id='+encodeURIComponent(b.dataset.id),{method:'DELETE'});
    if(r.ok){b.closest('.reis-wrap').remove();toast('“'+b.dataset.t+'” is verwijderd.')}else{b.disabled=false;toast('Verwijderen lukte niet.')}
  });
  return lijst.length+VAST.length;
}
async function uitloggen(){await fetch('/api/auth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'logout'})});location.href='/'}
