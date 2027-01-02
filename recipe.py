"""BUNNY Combat. Portable two-pass LoRA recipes."""
import asyncio,functools,hashlib,io,json,math,re,zipfile
from pathlib import Path
from aiohttp import web
import folder_paths
from server import PromptServer

BASE=Path(__file__).resolve().parent
FORMAT='BUNNY.LoRA/1'
DEFAULT=(BASE/'default.json').read_text('utf8')

def validate(d):
    if not isinstance(d,dict) or d.get('format')!=FORMAT:raise ValueError('请选择 BUNNY LoRA 配方 JSON')
    title=d.get('name')
    if not isinstance(title,str) or not 1<=len(title.strip())<=80 or not title.isprintable():raise ValueError('请输入 1–80 字的配方名称')
    rows=d.get('rows')
    if not isinstance(rows,list) or not 1<=len(rows)<=64:raise ValueError('配方需包含 1–64 个 LoRA')
    clean=[];seen=set()
    for j,row in enumerate(rows,1):
        if not isinstance(row,dict):raise ValueError(f'第 {j} 行格式不正确')
        name=row.get('file');sha=row.get('sha256')
        if not isinstance(name,str) or not name.isprintable() or not re.fullmatch(r'[^\\/:]{1,243}\.safetensors',name,re.I):raise ValueError(f'第 {j} 行需要有效的 safetensors 文件名')
        if not isinstance(sha,str) or not re.fullmatch('[0-9a-f]{64}',sha):raise ValueError(f'{name} 缺少文件指纹，请重新选择文件')
        if sha in seen:raise ValueError(f'{name} 重复，请将两采权重填在同一行')
        seen.add(sha)
        a,b=row.get('a'),row.get('b')
        if any(type(x) not in (int,float) or not -100<=x<=100 for x in (a,b)):raise ValueError(f'第 {j} 行两采权重必须在 -100 到 100 之间')
        clean.append(dict(file=name,sha256=sha,a=a,b=b))
    return dict(format=FORMAT,name=title.strip(),rows=clean)

def files():
    return [s for s in folder_paths.get_filename_list('loras') if s.lower().endswith('.safetensors')]

def base(name):
    return name.replace('\\','/').rsplit('/',1)[-1]

@functools.lru_cache(maxsize=512)
def checksum(path,mtime,size):
    h=hashlib.sha256()
    with open(path,'rb') as f:
        for block in iter(lambda:f.read(4*1024*1024),b''):h.update(block)
    return h.hexdigest()

def identify(name):
    path=Path(folder_paths.get_full_path_or_raise('loras',name))
    st=path.stat()
    return checksum(str(path),st.st_mtime_ns,st.st_size)

def resolve(d):
    d=validate(d)
    catalog={}
    for name in files():catalog.setdefault(base(name).casefold(),[]).append(name)
    stacks=[[],[]];errors=[]
    for row in d['rows']:
        if not row['a'] and not row['b']:continue
        variants=catalog.get(row['file'].casefold(),[])
        match=next((x for x in sorted(variants) if identify(x)==row['sha256']),None)
        if match is None:
            errors.append(('版本不同  ' if variants else '缺少  ')+row['file']+'  '+row['sha256'][:10])
            continue
        for side,k in enumerate('ab'):
            if row[k]:stacks[side].append([match,row[k],row['sha256']])
    if errors:raise ValueError('请核对 ComfyUI/models/loras，未开始采样\n'+'\n'.join(errors))
    return stacks

def resolve_editor(draft,check=True):
    if not isinstance(draft,dict) or not isinstance(draft.get('rows'),list) or len(draft['rows'])>64:raise ValueError('无效的配方')
    options=set(files())
    rows=[]
    for row in draft['rows']:
        if not isinstance(row,dict):raise ValueError('无效的配方行')
        src=row.get('local')
        if src is not None:
            if not isinstance(src,str) or src not in options:raise ValueError('请从本机 LoRA 列表选择')
            row={**row,'file':base(src),'sha256':identify(src)}
        rows.append(row)
    d=validate({**draft,'rows':rows})
    if check:resolve(d)
    return d

