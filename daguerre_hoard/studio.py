"""Cold visual owner; native engines only exist after explicit module activation."""
from __future__ import annotations
import asyncio
import contextlib
from contextlib import AsyncExitStack
import hashlib
import json
import sqlite3
from pathlib import Path
from urllib.parse import parse_qs

from .earlier_names import listed
from .studio_lifecycle import Module
from .studio_projects import Projects
from .studio_response import NativeResponse

from .hoard_link.fam_proposals import COMMON_TOOLS
from .resources import ROOT
VECTOR = Path(__file__).with_name('studio_native')/'durer'
PROJECT_ROWS, PHOTO_ROWS = ('studio-projects.sqlite3','projects'), ('daguerre.db','photos')      # what the first page looks for


async def photos(root, port, demo, automatic):
    from .api import create_app
    return await asyncio.to_thread(create_app,root,ROOT/'frontend'/'dist',port,automatic=automatic,demo=demo)


async def vector(root, port, demo, automatic):
    from .studio_native.durer.durer_hoard.config import Settings
    from .studio_native.durer.durer_hoard.api import create_app
    return await asyncio.to_thread(create_app,Settings(root/'vector',None,None,port=port))


def tool(name, description, properties=None, required=(), read=False):
    return {'name':name,'description':description+'\nKeywords: photos, vector, project, fotos, vector, proyecto',
        'inputSchema':{'type':'object','properties':properties or {},'required':list(required)},
        'annotations':{'readOnlyHint':read,'destructiveHint':False,'openWorldHint':False}}


