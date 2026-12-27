"""BUNNY Combat V2.3 | local H3 sequence runner, 24 fps."""
from pathlib import Path
import ctypes, io, math, re, os, gc, shutil, subprocess, time, uuid, json, logging, zipfile
import hashlib, secrets, sys, asyncio
from importlib.metadata import version as pkg_version
from aiohttp import web
import torch
import psutil
import folder_paths, nodes, comfy.samplers, comfy.model_management as mm
from comfy_extras import nodes_minimax_h3 as h3, nodes_custom_sampler as cs, nodes_audio
from server import PromptServer
from safetensors.torch import save_file, load_file
from .recipe import DEFAULT, validate, resolve, disk_library

WEB_DIRECTORY = "./web"
FPS = 24
CONTEXT_CHOICES = ["5", "22", "39", "56"]
SEED_MODES = ["固定 Fixed", "随机 Random"]


def schedule():
    return (
        torch.tensor([1, .993, .976, .945, .895, .819, .713, .57], dtype=torch.float32),
        torch.tensor([.57, .44, .285, .125, 0], dtype=torch.float32),
    )


def slice_audio(a, at, n):
    sr = a["sample_rate"]
    w = a["waveform"]
    left = round(sr * at / FPS)
    right = round(sr * (at + n) / FPS)
    y = w[..., left:right]
    if y.shape[-1] < right - left:
        y = torch.nn.functional.pad(y, (0, right - left - y.shape[-1]))
    return dict(waveform=y.contiguous(), sample_rate=sr)


def pcm(a, n):
    w = a["waveform"][0].float().cpu()
    if w.shape[0] == 1:
        w = w.expand(2, -1)
    if a["sample_rate"] != 48000:
        import torchaudio
        w = torchaudio.functional.resample(w, a["sample_rate"], 48000)
    w = w[:2, :n * 2000]
    if w.shape[-1] < n * 2000:
        w = torch.nn.functional.pad(w, (0, n * 2000 - w.shape[-1]))
    return (w.T.clamp(-1, 1) * 32767).round().short().contiguous().numpy().tobytes()