def distribution(data):
    graph=data.get('workflow') if isinstance(data,dict) else None
    if not isinstance(graph,dict) or not isinstance(graph.get('nodes'),list):raise ValueError('工作流无效')
    decks=[n for n in graph['nodes'] if n.get('type')=='BunnyCombatDeck']
    if len(decks)!=1:raise ValueError('分发时请在当前画布保留一个画幅与规格台')
    deck=decks[0]
    loras=[n for n in graph['nodes'] if n.get('type')=='BunnyCombatLoRA']
    if len(loras)==1 and isinstance(loras[0].get('widgets_values'),list) and loras[0]['widgets_values']:
        raw=loras[0]['widgets_values'][0]
        holder=(loras[0]['widgets_values'],0)
    else:
        raw=deck['widgets_values'][4]
        holder=(deck['widgets_values'],4)
    d=validate(json.loads(raw))
    if d!=validate(data['recipe']):raise ValueError('配方未同步，请先应用再分发')
    resolve(d)
    packed=json.dumps(d,ensure_ascii=False,separators=(',',':'))
    holder[0][holder[1]]=packed
    if holder[0] is not deck['widgets_values'] and isinstance(deck.get('widgets_values'),list) and len(deck['widgets_values'])>4:
        deck['widgets_values'][4]=packed
    # This export is code + workflow. Do not attach personal source media.
    assets=[]
    def record(where, path):
        if not isinstance(path,str) or not path.strip(): return
        if path.strip().lower() in ('@prev_tail','@tail','<prev_tail>','prev_tail'): return
        p=path.replace('\\','/')
        # The manifest is only for copying files relative to ComfyUI/input.
        if p.startswith('/') or ':' in p or '..' in p.split('/'):
            p=p.rsplit('/',1)[-1]
        assets.append(dict(source=where,path=p))
    for node in graph['nodes']:
        kind=node.get('type')
        widget=node.get('widgets_values') or []
        if not isinstance(widget,list) or not widget: continue
        if kind in ('LoadImage','LoadAudio','LoadVideo','VHS_LoadVideo'):
            record(f"{kind} #{node.get('id')}",widget[0])
        if kind not in ('BunnyCombatPack','BunnyCombatScript','BunnyCombatDeck'): continue
        payload=widget[0]
        if isinstance(payload,str):
            if not payload.lstrip('\ufeff \t\r\n').startswith('{'): continue
            try:payload=json.loads(payload.lstrip('\ufeff'))
            except ValueError:
                if kind=='BunnyCombatPack':raise ValueError('场记 JSON 无法解析，请修复后再分发') from None
                continue
        if not isinstance(payload,dict): continue
        for pos,seg in enumerate(payload.get('segments') or payload.get('shots') or payload.get('parts') or [],1):
            if not isinstance(seg,dict): continue
            for key,alias,prefix in (('pictures','images','P'),('audios','voices','A')):
                for slot,path in enumerate(seg.get(key) or seg.get(alias) or [],1):
                    record(f"{kind} #{node.get('id')} · {pos} · {prefix}{slot}",path)
            if seg.get('recipe') is not None:
                try:validate(json.loads(seg['recipe']) if isinstance(seg['recipe'],str) else seg['recipe'])
                except ValueError as exc:raise ValueError(f'第 {pos} 段配方无效，无法分发。{exc}') from None
    manifest=dict(included=False,location='ComfyUI/input',references=assets)
    notes=('将 custom_nodes/BUNNY_Combat 放入 ComfyUI/custom_nodes，安装所需依赖后重启，再导入 BUNNY_Combat.json。\n'
           '此包不包含参考图片、音频、视频或模型。请检查 素材清单.json，并按列出的相对路径将所需素材复制到 ComfyUI/input。\n'
           '清单含已旁路的原生素材节点。非标准读取节点的素材请另行核对。缺少原文件时，可在对应节点重新选择。\n'
           'The bundle does not contain media or models. See 素材清单.json for input paths. Reassign missing assets in ComfyUI.\n')
    required=['__init__.py','recipe.py','使用说明.md','web/combat.js','web/bunny_i18n.js']
    optional=['quality.py','requirements.txt','DEPENDENCY_MANIFEST.json','LICENSE','LICENSE-H3','NOTICE']
    required.extend(name for name in optional if (BASE/name).is_file())
    # Only ship the extension's own static dependencies, never an arbitrary directory tree.
    for name in required:
        if not name.startswith('web/') or not name.endswith('.js'):continue
        src=(BASE/name).read_text('utf-8')
        for rel in re.findall(r"""(?:from\s+|import\s*(?:\(\s*)?)["']\./([a-zA-Z0-9_./-]+)["']""",src):
            if '..' in rel.split('/') or rel.startswith('/'):continue
            asset=(Path(name).parent / rel).as_posix()
            if asset not in required:required.append(asset)
    missing=[name for name in required if not (BASE/name).is_file()]
    if missing:raise ValueError('安装缺少分发依赖，请重新安装完整版本。'+'、'.join(missing))
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('BUNNY_Combat.json',json.dumps(graph,ensure_ascii=False,indent=2,allow_nan=False))
        z.writestr('LoRA.json',json.dumps(d,ensure_ascii=False,indent=2))
        z.writestr('素材清单.json',json.dumps(manifest,ensure_ascii=False,indent=2))
        z.writestr('导入说明.txt',notes.encode('utf-8-sig'))
        for path in required:
            z.write(BASE/path,'custom_nodes/BUNNY_Combat/'+path)
        z.writestr('custom_nodes/BUNNY_Combat/default.json',json.dumps(d,ensure_ascii=False,indent=2))
        z.write(BASE/'使用说明.md','使用说明.md')
    return out.getvalue()


# One portable recipe per file. No index, absolute paths or model weights.
import threading, tempfile, os
BOOK=BASE/'recipes'
BOOK_LOCK=threading.RLock()
EXT='.bunnylora'