TOOLS = [
    tool('visual_modules','Read module state without starting engines.',read=True),
    tool('visual_module_set','Explicitly activate/stop one visual module.',{
        'module':{'type':'string','enum':['photos','vector']},'enabled':{'type':'boolean'},
        'automatic':{'type':'boolean','default':False}},['module','enabled']),
    tool('visual_projects','Read common projects/revisions while modules are OFF.',{'project':{'type':'string'}},read=True),
    tool('visual_project_create','Create a visual project.',{'title':{'type':'string'}},['title']),
    tool('visual_project_photo','Bring an original photo into a real editable vector project; retain original bytes and revisions.',
        {'project':{'type':'string'},'photo_id':{'type':'string'}},['project','photo_id']),
    tool('visual_project_export','Export a vector revision and index its PNG result in the native photo library.',
        {'project':{'type':'string'},'illustration':{'type':'string'}},['project','illustration']),
    tool('visual_project_figure','Retain/get a complete .vfigure diagram capture while modules are OFF, or explicitly create a raster copy in Vector/Layers. Source, revision, page/state and PNG remain together; native copies do not reconstruct semantic shapes. Keywords: diagram, figure, capture, source, diagrama, figura, fuente, estado',
        {'project':{'type':'string'},'action':{'type':'string','enum':['import','get','vector','layers'],'default':'get'},
         'figure':{'type':'object','description':'Complete vitruvius.figure/1 JSON including content, origin and base64 PNG preview.'},
         'object_id':{'type':'string','description':'Retained figure object ID returned by import.'}},['project']),
    tool('visual_selection_file_pdf', 'Archive an ordered photo selection as a PDF in the document archive. Returns its family address, number of pages and omitted photos. Keywords: selection PDF, archive photos, PDF de fotos',
        {'photo_ids': {'type': 'array', 'items': {'type': 'string'}}, 'title': {'type': 'string', 'default': ''}}, ['photo_ids']),
    tool('visual_photo_file_original', 'File the original indexed photo in the document archive and return its family address. Keywords: archive photo, file original, archivar foto, original',
        {'photo_id': {'type': 'string'}}, ['photo_id']),
    tool('visual_photo_related', 'Find items in other family apps related to a photo by its indexed text metadata. Returns titles and addresses. Keywords: related photo, family links, fotos relacionadas',
        {'photo_id': {'type': 'string'}}, ['photo_id'], read=True),
    tool('visual_photo_set_caption', 'Write or replace the caption of an indexed photo or frame. Send an empty caption to clear it. Keywords: edit caption, description, editar descripción',
        {'photo_id': {'type': 'string'}, 'caption': {'type': 'string'}}, ['photo_id', 'caption']),
    tool('visual_photo_ocr', 'Read visible text from an indexed photo or video frame through the document OCR service. Keywords: OCR, read photo text, extraer texto, leer foto',
        {'photo_id': {'type': 'string'}, 'lang': {'type': 'string', 'default': 'es'}}, ['photo_id'], read=True),
    tool('visual_place_photos', 'Read photos for the exact place key in a family address, newest first. Use next_offset to continue. Keywords: place photos, exact location, fotos de un lugar, ubicación',
        {'place_key': {'type': 'string'}, 'limit': {'type': 'integer', 'default': 60}, 'offset': {'type': 'integer', 'default': 0}}, ['place_key'], read=True),
    tool('visual_photo_add_keywords', 'Add keywords to indexed photos without removing existing ones. Returns saved, partial and failed IDs. Keywords: batch keywords, tag photos, palabras clave, etiquetar selección',
        {'photo_ids': {'type': 'array', 'items': {'type': 'string'}},
         'keywords': {'type': 'array', 'items': {'type': 'string'}}}, ['photo_ids', 'keywords']),
    tool('visual_photo_rate', 'Set, reject or clear the rating on several indexed photos. Returns updated and failed IDs. Respects the configured XMP setting. Keywords: batch rating, stars, reject, valoración por lotes, estrellas, descartar',
        {'photo_ids': {'type': 'array', 'items': {'type': 'string'}},
         'rating': {'type': ['integer', 'null'], 'minimum': -1, 'maximum': 5}}, ['photo_ids', 'rating']),
    tool('visual_document_import', 'Render a Kafka PDF from its family address and index the pages into an album. A page fragment imports only that page. Returns a job ID. Keywords: import PDF, document pages, importar PDF, páginas',
        {'uri': {'type': 'string'}, 'album_id': {'type': 'string', 'description': 'Append pages to this existing album.'}}, ['uri']),
    tool('visual_document_import_status', 'Read an import job receipt. A completed receipt contains the album ID and page counts. Keywords: import status, album, estado importación',
        {'job_id': {'type': 'string'}}, ['job_id'], read=True),
    tool('visual_albums_find', 'Find albums by part of their name, ignoring accents and case. Omit q to list all albums. Keywords: find albums, buscar álbumes',
        {'q': {'type': 'string'}}, read=True),
    tool('visual_album_set_cover', 'Choose a photo already in the album as its cover or reset to the first photo by sending null. Keywords: album cover, cover photo, portada del álbum',
        {'album_id': {'type': 'string'}, 'photo_id': {'type': ['string', 'null']}}, ['album_id', 'photo_id']),
    tool('visual_album_file_reference', 'File an album title and stable addresses as a text document and return its address. Keywords: document, file album reference, ficha, archivar álbum',
        {'album_id': {'type': 'string'}}, ['album_id']),
    tool('visual_album_related', 'Read related items from other apps for an indexed album, with title and address. Keywords: related, central memory, relacionado, álbum',
        {'album_id': {'type': 'string'}}, ['album_id'], read=True),
    tool('visual_album_publish', 'Publish an existing album title and address to central memory. Returns whether saved or queued. Keywords: share album, central memory, publicar álbum, memoria central',
        {'album_id': {'type': 'string'}}, ['album_id']),
    tool('photo_import', 'Add pictures or videos made somewhere else to the photo library, from their local paths. Copies each file, indexes it and returns photo_id and uri; a picture that is already there is used as it is. Can put them in an album (album_id, or album = its name) or at the end of a production board (board_id). Give source_uri when they come from another app. Keywords: import image, add picture, traer imagen, añadir foto a la biblioteca',
        {'path': {'type': 'string', 'description': 'Absolute path of one file.'}, 'paths': {'type': 'array', 'items': {'type': 'string'}, 'maxItems': 200},
         'title': {'type': 'string', 'description': 'Name for the copy; the file name by default.'}, 'caption': {'type': 'string'},
         'keywords': {'type': 'array', 'items': {'type': 'string'}}, 'album_id': {'type': 'string'}, 'album': {'type': 'string'}, 'board_id': {'type': 'string'},
         'source_uri': {'type': 'string', 'description': 'hoard:// address of what it was made from.'}, 'source_revision': {'type': 'string'}}),
    tool('photo_palette', 'The main colours of a photo with their share, names in Spanish and English, and as a style/json palette. Keywords: palette, main colours, paleta, colores de una foto',
        {'photo_id': {'type': 'string'}, 'colors': {'type': 'integer', 'minimum': 2, 'maximum': 16, 'default': 6}}, ['photo_id'], read=True),
    tool('photo_develop', 'See how a photo would look with some develop settings, without saving anything. Returns an image, before and after side by side, and the whole recipe. auto=true starts from a correction measured on the photo. When it looks right, save the changes with photos_set_edits; while proposing, each setting then waits for the person on the photo itself. Only useful if you can see images. Settings: exposure (EV -5..5), contrast, highlights, shadows, whites, blacks, clarity, dehaze, vibrance, saturation (-100..100), temperature (K, 5500 is neutral, higher is warmer), tint (-150..150, positive is magenta), crop {left, top, right, bottom, angle}. Keywords: retouch, develop, edit photo, retocar, revelar, corregir foto',
        {'photo_id': {'type': 'string'}, 'recipe': {'type': 'object', 'description': 'Only the settings to change; null clears one.'},
         'auto': {'type': 'boolean', 'default': False}, 'compare': {'type': 'boolean', 'default': True}, 'size': {'type': 'integer', 'minimum': 256, 'maximum': 1600, 'default': 1024}}, ['photo_id'], read=True),
    tool('photos_develop_batch', 'Give several photos the same light and colour: the settings in recipe, or those of another photo (from_photo). The crop and rotation of each photo stay. Returns the updated and failed ids. Keywords: paste settings, batch develop, copiar revelado, mismo aspecto, retocar varias',
        {'photo_ids': {'type': 'array', 'items': {'type': 'string'}, 'maxItems': 500}, 'recipe': {'type': 'object'}, 'from_photo': {'type': 'string'}}, ['photo_ids']),
    tool('board_video', 'Turn a production board into an MP4: every shot for its own time, with its framing and its caption. Returns the path. Keywords: animatic, montage video, vídeo del montaje, storyboard',
        {'board_id': {'type': 'string'}, 'revision': {'type': 'string'}, 'captions': {'type': 'boolean', 'default': True},
         'format': {'type': 'string', 'enum': ['16:9', '9:16', '1:1', '4:5'], 'default': '16:9'}}, ['board_id']),
    tool('board_rename', 'Change the title of a production board. Keywords: rename board, cambiar título del tablero',
        {'board_id': {'type': 'string'}, 'title': {'type': 'string'}}, ['board_id', 'title']),
    tool('board_from_album', 'Make a production board with every photo of an album, in its order. Keywords: storyboard from album, tablero desde un álbum',
        {'album_id': {'type': 'string'}, 'title': {'type': 'string'}}, ['album_id']),
    *(dict(name=name, description=text.replace('{kinds}', 'hoard://daguerre/photo/<id>, hoard://daguerre/album/<id> or hoard://daguerre/board/<id>'), inputSchema=schema,
        annotations={'readOnlyHint': read, 'destructiveHint': False, 'openWorldHint': False}, **{'x-common': 'proposals'})
      for name, (text, read, schema) in COMMON_TOOLS.items()),
    tool('visual_demo_prepare','Explicitly generate and scan synthetic demo photos only in a --demo instance.'),
]