def ff(*args):
    return [shutil.which("ffmpeg") or "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)]


def run(*args):
    subprocess.run(ff(*args), check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def publish_mp4(tmp, destination):
    # A Windows media indexer may briefly deny rename after FFmpeg exits.
    for attempt in range(12):
        try:
            tmp.replace(destination)
            return
        except OSError as exc:
            if getattr(exc, "winerror", None) not in (5, 32, 33) or attempt == 11:
                raise
            if not attempt:
                logging.warning("BUNNY file busy, retrying %s", tmp)
            time.sleep(min(.05 * 2 ** attempt, 1.0))


def assemble(root, destination):
    # Preserve video PTS even when the first AAC packet has a negative timestamp.
    tmp = root / "joining.tmp.mp4"
    run(
        "-copyts", "-f", "concat", "-safe", "1", "-i", root / "list.ffconcat",
        "-f", "s16le", "-ar", 48000, "-ac", 2, "-i", root / "track.pcm",
        "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac",
        "-b:a", "256k", "-movflags", "+faststart", tmp,
    )
    publish_mp4(tmp, destination)


def mux(root, i, images, sound, total, progress=True, crf=16):
    n, h, w, _ = images.shape
    part = root / f"shot_{i:04d}.mp4"
    tmp = root / "encoding.tmp.mp4"
    (root / f"shot_{i:04d}.pcm").write_bytes(sound)
    with (root / "track.pcm").open("ab") as f:
        f.write(sound)
    aud = ["-f", "s16le", "-ar", 48000, "-ac", 2]
    enc = ["-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"]
    cmd = ff(
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", FPS, "-i", "pipe:0",
        *aud, "-ss", f"{(total - n) / FPS:.9f}", "-i", root / "track.pcm",
        "-c:v", "libx264", "-crf", crf, "-preset", "veryfast", "-pix_fmt", "yuv420p", "-bf", 0, *enc, tmp,
    )
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as p:
        for batch in images.split(4):
            nodes.before_node_execution()
            p.stdin.write((batch.cpu().clamp(0, 1) * 255).round().byte().contiguous().numpy().tobytes())
        p.stdin.close()
        if p.wait():
            raise RuntimeError("ffmpeg 分段编码失败")
    publish_mp4(tmp, part)
    return publish(root, i, n, part, progress)


def publish(root, i, n, part, progress):
    with (root / "list.ffconcat").open("a", encoding="ascii") as f:
        f.write(f"file '{part.name}'\nduration {n / FPS:.9f}\n")
    acc = None
    if progress:
        acc = root / f"through_{i:04d}.mp4"
        assemble(root, acc)
        for prev in root.glob("through_*.mp4"):
            if prev != acc:
                try:
                    prev.unlink()
                except OSError:
                    pass
    return part, acc


def release_memory(aggressive=False):
    gc.collect()
    mm.soft_empty_cache()
    if aggressive:
        try:
            ctypes.CDLL("libc.so.6").malloc_trim(0)
        except Exception:
            pass


def release_conditioning_vram():
    """Release only H3 conditioning/codec weights before sampling; keep diffusion model."""
    if not torch.cuda.is_available():
        return
    device = mm.get_torch_device()
    if getattr(device, "type", None) != "cuda":
        return
    try:
        gc.collect()
        mm.soft_empty_cache()
        loaded = list(mm.current_loaded_models)
        def is_aux(entry):
            name = type(getattr(getattr(entry, "model", None), "model", None)).__name__
            return getattr(entry, "device", None) == device and (
                name.startswith("MiniMaxH3TEModel") or
                name in ("MiniMaxH3VideoVAE", "MiniMaxH3AudioVAE")
            )
        victims = [entry for entry in loaded if is_aux(entry)]
        if not victims:
            return
        keep = [entry for entry in loaded if not is_aux(entry)]
        before = torch.cuda.mem_get_info(device)[0]
        mm.free_memory(1e30, device, keep_loaded=keep, for_dynamic=False)
        mm.soft_empty_cache()
        after = torch.cuda.mem_get_info(device)[0]
        logging.info("BUNNY auxiliary VRAM free %.2f -> %.2f GiB; preserved diffusion model",
                     before / 2**30, after / 2**30)
    except Exception:
        logging.exception("BUNNY selective VRAM release failed; continuing with chunked FFN")


def schedule_post_run_free():
    try:
        q = getattr(PromptServer.instance, "prompt_queue", None)
        if q is not None and hasattr(q, "set_flag"):
            q.set_flag("free_memory", True)
    except Exception:
        pass


def capability():
    cls = nodes.NODE_CLASS_MAPPINGS.get("SolAttnMiniMax")
    try:
        import comfy_kitchen as ck
        v = pkg_version("comfy-kitchen")
        cuda = ck.list_backends().get("cuda", {})
        ok = bool(
            cuda.get("available")
            and not cuda.get("disabled")
            and "sol_attn" in cuda.get("capabilities", ())
            and hasattr(ck, "sol_attn")
        )
    except Exception as err:
        logging.warning("BUNNY comfy-kitchen probe %s", err)
        v = "—"
        ok = False
    return dict(kitchen=v, cuda=ok, sol=bool(cls and ok))


@PromptServer.instance.routes.get("/bunny-combat/v1/engine")
async def engine_info(request):
    return web.json_response(capability())


def stats_sol():
    cls = nodes.NODE_CLASS_MAPPINGS.get("SolAttnMiniMax")
    read = getattr(sys.modules.get(getattr(cls, "__module__", "")), "sol_attn_stats", None)
    return read() if read else {}


def engine_model(model, low, sol):
    def apply(name, **kw):
        cls = nodes.NODE_CLASS_MAPPINGS.get(name)
        if not cls:
            raise ValueError("缺少节点 / Missing node  " + name)
        out = cls.execute(model=model, **kw)
        return (out.result if hasattr(out, "result") else out)[0]

    if low:
        model = apply("MiniMaxLowVRAMAttention", head_chunks=8)
    # Token-wise SwiGLU chunking bounds peak INT8 temporary allocations.
    model = apply("MiniMaxChunkFeedForward", chunks=4, seq_threshold=2048 if low else 32768)
    if sol:
        model = apply(
            "SolAttnMiniMax",
            selection={"selection": "adaptive tau", "tau": 1.3},
            start_percent=.2,
            end_percent=1.0,
            min_tokens=12288,
            sink_conditioning="exact_kv_and_rows",
            verbose=True,
        )
    return model


def choose_seed(plan):
    return secrets.randbelow(2 ** 48) if plan.get("seed_mode") == "随机 Random" else int(plan["seed"])


def bind_refs(prompt, refs):
    refs = refs.copy()
    for label, group, prefix in [("Picture", "ref_images", "ref_image"), ("Audio", "ref_audios", "ref_audio")]:
        pattern = r"<" + label + r"\s+(\d+)>"
        ids = sorted({int(k) for k in re.findall(pattern, prompt, re.I)})
        if not ids:
            continue
        src = refs.get(group, {})
        missing = [k for k in ids if f"{prefix}_{k - 1}" not in src]
        if missing:
            raise ValueError(f"请先启用对应素材 / Enable {label} {missing}")
        refs[group] = {f"{prefix}_{j}": src[f"{prefix}_{k - 1}"] for j, k in enumerate(ids)}
        prompt = re.sub(pattern, lambda m: f"<{label} {ids.index(int(m[1])) + 1}>", prompt, flags=re.I)
    return prompt, refs


def render(model_a, model_b, clip, vae, av, refs, prompt, w, h, length, guide, music, seed, sg, methods, tile, overlap, carry=None):
    prompt, refs = bind_refs(prompt, refs)
    pos, latent = h3.MiniMaxH3ReferenceToVideo.execute(clip, prompt, w, h, length, vae=vae, audio_vae=av, **refs).result

    if carry is not None:
        cls = nodes.NODE_CLASS_MAPPINGS["MiniMaxH3MotionContext"]
        result = cls().apply(
            conditioning=pos,
            vae=vae,
            latent=latent,
            context_length=str(carry["n"]),
            audio_context_length=min(18, carry["n"]),
            context_latent={"samples": [carry["video"], carry["audio"]]},
        )
        pos, trim = result[:2]
        if trim != carry["n"]:
            raise RuntimeError("请检查 Motion Context 插件的续接帧数")
        if len(result) > 2 and isinstance(result[2], dict):
            latent = result[2]
    if guide is not None or music is not None:
        pos = h3.MiniMaxH3AddGuide.execute(pos, latent, 0, vae, av, guide, music).result[0]
    release_conditioning_vram()
    for model, sigma, method, source in zip((model_a, model_b), sg, methods, (cs.Noise_RandomNoise(seed), cs.Noise_EmptyNoise())):
        guider = cs.BasicGuider.execute(model, pos).result[0]
        latent = cs.SamplerCustomAdvanced.execute(source, guider, comfy.samplers.sampler_object(method), sigma, latent).result[0]
        del guider
    del pos
    net = vae.first_stage_model
    if not getattr(net, "tiling", False) or getattr(net, "noncausal", False):
        raise ValueError("需要原生 H3 时空分块 Video VAE，当前 VAE 不支持手动分块")
    old = net.tile_size, net.tile_overlap_min
    try:
        net.tile_size, net.tile_overlap_min = tile, overlap
        logging.info("BUNNY H3 tile=%d overlap=%d chunks=%s", tile, overlap, net.tokens_chunk_size)
        frames = nodes.VAEDecode().decode(vae, latent)[0].cpu()
    finally:
        net.tile_size, net.tile_overlap_min = old
    return frames, latent


def metadata(p):
    p_res = Path(p).resolve()
    out_res = Path(folder_paths.get_output_directory()).resolve()
    return dict(filename=p_res.name, subfolder=p_res.parent.relative_to(out_res).as_posix(), type="output")


def completed_films():
    """Read final files only; never expose intermediate or unrelated paths."""
    base = Path(folder_paths.get_output_directory()).resolve() / "BUNNY_Combat"
    records = []
    if not base.is_dir():
        return records
    for d in sorted(base.iterdir(), key=lambda x: x.name, reverse=True):
        if not re.fullmatch(r"\d{8}_\d{6}_[a-f0-9]+", d.name):
            continue
        try:
            final = d / "BUNNY_FULL.mp4"
            if d.is_symlink() or final.is_symlink() or not final.is_file() or final.stat().st_size <= 0:
                continue
            log = d / "run.jsonl"
            lines = log.read_text("utf-8").splitlines()
            status = json.loads(lines[-1])
            if status.get("position") != status.get("count"):
                continue
            event = dict(final=metadata(final), status=status, run=d.name)
            shots = sorted(d.glob("shot_*.mp4"))
            acc = sorted(d.glob("through_*.mp4"))
            if shots:
                event["current"] = metadata(shots[-1])
            if acc:
                event["cumulative"] = metadata(acc[-1])
            records.append(event)
            if len(records) >= 100:
                break
        except (OSError, ValueError, IndexError, TypeError):
            continue
    return records


@PromptServer.instance.routes.get("/bunny-combat/v1/films")
async def films_info(request):
    return web.json_response({"films": await asyncio.to_thread(completed_films)})


PACK_FORMAT = "BUNNY.Pack/1"
PACK_IMG_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".avif"}
PACK_AUD_EXTS = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac"}


def _safe_stem(name):
    raw_stem = re.sub(r"^[0-9a-f]{12}_", "", Path(name).stem)
    s = re.sub(r"[^\w.\-\u4e00-\u9fff]+", "_", raw_stem).strip("._")[:36]
    return s or "asset"


_LORA_TAG_RE = re.compile(
    r"@lora\s*:\s*([^@\r\n]{1,80}?)\s*@|[\[\【]\s*lora\s*[:：]\s*([^\]\】\r\n]{1,80}?)\s*[\]\】]",
    re.I,
)
_LEAD_META_RE = re.compile(
    r"^(?:\s*"
    r"(?:&\s*\d+(?:\.\d+)?\s*[bB]?\s*&"
    r"|[\[\【]\s*\d+(?:\.\d+)?\s*(?:s|sec|秒|b|拍)?\s*[\]\】]"
    r"|@(?:cut|continue)@"
    r"|[\[\【]\s*(?:切镜|cut|续接|continue)\s*[\]\】]"
    r"|@lora\s*:\s*[^@\r\n]{1,80}?\s*@"
    r"|[\[\【]\s*lora\s*[:：]\s*[^\]\】\r\n]{1,80}?\s*[\]\】]"
    r"))+",
    re.I,
)


def _pull_inline_lora_tag(text):
    s = str(text or "")
    m_lead = _LEAD_META_RE.match(s)
    if not m_lead:
        return None, s
    head = m_lead.group(0)
    found = None
    for m in _LORA_TAG_RE.finditer(head):
        val = (m.group(1) or m.group(2) or "").strip()
        if val:
            found = val
    if not found:
        return None, s
    clean_head = _LORA_TAG_RE.sub("", head)
    rest = (clean_head + s[m_lead.end():]).lstrip()
    return found, rest


def _norm_recipe_key(s):
    s = re.sub(r"\.bunnylora$", "", str(s or "").strip(), flags=re.I)
    return re.sub(r"[\s_]+", " ", s).strip().casefold()


def _match_shelf_recipe_by_name(name, book_items=None):
    key = _norm_recipe_key(name)
    if not key:
        return None
    if book_items is None:
        try:
            book_items = (disk_library() or {}).get("items") or []
        except Exception:
            book_items = []
    for it in book_items:
        rec = it.get("recipe") if isinstance(it, dict) else None
        if isinstance(rec, dict) and _norm_recipe_key(rec.get("name")) == key:
            try:
                return validate(rec)
            except Exception:
                continue
    return None


def _store_pack_asset(raw_bytes, orig_name):
    ext = Path(orig_name).suffix.lower()
    if ext not in PACK_IMG_EXTS and ext not in PACK_AUD_EXTS:
        raise ValueError(f"不支持的素材格式: {orig_name}")
    sha12 = hashlib.sha256(raw_bytes).hexdigest()[:12]
    in_root = Path(folder_paths.get_input_directory()).resolve()
    pack_dir = in_root / "bunny_pack"
    pack_dir.mkdir(parents=True, exist_ok=True)
    fname = f"{sha12}_{_safe_stem(orig_name)}{ext}"
    dest = pack_dir / fname
    if not dest.is_file() or dest.stat().st_size != len(raw_bytes):
        tmp = pack_dir / f".{uuid.uuid4().hex}.tmp"
        tmp.write_bytes(raw_bytes)
        os.replace(tmp, dest)
    return f"bunny_pack/{fname}"


def _natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", str(s))]


def normalize_pack_dict(obj):
    if not isinstance(obj, dict) or obj.get("format") != PACK_FORMAT:
        return None
    segs_raw = obj.get("segments")
    if not isinstance(segs_raw, list) or not segs_raw:
        return None
    book_items = None
    out_segs = []
    for idx, s in enumerate(segs_raw, 1):
        if not isinstance(s, dict):
            continue
        dur = s.get("duration", s.get("seconds", s.get("sec", 5.0)))
        try:
            dur = max(0.5, min(15.0, float(dur)))
        except (TypeError, ValueError):
            dur = 5.0
        mode_raw = str(s.get("mode", "cut" if idx == 1 else "continue")).strip().lower()
        mode = "cut" if mode_raw in ("cut", "切镜", "hard_cut") or idx == 1 else "continue"
        raw_prompt = str(s.get("prompt", s.get("script", s.get("text", ""))) or "").strip()
        inline_lora, prompt = _pull_inline_lora_tag(raw_prompt)
        prompt = prompt.strip()
        pics = [str(x).replace("\\", "/").lstrip("/") for x in (s.get("pictures") or s.get("images") or []) if str(x).strip()][:9]
        auds = [str(x).replace("\\", "/").lstrip("/") for x in (s.get("audios") or s.get("voices") or []) if str(x).strip()][:3]

        seg_recipe = None
        raw_rec = s.get("recipe")
        if isinstance(raw_rec, str) and raw_rec.lstrip().startswith("{"):
            try:
                raw_rec = json.loads(raw_rec)
            except Exception:
                raw_rec = None
        if isinstance(raw_rec, dict):
            try:
                seg_recipe = validate(raw_rec)
            except Exception:
                seg_recipe = None

        lora_hint = None
        if seg_recipe is None:
            wanted = s.get("lora") or s.get("lora_name") or inline_lora or s.get("lora_hint")
            if isinstance(wanted, dict):
                try:
                    seg_recipe = validate(wanted)
                except Exception:
                    seg_recipe = None
            elif isinstance(wanted, str) and wanted.strip():
                wanted_clean = wanted.strip()[:80]
                if book_items is None:
                    try:
                        book_items = (disk_library() or {}).get("items") or []
                    except Exception:
                        book_items = []
                matched = _match_shelf_recipe_by_name(wanted_clean, book_items)
                if matched is not None:
                    seg_recipe = matched
                else:
                    lora_hint = wanted_clean

        seg_item = dict(
            id=str(s.get("id") or f"seg_{idx}"),
            title=str(s.get("title") or f"第 {idx} 段").strip()[:48],
            duration=round(dur, 2),
            mode=mode,
            prompt=prompt,
            pictures=pics,
            audios=auds,
        )
        if seg_recipe is not None:
            seg_item["recipe"] = seg_recipe
        elif lora_hint:
            seg_item["lora_hint"] = lora_hint
        out_segs.append(seg_item)
    if not out_segs:
        return None
    act = obj.get("active_index", 0)
    try:
        act = max(0, min(len(out_segs) - 1, int(act)))
    except (TypeError, ValueError):
        act = 0
    return dict(
        format=PACK_FORMAT,
        title=str(obj.get("title") or "智能体场记包").strip()[:80],
        active_index=act,
        segments=out_segs,
    )


def unpack_agent_bundle(raw_bytes, filename_hint="bundle.zip"):
    if not raw_bytes:
        raise ValueError("上传的场记包为空")
    if len(raw_bytes) > 256 * 1024 * 1024:
        raise ValueError("场记包超过 256MB 上限")
    # Pure JSON manifest without zip
    trimmed = raw_bytes.lstrip()
    if trimmed.startswith(b"{") and not zipfile.is_zipfile(io.BytesIO(raw_bytes)):
        obj = json.loads(raw_bytes.decode("utf-8-sig"))
        obj["format"] = PACK_FORMAT
        norm = normalize_pack_dict(obj)
        if not norm:
            raise ValueError("JSON 场记单缺少有效 segments 段落列表")
        return norm

    if not zipfile.is_zipfile(io.BytesIO(raw_bytes)):
        raise ValueError("请拖入 .bunnypack.zip / .zip 场记包或标准 JSON 场记单")

    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
        infos = [i for i in zf.infolist() if not i.is_dir()]
        if len(infos) > 320:
            raise ValueError("包内文件数超过 320 上限")
        entries = {}
        for info in infos:
            rel = info.filename.replace("\\", "/").lstrip("/")
            if not rel or rel.startswith("__MACOSX/") or Path(rel).name.startswith("._") or ".." in rel.split("/"):
                continue
            if info.file_size > 128 * 1024 * 1024:
                raise ValueError(f"单文件超过 128MB: {rel}")
            entries[rel] = zf.read(info)

    if not entries:
        raise ValueError("压缩包内没有有效文件")

    # Strip common single top-level wrapper directory if present
    first_parts = {p.split("/", 1)[0] for p in entries if "/" in p}
    if len(first_parts) == 1 and all("/" in p for p in entries):
        prefix = next(iter(first_parts)) + "/"
        entries = {p[len(prefix):]: b for p, b in entries.items() if p[len(prefix):]}

    lower_map = {k.lower(): k for k in entries}
    manifest_key = next((lower_map[m] for m in ("manifest.json", "bunnypack.json", "pack.json") if m in lower_map), None)
    saved_cache = {}

    def find_entry_key(ref_path):
        norm_ref = str(ref_path).replace("\\", "/").lstrip("./")
        if norm_ref in entries:
            return norm_ref
        actual_key = lower_map.get(norm_ref.lower())
        if actual_key is not None:
            return actual_key
        bname = Path(norm_ref).name.lower()
        cands = [k for k in entries if Path(k).name.lower() == bname]
        if len(cands) == 1:
            return cands[0]
        return None

    def save_entry(ref_path):
        actual_key = find_entry_key(ref_path)
        if actual_key is None:
            raise ValueError(f"场记包内缺少素材文件: {ref_path}")
        if actual_key not in saved_cache:
            saved_cache[actual_key] = _store_pack_asset(entries[actual_key], Path(actual_key).name)
        return saved_cache[actual_key]

    def parse_bundled_recipe(ref_path, label):
        ak = find_entry_key(ref_path)
        if ak is None:
            raise ValueError(f"{label}未找到配方文件: {ref_path}")
        try:
            return validate(json.loads(entries[ak].decode("utf-8-sig")))
        except Exception as exc:
            raise ValueError(f"{label}配方文件 ({ref_path}) 无效: {exc}") from None

    def extract_seg_lora_spec(spec_dict, label, fallback_spec=None):
        rec_obj = spec_dict.get("recipe")
        if isinstance(rec_obj, dict):
            try:
                return validate(rec_obj), None
            except Exception as exc:
                raise ValueError(f"{label}内嵌 LoRA 配方无效: {exc}") from None
        lfile = spec_dict.get("lora_file")
        if isinstance(lfile, str) and lfile.strip():
            return parse_bundled_recipe(lfile.strip(), label), None
        lname = spec_dict.get("lora") if spec_dict.get("lora") is not None else spec_dict.get("lora_name")
        if isinstance(lname, dict):
            try:
                return validate(lname), None
            except Exception as exc:
                raise ValueError(f"{label}内嵌 LoRA 配方无效: {exc}") from None
        if isinstance(lname, str) and lname.strip():
            s_val = lname.strip()
            if s_val.lower().endswith((".bunnylora", ".json")) and find_entry_key(s_val) is not None:
                return parse_bundled_recipe(s_val, label), None
            return None, s_val
        if fallback_spec is not None:
            return fallback_spec
        return None, None

    if manifest_key is not None:
        raw_manifest = json.loads(entries[manifest_key].decode("utf-8-sig"))
        segs_in = raw_manifest.get("segments") or raw_manifest.get("shots") or raw_manifest.get("parts") or []
        if not isinstance(segs_in, list) or not segs_in:
            raise ValueError("manifest.json 中 segments 为空")
        pack_default_lora = extract_seg_lora_spec(raw_manifest, "manifest 顶层")
        built_segs = []
        for idx, s in enumerate(segs_in, 1):
            if not isinstance(s, dict):
                continue
            prompt_txt = str(s.get("prompt") or s.get("script") or s.get("text") or "").strip()
            pfile = s.get("prompt_file")
            if not prompt_txt and pfile:
                ak = find_entry_key(pfile)
                if not ak:
                    raise ValueError(f"第 {idx} 段未找到 prompt_file: {pfile}")
                prompt_txt = entries[ak].decode("utf-8-sig").strip()
            pics_in = s.get("pictures") or s.get("images") or []
            auds_in = s.get("audios") or s.get("voices") or []
            pics_saved = [save_entry(x) for x in pics_in[:9]]
            auds_saved = [save_entry(x) for x in auds_in[:3]]
            seg_rec, seg_lora_name = extract_seg_lora_spec(s, f"第 {idx} 段", pack_default_lora)
            seg_entry = dict(
                id=s.get("id") or f"seg_{idx}",
                title=s.get("title") or f"第 {idx} 段",
                duration=s.get("duration", s.get("seconds", s.get("sec", 5.0))),
                mode=s.get("mode", "cut" if idx == 1 else "continue"),
                prompt=prompt_txt,
                pictures=pics_saved,
                audios=auds_saved,
            )
            if seg_rec is not None:
                seg_entry["recipe"] = seg_rec
            elif seg_lora_name:
                seg_entry["lora"] = seg_lora_name
            built_segs.append(seg_entry)
        title = raw_manifest.get("title") or Path(filename_hint).stem.replace(".bunnypack", "")
        norm = normalize_pack_dict(dict(format=PACK_FORMAT, title=title, active_index=0, segments=built_segs))
        if not norm:
            raise ValueError("场记包解析后无有效段落")
        return norm

    # Fallback Mode B: Auto-discover folder-based segments (e.g. 01/prompt.md + 01/P1.png + optional 01/custom.bunnylora)
    groups = {}
    for rel in sorted(entries, key=_natural_key):
        folder = rel.split("/", 1)[0] if "/" in rel else "01"
        groups.setdefault(folder, []).append(rel)

    built_segs = []
    for folder in sorted(groups, key=_natural_key):
        flist = groups[folder]
        txts = [f for f in flist if Path(f).suffix.lower() in (".txt", ".md")]
        imgs = [f for f in flist if Path(f).suffix.lower() in PACK_IMG_EXTS]
        auds = [f for f in flist if Path(f).suffix.lower() in PACK_AUD_EXTS]
        loras = [f for f in flist if Path(f).suffix.lower() == ".bunnylora"]
        if not txts and not imgs:
            continue
        raw_text = entries[txts[0]].decode("utf-8-sig").strip() if txts else ""
        sec, mode, clean_body, lora_tag = extract_shot_meta_ex(folder, raw_text, 5.0, 120.0)
        idx = len(built_segs) + 1
        if idx == 1:
            mode = "cut"
        seg_entry = dict(
            id=f"seg_{idx}",
            title=folder if folder != "01" else f"第 {idx} 段",
            duration=sec,
            mode=mode,
            prompt=clean_body,
            pictures=[save_entry(x) for x in imgs[:9]],
            audios=[save_entry(x) for x in auds[:3]],
        )
        if loras:
            seg_entry["recipe"] = parse_bundled_recipe(loras[0], f"目录 {folder} ")
        elif lora_tag:
            seg_entry["lora"] = lora_tag
        built_segs.append(seg_entry)
    if not built_segs:
        raise ValueError("未在压缩包内找到 manifest.json 或分段图文目录")
    title = Path(filename_hint).stem.replace(".bunnypack", "") or "智能体场记包"
    return normalize_pack_dict(dict(format=PACK_FORMAT, title=title, active_index=0, segments=built_segs))


@PromptServer.instance.routes.post("/bunny-combat/v1/import_pack")
async def import_pack_route(request):
    try:
        fname = "bundle.bunnypack.zip"
        if request.content_type and "multipart" in request.content_type.lower():
            reader = await request.multipart()
            raw = None
            while True:
                part = await reader.next()
                if part is None:
                    break
                if part.name in ("pack", "file", "bundle"):
                    fname = part.filename or fname
                    raw = await part.read(decode=False)
                    break
            if raw is None:
                raise ValueError("未收到场记包文件字段")
        else:
            fname = request.headers.get("X-Pack-Filename", fname)
            raw = await request.read()
        pack = await asyncio.to_thread(unpack_agent_bundle, raw, fname)
        return web.json_response(dict(ok=True, pack=pack))
    except Exception as exc:
        return web.json_response(dict(error=str(exc)), status=400)


def _resolve_input_asset_path(rel_path):
    in_root = Path(folder_paths.get_input_directory()).resolve()
    clean = str(rel_path or "").replace("\\", "/").lstrip("/")
    if not clean or ".." in clean.split("/"):
        raise ValueError(f"非法的素材相对路径: {rel_path}")
    full = (in_root / clean).resolve()
    if in_root not in full.parents or not full.is_file():
        raise ValueError(f"找不到分段素材文件: {clean}")
    return full, clean


def _load_seg_image(rel_path):
    _, clean = _resolve_input_asset_path(rel_path)
    out = nodes.LoadImage().load_image(clean)
    return (out.result if hasattr(out, "result") else out)[0]


def _load_seg_audio(rel_path):
    full, clean = _resolve_input_asset_path(rel_path)
    cls = getattr(nodes_audio, "LoadAudio", None) or nodes.NODE_CLASS_MAPPINGS.get("LoadAudio")
    if cls is not None:
        if hasattr(cls, "execute"):
            out = cls.execute(audio=clean)
            return (out.result if hasattr(out, "result") else out)[0]
        inst = cls()
        fn = getattr(inst, getattr(cls, "FUNCTION", "load"), None)
        if fn is not None:
            out = fn(clean)
            return (out.result if hasattr(out, "result") else out)[0]
    import torchaudio
    waveform, sample_rate = torchaudio.load(str(full))
    return dict(waveform=waveform.unsqueeze(0), sample_rate=int(sample_rate))


def timeline_from_segments(segments, default_sec, start, end, context, grid):
    sections = []
    duration = 0.0
    for idx, seg in enumerate(segments, 1):
        sec_base = float(seg.get("duration") or default_sec or 5.0)
        mode_base = "cut" if idx == 1 or seg.get("mode") == "cut" else "continue"
        sec, mode_override, body = extract_shot_meta("", seg.get("prompt", ""), sec_base, 120.0)
        # Respect segment card explicit cut/continue unless inline @cut@ explicitly overrides
        raw_p = str(seg.get("prompt") or "").lstrip()
        has_inline_mode = bool(re.match(r"^(?:@[a-z]+@|[\[\【]\s*(?:切镜|cut|续接|continue)\s*[\]\】])", raw_p, re.I))
        mode = mode_override if has_inline_mode else mode_base
        if idx == 1:
            mode = "cut"
        if not body or body.startswith(("&", "@")) or not .25 <= sec <= 15:
            raise ValueError(f"场记包第 {idx} 段（{seg.get('title', idx)}）提示词为空或时长超出 0.25–15 秒")
        duration += sec
        sections.append((round(duration * FPS), mode, body, seg))
    if not sections:
        raise ValueError("场记包为空，请至少保留一段有效分镜")
    end = end or len(sections)
    if not 1 <= start <= end <= len(sections):
        raise ValueError(f"分段范围 {start}-{end} 超出当前场记包总段数（共 {len(sections)} 段）")
    at = sections[start - 2][0] if start > 1 else 0
    prev = 0
    for k in range(start - 1, end):
        target, mode, body, seg = sections[k]
        ctx = 0 if not prev or mode == "cut" else max(x for x in (5, 22, 39, 56) if x <= min(int(context), prev))
        n = target - at
        if grid and k + 1 < end and sections[k + 1][1] != "cut":
            aligned = 5 + 17 * round((n + ctx - 5) / 17) - ctx
            if aligned >= max(6, 22 - ctx) and sections[k + 1][0] - at - aligned >= 6 and abs(n - aligned) <= min(8, n // 5):
                n = aligned
        length = h3.align_frame_count(max(22, n + ctx))
        yield k + 1, at, n, ctx, length, body, seg
        at += n
        prev = n


def notify(uid, data):
    server = PromptServer.instance
    server.send_sync("bunny.combat.v1", dict(node=str(uid), **data), sid=server.client_id)


def stat():
    return dict(
        rss_MB=round(psutil.Process().memory_info().rss / 1e6),
        available_MB=round(psutil.virtual_memory().available / 1e6),
        cuda_MB=round(torch.cuda.memory_allocated() / 1e6),
        cuda_peak_MB=round(torch.cuda.max_memory_allocated() / 1e6),
    )


def parse_range(spec, total):
    text = str(spec or "").strip()
    if not text:
        return 1, total
    m = re.fullmatch(r"(\d+)\s*(?:[-~到至]\s*(\d*))?", text)
    if not m:
        raise ValueError("分段范围格式有误，请留空（全部）、填单段如 3，或区间如 2-5")
    start = int(m.group(1))
    end = int(m.group(2)) if m.group(2) else (total if "-" in text or "~" in text or "到" in text or "至" in text else start)
    if end == 0:
        end = total
    if not 1 <= start <= end <= total:
        raise ValueError(f"分段范围 {start}-{end} 超出当前总段数（共 {total} 段）")
    return start, end


def split_script_blocks(script):
    """Split script by `===`, `=== Title 5s ===`, or standalone `---` lines while preserving header metadata."""
    text = str(script or "").strip("\ufeff").replace("\r\n", "\n")
    if not text.strip():
        return []
    # Match header-style === ... === lines, standalone === lines, or standalone --- lines
    sep = re.compile(r"(?:^|\n)[ \t]*(?:={3,}[ \t]*([^\n=]*?)[ \t]*={3,}|={3,}|-{3,})[ \t]*(?=\n|$)")
    matches = list(sep.finditer(text))
    if not matches:
        # Fallback: inline === separators (legacy single-line format)
        if "===" in text:
            return [("", p) for p in text.split("===") if p.strip()]
        return [("", text)]
    blocks = []
    pos = 0
    header = ""
    for m in matches:
        chunk = text[pos:m.start()]
        if chunk.strip():
            blocks.append((header, chunk))
        header = (m.group(1) or "").strip()
        pos = m.end()
    tail = text[pos:]
    if tail.strip():
        blocks.append((header, tail))
    return blocks


def extract_shot_meta_ex(header, part, default_sec, bpm):
    sec = None
    mode = None
    lora_tag = None

    def pull_duration(s):
        nonlocal sec
        # &5&, &8b&
        m = re.match(r"^\s*&\s*(\d+(?:\.\d+)?)\s*([bB]?)\s*&", s)
        if m:
            sec = float(m.group(1)) * (60 / bpm if m.group(2) else 1.0)
            return s[m.end():]
        # [5s], [5秒], 【5s】, 【5秒】
        m = re.match(r"^\s*[\[\【]\s*(\d+(?:\.\d+)?)\s*(s|sec|秒|b|拍)?\s*[\]\】]", s, re.I)
        if m:
            unit = (m.group(2) or "s").lower()
            sec = float(m.group(1)) * (60 / bpm if unit in ("b", "拍") else 1.0)
            return s[m.end():]
        return s

    def pull_mode(s):
        nonlocal mode
        m = re.match(r"^\s*@(cut|continue)@", s, re.I)
        if m:
            mode = m.group(1).lower()
            return s[m.end():]
        m = re.match(r"^\s*[\[\【]\s*(切镜|cut|续接|continue)\s*[\]\】]", s, re.I)
        if m:
            v = m.group(1).lower()
            mode = "cut" if v in ("切镜", "cut") else "continue"
            return s[m.end():]
        return s

    def pull_lora(s):
        nonlocal lora_tag
        m = _LORA_TAG_RE.match(s.lstrip())
        if m:
            trimmed = s.lstrip()
            val = (m.group(1) or m.group(2) or "").strip()
            if val:
                lora_tag = val
            return trimmed[m.end():]
        return s

    if header:
        for m_lr in _LORA_TAG_RE.finditer(header):
            v_lr = (m_lr.group(1) or m_lr.group(2) or "").strip()
            if v_lr:
                lora_tag = v_lr
        clean_header = _LORA_TAG_RE.sub(" ", header)
        hm = re.search(r"&\s*(\d+(?:\.\d+)?)\s*([bB]?)\s*&|(\d+(?:\.\d+)?)\s*(s|sec|秒|b|拍)\b", clean_header, re.I)
        if hm:
            val = float(hm.group(1) or hm.group(3))
            unit = (hm.group(2) or hm.group(4) or "s").lower()
            sec = val * (60 / bpm if unit in ("b", "拍") else 1.0)
        if re.search(r"@cut@|切镜|\bcut\b", clean_header, re.I):
            mode = "cut"
        elif re.search(r"@continue@|续接|\bcontinue\b", clean_header, re.I):
            mode = "continue"

    body = part.strip()
    for _ in range(6):
        prev = body
        body = pull_duration(body).strip()
        body = pull_mode(body).strip()
        body = pull_lora(body).strip()
        if body == prev:
            break

    sec = default_sec if sec is None else sec
    mode = mode or "continue"
    return sec, mode, body, lora_tag


def extract_shot_meta(header, part, default_sec, bpm):
    sec, mode, body, _ = extract_shot_meta_ex(header, part, default_sec, bpm)
    return sec, mode, body


def timeline(script, seconds, bpm, start, end, context, grid):
    sections = []
    duration = 0.0
    for header, part in split_script_blocks(script):
        sec, mode, body = extract_shot_meta(header, part, seconds, bpm)
        if not body or body.startswith(("&", "@")) or not .25 <= sec <= 15:
            raise ValueError(f"第 {len(sections) + 1} 段请填正文，时长 0.25–15 秒。可用 &5&、[5s] 或 === 第1段 5s ===")
        duration += sec
        sections.append((round(duration * FPS), mode, body))
    if not sections:
        raise ValueError("脚本为空，请先填写至少一段分镜提示词")
    end = end or len(sections)
    if not 1 <= start <= end <= len(sections):
        raise ValueError("检查脚本和起止段号，留空表示跑完整脚本")
    at = sections[start - 2][0] if start > 1 else 0
    prev = 0
    for k in range(start - 1, end):
        target, mode, body = sections[k]
        ctx = 0 if not prev or mode == "cut" else max(x for x in (5, 22, 39, 56) if x <= min(int(context), prev))
        n = target - at
        # Retime within continuous shots only. Never move a cut or the final frame.
        if grid and k + 1 < end and sections[k + 1][1] != "cut":
            aligned = 5 + 17 * round((n + ctx - 5) / 17) - ctx
            if aligned >= max(6, 22 - ctx) and sections[k + 1][0] - at - aligned >= 6 and abs(n - aligned) <= min(8, n // 5):
                n = aligned
        length = h3.align_frame_count(max(22, n + ctx))
        yield k + 1, at, n, ctx, length, body
        at += n
        prev = n


def digest(data):
    obj = hashlib.sha256()

    def visit(x):
        if isinstance(x, torch.Tensor):
            visit([str(x.dtype), list(x.shape)])
            for part in x.split(4, dim=0):
                obj.update(memoryview(part.detach().cpu().contiguous().view(torch.uint8).numpy()).cast("B"))
        elif isinstance(x, dict):
            obj.update(b"{")
            for k in sorted(x):
                visit(k)
                visit(x[k])
            obj.update(b"}")
        elif isinstance(x, (list, tuple)):
            obj.update(b"[")
            for v in x:
                visit(v)
            obj.update(b"]")
        else:
            obj.update(json.dumps(x, ensure_ascii=False, allow_nan=False).encode() + b"\0")

    visit(data)
    return obj.hexdigest()


def version(path):
    st = Path(path).stat()
    return (str(path), st.st_size, st.st_mtime_ns)


def models_key(prompt, uid):
    kinds = {
        "UNETLoader": ("diffusion_models", "unet_name"),
        "CLIPLoader": ("text_encoders", "clip_name"),
        "VAELoader": ("vae", "vae_name"),
        "LoraLoaderModelOnly": ("loras", "lora_name"),
    }
    allowed = {"MiniMaxH3SigmaShift", "MiniMaxLowVRAMAttention", "MiniMaxChunkFeedForward", "ModelPreviewOverrideKJ"}

    def look(edge):
        node = prompt[str(edge[0])]
        k = node["class_type"]
        x = node["inputs"]
        if k not in kinds and k not in allowed:
            raise KeyError(k)
        files = []
        if k in kinds:
            cat, field = kinds[k]
            files.append(version(folder_paths.get_full_path_or_raise(cat, x[field])))
        return [
            k,
            files,
            {
                name: look(v) if isinstance(v, list) else v
                for name, v in x.items()
                if not (k == "ModelPreviewOverrideKJ" and name == "preview_frames")
            },
        ]

    try:
        return [look(prompt[str(uid)]["inputs"][i]) for i in ("model", "clip", "video_vae", "audio_vae")]
    except (KeyError, TypeError, IndexError, ValueError, OSError, AttributeError):
        logging.warning("BUNNY 无法核对外部模型链，本次禁用跨任务复用")
        return uuid.uuid4().hex


def patched(model, stacks):
    for rows in stacks:
        m = model
        for name, weight, _ in rows:
            m = nodes.LoraLoaderModelOnly().load_lora_model_only(m, name, weight)[0]
        yield m


def link_file(src, dest):
    try:
        os.link(src, dest)
    except OSError:
        shutil.copyfile(src, dest)


def atomic(path, value):
    tmp = path.with_suffix("." + uuid.uuid4().hex + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), "utf8")
    os.replace(tmp, path)


def reuse(index, parent, i, n):
    if not index.is_file():
        return None
    try:
        record = json.loads(index.read_text("utf8"))
        if not re.fullmatch(r"\d{8}_\d{6}_[a-f0-9]{10}", record["run"]):
            return None
        source = parent / record["run"]
        if source.resolve().parent != parent.resolve():
            return None
        files = [source / f"shot_{i:04d}.{ext}" for ext in ("mp4", "pcm", "safetensors")]
        if any(p.is_symlink() or p.resolve().parent != source.resolve() for p in files):
            return None
        if files[1].stat().st_size != n * 8000:
            return None
        if [[p.stat().st_size, p.stat().st_mtime_ns] for p in files] != record["stats"]:
            return None
        return files, load_file(str(files[2]), device="cpu")
    except Exception as err:
        logging.warning("BUNNY 忽略失效的段缓存 %s", err)
        return None


def refs_from(kw):
    refs = {
        out: {f"{key}_{j - 1}": kw[f"{arg}_{j}"] for j in range(1, count + 1) if kw.get(f"{arg}_{j}") is not None}
        for arg, out, key, count in [
            ("picture", "ref_images", "ref_image", 9),
            ("voice", "ref_audios", "ref_audio", 3),
            ("video", "ref_videos", "ref_video", 2),
            ("video_audio", "ref_video_audios", "ref_video_audio", 2),
        ]
    }
    for j in (1, 2):
        if kw.get(f"video_audio_{j}") is not None and kw.get(f"video_{j}") is None:
            raise ValueError(f"请连接 video_{j} 或断开对应的参考音频")
    return refs


class Deck:
    CATEGORY = "BUNNY / Combat"
    FUNCTION = "prepare"
    RETURN_TYPES = ("BUNNY_COMBAT_PLAN", "INT")
    RETURN_NAMES = ("分镜", "H3_预览帧数")

    @classmethod
    def INPUT_TYPES(cls):
        return dict(
            required=dict(
                script=("STRING", dict(multiline=True, default="", dynamicPrompts=False)),
                mp=("FLOAT", dict(default=.4, min=.1, max=3., step=.05)),
                aspect=(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "2:1"],),
                seed=("INT", dict(default=11011, min=0, max=2 ** 48, control_after_generate=False)),
                recipe=("STRING", dict(default=DEFAULT, dynamicPrompts=False)),
            ),
            optional=dict(
                seed_mode=(SEED_MODES,),
                low_vram=("BOOLEAN", dict(default=False, label_on="开 ON", label_off="关 OFF")),
                sol=("BOOLEAN", dict(default=False, label_on="自动 Auto", label_off="关 OFF")),
                context_frames=(CONTEXT_CHOICES, dict(default="5")),
                default_sec=("FLOAT", dict(default=5.0, min=1.0, max=15.0, step=0.5)),
                shot_range=("STRING", dict(default="", dynamicPrompts=False)),
                script_in=("STRING", dict(forceInput=True)),
                recipe_in=("STRING", dict(forceInput=True)),
            ),
            hidden=dict(unique_id="UNIQUE_ID", extra_pnginfo="EXTRA_PNGINFO"),
        )

    @classmethod
    def VALIDATE_INPUTS(cls, seed_mode="固定 Fixed", context_frames="5", **kwargs):
        if seed_mode not in (*SEED_MODES, "", None):
            return "请在画幅与规格台选择「固定」或「随机」种子模式。"
        if str(context_frames or "5") not in CONTEXT_CHOICES:
            return "续接帧数请选择 5 / 22 / 39 / 56。"
        return True

    @classmethod
    def IS_CHANGED(cls, seed_mode="固定 Fixed", **kwargs):
        if seed_mode == "随机 Random" or not seed_mode:
            return float("nan")
        payload = json.dumps(kwargs, sort_keys=True, ensure_ascii=False, default=str)
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()

    def prepare(
        self,
        script,
        mp,
        aspect,
        seed,
        recipe,
        seed_mode="固定 Fixed",
        low_vram=False,
        sol=False,
        context_frames="5",
        default_sec=5.0,
        shot_range="",
        script_in=None,
        recipe_in=None,
        unique_id=None,
        extra_pnginfo=None,
    ):
        if isinstance(script_in, str) and script_in.strip():
            script = script_in
        if isinstance(recipe_in, str) and recipe_in.strip("\ufeff \r\n\t"):
            recipe = recipe_in
        raw = recipe.strip("\ufeff \r\n\t") if isinstance(recipe, str) else recipe
        if not raw or not seed_mode:
            meta = extra_pnginfo if isinstance(extra_pnginfo, dict) else {}
            wf = meta.get("workflow")
            graph = wf.get("nodes") if isinstance(wf, dict) else None
            deck = next(
                (
                    x
                    for x in (graph if isinstance(graph, list) else [])
                    if isinstance(x, dict) and x.get("type") == "BunnyCombatDeck" and str(x.get("id")) == str(unique_id)
                ),
                {},
            )
            values = deck.get("widgets_values")
            named = deck.get("widgets_values_named")

            def embedded(name, index):
                v = values[index] if isinstance(values, list) and len(values) > index else None
                if isinstance(v, str) and v.strip():
                    return v.strip("\ufeff \r\n\t")
                return named.get(name) if isinstance(named, dict) else None

            if not raw:
                raw = embedded("recipe", 4)
                if raw:
                    logging.info("BUNNY 导演台 %s 的外接配方为空，使用本节点画布中保存的配方。", unique_id)
            if not seed_mode:
                seed_mode = embedded("seed_mode", 5) or "固定 Fixed"
        if seed_mode not in SEED_MODES:
            raise ValueError("请在导演台重新选择种子模式。")
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError("导演台未收到 LoRA 配方。请断开 recipe 上的空文本连线，点击「读取配方」选择 .bunnylora 文件。")
        try:
            obj = json.loads(raw)
        except (ValueError, RecursionError):
            raise ValueError("导演台的 recipe 收到的不是配方 JSON。请将分镜文本接到 script，配方请点「读取配方」选择 .bunnylora 文件。") from None
        d = validate(obj)
        ctx_str = str(context_frames or "5")
        if ctx_str not in CONTEXT_CHOICES:
            ctx_str = "5"
        sec_val = float(default_sec) if default_sec is not None else 5.0
        sec_val = max(0.5, min(15.0, sec_val))
        pack_obj = None
        if isinstance(script, str) and script.lstrip().startswith("{"):
            try:
                pack_obj = normalize_pack_dict(json.loads(script))
            except Exception:
                pack_obj = None
        if pack_obj:
            segs = pack_obj["segments"]
            s_idx, e_idx = parse_range(str(shot_range or "").strip(), len(segs))
            shots_preview = list(timeline_from_segments(segs, sec_val, s_idx, e_idx, ctx_str, True))
            preview_target_frames = max((int(row[4]) for row in shots_preview), default=max(5, round(sec_val * FPS) + 1))
        else:
            blocks_preview = split_script_blocks(script)
            if blocks_preview:
                s_idx, e_idx = parse_range(str(shot_range or "").strip(), len(blocks_preview))
                shots_preview = list(timeline(script, sec_val, 120.0, s_idx, e_idx, ctx_str, True))
                preview_target_frames = max((int(row[4]) for row in shots_preview), default=max(5, round(sec_val * FPS) + 1))
            else:
                preview_target_frames = max(5, round(sec_val * FPS) + 1)
        plan_out = dict(
            script=script,
            mp=mp,
            aspect=aspect,
            seed=int(seed),
            recipe=d,
            seed_mode=seed_mode,
            low_vram=bool(low_vram),
            sol=bool(sol),
            context_frames=ctx_str,
            default_sec=sec_val,
            shot_range=str(shot_range or "").strip(),
        )
        if pack_obj:
            plan_out["pack"] = pack_obj
        return (plan_out, int(preview_target_frames))


class Infinity:
    CATEGORY = "BUNNY / Combat"
    OUTPUT_NODE = True
    FUNCTION = "make"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("成片路径",)

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    @classmethod
    def INPUT_TYPES(cls):
        return dict(
            required=dict(
                plan=("BUNNY_COMBAT_PLAN",),
                model=("MODEL",),
                clip=("CLIP",),
                video_vae=("VAE",),
                audio_vae=("VAE",),
            ),
            optional=dict(
                song=("AUDIO",),
                **{f"picture_{j}": ("IMAGE",) for j in range(1, 10)},
                **{f"voice_{j}": ("AUDIO",) for j in range(1, 4)},
                **{f"video_{j}": ("IMAGE",) for j in range(1, 3)},
                video_audio_1=("AUDIO",),
                video_audio_2=("AUDIO",),
            ),
            hidden=dict(unique_id="UNIQUE_ID", prompt="PROMPT"),
        )

    @torch.inference_mode()
    def make(self, plan, model, clip, video_vae, audio_vae, song=None, unique_id=None, prompt=None, **kw):
        if not shutil.which("ffmpeg"):
            raise RuntimeError("请将 FFmpeg 加入 PATH")
        base_seed = choose_seed(plan)
        plan = dict(plan, seed=base_seed)
        low = bool(plan.get("low_vram", False))
        engine = capability()
        sol = bool(plan.get("sol", False) and engine["sol"])
        engine.update(requested=bool(plan.get("sol", False)), active=sol, low=low, base_seed=base_seed)
        if plan.get("sol") and not sol:
            logging.warning("BUNNY SOL unavailable, using standard attention")
        tile, overlap, crf = 256, 64, 12
        context = str(plan.get("context_frames", "5"))
        if context not in CONTEXT_CHOICES:
            context = "5"
        default_sec = float(plan.get("default_sec", 5.0))
        timing = "自动"
        reuse_shots = True
        global_recipe = plan["recipe"]
        methods = ["er_sde", "euler"]
        sg = schedule()
        global_stacks = resolve(global_recipe)
        a, b = map(int, plan["aspect"].split(":"))
        scale = math.sqrt(plan["mp"] * 1e6 / (a * b))
        w, h = [max(128, 32 * round(x * scale / 32)) for x in (a, b)]
        grid = song is None and timing.startswith("自动")
        pack_obj = normalize_pack_dict(plan.get("pack")) if isinstance(plan.get("pack"), dict) else None
        if pack_obj is None and isinstance(plan.get("script"), str) and plan["script"].lstrip().startswith("{"):
            try:
                pack_obj = normalize_pack_dict(json.loads(plan["script"]))
            except Exception:
                pack_obj = None

        global_refs = refs_from(kw)
        if pack_obj:
            segs = pack_obj["segments"]
            start, end = parse_range(plan.get("shot_range", ""), len(segs))
            shots = list(timeline_from_segments(segs, default_sec, start, end, context, grid))
            # Pre-validate all segment asset paths & <Picture N>/<Audio N> tags upfront before GPU sampling!
            for i, at, n, ctx, length, body, seg in shots:
                seg_pics = seg.get("pictures") or []
                seg_auds = seg.get("audios") or []
                for rp in seg_pics:
                    _resolve_input_asset_path(rp)
                for ra in seg_auds:
                    _resolve_input_asset_path(ra)
                dummy_refs = dict(
                    ref_images={f"ref_image_{idx}": True for idx in range(len(seg_pics))} if seg_pics else global_refs["ref_images"],
                    ref_audios={f"ref_audio_{idx}": True for idx in range(len(seg_auds))} if seg_auds else global_refs["ref_audios"],
                    ref_videos=global_refs["ref_videos"],
                    ref_video_audios=global_refs["ref_video_audios"],
                )
                bind_refs(body, dummy_refs)
        else:
            blocks = split_script_blocks(plan["script"])
            if not blocks:
                raise ValueError("脚本为空，请先在导演台填写分镜提示词")
            start, end = parse_range(plan.get("shot_range", ""), len(blocks))
            inline_seg_map = {}
            book_cache = None
            for b_idx, (b_hdr, b_part) in enumerate(blocks, 1):
                _, _, _, b_lora = extract_shot_meta_ex(b_hdr, b_part, default_sec, 120.0)
                if b_lora:
                    if book_cache is None:
                        try:
                            book_cache = (disk_library() or {}).get("items") or []
                        except Exception:
                            book_cache = []
                    matched_rec = _match_shelf_recipe_by_name(b_lora, book_cache)
                    if matched_rec is not None:
                        inline_seg_map[b_idx] = dict(recipe=matched_rec)
                    else:
                        logging.warning("BUNNY 第 %d 段未在配方库找到 LoRA「%s」，已回退跟随全局配方", b_idx, b_lora)
            shots = [(*row, inline_seg_map.get(row[0])) for row in timeline(plan["script"], default_sec, 120., start, end, context, grid)]
            for row in shots:
                bind_refs(row[5], global_refs)

        # Pre-validate all per-segment LoRA recipes upfront before GPU sampling!
        seg_recipe_map = {}
        seg_stacks_map = {}
        for i, at, n, ctx, length, body, seg in shots:
            s_rec = seg.get("recipe") if isinstance(seg, dict) else None
            if s_rec:
                try:
                    valid_rec = validate(s_rec)
                    seg_recipe_map[i] = valid_rec
                    seg_stacks_map[i] = resolve(valid_rec)
                except ValueError as exc:
                    raise ValueError(f"第 {i} 段专属 LoRA 配方「{s_rec.get('name', i)}」校验未通过：\n{exc}") from None
            else:
                seg_recipe_map[i] = global_recipe
                seg_stacks_map[i] = global_stacks

        preview_every = 1 if len(shots) <= 20 else 5
        if song and (shots[-1][1] + shots[-1][2]) * song["sample_rate"] > song["waveform"].shape[-1] * FPS + FPS:
            raise ValueError("母带短于选中段落的结束时间，请调整时长")
        if grid and any(row[3] for row in shots) and "MiniMaxH3MotionContext" not in nodes.NODE_CLASS_MAPPINGS:
            raise ValueError("请加载 ComfyUI-H3-Motion-Context")
        parent = Path(folder_paths.get_output_directory()) / "BUNNY_Combat"
        root = parent / (time.strftime("%Y%m%d_%H%M%S_") + uuid.uuid4().hex[:10])
        root.mkdir(parents=True)
        cache = parent / "index"
        cache.mkdir(exist_ok=True)
        sig = [[round(x, 8) for x in t.tolist()] for t in sg]
        common = digest(["combat.3.vram2.sol02-10", low, sol, engine["kitchen"], models_key(prompt, unique_id), methods, sig, w, h, tile, overlap, crf, context, grid])
        atomic(root / "LoRA.json", global_recipe)
        atomic(
            root / "recipe.json",
            dict(
                engine=engine,
                plan=plan,
                timing=timing,
                context=context,
                tile=tile,
                overlap=overlap,
                crf=crf,
                size=[w, h],
                song=bool(song),
                sigmas=sig,
                methods=methods,
                lora=[[[name, value] for name, value, _ in rows] for rows in global_stacks],
                segment_loras=[
                    dict(
                        shot=i,
                        name=seg_recipe_map[i]["name"],
                        custom=bool(isinstance(seg, dict) and seg.get("recipe")),
                        lora=[[[name, value] for name, value, _ in rows] for rows in seg_stacks_map[i]],
                    )
                    for i, _, _, _, _, _, seg in shots
                ],
            ),
        )
        notify(unique_id, dict(reset=True, count=len(shots), base_seed=base_seed))
        total = hits = 0
        state = None
        base_engine = None
        models = None
        active_stacks = None
        chain = ""
        refhash = {}
        try:
            for j, (i, at, n, ctx, length, body, seg) in enumerate(shots, 1):
                nodes.before_node_execution()
                if not ctx:
                    state = None
                keep = max(x for x in (5, 22, 39, 56) if x <= min(int(context), n))
                seed = plan["seed"] + i - 1
                last = j == len(shots)
                progress = last or j % preview_every == 0
                guide_audio = slice_audio(song, at - ctx, length) if song else None
                seg_recipe = seg_recipe_map[i]
                seg_stacks = seg_stacks_map[i]
                seg_custom_lora = bool(isinstance(seg, dict) and seg.get("recipe"))

                seg_pics = (seg.get("pictures") or []) if seg else []
                seg_auds = (seg.get("audios") or []) if seg else []
                if seg_pics or seg_auds:
                    # Fast file-stat fingerprint for segment-specific assets (no eager Tensor decode if cache hits!)
                    pic_ids = sorted({int(k) for k in re.findall(r"<Picture\s+(\d+)>", body, re.I)}) or list(range(1, len(seg_pics) + 1))
                    aud_ids = sorted({int(k) for k in re.findall(r"<Audio\s+(\d+)>", body, re.I)}) or list(range(1, len(seg_auds) + 1))
                    pic_sig = [version(_resolve_input_asset_path(seg_pics[k - 1])[0]) for k in pic_ids] if seg_pics else None
                    aud_sig = [version(_resolve_input_asset_path(seg_auds[k - 1])[0]) for k in aud_ids] if seg_auds else None
                    probe_refs = dict(
                        ref_images={f"ref_image_{idx}": True for idx in range(len(seg_pics))} if seg_pics else global_refs["ref_images"],
                        ref_audios={f"ref_audio_{idx}": True for idx in range(len(seg_auds))} if seg_auds else global_refs["ref_audios"],
                        ref_videos=global_refs["ref_videos"],
                        ref_video_audios=global_refs["ref_video_audios"],
                    )
                    _, u_tmp = bind_refs(body, probe_refs)
                    fallback_parts = {}
                    if not seg_pics:
                        fallback_parts["img"] = u_tmp["ref_images"]
                    if not seg_auds:
                        fallback_parts["aud"] = u_tmp["ref_audios"]
                    ref_digest = digest([pic_sig, aud_sig, fallback_parts])
                else:
                    _, used = bind_refs(body, global_refs)
                    ids = tuple(tuple(id(x) for x in used[k].values()) for k in ("ref_images", "ref_audios"))
                    if ids not in refhash:
                        refhash[ids] = digest(used)
                    ref_digest = refhash[ids]

                key = digest([common, i, body, at, n, ctx, length, seed, ref_digest, seg_stacks, guide_audio, chain if ctx else "cut"])
                index = cache / (key + ".json")
                hit = reuse(index, parent, i, n) if reuse_shots else None
                mode = "切镜" if not ctx else "AV latent" if "video" in state else "母带锁拍" if song else "原帧"
                info = dict(
                    shot=i,
                    position=j,
                    count=len(shots),
                    size=[w, h],
                    source_frame=at,
                    net=n,
                    context=ctx,
                    generated=length,
                    engine=engine.copy(),
                    profile=seg_recipe["name"],
                    custom_lora=seg_custom_lora,
                    seed=seed,
                    join=mode,
                    reused=bool(hit),
                )
                logging.info("BUNNY Combat %s", info)
                notify(unique_id, dict(status=info))
                begin = time.monotonic()
                total += n
                if hit:
                    files, state = hit
                    for src in files:
                        link_file(src, root / src.name)
                    with (root / "track.pcm").open("ab") as outpcm, (root / files[1].name).open("rb") as srcpcm:
                        shutil.copyfileobj(srcpcm, outpcm)
                    part, acc = publish(root, i, n, root / files[0].name, progress)
                    hits += 1
                    del hit
                else:
                    if models is None or seg_stacks != active_stacks:
                        models = None
                        if base_engine is None:
                            base_engine = engine_model(model, low, sol)
                        models = tuple(patched(base_engine, seg_stacks))
                        active_stacks = seg_stacks
                    before = stats_sol() if sol else {}
                    carry = guide = None
                    if ctx:
                        if "video" in state:
                            carry = dict(**state, n=ctx)
                        else:
                            guide = state["frames"].float()
                            if not song:
                                guide_audio = dict(waveform=state["wave"], sample_rate=int(state["rate"].item()))
                    # On-demand load only the assets needed by THIS segment, then free immediately after render!
                    active_refs = dict(
                        ref_images=global_refs["ref_images"],
                        ref_audios=global_refs["ref_audios"],
                        ref_videos=global_refs["ref_videos"],
                        ref_video_audios=global_refs["ref_video_audios"],
                    )
                    if seg_pics:
                        pic_ids = sorted({int(k) for k in re.findall(r"<Picture\s+(\d+)>", body, re.I)}) or list(range(1, len(seg_pics) + 1))
                        active_refs["ref_images"] = {f"ref_image_{k - 1}": _load_seg_image(seg_pics[k - 1]) for k in pic_ids}
                    if seg_auds:
                        aud_ids = sorted({int(k) for k in re.findall(r"<Audio\s+(\d+)>", body, re.I)}) or list(range(1, len(seg_auds) + 1))
                        active_refs["ref_audios"] = {f"ref_audio_{k - 1}": _load_seg_audio(seg_auds[k - 1]) for k in aud_ids}
                    frames, latent = render(*models, clip, video_vae, audio_vae, active_refs, body, w, h, length, guide, guide_audio, seed, sg, methods, tile, overlap, carry)
                    del active_refs
                    if sol and before:
                        after = stats_sol()
                        info["engine"]["calls"] = sum(after.get(k, 0) - before.get(k, 0) for k in ("producer", "sparse"))
                        info["engine"]["errors"] = after.get("errors", 0) - before.get("errors", 0)
                    del carry, guide, state
                    if len(frames) < ctx + n or frames.shape[1:3] != (h, w):
                        raise ValueError(f"H3 解码帧数或尺寸不符 {frames.shape}")
                    audio = slice_audio(song, at, n) if song else slice_audio(nodes_audio.vae_decode_audio(audio_vae, latent), ctx, n)
                    if grid and length == ctx + n:
                        v, z = latent["samples"].unbind()
                        state = dict(video=v.cpu().contiguous(), audio=z.cpu().contiguous())
                        del v, z
                    else:
                        state = dict(frames=frames[ctx + n - keep:ctx + n].half().contiguous())
                        if not song:
                            voice = slice_audio(audio, n - keep, keep - 2)
                            state.update(wave=voice["waveform"].clone().contiguous(), rate=torch.tensor(voice["sample_rate"]))
                            del voice
                    del latent
                    part, acc = mux(root, i, frames[ctx:ctx + n], pcm(audio, n), total, progress, crf)
                    del frames, audio
                    check = root / f"shot_{i:04d}.safetensors"
                    save_file(state, str(check))
                    files = [part, part.with_suffix(".pcm"), check]
                    atomic(index, dict(run=root.name, stats=[[p.stat().st_size, p.stat().st_mtime_ns] for p in files]))
                    release_memory(aggressive=low)
                chain = digest([key, files[2].stat().st_size, files[2].stat().st_mtime_ns])
                del guide_audio
                info.update(stat(), elapsed=round(time.monotonic() - begin, 2), total=total, hits=hits)
                logging.info("BUNNY 完成 %s", info)
                with (root / "run.jsonl").open("a", encoding="utf8") as f:
                    print(json.dumps(info, ensure_ascii=False), file=f)
                event = dict(status=info, current=metadata(part))
                if acc:
                    event["cumulative"] = metadata(acc)
                if last:
                    final = root / "BUNNY_FULL.mp4"
                    link_file(acc, final)
                    event["final"] = metadata(final)
                    for item in ("track.pcm", "list.ffconcat"):
                        try:
                            (root / item).unlink(missing_ok=True)
                        except OSError:
                            pass
                notify(unique_id, event)
        finally:
            models = None
            base_engine = None
            active_stacks = None
            state = None
            if low:
                release_memory(aggressive=True)
                schedule_post_run_free()
            else:
                gc.collect()
        return dict(ui=dict(bunny=[event], gifs=[dict(metadata(final), format="video/mp4", frame_rate=FPS)]), result=(str(final),))


class PackDeck:
    CATEGORY = "BUNNY / Combat"
    FUNCTION = "emit"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("场记包",)

    @classmethod
    def INPUT_TYPES(cls):
        return dict(
            required=dict(
                pack_data=("STRING", dict(multiline=True, default="", dynamicPrompts=False)),
            )
        )

    @classmethod
    def IS_CHANGED(cls, pack_data=""):
        return hashlib.sha256(str(pack_data or "").encode("utf-8")).hexdigest()

    def emit(self, pack_data=""):
        raw = str(pack_data or "").strip()
        if not raw:
            return ("",)
        try:
            norm = normalize_pack_dict(json.loads(raw))
        except Exception as exc:
            raise ValueError(f"场记包 JSON 格式异常: {exc}") from None
        if not norm:
            return ("",)
        return (json.dumps(norm, ensure_ascii=False, separators=(",", ":")),)


class ScriptDeck:
    CATEGORY = "BUNNY / Combat"
    FUNCTION = "emit"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("分镜脚本",)

    @classmethod
    def INPUT_TYPES(cls):
        return dict(
            required=dict(
                script=("STRING", dict(multiline=True, default="", dynamicPrompts=False)),
            ),
            optional=dict(
                pack_in=("STRING", dict(forceInput=True)),
            ),
        )

    @classmethod
    def IS_CHANGED(cls, script="", pack_in=""):
        return hashlib.sha256(f"{pack_in}\0{script}".encode("utf-8")).hexdigest()

    def emit(self, script="", pack_in=None):
        if isinstance(pack_in, str) and pack_in.strip():
            try:
                norm = normalize_pack_dict(json.loads(pack_in))
                if norm:
                    return (json.dumps(norm, ensure_ascii=False, separators=(",", ":")),)
            except Exception:
                pass
        return (str(script or ""),)


class LoraDeck:
    CATEGORY = "BUNNY / Combat"
    FUNCTION = "emit"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("LoRA配方",)

    @classmethod
    def INPUT_TYPES(cls):
        return dict(
            required=dict(
                recipe=("STRING", dict(default=DEFAULT, dynamicPrompts=False)),
            )
        )

    @classmethod
    def IS_CHANGED(cls, recipe=None):
        return hashlib.sha256(str(recipe or "").encode("utf-8")).hexdigest()

    def emit(self, recipe):
        raw = str(recipe or "").strip("\ufeff \r\n\t")
        if not raw:
            raise ValueError("LoRA 配方台为空，请先选择或读取 .bunnylora 配方。")
        try:
            obj = json.loads(raw)
        except (ValueError, RecursionError):
            raise ValueError("LoRA 配方台内容不是有效 JSON，请重新选择配方。") from None
        d = validate(obj)
        return (json.dumps(d, ensure_ascii=False, separators=(",", ":")),)


class PlayerDeck:
    CATEGORY = "BUNNY / Combat"
    OUTPUT_NODE = True
    FUNCTION = "show"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("成片路径",)

    @classmethod
    def IS_CHANGED(cls, video_path="", **kwargs):
        return hashlib.sha256(str(video_path or "").encode("utf-8")).hexdigest()

    @classmethod
    def INPUT_TYPES(cls):
        return dict(
            required=dict(
                video_path=("STRING", dict(forceInput=True)),
            ),
            hidden=dict(unique_id="UNIQUE_ID"),
        )

    def show(self, video_path, unique_id=None):
        raw = str(video_path or "").strip()
        if not raw:
            return dict(ui=dict(bunny=[]), result=("",))
        out_root = Path(folder_paths.get_output_directory()).resolve()
        p = Path(raw).resolve()
        if not p.is_file() or out_root not in p.parents:
            return dict(ui=dict(bunny=[]), result=(raw,))
        run_dir = p.parent
        event = dict(final=metadata(p))
        shots = sorted(run_dir.glob("shot_*.mp4"))
        if shots:
            event["current"] = metadata(shots[-1])
        acc = sorted(run_dir.glob("through_*.mp4"))
        if acc:
            event["cumulative"] = metadata(acc[-1])
        log_file = run_dir / "run.jsonl"
        if log_file.is_file():
            lines = [ln.strip() for ln in log_file.read_text("utf-8", "replace").splitlines() if ln.strip()]
            if lines:
                try:
                    event["status"] = json.loads(lines[-1])
                except Exception:
                    pass
        notify(unique_id, event)
        return dict(ui=dict(bunny=[event]), result=(str(p),))


NODE_CLASS_MAPPINGS = {
    "BunnyCombatH3": Infinity,
    "BunnyCombatDeck": Deck,
    "BunnyCombatPack": PackDeck,
    "BunnyCombatScript": ScriptDeck,
    "BunnyCombatLoRA": LoraDeck,
    "BunnyCombatPlayer": PlayerDeck,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "BunnyCombatH3": "BUNNY · H3 渲染核心",
    "BunnyCombatDeck": "BUNNY · 画幅与规格台",
    "BunnyCombatPack": "BUNNY · 智能体场记包",
    "BunnyCombatScript": "BUNNY · 素材与脚本",
    "BunnyCombatLoRA": "BUNNY · LORA配方台",
    "BunnyCombatPlayer": "BUNNY · 最终成片",
}
