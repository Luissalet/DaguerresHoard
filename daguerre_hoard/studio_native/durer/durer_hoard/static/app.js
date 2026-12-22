const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const S={
en:{illustrations:'Illustrations',newIllustration:'New illustration',importArtwork:'Import a file',engineMissing:'The drawing engine is missing',allIllustrations:'All illustrations',libraryEmpty:'No illustrations yet',
  undo:'Undo (Ctrl Z)',redo:'Redo (Ctrl Shift Z)',zoomIn:'Zoom in',zoomOut:'Zoom out',fit:'Fit',format:'Format',export:'Export',exported:'Exported as ',
  select:'Select (V)',rectangle:'Rectangle (R)',ellipse:'Ellipse (E)',polygon:'Polygon (G)',star:'Star (S)',pen:'Pen (P)',text:'Text (T)',drag:'Drag on the sheet to draw',
  objects:'Objects',noObjects:'Nothing drawn yet',object:'Object',forNew:'For what you draw',fill:'Fill',stroke:'Line',strokeWidth:'Thickness',applyPaint:'Apply to the object',unknownPaint:'The engine does not report it',noPaint:'Change a colour or the thickness first',
  transform:'Move and turn',moveX:'Across',moveY:'Down',scale:'Scale, %',rotation:'Turn, °',applyTransform:'Apply to the object',selectFirst:'Choose an object in the list first',
  document:'Document',downloadNative:'Download the editable file',openDesktop:'Open in the desktop editor',opening:'Opening the desktop editor',opened:'Open in the desktop editor',refreshPreview:'Draw it again',inspectDocument:'Read the objects again',
  nativeActions:'Run an engine tool',arguments:'Arguments, in JSON',run:'Run',engineTools:'See every tool',engineToolsTitle:'Engine tools',toolsTab:'Tools',commandsTab:'Commands',filterCatalog:'Find a tool',catalogCount:(a,b)=>a+' tools, '+b+' commands',badJson:'The arguments are not valid JSON: ',
  saving:'Saving',close:'Close',cancel:'Cancel',create:'Create',import:'Import',add:'Add',name:'Name',addText:'Add text',textLabel:'Text',importTitle:'Import a file',imported:'The original was copied into the illustration',
  canvasWidth:'Width',canvasHeight:'Height',canvasUnits:'Units',points:'Points',pixels:'Pixels',millimeters:'Millimetres',centimeters:'Centimetres',inches:'Inches',picas:'Picas',meters:'Metres',yards:'Yards',feet:'Feet',feetInches:'Feet, in decimals'},
es:{illustrations:'Ilustraciones',newIllustration:'Nueva ilustración',importArtwork:'Importar archivo',engineMissing:'Falta el motor de dibujo',allIllustrations:'Todas las ilustraciones',libraryEmpty:'Todavía no hay ilustraciones',
  undo:'Deshacer (Ctrl Z)',redo:'Rehacer (Ctrl Mayús Z)',zoomIn:'Acercar',zoomOut:'Alejar',fit:'Ajustar',format:'Formato',export:'Exportar',exported:'Exportada en ',
  select:'Elegir (V)',rectangle:'Rectángulo (R)',ellipse:'Elipse (E)',polygon:'Polígono (G)',star:'Estrella (S)',pen:'Pluma (P)',text:'Texto (T)',drag:'Arrastra sobre la hoja para dibujar',
  objects:'Objetos',noObjects:'Todavía no hay nada dibujado',object:'Objeto',forNew:'Para lo que dibujes',fill:'Relleno',stroke:'Línea',strokeWidth:'Grosor',applyPaint:'Aplicar al objeto',unknownPaint:'El motor no lo dice',noPaint:'Cambia antes un color o el grosor',
  transform:'Mover y girar',moveX:'A lo ancho',moveY:'A lo alto',scale:'Escala, %',rotation:'Giro, °',applyTransform:'Aplicar al objeto',selectFirst:'Elige antes un objeto de la lista',
  document:'Documento',downloadNative:'Descargar el archivo editable',openDesktop:'Abrir en el editor de escritorio',opening:'Abriendo el editor de escritorio',opened:'Abierta en el editor de escritorio',refreshPreview:'Volver a dibujarla',inspectDocument:'Volver a leer los objetos',
  nativeActions:'Usar una herramienta del motor',arguments:'Argumentos, en JSON',run:'Ejecutar',engineTools:'Ver todas las herramientas',engineToolsTitle:'Herramientas del motor',toolsTab:'Herramientas',commandsTab:'Órdenes',filterCatalog:'Buscar herramienta',catalogCount:(a,b)=>a+' herramientas, '+b+' órdenes',badJson:'Los argumentos no son un JSON válido: ',
  saving:'Guardando',close:'Cerrar',cancel:'Cancelar',create:'Crear',import:'Importar',add:'Añadir',name:'Nombre',addText:'Añadir texto',textLabel:'Texto',importTitle:'Importar archivo',imported:'El original se ha copiado en la ilustración',
  canvasWidth:'Ancho',canvasHeight:'Alto',canvasUnits:'Unidades',points:'Puntos',pixels:'Píxeles',millimeters:'Milímetros',centimeters:'Centímetros',inches:'Pulgadas',picas:'Picas',meters:'Metros',yards:'Yardas',feet:'Pies',feetInches:'Pies, con decimales'}};