def library_snapshot():
    if BOOK.is_symlink():raise ValueError('配方目录不应是符号链接')
    revision=hashlib.sha256()
    items=[];paths={};bad=0
    files_here=sorted(BOOK.glob('*'+EXT),key=lambda p:p.name) if BOOK.is_dir() else []
    for p in files_here:
        if p.is_symlink() or not p.is_file():continue
        try:
            if p.stat().st_size>512000:raise ValueError('oversize')
            raw=p.read_bytes()
            d=validate(json.loads(raw.decode('utf-8-sig')))
        except (ValueError,OSError,RecursionError):
            bad+=1
            continue
        key=hashlib.sha256(p.name.encode('utf8')).hexdigest()[:24]
        paths[key]=p
        revision.update(key.encode()+hashlib.sha256(raw).digest())
        items.append(dict(id=key,recipe=d))
    items.sort(key=lambda x:paths[x['id']].stat().st_mtime_ns,reverse=True)
    return dict(v=2,items=items,rev=revision.hexdigest(),invalid=bad),paths

def disk_library(data=None):
    with BOOK_LOCK:
        book,paths=library_snapshot()
        if data is None:return book
        if not isinstance(data,dict) or data.get('rev')!=book['rev']:
            raise ValueError('磁盘配方已变更，请先分享当前配方留作备份，再重新打开配方库。')
        key=data.get('id')
        if key is not None and (not isinstance(key,str) or key not in paths):raise ValueError('未找到要更新的配方')
        old=paths.get(key)
        if data.get('remove') is True:
            if old is None:raise ValueError('请选择要删除的配方')
            old.unlink()
            return library_snapshot()[0]
        d=validate(data.get('recipe'))
        if any(x['id']!=key and x['recipe']['name'].casefold()==d['name'].casefold() for x in book['items']):
            raise ValueError('请换一个配方名，已存在同名配方。')
        stem=re.sub(r'[^\w .\-]+','_',d['name']).strip(' .')[:60].rstrip(' .') or 'LoRA'
        BOOK.mkdir(exist_ok=True)
        dest=BOOK/('BUNNY_'+stem+EXT)
        if old and old.name.casefold()==dest.name.casefold():dest=old
        if dest!=old and (dest.exists() or dest.is_symlink()):
            dest=BOOK/('BUNNY_'+stem+'_'+hashlib.sha256(d['name'].encode('utf8')).hexdigest()[:12]+EXT)
            if dest.exists() or dest.is_symlink():raise ValueError('文件名冲突，请更换配方名称')
        body=json.dumps(d,ensure_ascii=False,separators=(',',':')).encode('utf8')
        tmp=None
        try:
            with tempfile.NamedTemporaryFile(dir=BOOK,prefix='.bunny-',delete=False) as f:
                tmp=Path(f.name)
                f.write(body);f.flush();os.fsync(f.fileno())
            os.replace(tmp,dest)
            if old and old!=dest:
                try:old.unlink()
                except OSError:
                    dest.unlink()
                    raise
        finally:
            if tmp:tmp.unlink(missing_ok=True)
        out=library_snapshot()[0]
        out['saved']=hashlib.sha256(dest.name.encode('utf8')).hexdigest()[:24]
        return out

def inspect_recipe(draft):
    d=resolve_editor(draft,check=False)
    names={}
    for local in files():names.setdefault(base(local).casefold(),[]).append(local)
    issues=[]
    for row in d['rows']:
        candidates=names.get(row['file'].casefold(),[])
        reason='版本不符' if candidates else '缺失'
        for local in candidates:
            try:
                if identify(local)==row['sha256']:
                    reason=''
                    break
            except (OSError,KeyError):
                reason='无法读取'
        issues.append(reason)
    return dict(recipe=d,issues=issues)



def register():
    routes=PromptServer.instance.routes
    @routes.get('/bunny-combat/v1/loras')
    async def listing(request):
        return web.json_response(await asyncio.to_thread(files))
    async def handle(request,fn):
        try:
            if request.content_type!='application/json':raise ValueError('请提交 JSON')
            raw=await request.read()
            if len(raw)>8*1024*1024:raise ValueError('工作流超过 8MB，请直接使用 ComfyUI 保存工作流')
            result=await asyncio.to_thread(fn,json.loads(raw))
            if isinstance(result,bytes):return web.Response(body=result,content_type='application/zip')
            return web.json_response(result)
        except (OSError,ValueError,KeyError,IndexError,TypeError,AttributeError,OverflowError) as e:
            return web.json_response({'error':str(e)},status=400)
    @routes.get('/bunny-combat/v1/shelf')
    async def library(request):
        try:return web.json_response(await asyncio.to_thread(disk_library),headers={'Cache-Control':'no-store'})
        except (ValueError,OSError) as e:return web.json_response({'error':str(e)},status=400)
    @routes.post('/bunny-combat/v1/shelf')
    async def update_library(request):return await handle(request,disk_library)
    @routes.post('/bunny-combat/v1/inspect')
    async def inspect_rows(request):return await handle(request,inspect_recipe)


    @routes.post('/bunny-combat/v1/prepare')
    async def prepare(request):return await handle(request,resolve_editor)
    @routes.post('/bunny-combat/v1/share')
    async def share(request):return await handle(request,distribution)

register()