def catalog():
    photo = json.loads(Path(__file__).with_name('photo-catalog.json').read_text(encoding='utf-8'))
    native = json.loads((VECTOR/'mcp-catalog.json').read_text(encoding='utf-8'))
    return {'photos':photo,'vector':native,'host':TOOLS}


#: What the pages of every module ask the family for: one service answers all of them.
PAGES=('/photos','/vector')
SHARED=('/api/family/things','/api/family/proposals','/api/family/gestures','/api/family/fonts/','/api/family/hub/')


def shared(path):
    from .hoard_link.fam_gestures import GESTURES_PUBLIC_PATHS
    return path=='/api/family/material' or path.startswith(SHARED) or path in GESTURES_PUBLIC_PATHS


class Studio:
    def __init__(self,root,*,port=8814,demo=False,factories=None):
        self.root,self.port = Path(root).resolve(),port
        self.demo=demo
        self.catalogs = catalog()
        self.tools = {t['name']:group for group,tools in self.catalogs.items() for t in tools}
        if len(self.tools) != sum(map(len,self.catalogs.values())):
            raise ValueError('Visual native tool names collide.')
        self.annotations = {t['name']:t.get('annotations') or {} for tools in self.catalogs.values() for t in tools}
        self.modules = {name:Module(name,factory,self.root,port,demo)
            for name,factory in (factories or {'photos':photos,'vector':vector}).items()}
        self.projects = Projects(self.root)
        self.copilot=None
        self.family=None
        self._proposals=None
        self.loop=None

    def token(self):
        from .hoard_link.tokens import read_or_create_token
        return read_or_create_token(self.root/'mcp-token')

    # ---- the family: materials and proposals -----------------------------------------------------------------------
    @property
    def proposals(self):
        if self._proposals is None:
            from types import SimpleNamespace
            from .family_proposals import create
            tools={t['name']:SimpleNamespace(name=t['name'],description=t['description']) for group in ('photos','host') for t in self.catalogs[group]}
            self._proposals=create(self.root,self.library,self.invoke,tools)
        return self._proposals

    def library(self):
        app=self.modules['photos'].app
        if app is None: raise ValueError('photos is OFF. Enable it explicitly in Modules.')
        return app.state.library

    def busy(self):
        """True while stopping the app would cut something short: a job, or a module asked to look for new photos by itself.
        A module that is merely on comes back on its own when it is used."""
        if any(m.automatic and m.phase!='off' for m in self.modules.values()): return True
        app=self.modules['photos'].app if 'photos' in self.modules else None
        try: return bool(app is not None and app.state.library.jobs.running())
        except Exception: return False

    def invoke(self,name,args):
        """Run one tool from a worker thread, as an agent call that is not kept apart."""
        async def run():
            parts,status=[],[200]
            async def receive(): return {'type':'http.request','body':json.dumps({'name':name,'arguments':{**args,'_mode':'apply'}}).encode()}
            async def send(message):
                if message['type']=='http.response.start': status[0]=message['status']
                else: parts.append(message.get('body',b''))
            await self.http({'type':'http','method':'POST','path':'/api/agent/call','query_string':b'','scheme':'http','asgi':{'version':'3.0'},'http_version':'1.1',
                'client':('127.0.0.1',0),'server':('127.0.0.1',self.port),
                'headers':[(b'host',f'127.0.0.1:{self.port}'.encode()),(b'content-type',b'application/json'),(b'authorization',b'Bearer '+self.token().encode())]},receive,send)
            answer=json.loads(b''.join(parts) or b'{}')
            if status[0]>=400:
                from .hoard_link.agentkit import AppError
                raise AppError('invalid_arguments' if status[0]<500 else 'failed',str(answer.get('message') or answer.get('error') or 'The call failed.'))
            return answer
        return asyncio.run_coroutine_threadsafe(run(),self.loop).result(600)

    def family_app(self):
        if self.family is None:
            from fastapi import FastAPI
            from .hoard_link import fam_gestures,fam_proposals
            from .family_materials import install
            app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
            install(app,self.root)
            fam_proposals.install_fastapi(app,self.proposals)
            fam_gestures.install_fastapi(app,app_id='daguerre',name='Daguerre',root=ROOT,inject=False)
            self.family=app
        return self.family

    async def propose(self,name,args,body,headers,write):
        """The answer to a call that belongs to a proposal, or None to run it as always."""
        from .hoard_link.agent_journal import clean_identity
        head=lambda key: headers.get(key,b'').decode('latin-1')
        agent=clean_identity(head(b'x-agent-id')) or clean_identity(body.get('agent')) or clean_identity(body.get('caller'))
        session=clean_identity(head(b'x-agent-session'),120) or clean_identity(body.get('session'),120)
        if name in COMMON_TOOLS:
            await self.modules['photos'].wake()
            return await asyncio.to_thread(self.proposals.call_tool,name,args,agent=agent,session=session)
        mode=args.get('_mode') or body.get('mode') or head(b'x-hoard-mode')
        wanted=clean_identity(args.pop('_proposal','') or body.get('proposal') or head(b'x-hoard-proposal'))
        args.pop('_mode',None)
        if not write or mode in ('apply','direct') or not (mode=='propose' or wanted or (session and (self.root/'proposals.db').is_file())): return None
        await self.modules['photos'].wake()
        reason=str(body.get('reason') or args.pop('reason','') or '').strip()[:300]
        apart=await asyncio.to_thread(self.proposals.plan,name,args,write=write,agent=agent,session=session,mode=str(mode or ''),proposal=wanted,reason=reason)
        return None if apart is None else await asyncio.to_thread(apart)

    async def close(self):
        from .cancellation import join_tasks
        tasks = [asyncio.create_task(m.set(False)) for m in self.modules.values()]
        results=await join_tasks(tasks)
        for result in results:
            if isinstance(result,BaseException): raise result
        if self._proposals is not None: await asyncio.to_thread(self._proposals.close)

    async def __call__(self,scope,receive,send):
        if scope['type']=='lifespan':
            while True:
                event = await receive()
                if event['type']=='lifespan.startup':
                    await asyncio.to_thread(self.token)
                    await send({'type':'lifespan.startup.complete'})
                else:
                    await self.close()
                    await send({'type':'lifespan.shutdown.complete'})
                    return
        if scope['type']=='http':
            from .hoard_link.agentkit import AppError
            self.loop=asyncio.get_running_loop()
            try:
                await self.http(scope,receive,send)
            except AppError as error:
                await self.json(send,{'ok':False,**error.to_dict(),'message':str(error)},error.status)
            except (ValueError,FileNotFoundError) as error:
                await self.json(send,{'error':'unavailable','message':str(error)},409)

    @staticmethod
    async def body(receive):
        parts=[]
        while True:
            message=await receive()
            if message['type']=='http.disconnect': raise asyncio.CancelledError
            parts.append(message.get('body',b''))
            if not message.get('more_body'): return json.loads(b''.join(parts) or b'{}')

    @staticmethod
    async def json(send,value,status=200):
        await send({'type':'http.response.start','status':status,'headers':[(b'content-type',b'application/json; charset=utf-8')]})
        await send({'type':'http.response.body','body':json.dumps(value,ensure_ascii=False).encode()})

    # Tools that need no module, or that manage them.
    COLD = {'visual_modules','visual_module_set','visual_projects','visual_project_create','visual_project_figure'}

    async def wake_for(self,name,group):
        """A tool starts what it needs; a module stopped by hand stays stopped and the tool says so."""
        if group=='vector' or name in ('visual_project_photo','visual_project_export'): await self.modules['vector'].wake()
        if group=='photos' or (group=='host' and name not in self.COLD): await self.modules['photos'].wake()

    async def control(self,name,args):
        if name=='visual_modules': return {'modules':[m.status() for m in self.modules.values()]}
        if name=='visual_module_set':
            if args.get('module') not in self.modules or not isinstance(args.get('enabled'),bool) or not isinstance(args.get('automatic',False),bool):
                raise ValueError('Choose photos/vector and boolean enabled/automatic.')
            return await self.modules[args['module']].set(args['enabled'],args.get('automatic',False))
        if name=='visual_projects':
            return await asyncio.to_thread(self.projects.get,args['project']) if args.get('project') else await asyncio.to_thread(self.projects.list)
        if name=='visual_project_create': return await asyncio.to_thread(self.projects.create,args['title'])
        if name=='visual_project_figure':
            action=args.get('action','get')
            if action=='import':
                item=await asyncio.to_thread(self.projects.import_figure,args['project'],args.get('figure'))
                return {'id':item['id'],'project':item['project'],'revision':item['revision'],
                        'png_url':item['route'],'source_url':item['route'].rsplit('.',1)[0]+'.vfigure'}
            if action=='get':
                item=await asyncio.to_thread(self.projects.figure,args['project'],args.get('object_id'))
                return {'id':item['id'],'project':item['project'],'revision':item['revision'],'figure':item['snapshot'],
                        'png_url':item['route'],'source_url':item['route'].rsplit('.',1)[0]+'.vfigure'}
            if action=='vector': return await self.modules['vector'].work(self.figure_vector,args)
            if action=='layers': return await self.modules['photos'].work(self.figure_layers,args)
            raise ValueError('Figure action must be import, get, vector or layers.')
        if name in ('photo_import','photo_palette','photo_develop','photos_develop_batch','board_video','board_rename','board_from_album'):
            from .library import NotFoundError, ValidationError
            def made():
                lib=self.library()
                if name=='photo_import':
                    paths=[*([args['path']] if args.get('path') else []),*(args.get('paths') or [])]
                    return lib.import_files(paths,**{k:args[k] for k in ('title','caption','keywords','album_id','album','board_id','source_uri','source_revision') if args.get(k)})
                if name=='photo_palette': return lib.photo_palette(args['photo_id'],args.get('colors',6))
                if name=='photo_develop':
                    return lib.develop_look(args['photo_id'],args.get('recipe'),auto=bool(args.get('auto')),compare=args.get('compare',True),size=args.get('size') or 1024)
                if name=='photos_develop_batch': return lib.develop_many(args['photo_ids'],args.get('recipe'),args.get('from_photo') or '')
                if name=='board_video': return lib.production_video(args['board_id'],args.get('revision'),captions=args.get('captions',True),format=args.get('format','16:9'))
                if name=='board_rename': return lib.rename_production_board(args['board_id'],args['title'])
                album=lib.get_album(args['album_id'])
                return lib.create_production_board(args.get('title') or album['name'],[p['id'] for p in album['photos']],album['id'])
            try: return await self.modules['photos'].work(made)
            except (NotFoundError,ValidationError) as error: raise ValueError(str(error)) from None
        if name == 'visual_selection_file_pdf':
            module = self.modules['photos']
            return await module.work(lambda: module.app.state.library.file_selection_pdf(args['photo_ids'], args.get('title', '')))
        if name == 'visual_photo_file_original':
            from .library import NotFoundError, ValidationError

            module = self.modules['photos']
            try:
                return await module.work(lambda: module.app.state.library.file_photo_original(args['photo_id']))
            except (NotFoundError, ValidationError) as error:
                raise ValueError(str(error)) from None
        if name == 'visual_photo_related':
            from .library import NotFoundError

            module = self.modules['photos']
            try:
                return await module.work(lambda: module.app.state.library.related_photo(args['photo_id']))
            except NotFoundError as error:
                raise ValueError(str(error)) from None
        if name == 'visual_photo_set_caption':
            from .library import NotFoundError

            module = self.modules['photos']
            try:
                return await module.work(lambda: module.app.state.library.set_photo_caption(args['photo_id'], args['caption']))
            except NotFoundError as error:
                raise ValueError(str(error)) from None
        if name == 'visual_photo_ocr':
            from .library import NotFoundError

            module = self.modules['photos']
            try:
                return await module.work(lambda: module.app.state.library.read_photo_text(args['photo_id'], args.get('lang', 'es')))
            except NotFoundError as error:
                raise ValueError(str(error)) from None
        if name == 'visual_place_photos':
            from .library import NotFoundError

            module = self.modules['photos']
            try:
                return await module.work(lambda: module.app.state.library.photos_at_place(
                    args['place_key'], args.get('limit', 60), args.get('offset', 0),
                ))
            except NotFoundError as error:
                raise ValueError(str(error)) from None
        if name == 'visual_photo_add_keywords':
            module = self.modules['photos']
            return await module.work(lambda: module.app.state.library.add_photo_keywords(args['photo_ids'], args['keywords']))
        if name == 'visual_photo_rate':
            module = self.modules['photos']
            return await module.work(lambda: module.app.state.library.rate_photos(args['photo_ids'], args['rating']))
        if name in ('visual_document_import', 'visual_document_import_status'):
            from .library import NotFoundError, ValidationError

            module = self.modules['photos']
            def document_import():
                library = module.app.state.library
                if name == 'visual_document_import':
                    return {'job_id': library.start_document_import(args['uri'], args.get('album_id'))}
                return library.jobs.get(args['job_id']) or {'status': 'not_found'}
            try:
                return await module.work(document_import)
            except (NotFoundError, ValidationError) as error:
                raise ValueError(str(error)) from None
        if name == 'visual_albums_find':
            module = self.modules['photos']
            return await module.work(lambda: module.app.state.library.list_albums(args.get('q', '')))
        if name == 'visual_album_set_cover':
            from .library import NotFoundError, ValidationError

            module = self.modules['photos']
            try:
                return await module.work(lambda: module.app.state.library.set_album_cover(args['album_id'], args['photo_id']))
            except (NotFoundError, ValidationError) as error:
                raise ValueError(str(error)) from None
        if name in ('visual_album_publish', 'visual_album_related', 'visual_album_file_reference'):
            from .library import NotFoundError
            module = self.modules['photos']
            try:
                def album_memory():
                    library = module.app.state.library
                    operation = {
                        'visual_album_publish': library.publish_album,
                        'visual_album_related': library.related_album,
                        'visual_album_file_reference': library.file_album_reference,
                    }[name]
                    return operation(args['album_id'])
                return await module.work(album_memory)
            except NotFoundError as error:
                raise ValueError(str(error)) from None
        if name=='visual_demo_prepare':
            if not self.demo: raise ValueError('Synthetic demo preparation requires an isolated --demo instance.')
            def prepare():
                from .demo import generate_demo_photos
                folder=self.root/'photos'
                generate_demo_photos(folder)
                lib=self.modules['photos'].app.state.library
                root=lib.add_root(str(folder),added_by='user')
                return {'job':lib.start_scan(root['id'])}
            return await self.modules['photos'].work(prepare)
        if name in ('visual_project_photo','visual_project_export'):
            function=self.transfer_photo if name=='visual_project_photo' else self.export_photo
            async def run():
                async with AsyncExitStack() as stack:
                    await stack.enter_async_context(self.modules['photos'].use())
                    await stack.enter_async_context(self.modules['vector'].use())
                    return await asyncio.to_thread(function,args)
            task=asyncio.create_task(run())
            try: return await asyncio.shield(task)
            except asyncio.CancelledError:
                from .cancellation import join_tasks
                await join_tasks([task])
                raise
        raise ValueError('Unknown visual control.')

    def figure_vector(self,args):
        from .studio_native.durer.durer_hoard import store,native
        from .studio_native.durer.durer_hoard.sessions import sessions
        source,figure,image=self.projects.figure_source(args['project'],args.get('object_id'))
        item=store.create(str(figure.get('title') or 'Diagram')[:200],source=image)
        path=store.project_root(item['id'])/'project.durer'
        try:
            result=sessions.execute(item['id'],path,[{'name':'open_file','arguments':{'path':item['source']['path']}}])
            if native.failed_results(result) or not path.is_file() or not path.stat().st_size:
                raise ValueError('The native engine did not finish saving the document.')
        except Exception as error:
            raise ValueError(f"Vector copy {item['id']} did not complete: {error} Inspect this copy before retrying; the retained diagram is unchanged.") from error
        target=self.projects.link(args['project'],'vector','illustration',item['id'],'/vector/?project='+item['id'],
            {'manifest':store.read(item['id']),'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'figure_object':source['id']})
        return self.projects.receipt(args['project'],source['id'],target['id'],
            {'kind':'figure_to_vector','sha256':hashlib.sha256(image.read_bytes()).hexdigest(),'file':str(image),
             'illustration':item['id'],'result':result})

    def figure_layers(self,args):
        source,figure,image=self.projects.figure_source(args['project'],args.get('object_id'))
        result=self.modules['photos'].app.state.library.figure_to_layers(figure)
        result={**result,'preview_url':f"/photos/api/craft/artifacts/{result['id']}.png",
                'native_url':f"/photos/api/craft/artifacts/{result['id']}.dglayers"}
        native=Path(result['native_path'])
        if not native.is_file() or not native.stat().st_size:
            raise ValueError('Layers did not save a native document. The diagram capture remains retained.')
        target=self.projects.link(args['project'],'photos','layers',result['id'],'/photos/',
            {'artifact':result,'sha256':hashlib.sha256(native.read_bytes()).hexdigest(),'figure_object':source['id']})
        return self.projects.receipt(args['project'],source['id'],target['id'],
            {'kind':'figure_to_layers','sha256':hashlib.sha256(image.read_bytes()).hexdigest(),'file':str(image),
             'artifact':result})

    def transfer_photo(self,args):
        from .studio_native.durer.durer_hoard import store,native
        from .studio_native.durer.durer_hoard.sessions import sessions
        from .hoard_link.atomic import write_bytes_atomic
        project=self.projects.get(args['project'])
        lib=self.modules['photos'].app.state.library
        photo=lib.describe(args['photo_id'])
        preview=lib.render_preview(photo['id'])
        sha=hashlib.sha256(preview).hexdigest()
        folder=self.root/'studio-artifacts'/project['id']/'sources'
        folder.mkdir(parents=True,exist_ok=True)
        source=folder/(sha+'.jpg')
        if not source.exists(): write_bytes_atomic(source,preview)
        item=store.create(project['title'],source=source)
        path=store.project_root(item['id'])/'project.durer'
        result=sessions.execute(item['id'],path,[{'name':'open_file','arguments':{'path':item['source']['path']}}])
        if native.failed_results(result) or not path.is_file():
            raise ValueError('The native editor did not save the imported project; inspect its native receipt before retrying.')
        original=Path(photo['path'])
        source_snapshot={'photo':photo,'original_sha256':hashlib.sha256(original.read_bytes()).hexdigest(),
            'derived_sha256':sha}
        one=self.projects.link(project['id'],'photos','photo',photo['id'],'/photos/?photo='+photo['id'],source_snapshot)
        two=self.projects.link(project['id'],'vector','illustration',item['id'],'/vector/?project='+item['id'],
            {'manifest':store.read(item['id']),'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})
        return self.projects.receipt(project['id'],one['id'],two['id'],
            {'kind':'photo_to_vector','sha256':sha,'file':str(source),'illustration':item['id'],'result':result})

    def export_photo(self,args):
        import time
        import uuid
        from .studio_native.durer.durer_hoard import store,native
        from .studio_native.durer.durer_hoard.sessions import sessions
        self.projects.get(args['project'])
        item=store.read(args['illustration'])
        path=store.project_root(item['id'])/'project.durer'
        folder=self.root/'studio-artifacts'/args['project']/'photo-results'
        folder.mkdir(parents=True,exist_ok=True)
        export=folder/(uuid.uuid4().hex+'.png')
        result=sessions.execute(item['id'],path,[{'name':'export','arguments':{'path':str(export),'format':'png'}}])
        if native.failed_results(result) or not export.is_file() or not export.stat().st_size:
            raise ValueError('The native export did not produce a PNG; inspect the vector state before retrying.')
        sha=hashlib.sha256(export.read_bytes()).hexdigest()
        lib=self.modules['photos'].app.state.library
        root=lib.add_root(str(folder),added_by='agent')
        job=lib.start_scan(root['id'])
        while lib.jobs.get(job)['status']=='running': time.sleep(.02)
        if lib.jobs.get(job)['status']!='done': raise ValueError('Photo indexing did not finish; the native export remains saved.')
        row=lib.conn.execute('SELECT id FROM photos WHERE path=?',(str(export),)).fetchone()
        if row is None: raise ValueError('The PNG is saved but not indexed as a photo; inspect the scan receipt.')
        source=self.projects.link(args['project'],'vector','illustration',item['id'],'/vector/?project='+item['id'],
            {'manifest':store.read(item['id']),'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})
        target=self.projects.link(args['project'],'photos','result',row['id'],'/photos/?photo='+row['id'],
            {'photo':lib.describe(row['id']),'sha256':sha})
        return self.projects.receipt(args['project'],source['id'],target['id'],
            {'kind':'vector_to_photo','sha256':sha,'file':str(export),'photo_id':row['id'],'result':result})

    async def native(self,module,path,scope,receive,send):
        # This dispatcher strips the owner prefix itself. Native middleware and
        # nested StaticFiles mounts must see an ordinary application scope;
        # response/runtime URL adapters add the public prefix exactly once.
        child=dict(scope,path=path,raw_path=path.encode(),root_path='',
            headers=[(k,v) for k,v in scope.get('headers',[]) if k!=b'accept-encoding'])      # plain, so it can be read here; the studio compresses
        child['asgi']={**scope.get('asgi',{}),'spec_version':'2.3'}
        # Exported galleries and manifests are portable artifacts, not editor
        # pages. Keep their original bytes and embedded resources intact.
        output = send if module == 'photos' and path.startswith('/api/exports/') else NativeResponse(send,module,self.port)
        await self.modules[module].request(child,receive,output)

    def landing(self):
        """Where there is something of the person's: the projects, else the photos, else the illustrations. Read from the disk,
        so nothing is started to know it. Empty: the page of the projects."""
        def any_in(name,table):
            path=self.root/name
            if not path.is_file(): return False
            try:
                with contextlib.closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True,timeout=1)) as db:
                    return db.execute(f'SELECT 1 FROM {table} LIMIT 1').fetchone() is not None
            except sqlite3.Error: return False
        if any_in(*PROJECT_ROWS): return ''
        if any_in(*PHOTO_ROWS): return '/photos/'
        return '/vector/' if next((self.root/'vector'/'illustrations').glob('*/illustration.json'),None) else ''

    async def http(self,scope,receive,send):
        path,method=scope['path'],scope['method']
        if path.startswith('/api/copilot/'):
            if self.copilot is None:
                from .studio_ui.api import create_app
                self.copilot=create_app(self.root)
            return await self.copilot(scope,receive,send)
        for prefix in PAGES:
            if path.startswith(prefix) and shared(path[len(prefix):]):   # the same service, asked from inside a module's page
                raw=scope.get('raw_path') or path.encode()
                path=path[len(prefix):];scope=dict(scope,path=path,raw_path=raw[len(prefix):])
        if path=='/api/health':
            return await self.json(send,{'service':'daguerres-hoard','name':"Daguerre's Hoard",'status':'ok','busy':self.busy(),'demo':self.demo,
                'modules':[m.status() for m in self.modules.values()]})
        if path in ('/api/agent/tools','/api/studio/catalog'):
            return await self.json(send,{'app':'daguerre','tools':listed(sum(self.catalogs.values(),[]))})
        if shared(path):
            if path.startswith('/api/family/proposals') and not path.endswith('.js') and '/blob/' not in path and (method=='POST' or (self.root/'proposals.db').is_file()):
                await self.modules['photos'].wake()
                if self.modules['photos'].phase!='on': raise ValueError('photos is OFF. Enable it explicitly in Modules.')
            return await self.family_app()(dict(scope,root_path=''),receive,send)
        if path=='/api/studio/modules': return await self.json(send,await self.control('visual_modules',{}))
        if path=='/api/studio/demo' and method=='POST': return await self.json(send,await self.control('visual_demo_prepare',{}))
        if path=='/api/studio/objects':
            query=parse_qs(scope.get('query_string',b'').decode())
            offset=max(0,int(query.get('offset',['0'])[0]))
            result={'photos':[],'vector':[]}
            for module in self.modules.values(): await module.wake()   # its page shows what they hold; one stopped by hand stays stopped
            if self.modules['photos'].phase=='on':
                result['photos']=await self.modules['photos'].work(lambda:self.modules['photos'].app.state.library.list_photos(limit=50,offset=offset)['results'])
            if self.modules['vector'].phase=='on':
                def read():
                    from .studio_native.durer.durer_hoard.store import list_projects
                    return list_projects()
                result['vector']=await self.modules['vector'].work(read)
            return await self.json(send,result)
        if path.startswith('/api/studio/modules/') and method=='PUT':
            return await self.json(send,await self.control('visual_module_set',{'module':path.rsplit('/',1)[1],**await self.body(receive)}))
        if path=='/api/studio/projects':
            return await self.json(send,await self.control('visual_project_create',await self.body(receive)) if method=='POST' else await self.control('visual_projects',{}))
        if path.startswith('/api/studio/projects/'):
            parts=path.split('/')
            if len(parts)==6 and method=='POST' and parts[-1] in ('photo','export','figure'):
                return await self.json(send,await self.control('visual_project_'+parts[-1],
                    {'project':parts[4],**await self.body(receive)}))
            return await self.json(send,await self.control('visual_projects',{'project':parts[4]}))
        if path.startswith('/api/studio/figures/') and method=='GET':
            from . import figures
            from starlette.responses import Response
            parts=path.split('/')
            if len(parts)!=6 or '.' not in parts[5]: return await self.json(send,{'error':'not_found'},404)
            object_id,kind=parts[5].rsplit('.',1)
            if kind not in ('png','vfigure'): return await self.json(send,{'error':'not_found'},404)
            item=await asyncio.to_thread(self.projects.figure,parts[4],object_id)
            figure,png,_size=figures.validate(item['snapshot'])
            data=png if kind=='png' else figures.encoded(figure)
            headers={} if kind=='png' else {'Content-Disposition':f'attachment; filename="{figure["document_id"]}-r{figure["revision"]}.vfigure"'}
            return await Response(data,media_type='image/png' if kind=='png' else 'application/json',headers=headers)(scope,receive,send)
        if path.startswith('/api/studio/artifacts/') and method=='GET':
            parts=path.split('/')
            if len(parts)!=6: return await self.json(send,{'error':'not_found'},404)
            project=await asyncio.to_thread(self.projects.get,parts[4])
            receipt=next((t['receipt'] for t in project['transfers'] if t['receipt']['sha256']==parts[5]),None)
            if receipt is None: return await self.json(send,{'error':'not_found'},404)
            from starlette.responses import FileResponse
            return await FileResponse(receipt['file'])(scope,receive,send)
        if path.startswith('/api/agent/'):
            name=path.removeprefix('/api/agent/')
            body=await self.body(receive) if method=='POST' else {}
            if name=='call': name,args=body.get('name') or body.get('tool'),body.get('arguments') or {}
            else: args=body
            module=self.tools.get(name)
            from .hoard_link.tokens import check_bearer
            headers=dict(scope.get('headers',[]))
            token_path=self.root/'mcp-token'
            token=token_path.read_text(encoding='utf-8').strip() if token_path.is_file() else ''
            allowed=check_bearer(headers.get(b'authorization',b'').decode(),token)
            if module and allowed and isinstance(args,dict):
                apart=await self.propose(name,args,body,headers,not self.annotations[name].get('readOnlyHint'))
                if apart is not None: return await self.json(send,apart)
                await self.wake_for(name,module)
            if module in ('host','vector'):
                if not allowed:
                    return await self.json(send,{'error':'unauthorized'},401)
                if module=='host': return await self.json(send,await self.control(name,args))
                def invoke():
                    from .studio_native.durer.durer_hoard.mcp_server import call_tool
                    return asyncio.run(call_tool(name,args,owned=True))
                result=await self.modules['vector'].work(invoke)
                return await self.json(send,result.model_dump(exclude_none=True))
            # Original photographic wrappers and accountability remain native.
            raw=json.dumps(body).encode()
            delivered=False
            async def replay():
                nonlocal delivered
                if not delivered:
                    delivered=True
                    return {'type':'http.request','body':raw}
                return await receive()
            return await self.native('photos',path,scope,replay,send)
        for module in self.modules:
            prefix='/'+module
            if path==prefix or path.startswith(prefix+'/'):
                if path in (prefix,prefix+'/'): await self.modules[module].wake()
                if path in (prefix,prefix+'/') and self.modules[module].phase=='off':
                    from starlette.responses import HTMLResponse
                    name={'photos':'Fotos','vector':'Ilustración'}[module]
                    html=f'''<!doctype html><html lang="es" data-hoard-app="daguerre"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Daguerre</title><link rel="icon" href="/studio-assets/app-icon.png"><link rel="stylesheet" href="/api/family/theme.css"><link rel="stylesheet" href="/studio-assets/studio.css"><script src="/studio-assets/off.js" defer></script></head><body class="h apagado" data-module="{module}"><nav class="studio-owner" aria-label="Daguerre"><b><i class="h-canal"></i>Daguerre</b><a href="/photos/">Fotos</a><a href="/vector/">Ilustración</a><a href="/projects">Proyectos</a></nav><main class="h-vacio"><b id="message">{name} está apagado</b><button class="h-btn h-btn-1" id="activate" type="button">Encender</button><p id="error" role="alert"></p></main></body></html>'''
                    from .hoard_link.fam_gestures import inject_script
                    return await HTMLResponse(inject_script(html.encode()))(scope,receive,send)
                return await self.native(module,path[len(prefix):] or '/',scope,receive,send)
        if path=='/' and (there:=await asyncio.to_thread(self.landing)):
            from starlette.responses import RedirectResponse
            return await RedirectResponse(there,status_code=307)(scope,receive,send)
        if path in ('/','/projects'):
            from starlette.responses import HTMLResponse
            from .hoard_link.fam_gestures import inject_script
            page=(Path(__file__).with_name('studio_ui')/'index.html').read_bytes()
            return await HTMLResponse(inject_script(page))(scope,receive,send)
        if path.startswith('/studio-assets/'):
            name=path.removeprefix('/studio-assets/')
            if name not in ('studio.js','studio.css','native.js','off.js','app-icon.png'):
                return await self.json(send,{'error':'not_found'},404)
            from starlette.responses import FileResponse
            file=ROOT/'app-icon.png' if name=='app-icon.png' else Path(__file__).with_name('studio_ui')/name
            return await FileResponse(file)(scope,receive,send)
        return await self.native('photos',path,scope,receive,send)


def create_app(root,**kwargs):
    from .hoard_link.fast import Shrink
    from .hoard_link.guard import GuardMiddleware,parse_allowed_hosts
    from .hoard_link.tokens import read_token
    import os
    studio=Studio(root,**kwargs)
    from .compat_mcp import install
    compat=install(studio,token_reader=lambda:read_token(studio.root/'mcp-token'))
    app=GuardMiddleware(Shrink(compat),port_getter=lambda:studio.port,strict_ports=True,
        allowed=parse_allowed_hosts(os.environ.get('DAGUERRE_ALLOWED_HOSTS','')))
    app.studio=studio
    return app