let lang=localStorage.getItem('daguerre-lang')||localStorage.getItem('durer-lang')||(globalThis.navigator?.language?.startsWith('es')?'es':'en');
let current=null, catalog=null, catalogTab='tools', zoom=1, selectedIds=[], lastDocument=null, activeShape=null, drawStart=null, inputPurpose='create', pendingImport=null, toastTimer=0;
const tr=k=>(S[lang]||S.en)[k]??S.en[k]??k;
const kinds={Rectangle:'Rectángulo',Ellipse:'Elipse',Polygon:'Polígono',Star:'Estrella',Path:'Trazado',Text:'Texto',Group:'Grupo',Image:'Imagen'};
const nameOf=obj=>{const kind=lang==='es'?kinds[obj.kind]||obj.kind||tr('object'):obj.kind||tr('object');return obj.name&&obj.name!==obj.kind?obj.name:kind};

function translate(){
  document.documentElement.lang=lang;
  $$('[data-i18n]').forEach(e=>e.textContent=tr(e.dataset.i18n));
  $$('[data-i18n-title]').forEach(e=>{e.title=tr(e.dataset.i18nTitle);if(e.hasAttribute('aria-label'))e.setAttribute('aria-label',e.title)});
  $$('[data-i18n-placeholder]').forEach(e=>e.placeholder=tr(e.dataset.i18nPlaceholder));
  $('#language').textContent=lang==='en'?'Español':'English';
  if(current)showObjects();
}
function toast(s){const e=$('#toast');e.textContent=s;e.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.classList.remove('show'),4000)}
function apiErrorMessage(payload,statusText){
  if(typeof payload==='string'&&payload.trim())return payload;
  const detail=payload?.detail;
  for(const message of [detail?.message,detail?.error,detail,payload?.message,payload?.error]){
    if(typeof message==='string'&&message.trim())return message;
  }
  const failed=payload?.results?.find(row=>row.is_error||row.result?.isError);
  const native=failed?.result;
  for(const message of [native?.structuredContent?.message,native?.structuredContent?.error,native?.message,native?.error]){
    if(typeof message==='string'&&message.trim())return message;
  }
  const text=native?.content?.filter(block=>block.type==='text'&&typeof block.text==='string').map(block=>block.text).join('\n');
  if(text){try{const parsed=JSON.parse(text);for(const message of [parsed.message,parsed.error])if(typeof message==='string'&&message.trim())return message}catch{}return text}
  return detail&&typeof detail==='object'?JSON.stringify(detail):(statusText||'Request failed');
}
async function req(url,opt){const r=await fetch(url,opt||{});let d;try{d=await r.json()}catch{d=await r.text()}if(!r.ok)throw Error(apiErrorMessage(d,r.statusText));return d}
const post=data=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
function visible(show){$('#workspace').classList.toggle('hidden',!show);$('#library').classList.toggle('hidden',show)}

