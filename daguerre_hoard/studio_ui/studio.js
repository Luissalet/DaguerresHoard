const $ = id => document.getElementById(id);
let language = localStorage.getItem('daguerre-lang') || (navigator.language.startsWith('es') ? 'es' : 'en');
let photoOffset = 0, projectId = null, projectRead = 0, moduleState = {}, picking = null, demo = false;
const text = (en, es) => language === 'es' ? es : en;
const when = seconds => new Date(seconds * 1000).toLocaleDateString(language, { day: 'numeric', month: 'short', year: new Date(seconds * 1000).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
function element(tag, label, parent, className) { const n = document.createElement(tag); if (label) n.textContent = label; if (className) n.className = className; if (parent) parent.append(n); return n; }
function button(label, parent, run, className = 'h-btn') { const n = element('button', label, parent, className); n.type = 'button'; n.onclick = run; return n; }
function fail(e) { $('error').textContent = e?.message || ''; }
function toast(message) { if (window.hoardGestures?.toast) window.hoardGestures.toast(message); }
async function api(path, method = 'GET', body) {
  const r = await fetch('/api/studio/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const result = await r.json(); if (!r.ok) throw Error(result.message || result.error || r.statusText); return result;
}

// ---- modules: a switch each
async function modules() {
  const result = await api('modules');
  moduleState = Object.fromEntries(result.modules.map(m => [m.id, m.phase]));
  $('modules').replaceChildren();
  for (const m of result.modules) {
    const row = element('div', null, $('modules')), line = element('label', null, row);
    element('span', m.id === 'photos' ? text('Photos', 'Fotos') : text('Illustration', 'Ilustración'), line);
    if (m.phase !== 'on' && m.phase !== 'off') element('small', { starting: text('Starting', 'Encendiendo'), stopping: text('Stopping', 'Apagando') }[m.phase] || m.phase, line, 'nota');
    const power = element('input', null, line, 'h-int'), auto = document.createElement('input');
    power.type = auto.type = 'checkbox'; power.checked = m.enabled; auto.checked = m.automatic; auto.className = 'h-cas';
    const set = async enabled => { power.disabled = auto.disabled = true; fail(); try { await api('modules/' + m.id, 'PUT', { enabled, automatic: auto.checked }); } catch (e) { fail(e); } await modules(); if (projectId) await openProject(projectId); else await shelves(); };
    power.onchange = () => set(m.phase === 'stopping' ? false : power.checked).catch(fail);
    if (m.id === 'photos') {
      const keep = element('label', null, row, 'auto'); keep.append(auto); element('span', text('Look for new photos by itself', 'Buscar fotos nuevas por su cuenta'), keep);
      auto.onchange = () => set(m.enabled).catch(fail);
    }
  }
  updateFigureTargets();
}
function updateFigureTargets() {
  for (const target of document.querySelectorAll('[data-figure-module]')) {
    const off = moduleState[target.dataset.figureModule] !== 'on';
    target.disabled = target.dataset.busy === 'true' || off;
    target.title = off ? text('Turn the module on first', 'Enciende antes el módulo') : '';
  }
}

// ---- things on a shelf
const photoPicture = id => `/photos/api/photos/${id}/thumbnail`, drawing = item => `/vector/api/illustrations/${item.id}/thumbnail?t=${encodeURIComponent(item.updated_at || '')}`;
function thing(parent, { href, run, picture, title, note, paper, uri, type }) {
  const node = element(href ? 'a' : 'button', null, parent, 'h-cosa pieza');
  if (href) node.href = href; else { node.type = 'button'; node.onclick = run; }
  if (uri) { node.dataset.hoardThing = uri; node.dataset.hoardType = type; node.dataset.hoardTitle = title || ''; }
  if (picture) { const image = element('img', null, node, paper ? 'hoja' : ''); image.src = picture; image.alt = title || ''; image.loading = 'lazy'; image.onerror = () => image.replaceWith(element('span', text('No preview', 'Sin vista previa'), null, 'hueco')); }
  else element('span', text('No preview', 'Sin vista previa'), node, 'hueco');
  if (title) element('b', title, node); if (note) element('small', note, node);
  return node;
}
function shelf(parent, title, link, href) {
  const area = element('section', null, parent, 'balda'), head = element('div', null, area);
  element('h2', title, head); if (link) element('a', link, head).href = href;
  const things = element('div', null, area, 'h-cosas'); things.dataset.look = 'content'; return things;
}

/** Nothing open: the latest photos and illustrations. */
async function shelves() {
  const read = ++projectRead, native = await api('objects'), area = $('project');
  if (read !== projectRead || projectId) return;
  area.replaceChildren();
  if (native.photos.length) {
    const row = shelf(area, text('Latest photos', 'Últimas fotos'), text('See all', 'Ver todas'), '/photos/'); row.classList.add('fotos-recientes');
    for (const photo of native.photos.slice(0, 10)) thing(row, { href: '/photos/?photo=' + photo.id, picture: photoPicture(photo.id), uri: 'hoard://daguerre/photo/' + photo.id, type: 'image' });
  }
  if (native.vector.length) {
    const row = shelf(area, text('Illustrations', 'Ilustraciones'), text('See all', 'Ver todas'), '/vector/');
    for (const item of native.vector.slice(0, 12)) thing(row, { href: '/vector/?project=' + item.id, picture: drawing(item), title: item.title, paper: true });
  }
  if (!area.children.length) {
    const empty = element('div', null, area, 'h-vacio'), off = moduleState.photos !== 'on';
    element('b', off ? text('Photos is off', 'Fotos está apagado') : text('No photos yet', 'Todavía no hay fotos'), empty);
    if (off) button(text('Turn on', 'Encender'), empty, async () => { try { await api('modules/photos', 'PUT', { enabled: true, automatic: false }); await modules(); await shelves(); } catch (e) { fail(e); } }, 'h-btn h-btn-1');
    else element('a', text('Add photos', 'Añadir fotos'), empty, 'h-btn').href = '/photos/';
  }
}

// ---- figures brought from a diagram
function originLink(value) { try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; } }
function inspectFigure(item, opener) {
  const dialog = element('dialog', null, document.body, 'figure-dialog'); dialog.setAttribute('aria-label', text('Inspect figure', 'Inspeccionar figura'));
  const actions = element('div', null, dialog, 'figure-actions');
  button(text('Close', 'Cerrar'), actions, () => dialog.close());
  const area = element('div', null, dialog, 'figure-pan'); area.tabIndex = 0; area.setAttribute('aria-label', text('Capture; scroll to explore', 'Captura; desplázate para explorar'));
  const image = element('img', null, area); image.alt = item.snapshot.title || text('Diagram', 'Diagrama'); let scale = 1;
  const resize = () => { image.style.width = scale === 'fit' ? 'auto' : image.naturalWidth * scale + 'px'; image.style.maxWidth = image.style.maxHeight = scale === 'fit' ? '100%' : 'none'; };
  for (const [value, label] of [['fit', text('Fit', 'Ajustar')], [1, text('Actual size', 'Tamaño real')], [2, text('Zoom 2×', 'Ampliar 2×')]]) button(label, actions, () => { scale = value; resize(); }, 'h-btn h-btn-0');
  image.onload = resize; image.src = item.route;
  dialog.addEventListener('close', () => { dialog.remove(); if (opener.isConnected) opener.focus(); }, { once: true });
  dialog.showModal();
}
function figureOf(project, item, area) {
  const source = item.snapshot, figure = element('figure', null, area, 'figura');
  const note = [text('Revision ', 'Revisión ') + source.revision, source.page_id && text('page ', 'página ') + source.page_id, source.state_id && text('state ', 'estado ') + source.state_id].filter(Boolean).join(', ');
  const picture = thing(figure, { run: () => inspectFigure(item, picture), picture: item.route, title: source.title || text('Diagram', 'Diagrama'), note, paper: true });
  const actions = element('div', null, figure, 'figure-actions');
  for (const [action, module, label] of [['vector', 'vector', text('To Illustration', 'A Ilustración')], ['layers', 'photos', text('To layers', 'A capas')]]) {
    const create = button(label, actions, async () => {
      create.dataset.busy = 'true'; create.textContent = text('Creating…', 'Creando…'); fail(); updateFigureTargets();
      try { await api('projects/' + project.id + '/figure', 'POST', { action, object_id: item.id }); if (projectId === project.id) await openProject(project.id); } catch (error) { fail(error); }
      finally { create.dataset.busy = 'false'; create.textContent = label; updateFigureTargets(); }
    }, 'h-btn h-btn-s'); create.dataset.figureModule = module;
  }
  const download = element('a', text('Download', 'Descargar'), actions, 'h-btn h-btn-0 h-btn-s'); download.href = item.route.replace(/\.png$/, '.vfigure'); download.download = '';
  const origin = originLink(source.origin?.editor_url); if (origin) { const link = element('a', text('Open the diagram', 'Abrir el diagrama'), actions, 'h-btn h-btn-0 h-btn-s'); link.href = origin; link.target = '_blank'; link.rel = 'noreferrer'; }
}

// ---- one project
/** Choose a photo to draw over, or an illustration to turn into a photo: by looking at them. */
async function picker(id, area) {
  const native = await api('objects?offset=' + photoOffset), box = element('section', null, null, 'elegir'), head = element('div', null, box);
  const photos = picking === 'photo', rows = photos ? native.photos : native.vector;
  element('h3', photos ? text('Which photo do you want to draw over?', '¿Sobre qué foto quieres dibujar?') : text('Which illustration goes to Photos?', '¿Qué ilustración pasa a Fotos?'), head);
  if (photos && (photoOffset || rows.length === 50)) for (const [step, label] of [[-50, text('Newer', 'Más nuevas')], [50, text('Older', 'Más antiguas')]]) {
    const turn = button(label, head, () => { photoOffset = Math.max(0, photoOffset + step); openProject(id).catch(fail); }, 'h-btn h-btn-0'); turn.disabled = step < 0 ? photoOffset === 0 : rows.length < 50;
  }
  button(text('Close', 'Cerrar'), head, () => { picking = null; openProject(id).catch(fail); }, 'h-btn h-btn-0');
  const things = element('div', null, box, 'h-cosas');
  if (!rows.length) element('p', photos ? text('Turn Photos on and add some photos.', 'Enciende Fotos y añade alguna.') : text('Turn Illustration on and draw something.', 'Enciende Ilustración y dibuja algo.'), things, 'nota');
  for (const row of rows) thing(things, { picture: photos ? photoPicture(row.id) : drawing(row), title: photos ? row.path.split(/[\\/]/).pop() : row.title, paper: !photos, run: async event => {
    event.currentTarget.disabled = true; fail(); toast(photos ? text('Creating the illustration', 'Creando la ilustración') : text('Exporting to Photos', 'Exportando a Fotos'));
    try { await api('projects/' + id + '/' + (photos ? 'photo' : 'export'), 'POST', photos ? { photo_id: row.id } : { illustration: row.id }); picking = null; } catch (e) { fail(e); }
    await openProject(id);
  } });
  area.append(box);
}
async function openProject(id) {
  if (projectId !== id) { photoOffset = 0; picking = null; projectId = id; }
  const read = ++projectRead, project = await api('projects/' + id), area = $('project');
  if (projectId !== id || read !== projectRead) return;
  document.querySelector('.h-app').dataset.ve = '';
  for (const row of $('projects').children) row.toggleAttribute('aria-current', false), row.dataset.id === id && row.setAttribute('aria-current', 'true');
  const kept = document.createDocumentFragment(), head = element('div', null, kept, 'cabeza');
  element('h2', project.title, head);
  button(text('Draw over a photo', 'Dibujar sobre una foto'), head, () => { picking = 'photo'; openProject(id).catch(fail); }).setAttribute('aria-pressed', picking === 'photo');
  button(text('Illustration to Photos', 'Ilustración a Fotos'), head, () => { picking = 'export'; openProject(id).catch(fail); }).setAttribute('aria-pressed', picking === 'export');
  const input = element('input', null, head); input.type = 'file'; input.accept = '.vfigure,application/json'; input.hidden = true;
  button(text('Import figure', 'Importar figura'), head, () => input.click()).title = text('A diagram saved as .vfigure', 'Un diagrama guardado como .vfigure');
  input.onchange = async () => {
    const file = input.files[0]; if (!file) return; fail();
    try { const figure = JSON.parse(await file.text()); await api('projects/' + id + '/figure', 'POST', { action: 'import', figure }); if (projectId === id) await openProject(id); }
    catch (error) { fail(error); } finally { input.value = ''; }
  };
  if (picking) await picker(id, kept);
  if (read !== projectRead) return;
  const latest = new Map(); for (const object of project.objects) latest.set(object.module + object.kind + object.native_id, object);
  const things = element('div', null, kept, 'h-cosas'); things.dataset.look = 'content';
  for (const object of latest.values()) {
    const s = object.snapshot, note = when(object.created);
    if (object.module === 'diagram') figureOf(project, object, things);
    else if (object.module === 'photos' && object.kind !== 'layers') thing(things, { href: object.route, picture: photoPicture(object.native_id), title: (s.photo?.path || '').split(/[\\/]/).pop() || text('Photo', 'Foto'), note, uri: 'hoard://daguerre/photo/' + object.native_id, type: 'image' });
    else if (object.module === 'vector') thing(things, { href: object.route, picture: drawing({ id: object.native_id }), title: s.manifest?.title || text('Illustration', 'Ilustración'), note, paper: true });
    else {
      const layers = element('figure', null, things, 'figura'), artifact = s.artifact || {};
      thing(layers, { href: object.route, picture: artifact.output_url || artifact.preview_url, title: text('Copy with layers', 'Copia por capas'), note });
      const actions = element('div', null, layers, 'figure-actions');
      const open = button(text('Open the editor', 'Abrir el editor'), actions, async () => {
        open.dataset.busy = 'true'; fail(); updateFigureTargets();
        try { const r = await fetch('/photos/api/image-engine/editor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artifact_id: artifact.id, engine: 'layers' }) }); const data = await r.json(); if (!r.ok) throw Error(data.message || data.error); }
        catch (error) { fail(error); } finally { open.dataset.busy = 'false'; updateFigureTargets(); }
      }, 'h-btn h-btn-s'); open.dataset.figureModule = 'photos';
      if (artifact.native_url) { const download = element('a', text('Download', 'Descargar'), actions, 'h-btn h-btn-0 h-btn-s'); download.href = artifact.native_url; download.download = ''; }
    }
  }
  if (!latest.size) { things.className = 'h-vacio'; element('b', text('This project is empty', 'Este proyecto está vacío'), things); element('span', text('Draw over a photo, bring an illustration to Photos or drop a figure here.', 'Dibuja sobre una foto, lleva una ilustración a Fotos o suelta aquí una figura.'), things); }
  const results = new Map(project.transfers.map(transfer => [transfer.receipt.sha256, transfer]));
  if (results.size) {
    const row = element('p', null, element('section', null, kept, 'balda'), 'figure-actions'); element('span', text('Results kept', 'Resultados guardados'), row, 'nota');
    [...results.keys()].forEach((sha, i) => { const link = element('a', text('Download ', 'Descargar ') + (i + 1), row, 'h-btn h-btn-0 h-btn-s'); link.href = '/api/studio/artifacts/' + id + '/' + sha; });
  }
  area.replaceChildren(kept); area.scrollTop = 0; updateFigureTargets();
}
async function projects() {
  const rows = await api('projects'), list = $('projects'); list.replaceChildren();
  if (rows.length) button(text('Latest work', 'Lo último'), list, () => { projectId = null; projects().catch(fail); shelves().catch(fail); document.querySelector('.h-app').dataset.ve = ''; }, 'h-fila').toggleAttribute('aria-current', false);
  if (rows.length && !projectId) list.firstChild.setAttribute('aria-current', 'true');
  for (const p of rows) {
    const row = button(null, list, () => openProject(p.id).catch(fail), 'h-fila'); row.dataset.id = p.id;
    element('span', p.title, row, 'h-crece'); element('small', when(p.created), row); if (p.id === projectId) row.setAttribute('aria-current', 'true');
  }
  $('state').textContent = rows.length === 1 ? text('1 project', '1 proyecto') : rows.length + text(' projects', ' proyectos');
}

// ---- the page
function translate() {
  document.documentElement.lang = language;
  for (const node of document.querySelectorAll('[data-en]')) { const said = node.dataset[language] || node.dataset.en; if (node.matches('input')) { node.placeholder = said; node.setAttribute('aria-label', said); } else node.textContent = said; }
  $('menu').title = text('More', 'Más'); $('menu').setAttribute('aria-label', $('menu').title);
  modules().then(projects).then(() => projectId ? openProject(projectId) : shelves()).then(modules).catch(fail);  // looking at them may have woken a module
}
$('menu').onclick = event => {
  const old = document.querySelector('.h-menu'); if (old) { old.remove(); return; }
  event.stopPropagation();
  const box = element('div', null, document.body, 'h-menu h-suelto'), light = document.documentElement.dataset.theme === 'light'; box.setAttribute('role', 'menu');
  const row = (label, run) => { const n = button(null, box, () => { box.remove(); run(); }, 'h-fila'); n.setAttribute('role', 'menuitem'); element('span', label, n, 'h-crece'); };
  row(light ? text('Dark theme', 'Tema oscuro') : text('Light theme', 'Tema claro'), () => { document.documentElement.dataset.theme = light ? 'dark' : 'light'; localStorage.setItem('daguerre-theme', light ? 'dark' : 'light'); });
  row(language === 'es' ? 'English' : 'Español', () => { language = language === 'es' ? 'en' : 'es'; localStorage.setItem('daguerre-lang', language); translate(); });
  if (demo) row(text('Prepare the demo', 'Preparar la demo'), () => api('demo', 'POST', {}).then(() => { location.href = '/photos/'; }).catch(fail));
  const at = $('menu').getBoundingClientRect(); box.style.top = at.bottom + 4 + 'px'; box.style.left = at.right - box.offsetWidth + 'px'; box.querySelector('button').focus();
  const close = e => { if (e.type === 'keydown' ? e.key === 'Escape' : !box.contains(e.target)) { box.remove(); document.removeEventListener('click', close); document.removeEventListener('keydown', close); if (e.type === 'keydown') $('menu').focus(); } };
  document.addEventListener('click', close); document.addEventListener('keydown', close);
};
$('all').onclick = () => { const app = document.querySelector('.h-app'); app.dataset.ve = app.dataset.ve ? '' : 'lateral'; };
$('create').onsubmit = async event => {
  event.preventDefault(); fail();
  try { const made = await api('projects', 'POST', { title: new FormData(event.target).get('title') }); event.target.reset(); projectId = made.id; picking = null; await projects(); await openProject(made.id); } catch (e) { fail(e); }
};
// a figure dropped on an open project joins it
document.addEventListener('dragover', event => { if ([...event.dataTransfer.types].includes('Files')) event.preventDefault(); });
document.addEventListener('drop', async event => {
  const file = [...event.dataTransfer.files].find(item => /\.vfigure$/i.test(item.name)); if (!event.dataTransfer.files.length) return; event.preventDefault();
  if (!projectId || !file) { toast(text('Open a project and drop a .vfigure file on it. Photos go to the Photos page.', 'Abre un proyecto y suelta un archivo .vfigure. Las fotos se sueltan en Fotos.')); return; }
  try { await api('projects/' + projectId + '/figure', 'POST', { action: 'import', figure: JSON.parse(await file.text()) }); await openProject(projectId); } catch (e) { fail(e); }
});
fetch('/api/health').then(r => r.json()).then(health => { demo = Boolean(health.demo); }).catch(() => {});
translate();
