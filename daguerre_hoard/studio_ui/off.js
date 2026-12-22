const es=(localStorage.getItem('daguerre-lang')||navigator.language).startsWith('es');
document.documentElement.lang=es?'es':'en';
document.documentElement.dataset.theme=localStorage.getItem('daguerre-theme')||'dark';
const button=document.getElementById('activate');
if(!es){
  const photos=document.body.dataset.module==='photos';
  document.getElementById('message').textContent=(photos?'Photos':'Illustration')+' is off';
  button.textContent='Turn on';
  document.querySelectorAll('.studio-owner a').forEach((link,i)=>{link.textContent=['Photos','Illustration','Projects'][i];});
}
button.onclick=async()=>{button.disabled=true;try{const r=await fetch('/api/studio/modules/'+document.body.dataset.module,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:true,automatic:false})});if(!r.ok)throw Error((await r.json()).message);location.reload();}catch(e){document.getElementById('error').textContent=e.message;button.disabled=false;}};