// ---- the shelf of illustrations
async function projects(){
  try{
    const a=await req('/vector/api/illustrations'),g=$('#projectGrid');
    $('#projectCount').textContent=a.length||'';g.innerHTML='';g.className=a.length?'h-cosas':'h-vacio';
    if(!a.length){const b=document.createElement('b');b.textContent=tr('libraryEmpty');g.append(b);return}
    a.forEach(p=>{
      const c=document.createElement('button');c.type='button';c.className='h-cosa dibujo';
      const img=document.createElement('img'),b=document.createElement('b'),small=document.createElement('small');
      img.loading='lazy';img.alt='';img.src='/vector/api/illustrations/'+p.id+'/thumbnail?t='+encodeURIComponent(p.updated_at||'');
      img.onerror=()=>{const blank=document.createElement('span');blank.className='hueco';img.replaceWith(blank)};
      b.textContent=p.title;small.textContent=new Date(p.updated_at).toLocaleDateString(lang,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
      c.append(img);c.append(b);c.append(small);c.onclick=()=>open(p.id);g.append(c);
    });
  }catch(e){toast(e.message)}
}
async function open(id){
  try{
    selectedIds=[];lastDocument=null;zoom=1;current=await req('/vector/api/illustrations/'+id);visible(true);
    $('#projectTitle').textContent=current.title;$('#projectRef').textContent=current.reference;$('#saveStatus').textContent='';reflectObjectProperties(null);
    await catalogLoad();await inspect();await refresh();
  }catch(e){toast(e.message)}
}
async function create(title,canvas){try{const d=await req('/vector/api/illustrations',post({title,...canvas}));await open(d.id);await projects()}catch(e){toast(e.message)}}

// ---- the sheet
function fit(){
  const board=lastDocument?.artboards?.[0],img=$('#previewImage'),stage=$('#canvasStage'),sheet=$('#artboard');
  const w=board?.width||img.naturalWidth||612,h=board?.height||img.naturalHeight||792;
  const room={w:Math.max(120,(stage.clientWidth||800)-56),h:Math.max(160,(stage.clientHeight||600)-56)};
  const scale=Math.min(room.w/w,globalThis.innerWidth<761?Infinity:room.h/h)*zoom;
  sheet.style.width=Math.round(w*scale)+'px';sheet.style.height=Math.round(h*scale)+'px';$('#zoomValue').textContent=Math.round(zoom*100)+' %';
}
async function refresh(){if(!current)return;const i=$('#previewImage');i.onload=fit;i.src='/vector/api/illustrations/'+current.id+'/preview?t='+Date.now();fit()}
async function actions(list){
  if(!current)return;$('#saveStatus').textContent=tr('saving');
  try{await req('/vector/api/illustrations/'+current.id+'/actions',post({actions:list}));await inspect();await refresh()}catch(e){toast(e.message)}finally{$('#saveStatus').textContent=''}
}

// ---- its objects
const paintInputs=[['fillColor','fillState','fill'],['strokeColor','strokeState','stroke'],['strokeWidth','strokeWidthState','strokeWidth']];
function objectById(nodes,id){for(const obj of nodes||[]){if(obj.id===id)return obj;const found=objectById(obj.children,id);if(found)return found}return null}
function reflectObjectProperties(obj,preserveDraft=false){
  for(const [inputId,stateId,key] of paintInputs){
    const input=$('#'+inputId),value=obj?.[key],supported=key==='strokeWidth'?Number.isFinite(Number(value??NaN)):typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
    input.disabled=Boolean(obj)&&!supported;
    if(supported){const next=String(key==='strokeWidth'?Number(value):value.toLowerCase());if(!preserveDraft||input.value===input.dataset.documentValue)input.value=next;input.dataset.documentValue=next}
    $('#'+stateId).textContent=obj&&!supported?tr('unknownPaint'):'';input.dataset.reported=supported?'true':'false';
  }
  $('#selectionDetails').textContent=obj?nameOf(obj):tr('forNew');$('#selectionStatus').textContent=obj?String(obj.id):'';
  $('#applyPaint').classList.toggle('hidden',!obj);$('#transformPane').classList.toggle('hidden',!obj);
}
function showObjects(keepDraft=true){
  const pane=$('#objectSummary');pane.innerHTML='';let count=0;
  const walk=(items,depth)=>(items||[]).forEach(obj=>{
    if(obj.kind!=='Layer'){
      count++;const b=document.createElement('button');b.type='button';b.className='h-fila';b.style.paddingLeft=(8+depth*12)+'px';b.setAttribute?.('aria-pressed',String(selectedIds.includes(obj.id)));
      const s=document.createElement('span');s.className='h-crece';s.textContent=nameOf(obj);b.append(s);b.title=(obj.kind||'')+' '+obj.id;
      b.onclick=()=>{selectedIds=selectedIds.includes(obj.id)?[]:[obj.id];showObjects(false)};pane.append(b);
    }
    walk(obj.children,depth+(obj.kind==='Layer'?0:1));
  });
  walk(lastDocument?.layers,0);
  if(!count){const p=document.createElement('p');p.textContent=tr('noObjects');pane.append(p)}
  reflectObjectProperties(selectedIds.length?objectById(lastDocument?.layers,selectedIds[0]):null,keepDraft);
}
async function inspect(){
  if(!current)return;const projectId=current.id;
  try{
    const response=await req('/vector/api/illustrations/'+projectId+'/actions',post({actions:[{name:'inspect_document',arguments:{}}]}));
    if(current?.id!==projectId)return;
    const text=response.results.find(x=>x.name==='inspect_document')?.result?.content?.[0]?.text;
    lastDocument=text?JSON.parse(text):null;selectedIds=selectedIds.filter(id=>objectById(lastDocument?.layers,id));showObjects();
  }catch(e){toast(e.message)}
}
$('#applyPaint').onclick=()=>{
  const args=selectedIds.length?{ids:selectedIds}:{};
  for(const [inputId,,key] of paintInputs){const input=$('#'+inputId);if(!selectedIds.length||(input.dataset.reported==='true'&&input.value!==input.dataset.documentValue))args[key]=key==='strokeWidth'?Number(input.value):input.value}
  if(!Object.keys(args).some(k=>k!=='ids')){toast(tr('noPaint'));return}
  actions([{name:'set_paint',arguments:args}]);
};
$('#applyTransform').onclick=()=>{
  if(!selectedIds.length){toast(tr('selectFirst'));return}
  const args={ids:selectedIds,dx:Number($('#moveX').value)||0,dy:Number($('#moveY').value)||0,scale:Number($('#scaleValue').value)||100,rotate:Number($('#rotationValue').value)||0};
  actions([{name:'transform',arguments:args}]);
  $('#moveX').value=$('#moveY').value=$('#rotationValue').value='0';$('#scaleValue').value='100';
};

// ---- drawing
function press(b){$$('.tool').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));document.body?.classList.toggle('dibujando',Boolean(activeShape))}
$$('[data-shape]').forEach(b=>b.onclick=()=>{activeShape=b.dataset.shape;press(b);toast(tr('drag'))});
$$('[data-tool]').forEach(b=>b.onclick=()=>{activeShape=null;press(b);if(current)actions([{name:'select_tool',arguments:{tool:b.dataset.tool==='select'?'selection':b.dataset.tool}}])});
$('#textTool').onclick=()=>askFor('text','');
$('#artboard').addEventListener('pointerdown',e=>{if(!activeShape||!current)return;drawStart={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId)});
$('#artboard').addEventListener('pointermove',e=>{
  if(!drawStart)return;const box=$('#artboard').getBoundingClientRect(),r=$('#rubber');r.hidden=false;
  Object.assign(r.style,{left:Math.min(drawStart.x,e.clientX)-box.left+'px',top:Math.min(drawStart.y,e.clientY)-box.top+'px',width:Math.abs(e.clientX-drawStart.x)+'px',height:Math.abs(e.clientY-drawStart.y)+'px'});
});
$('#artboard').addEventListener('pointerup',async e=>{
  $('#rubber').hidden=true;if(!drawStart||!activeShape)return;
  const start=drawStart;drawStart=null;
  const box=$('#artboard').getBoundingClientRect(),board=lastDocument?.artboards?.[0]||{width:612,height:792};if(!box.width||!box.height)return;
  const point=p=>({x:Math.max(0,Math.min(board.width,(p.x-box.left)*board.width/box.width)),y:Math.max(0,Math.min(board.height,(p.y-box.top)*board.height/box.height))});
  const a=point(start),b=point({x:e.clientX,y:e.clientY}),w=Math.max(2,Math.abs(b.x-a.x)),h=Math.max(2,Math.abs(b.y-a.y));
  const args={shape:activeShape,fill:$('#fillColor').value,stroke:$('#strokeColor').value,strokeWidth:Number($('#strokeWidth').value)||2},mid={cx:(a.x+b.x)/2,cy:(a.y+b.y)/2};
  if(activeShape==='star')Object.assign(args,mid,{radius1:Math.max(w,h)/2,radius2:Math.max(w,h)/4,points:5});
  else if(activeShape==='polygon')Object.assign(args,mid,{radius:Math.max(w,h)/2,sides:6});
  else Object.assign(args,{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:w,height:h});
  await actions([{name:'draw_shape',arguments:args}]);
});

// ---- the bar
$('#language').onclick=()=>{lang=lang==='en'?'es':'en';localStorage.setItem('daguerre-lang',lang);localStorage.setItem('durer-lang',lang);translate();projects()};
$('#backButton').onclick=()=>{current=null;selectedIds=[];lastDocument=null;visible(false);projects()};
$('#undoButton').onclick=()=>actions([{name:'undo',arguments:{}}]);$('#redoButton').onclick=()=>actions([{name:'redo',arguments:{}}]);
$('#inspectButton').onclick=inspect;$('#refreshPreview').onclick=refresh;
$('#zoomIn').onclick=()=>{zoom=Math.min(8,zoom*1.25);fit()};$('#zoomOut').onclick=()=>{zoom=Math.max(.25,zoom/1.25);fit()};$('#zoomValue').onclick=()=>{zoom=1;fit()};
$('#exportButton').onclick=async()=>{
  if(!current)return;const fmt=$('#exportFormat').value;
  try{const d=await req('/vector/api/illustrations/'+current.id+'/export',post({format:fmt,arguments:{}}));const a=document.createElement('a');a.href=d.url;a.download=current.title+'.'+fmt;a.click();toast(tr('exported')+fmt.toUpperCase());await projects()}catch(e){toast(e.message)}
};
$('#openNative').onclick=async()=>{if(!current)return;toast(tr('opening'));try{await req('/vector/api/illustrations/'+current.id+'/open-gui',{method:'POST'});toast(tr('opened'))}catch(e){toast(e.message)}};
$('#downloadNative').onclick=()=>{if(!current)return;const a=document.createElement('a');a.href='/vector/api/illustrations/'+current.id+'/native';a.download=current.id+'.durer';a.click()};

// ---- the engine's own tools
async function catalogLoad(){
  if(catalog)return;catalog=await req('/vector/api/catalog');const s=$('#nativeTool');s.innerHTML='';
  (catalog.tools||[]).forEach(t=>{const o=document.createElement('option');o.value=t.name;o.textContent=t.name;s.append(o)});
}
function catalogRender(){
  if(!catalog)return;const q=$('#catalogSearch').value.toLowerCase(),a=catalogTab==='tools'?catalog.tools:catalog.commands,l=$('#catalogList');l.innerHTML='';
  $('#catalogSummary').textContent=tr('catalogCount')(catalog.tools.length,catalog.commands.length);
  (a||[]).filter(x=>JSON.stringify(x).toLowerCase().includes(q)).slice(0,450).forEach(x=>{
    const d=document.createElement('details');d.innerHTML='<summary><b></b><p></p></summary><pre></pre>';
    d.querySelector('b').textContent=x.name||x.command||'command';d.querySelector('p').textContent=x.description||x.summary||'';d.querySelector('pre').textContent=JSON.stringify(x.inputSchema||x.params||x,null,2);l.append(d);
  });
}
const closeCatalog=()=>{$('#catalogModal').classList.add('hidden');$('#catalogButton').focus()};
$('#catalogButton').onclick=()=>{catalogLoad().then(catalogRender).catch(e=>toast(e.message));$('#catalogModal').classList.remove('hidden');$('#catalogSearch').focus()};
$('#closeCatalog').onclick=closeCatalog;$('#catalogSearch').oninput=catalogRender;
$$('[data-catalog-tab]').forEach(b=>b.onclick=()=>{catalogTab=b.dataset.catalogTab;$$('[data-catalog-tab]').forEach(x=>x.setAttribute('aria-selected',String(x===b)));catalogRender()});
$('#runNative').onclick=async()=>{let args;try{args=JSON.parse($('#nativeArguments').value||'{}')}catch(e){toast(tr('badJson')+e.message);return}await actions([{name:$('#nativeTool').value,arguments:args}])};

// ---- asking for a name, a size or a text
function askFor(mode,initial){
  inputPurpose=mode;const create=mode==='create';
  $('#inputTitle').textContent=tr(create?'newIllustration':mode==='import'?'importTitle':'addText');$('#inputLabel').textContent=tr(mode==='text'?'textLabel':'name');
  $('#inputValue').value=initial||'';$('#canvasFields').classList.toggle('hidden',!create);$('#submitInput').textContent=tr(create?'create':mode==='import'?'import':'add');
  $('#inputModal').classList.remove('hidden');$('#inputValue').focus();
}
$('#createButton').onclick=()=>askFor('create','');
function bring(f){if(!f)return;pendingImport=f;askFor('import',f.name.replace(/\.[^.]+$/,''))}
$('#importFile').onchange=e=>bring(e.target.files[0]);
$('#cancelInput').onclick=$('#cancelInputText').onclick=()=>$('#inputModal').classList.add('hidden');
$('#inputForm').onsubmit=async e=>{
  e.preventDefault();const value=$('#inputValue').value.trim();if(!value)return;$('#inputModal').classList.add('hidden');
  if(inputPurpose==='create')await create(value,{width:Number($('#canvasWidth').value),height:Number($('#canvasHeight').value),units:$('#canvasUnits').value});
  else if(inputPurpose==='import'&&pendingImport){
    const fd=new FormData();fd.append('file',pendingImport);
    try{const d=await req('/vector/api/illustrations/import?title='+encodeURIComponent(value),{method:'POST',body:fd});await open(d.id);await projects();toast(tr('imported'))}catch(err){toast(err.message)}
    pendingImport=null;$('#importFile').value='';
  }else await actions([{name:'add_text',arguments:{text:value,x:150,y:140,size:32,color:$('#fillColor').value}}]);
};
document.addEventListener?.('dragover',e=>{if([...e.dataTransfer.types].includes('Files'))e.preventDefault()});
document.addEventListener?.('drop',e=>{if(e.dataTransfer.files.length){e.preventDefault();bring(e.dataTransfer.files[0])}});
document.addEventListener?.('keydown',e=>{
  if(e.key==='Escape'){if(!$('#inputModal').classList.contains('hidden'))$('#inputModal').classList.add('hidden');else if(!$('#catalogModal').classList.contains('hidden'))closeCatalog();return}
  if(!current||e.target.closest?.('input,select,textarea,[contenteditable],[role=dialog]'))return;
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();$(e.shiftKey?'#redoButton':'#undoButton').onclick();return}
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  const tool=$$('.tool').find(b=>b.dataset.key===e.key.toLowerCase());if(tool){e.preventDefault();tool.click()}
});
globalThis.addEventListener?.('resize',()=>{if(current)fit()});

async function health(){try{const h=await req('/vector/api/health');$('#engineState').classList.toggle('hidden',Boolean(h.engine_configured))}catch{}}
translate();health();projects();
const linkedProject=new URLSearchParams(globalThis.location?.search||'').get('project');if(linkedProject)open(linkedProject);
// The Faustus copilot (copilot.js) reads the editor's state and refreshes it after a turn through this one door.
globalThis.__durerCopilot={state:()=>({current,selectedIds,lastDocument,inputPurpose}),
  async refresh(){await inspect();await refresh()},
  projects:()=>projects(),
  closeIllustration(){current=null;selectedIds=[];lastDocument=null;visible(false);projects()}};
