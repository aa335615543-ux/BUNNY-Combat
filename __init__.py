"""BUNNY Combat V3.5.4 | local H3 sequence runner, 24 fps; SafeReroll + Native SOL."""
from pathlib import Path
import ctypes, io, math, re, os, gc, shutil, subprocess, time, uuid, json, logging, zipfile
import hashlib, secrets, asyncio, inspect
from importlib.metadata import version as pkg_version
from aiohttp import web
import torch
import psutil
import folder_paths, nodes, comfy.samplers, comfy.model_management as mm
from comfy_extras import nodes_minimax_h3 as h3, nodes_custom_sampler as cs, nodes_audio
from server import PromptServer
from safetensors.torch import save_file, load_file
from . import quality
from .recipe import DEFAULT, validate, resolve, disk_library

WEB_DIRECTORY = "./web"
FPS = 24
CONTEXT_CHOICES = ["5", "22", "39", "56"]
SEED_MODES = ["固定 Fixed", "随机 Random"]


SAMPLING_PROFILES = ["basic", "advanced"]
SIGMA_PROFILES = {
    # Keep the original 7+4 schedule byte-for-byte equivalent.
    "basic": (
        (1, .993, .976, .945, .895, .819, .713, .57),
        (.57, .44, .285, .125, 0),
    ),
    # Supplied Acheng workflow: 12 steps er_sde, then 3 steps Euler, no new noise.
    "advanced": (
        (1.0, .996, .990, .981, .968, .951, .929, .912, .857, .761, .666, .569, .453),
        (.453, .32, .16, 0),
    ),
}


def schedule(profile="basic"):
    if profile not in SIGMA_PROFILES:
        raise ValueError("Unknown sampling profile / 未知采样档位: " + str(profile))
    first, second = SIGMA_PROFILES[profile]
    return tuple(torch.tensor(values, dtype=torch.float32) for values in (first, second))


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
    sr_in = int(a["sample_rate"])
    if sr_in != 48000 and w.shape[-1] > 0:
        try:
            import torchaudio
            w = torchaudio.functional.resample(w, sr_in, 48000)
        except Exception:
            target_len = max(1, round(w.shape[-1] * 48000.0 / float(sr_in)))
            w = torch.nn.functional.interpolate(
                w.unsqueeze(0), size=target_len, mode="linear", align_corners=False
            ).squeeze(0)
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
        "-xerror", "-copyts", "-f", "concat", "-safe", "1", "-i", root / "list.ffconcat",
        "-f", "s16le", "-ar", 48000, "-ac", 2, "-i", root / "track.pcm",
        "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac",
        "-b:a", "256k", "-movflags", "+faststart", tmp,
    )
    publish_mp4(tmp, destination)


def _pipe_frames(cmd, batches, transform=None):
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as proc:
        try:
            for batch in batches:
                nodes.before_node_execution()
                array = (batch.cpu().clamp(0, 1) * 255).round().byte().contiguous().numpy()
                if transform is None:
                    proc.stdin.write(array.tobytes())
                else:
                    for frame in array:
                        proc.stdin.write(transform(frame).tobytes())
        finally:
            proc.stdin.close()
        if proc.wait():
            raise RuntimeError("FFmpeg 视频编码失败，请检查编码器和输出盘剩余空间。")


def _assemble_master(root, final):
    """Copy original RGB and PCM streams only after successful movie assembly."""
    shots = sorted(root.glob("shot_[0-9][0-9][0-9][0-9].mp4"))
    sources = [p.with_suffix(".master.mkv") for p in shots]
    if not sources or any(p.is_symlink() or not p.is_file() or not p.stat().st_size for p in sources):
        raise RuntimeError("无损母版有缺段，请重新生成相关片段。")
    dest = final.with_suffix(".master.mkv")
    if len(sources) == 1:
        link_file(sources[0], dest)
        return dest
    listing = root / "master.ffconcat"
    tmp = root / "joining.master.tmp.mkv"
    # Use the PCM sample counts to avoid cumulative millisecond rounding.
    with listing.open("w", encoding="ascii") as buf:
        for shot, src in zip(shots, sources):
            count = shot.with_suffix(".pcm").stat().st_size // 8000
            buf.write(f"file '{src.name}'\nduration {count / FPS:.9f}\n")
    try:
        run("-xerror","-f","concat","-safe","1","-i",listing,"-map","0:v:0","-map","0:a:0","-c","copy",tmp)
        publish_mp4(tmp, dest)
    finally:
        listing.unlink(missing_ok=True)
        tmp.unlink(missing_ok=True)
    return dest


def mux(root, i, images, sound, total, progress=True, crf=12):
    n, h, w, _ = images.shape
    if n <= 0 or len(sound) != n * 8000:
        raise ValueError("分段音画帧数不一致，停止封装。")
    part = root / f"shot_{i:04d}.mp4"
    tmp = root / "encoding.tmp.mp4"
    pcm_path = part.with_suffix(".pcm")
    pcm_path.write_bytes(sound)
    with (root / "track.pcm").open("ab") as f:
        f.write(sound)
    inputs = ["-f","rawvideo","-pix_fmt","rgb24","-s",f"{w}x{h}","-r",FPS,"-i","pipe:0",
              "-f","s16le","-ar",48000,"-ac",2,"-i",pcm_path,"-map","0:v:0","-map","1:a:0"]
    enc = ["-c:a","aac","-b:a","256k","-movflags","+faststart"]
    master_tmp = root / "encoding.master.tmp.mkv"
    try:
        if crf == 0:
            cmd = ff(*inputs,"-c:v","ffv1","-level","3","-pix_fmt","bgr0","-c:a","pcm_s16le",master_tmp)
            _pipe_frames(cmd, images.split(4))
            publish_mp4(master_tmp, part.with_suffix(".master.mkv"))
        cmd = ff(*inputs,*quality.encoder_args(crf),*enc,tmp)
        _pipe_frames(cmd, images.split(4), quality.repair_grid if crf in (0,4) else None)
        publish_mp4(tmp, part)
    finally:
        tmp.unlink(missing_ok=True)
        master_tmp.unlink(missing_ok=True)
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


def _vram_usage_gb():
    try:
        if torch.cuda.is_available():
            free_b, total_b = torch.cuda.mem_get_info()
            return round((total_b - free_b) / (1024 ** 3), 2), round(free_b / (1024 ** 3), 2)
    except Exception:
        pass
    return None, None


def _total_vram_gb():
    try:
        if torch.cuda.is_available():
            _, total_b = torch.cuda.mem_get_info()
            return total_b / (1024 ** 3)
    except Exception:
        try:
            if torch.cuda.is_available():
                return torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
        except Exception:
            pass
    return 0.0


def _clamp_ref_image(img, max_side=1536):
    """Downscale oversized 4K/8K reference images proportionally so Qwen3VL + VideoVAE never spike OOM."""
    if not isinstance(img, torch.Tensor) or img.ndim != 4:
        return img
    # MiniMaxH3ReferenceToVideo consumes only the first image per slot.
    # Avoid allocating a resized batch for e.g. animated input assets.
    if img.shape[0] > 1:
        img = img[:1]
    _, h, w, _ = img.shape
    longest = max(h, w)
    if longest <= max_side:
        return img
    scale = max_side / float(longest)
    nh = max(64, int(round(h * scale / 2)) * 2)
    nw = max(64, int(round(w * scale / 2)) * 2)
    chw = img.movedim(-1, 1).float()
    try:
        resized = torch.nn.functional.interpolate(chw, size=(nh, nw), mode="bicubic", align_corners=False, antialias=True)
    except TypeError:
        resized = torch.nn.functional.interpolate(chw, size=(nh, nw), mode="bicubic", align_corners=False)
    return resized.clamp(0.0, 1.0).movedim(1, -1).to(dtype=img.dtype).contiguous()


def _cpu_owned_tensor(tensor, dtype=None):
    """Own a compact CPU copy; a one-frame slice must not pin the entire decoded clip."""
    if not isinstance(tensor, torch.Tensor):
        raise TypeError("BUNNY continuation state must contain tensors")
    return tensor.detach().to(device="cpu", dtype=dtype or tensor.dtype, copy=True).contiguous()


def _offload_latent(latent):
    """Native H3 uses Comfy NestedTensor with .cpu(); preserve all latent metadata."""
    if not isinstance(latent, dict):
        return latent
    return {key: value.cpu() if isinstance(value, torch.Tensor) or getattr(value, "is_nested", False) else value
            for key, value in latent.items()}


def _allocator_stats():
    try:
        if torch.cuda.is_available():
            return dict(allocated_mb=round(torch.cuda.memory_allocated() / 2**20, 1),
                        reserved_mb=round(torch.cuda.memory_reserved() / 2**20, 1))
    except Exception:
        pass
    return {}


def purge_vram_and_ram(tag="", unload_models=True, trim_ram=True):
    """ComfyUI 0.44~0.50+ (aimdo/cudaMallocAsync) safe memory cleaner.
    NEVER calls internal execution hooks (cleanup_prefetch_queues / vbars_reset_watermark_limits / reset_cast_buffers)
    mid-node, preventing `RuntimeError: aimdo memory compile error`.
    """
    used_before, _ = _vram_usage_gb()
    alloc_before = _allocator_stats()
    rss_before = round(psutil.Process().memory_info().rss / 1e6)
    if unload_models:
        try:
            if torch.cuda.is_available():
                torch.cuda.synchronize()
        except Exception as exc:
            logging.warning("[BUNNY 显存清理] %s CUDA 同步未完成: %s", tag, exc)
        try:
            mm.unload_all_models()
        except Exception as exc:
            logging.warning("[BUNNY 显存清理] %s 卸载未完成: %s", tag, exc)
    try:
        if hasattr(mm, "cleanup_models_gc"):
            mm.cleanup_models_gc()
        elif hasattr(mm, "cleanup_models"):
            mm.cleanup_models()
    except Exception:
        pass
    gc.collect()
    try:
        mm.soft_empty_cache(True)
    except TypeError:
        try:
            mm.soft_empty_cache()
        except Exception:
            pass
    except Exception:
        pass
    try:
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
            torch.cuda.ipc_collect()
    except Exception:
        pass
    if trim_ram:
        if os.name == "nt":
            try:
                hproc = ctypes.windll.kernel32.GetCurrentProcess()
                ctypes.windll.kernel32.SetProcessWorkingSetSize(hproc, ctypes.c_size_t(-1), ctypes.c_size_t(-1))
            except Exception:
                pass
        else:
            try:
                ctypes.CDLL("libc.so.6").malloc_trim(0)
            except Exception:
                pass
    used_after, free_after = _vram_usage_gb()
    rss_after = round(psutil.Process().memory_info().rss / 1e6)
    rep = dict(
        tag=tag,
        vram_before_gb=used_before,
        vram_after_gb=used_after,
        vram_free_gb=free_after,
        ram_before_mb=rss_before,
        ram_after_mb=rss_after,
        allocator_before=alloc_before,
        allocator_after=_allocator_stats(),
    )
    if tag:
        logging.info(
            "[BUNNY 显存/内存清理] %s | VRAM已用: %s -> %s GB (空闲 %s GB) | RAM: %d -> %d MB",
            tag, used_before, used_after, free_after, rss_before, rss_after,
        )
    return rep


def release_memory(aggressive=False, tag=""):
    return purge_vram_and_ram(tag=tag, unload_models=bool(aggressive), trim_ram=bool(aggressive))


def schedule_post_run_free():
    try:
        q = getattr(PromptServer.instance, "prompt_queue", None)
        if q is not None and hasattr(q, "set_flag"):
            q.set_flag("free_memory", True)
    except Exception:
        pass


def capability():
    # ComfyUI-native Model Sparse Attention (node ID: BlockSparseAttention).
    # A globally installed CUDA backend alone does not prove this GPU has a SOL kernel.
    cls = nodes.NODE_CLASS_MAPPINGS.get("BlockSparseAttention")
    try:
        import comfy_kitchen as ck
        v = pkg_version("comfy-kitchen")
        device = mm.get_torch_device()
        ok = bool(
            device.type == "cuda"
            and callable(getattr(ck, "sol_attn", None))
            and callable(getattr(ck, "sol_attn_chunked", None))
            and callable(getattr(ck, "sol_attn_is_available", None))
            and ck.sol_attn_is_available(device)
        )
    except Exception as err:
        logging.warning("BUNNY native SOL capability probe %s", err)
        v = locals().get("v", "—")
        ok = False
    return dict(kitchen=v, cuda=ok, sol=bool(cls and ok),
                sol_backend="native" if cls and ok else "unavailable")


@PromptServer.instance.routes.get("/bunny-combat/v1/engine")
async def engine_info(request):
    return web.json_response(capability())


@PromptServer.instance.routes.post("/bunny-combat/v1/purge")
async def purge_memory_route(request):
    try:
        q = getattr(PromptServer.instance, "prompt_queue", None)
        if q is not None and hasattr(q, "get_current_queue"):
            running, _ = q.get_current_queue()
            if running:
                return web.json_response(
                    dict(error="当前正在渲染中（每跑完一步会自动深度清显存/内存），请勿在采样中途强卸"),
                    status=423,
                )
        rep = await asyncio.to_thread(purge_vram_and_ram, "前端手动一键全清", True, True)
        return web.json_response(dict(ok=True, report=rep))
    except Exception as exc:
        return web.json_response(dict(error=str(exc)), status=400)


def _native_sol_lowmem_bridge(forward):
    # KJ's low-VRAM block forwards hand a single-item list to attention so the
    # activation can be released early. Native SOL 0.44/0.47 expects a Tensor.
    # Adapt only the injected sparse callback; the normal dense path is untouched.
    def compat_forward(*args, **kwargs):
        attention = kwargs.get("attention")
        if attention is not None:
            def tensor_attention(h, *a, **kw):
                if isinstance(h, list) and len(h) == 1:
                    h = h.pop()
                return attention(h, *a, **kw)
            kwargs["attention"] = tensor_attention
        return forward(*args, **kwargs)
    return compat_forward


def _sol_block_key(key):
    return bool(re.fullmatch(r"diffusion_model\.blocks\.\d+\.(?:attn\.)?forward", key))


def _sol_forward_accepts_attention(forward):
    try:
        params = inspect.signature(forward).parameters
        arg = params.get("attention")
        return (arg is not None and arg.kind != inspect.Parameter.POSITIONAL_ONLY) or any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
    except (TypeError, ValueError):
        return False


def engine_model(model, low, sol, engine=None):
    # Resolve once before deriving cache keys. A fallback must never be cached as active SOL.
    report = engine if engine is not None else {}
    wanted_sol = bool(sol)
    source_patches = dict(getattr(model, "object_patches", {})) if wanted_sol else {}
    owned_attention = {key: fn for key, fn in source_patches.items() if _sol_block_key(key)}
    opts = getattr(model, "model_options", {}).get("transformer_options", {})
    dit_replaces = (opts.get("patches_replace") or {}).get("dit", {})
    foreign_blocks = any(isinstance(key, tuple) and key and key[0] == "double_block" for key in dit_replaces)
    foreign_attention = bool(owned_attention or foreign_blocks or opts.get("optimized_attention_override")
                             or opts.get("chunked_attention_override"))
    reason = None
    if wanted_sol and foreign_attention:
        reason = "existing_attention_patch"

    def apply(name, **kw):
        cls = nodes.NODE_CLASS_MAPPINGS.get(name)
        if not cls:
            if low:
                raise ValueError("缺少节点 / Missing node  " + name)
            return model
        out = cls.execute(model=model, **kw)
        return (out.result if hasattr(out, "result") else out)[0]

    if low:
        model = apply("MiniMaxLowVRAMAttention", head_chunks=8)
        if wanted_sol:
            # KJ may overwrite an existing block-forward patch. Restore only foreign entries
            # actually overwritten; no deletion of the old patch or of unrelated model options.
            for key, previous in owned_attention.items():
                if model.object_patches.get(key) is not previous:
                    model.add_object_patch(key, previous)
            if not reason:
                fresh = [(key, forward) for key, forward in model.object_patches.items()
                         if re.fullmatch(r"diffusion_model\.blocks\.\d+\.forward", key)
                         and forward is not source_patches.get(key)]
                # An older KJ wrapper cannot be called with the core attention callback.
                # Keep the original low-memory path intact and decline SOL instead.
                if any(not _sol_forward_accepts_attention(forward) for _, forward in fresh):
                    reason = "legacy_kj_wrapper"
                else:
                    for key, forward in fresh:
                        model.add_object_patch(key, _native_sol_lowmem_bridge(forward))

    vram_gb = _total_vram_gb()
    tight_vram = bool(low) or (0.0 < vram_gb <= 28.5)
    if "MiniMaxChunkFeedForward" in nodes.NODE_CLASS_MAPPINGS:
        model = apply("MiniMaxChunkFeedForward", chunks=8 if tight_vram else 4, seq_threshold=2048 if tight_vram else 4096)
    if wanted_sol and not reason:
        kw = dict(selection={"selection": "sol-attn", "tau": 1.3}, start_percent=.2,
                  end_percent=.9, dense_blocks="", min_tokens=12288, extra_tokens=0,
                  sink_conditioning="exact_kv_and_rows", verbose=True)
        cls = nodes.NODE_CLASS_MAPPINGS.get("BlockSparseAttention")
        try:
            if cls is None:
                raise TypeError("native node missing")
            inspect.signature(cls.execute).bind(model=model, **kw)
        except (TypeError, ValueError) as exc:
            logging.warning("BUNNY native SOL interface preflight: %s", exc)
            reason = "native_interface"
        if not reason:
            # Do not catch unexpected execution/sampling errors and mislabel them as compatibility.
            model = apply("BlockSparseAttention", **kw)
            logging.info("BUNNY native SOL: BlockSparseAttention / sol-attn (actual sparse/dense path in core logs)")
    if wanted_sol and reason:
        messages = {
            "existing_attention_patch": "已有注意力补丁，保留原有补丁",
            "legacy_kj_wrapper": "旧 KJ 低显存 block-forward 不支持原生 SOL 回调",
            "native_interface": "原生 SOL 节点接口不匹配",
        }
        logging.warning("BUNNY SOL 已回退：%s；低显存模式=%s；保留原有注意力路径", messages[reason], low)
        report.update(active=False, fallback_reason=reason)
    else:
        report["active"] = wanted_sol
    return model

def choose_seed(plan):
    return secrets.randbelow(2 ** 48) if plan.get("seed_mode") == "随机 Random" else int(plan["seed"])


def _select_pack_seg_slot_ids(body, seg_assets, tag_label):
    if not seg_assets:
        return []
    ids = sorted({int(k) for k in re.findall(r"<" + tag_label + r"\s+(\d+)>", str(body or ""), re.I)})
    return ids if ids else [n for n, asset in enumerate(seg_assets, 1) if asset]


def bind_refs(prompt, refs):
    """BUNNY numbers standalone voices and paired soundtracks independently.

    H3 consumes images, then each selected video with its own soundtrack first,
    then independent voices. Resolve all labels from the original prompt once.
    """
    refs = {k: (dict(v) if isinstance(v, dict) else v) for k, v in (refs or {}).items()}
    prompt = str(prompt or "")
    labels = ("Picture", "Video", "VideoAudio", "Audio")
    tags = {label: {int(k) for k in re.findall(r"<" + label + r"\s+(\d+)>", prompt, re.I)}
            for label in labels}
    tracks = refs.get("ref_video_audios") or {}
    if tracks:
        tags["Video"].update(tags["VideoAudio"])
    remap = {}
    for label, group, prefix in [("Picture", "ref_images", "ref_image"),
                                 ("Video", "ref_videos", "ref_video"),
                                 ("Audio", "ref_audios", "ref_audio")]:
        ids = sorted(tags[label])
        src = refs.get(group) or {}
        if ids and src:
            missing = [k for k in ids if f"{prefix}_{k - 1}" not in src]
            if missing:
                raise ValueError(f"提示词引用了 <{label} {missing[0]}>，请先导入或启用对应素材槽位 {missing}（或停用全部参考按纯文字运行）")
        if label == "Video" and src and not ids:
            # The native node enumerates input values, including sparse slots.
            ids = sorted(int(k.rsplit("_", 1)[-1]) + 1 for k in src)
        if not src:
            ids = []
        if label == "Video":
            sounds = [k for k in ids if f"ref_video_audio_{k - 1}" in tracks]
            missing = sorted(tags["VideoAudio"] - set(sounds))
            if tracks and missing:
                raise ValueError(f"提示词引用了 <VideoAudio {missing[0]}>，请连接 video_audio_{missing[0]} 及对应参考视频")
            refs["ref_video_audios"] = {
                f"ref_video_audio_{j}": tracks[f"ref_video_audio_{k - 1}"]
                for j, k in enumerate(ids) if k in sounds
            }
            remap["VideoAudio"] = {k: j + 1 for j, k in enumerate(sounds)}
        if ids:
            refs[group] = {f"{prefix}_{j}": src[f"{prefix}_{k - 1}"] for j, k in enumerate(ids)}
        offset = len(remap["VideoAudio"]) if label == "Audio" else 0
        remap[label] = {k: offset + j + 1 for j, k in enumerate(ids)}

    # Remove a disabled group's template labels before rewriting any of the
    # original audio labels. In particular, keep <VideoAudio N> independent.
    for label in labels:
        if tags[label] and not remap[label]:
            prompt = re.sub(r"[ \t]*<" + label + r"\s+\d+>[ \t]*", " ", prompt, flags=re.I)
            prompt = re.sub(r" +([,.;:!?，。；：！？])", r"\1", prompt)
            prompt = re.sub(r" {2,}", " ", prompt).strip()
            logging.info("[BUNNY 纯文字容错] 已忽略未启用的 <%s> 标签", label)
    def tag(m):
        label = next(k for k in labels if k.lower() == m[1].lower())
        ordinal = remap[label][int(m[2])]
        return f"<{'Audio' if label == 'VideoAudio' else label} {ordinal}>"
    return re.sub(r"<(Picture|Video|VideoAudio|Audio)\s+(\d+)>", tag, prompt, flags=re.I), refs


def _window_video_refs(refs, length):
    """Match native H3's 24fps floor-to-grid behavior before the large resize."""
    if not refs.get("ref_videos"):
        return refs
    tracks = refs.get("ref_video_audios") or {}
    videos, sounds = {}, {}
    for key, video in refs["ref_videos"].items():
        index = int(key.rsplit("_", 1)[-1])
        if getattr(video, "ndim", 0) != 4 or min(video.shape[1:3]) < 1 or video.shape[-1] < 3:
            raise ValueError("参考视频需要 [帧数, 高, 宽, RGB] 格式的 IMAGE 帧序列")
        count = min(int(length), int(video.shape[0]))
        if count < 5:
            raise ValueError(f"所选参考视频仅有 {count} 帧，H3 至少需要 5 帧（24 fps）")
        n = 5 + 17 * ((count - 5) // 17)
        videos[key] = video[:n, ..., :3]
        audio_key = f"ref_video_audio_{index}"
        if audio_key in tracks:
            track = tracks[audio_key]
            rate = int(track["sample_rate"])
            data = track["waveform"]
            if rate <= 0 or data.ndim != 3 or min(data.shape) < 1:
                raise ValueError("视频原声需要有效的采样率与非空的 AUDIO 波形")
            # H3 encodes the whole supplied soundtrack even when trimming video.
            # Preserve short audio, do not add synthetic silence.
            sounds[audio_key] = dict(track, waveform=data[:1, ..., :round(n * rate / FPS)])
    return dict(refs, ref_videos=videos, ref_video_audios=sounds)


def render(model_a, model_b, clip, vae, av, refs, prompt, w, h, length, guide, music, seed, sg, methods, tile, overlap, carry=None, shot_no=1, low_vram=False):
    prompt, refs = bind_refs(prompt, refs)
    refs = _window_video_refs(refs, length)
    has_any_ref = any(bool(refs.get(k)) for k in ("ref_images", "ref_videos", "ref_audios"))
    if not has_any_ref and carry is None and guide is None and hasattr(h3, "MiniMaxH3ImageToVideo"):
        pos, latent = h3.MiniMaxH3ImageToVideo.execute(clip, vae, prompt, w, h, length).result
    else:
        pos, latent = h3.MiniMaxH3ReferenceToVideo.execute(clip, prompt, w, h, length, vae=vae, audio_vae=av, **refs).result
    del refs

    if carry is not None:
        cls = nodes.NODE_CLASS_MAPPINGS["MiniMaxH3MotionContext"]
        apply = cls().apply
        args = dict(
            conditioning=pos, latent=latent,
            context_length=str(carry["n"]),
            audio_context_length=min(18, carry["n"]),
            context_latent={"samples": [carry["video"], carry["audio"]]},
        )
        params = inspect.signature(apply).parameters
        if "vae" in params or any(x.kind == inspect.Parameter.VAR_KEYWORD for x in params.values()):
            args["vae"] = vae
        result = apply(**args)
        pos, trim = result[:2]
        if trim != carry["n"]:
            raise RuntimeError("请检查 Motion Context 插件的续接帧数")
        if len(result) > 2:
            if not isinstance(result[2], dict) or "samples" not in result[2]:
                raise RuntimeError("Motion Context 没有返回有效续接 latent")
            latent = result[2]
        logging.info("[BUNNY 续接已应用] 第%d段 AV latent context=%s trim=%s 返回latent=%s noise_mask=%s",
                     shot_no, carry["n"], trim, len(result) > 2, isinstance(latent, dict) and "noise_mask" in latent)
    del carry
    if guide is not None or music is not None:
        pos = h3.MiniMaxH3AddGuide.execute(pos, latent, 0, vae, av, guide, music).result[0]
        if guide is not None:
            logging.info("[BUNNY 续接已应用] 第%d段 原帧 context=%d", shot_no, len(guide))
    del guide, music
    # Step 1 done -> Purge TE (25.8GB) & ref VAE pages before Pass 1 UNet loads!
    purge_vram_and_ram(f"段{shot_no}·步1编码完成->清显存进一采", unload_models=True, trim_ram=True)

    vram_gb = _total_vram_gb()
    unload_between_passes = bool(low_vram) or (0.0 < vram_gb <= 28.5)
    for pass_idx, (model, sigma, method, source) in enumerate(zip((model_a, model_b), sg, methods, (cs.Noise_RandomNoise(seed), cs.Noise_EmptyNoise())), 1):
        guider = cs.BasicGuider.execute(model, pos).result[0]
        latent = cs.SamplerCustomAdvanced.execute(source, guider, comfy.samplers.sampler_object(method), sigma, latent).result[0]
        del guider
        if pass_idx == 1:
            # On <=28GB GPUs (e.g. 24GB RTX 4090/3090), unload Pass 1 patched model cleanly to prevent dual-patch OOM spikes.
            step2_tag = (
                f"段{shot_no}·步2一采完成->安全卸载防爆进二采"
                if unload_between_passes
                else f"段{shot_no}·步2一采完成->大显存留底模热切二采"
            )
            purge_vram_and_ram(step2_tag, unload_models=unload_between_passes, trim_ram=False)
    del pos
    model_a = model_b = model = None
    # The final latent can remain GPU-resident even after all model weights are unloaded.
    # Both native VAE decoders accept a CPU latent and transfer tiles as needed.
    latent = _offload_latent(latent)
    # Step 3 done -> Unload 20GB UNet completely so VideoVAE gets clean VRAM for tiled decode!
    purge_vram_and_ram(f"段{shot_no}·步3二采完成->卸底模进视频解码", unload_models=True, trim_ram=True)

    net = vae.first_stage_model
    if not getattr(net, "tiling", False) or getattr(net, "noncausal", False):
        raise ValueError("需要原生 H3 时空分块 Video VAE，当前 VAE 不支持手动分块")
    # V3.5.2: keep the reference H3 spatial tile (256/64) even on low VRAM.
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


def _restore_film_state(event, run_dir, shots):
    """Apply the same shot selection and duration rules in the player and library."""
    status = dict(event.get("status") or {})
    filename = (event.get("final") or {}).get("filename")
    if filename:
        master = run_dir / Path(filename).with_suffix(".master.mkv").name
        if master.is_file() and not master.is_symlink() and master.stat().st_size > 0:
            event["master"] = metadata(master)
    try:
        rec = json.loads((run_dir / "recipe.json").read_text("utf-8"))
        if not isinstance(rec, dict):
            rec = {}
    except (OSError, ValueError, TypeError):
        rec = {}
    for key in ("requested_range", "actual_range"):
        if isinstance(rec.get(key), list):
            event[key] = rec[key]
    if not shots:
        return event
    target = next((p for p in shots if p.stem[5:].isdigit() and int(p.stem[5:]) == status.get("shot")), shots[-1])
    event["current"] = metadata(target)
    played = int(target.stem[5:])
    if status:
        status["shot"] = played
        pcm = [p.with_suffix(".pcm") for p in shots]
        try:
            sizes = [p.stat().st_size for p in pcm if not p.is_symlink() and p.is_file()]
            if len(sizes) == len(pcm) and all(s > 0 and s % 8000 == 0 for s in sizes):
                status.setdefault("generated_total", status.get("total"))
                status["total"] = sum(s // 8000 for s in sizes)
        except OSError:
            pass
        for key in ("actual_seeds", "actual_seed_ids"):
            if key not in status and isinstance(rec.get(key), dict):
                status[key] = rec[key]
            if key in status:
                event[key] = status[key]
        event["status"] = status
        plan = rec.get("plan")
        if ((isinstance(plan, dict) and str(plan.get("shot_range") or "").strip())
                or (isinstance(status.get("count"), int) and status["count"] < len(shots))):
            event["rerolled_shot"] = played
    return event
def completed_films():
    """List finished films and standalone ranges, including prior releases."""
    base = Path(folder_paths.get_output_directory()).resolve() / "BUNNY_Combat"
    records = []
    if not base.is_dir() or base.is_symlink():
        return records

    def is_asset(path):
        return not path.is_symlink() and path.is_file() and path.stat().st_size > 0

    for d in sorted(base.iterdir(), key=lambda x: x.name, reverse=True):
        if not re.fullmatch(r"\d{8}_\d{6}_[a-f0-9]+", d.name) or d.is_symlink() or not d.is_dir():
            continue
        try:
            log = d / "run.jsonl"
            if not is_asset(log):
                continue
            status = json.loads(log.read_text("utf-8").splitlines()[-1])
            if not isinstance(status, dict) or status.get("position") != status.get("count") or not isinstance(status.get("size"), list):
                continue
            full = d / "BUNNY_FULL.mp4"
            ranges = sorted(x for x in d.glob("BUNNY_RANGE_*-*.mp4")
                            if re.fullmatch(r"BUNNY_RANGE_\d{4}-\d{4}\.mp4", x.name) and is_asset(x))
            final = full if is_asset(full) else (ranges[-1] if ranges else None)
            if final is None:
                continue
            shots = sorted(x for x in d.glob("shot_*.mp4")
                           if re.fullmatch(r"shot_\d{4}\.mp4", x.name) and is_asset(x))
            acc = sorted(x for x in d.glob("through_*.mp4")
                         if re.fullmatch(r"through_\d{4}\.mp4", x.name) and is_asset(x))
            entries = [dict(shot=int(x.stem.split("_")[-1]), file=metadata(x)) for x in shots]
            event = dict(final=metadata(final), status=status, run=d.name, range_only=final != full, all_shots=entries)
            _restore_film_state(event, d, shots)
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
TAIL_PLACEHOLDERS = {"@prev_tail", "@tail", "<prev_tail>", "prev_tail"}


def _is_tail_placeholder(val):
    return isinstance(val, str) and val.strip().lower() in TAIL_PLACEHOLDERS


def _safe_stem(name):
    raw_stem = re.sub(r"^[0-9a-f]{12}_", "", Path(name).stem)
    s = re.sub(r"[^\w.\-\u4e00-\u9fff]+", "_", raw_stem).strip("._")[:36]
    return s or "asset"


_LORA_TAG_RE = re.compile(
    r"@lora\s*:\s*((?:\\[\\@]|[^@\\\r\n]|\\(?![\\@])){1,80}?)\s*@|[\[\【]\s*lora\s*[:：]\s*([^\]\】\r\n]{1,80}?)\s*[\]\】]",
    re.I,
)
_LEAD_META_RE = re.compile(
    r"^(?:\s*"
    r"(?:&\s*\d+(?:\.\d+)?\s*[bB]?\s*&"
    r"|[\[\【]\s*\d+(?:\.\d+)?\s*(?:s|sec|秒|b|拍)?\s*[\]\】]"
    r"|@(?:cut|continue)@"
    r"|[\[\【]\s*(?:切镜|cut|续接|continue)\s*[\]\】]"
    r"|@lora\s*:\s*(?:\\[\\@]|[^@\\\r\n]|\\(?![\\@])){1,80}?\s*@"
    r"|[\[\【]\s*lora\s*[:：]\s*[^\]\】\r\n]{1,80}?\s*[\]\】]"
    r"))+",
    re.I,
)


def _lora_tag_name(match):
    if match.group(1) is not None:
        return re.sub(r"\\([\\@])", r"\1", match.group(1)).strip()
    return (match.group(2) or "").strip()


def _pull_inline_lora_tag(text):
    s = str(text or "")
    m_lead = _LEAD_META_RE.match(s)
    if not m_lead:
        return None, s
    head = m_lead.group(0)
    found = None
    for m in _LORA_TAG_RE.finditer(head):
        val = _lora_tag_name(m)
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
    name_exact = str(name).strip().casefold()
    candidates = [it["recipe"] for it in book_items if isinstance(it,dict) and isinstance(it.get("recipe"),dict)]
    exact = [rec for rec in candidates if str(rec.get("name", "")).strip().casefold() == name_exact]
    matched = exact or [rec for rec in candidates if _norm_recipe_key(rec.get("name")) == key]
    if len(matched) > 1:
        labels = "、".join(str(rec["name"]) for rec in matched)
        raise ValueError(f"配方「{name}」匹配到多个候选（{labels}），请明确指定书架名称或内嵌配方")
    if matched:
        return validate(matched[0])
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


def normalize_pack_dict(obj, *, read_file=None, save_asset=None, file_exists=None):
    """Normalize both UI cards and manifests. Only the ZIP importer reads bundled files."""
    if not isinstance(obj, dict) or obj.get("format") != PACK_FORMAT:
        return None
    segs_raw = obj.get("segments") or obj.get("shots") or obj.get("parts")
    if not isinstance(segs_raw, list) or not segs_raw:
        return None
    book_items = None
    recipe_fields = {"recipe", "lora_file", "lora", "lora_name", "lora_hint"}

    def file_bytes(ref, label):
        if read_file is None:
            raise ValueError(f"{label}需要外部文件 {ref}，请将文件与 manifest.json 一起放入 ZIP 后导入")
        return read_file(ref, label)

    def spec(source, label, inline=None):
        rec = source.get("recipe")
        if rec is not None:
            if isinstance(rec, str):
                try:
                    rec = json.loads(rec.lstrip("\ufeff"))
                except ValueError:
                    raise ValueError(f"{label}内嵌 LoRA 配方 JSON 无效") from None
        path = source.get("lora_file")
        named = source.get("lora") or source.get("lora_name") or inline or source.get("lora_hint")
        if rec is None and not path:
            if isinstance(named, dict):
                rec = named
            elif isinstance(named, str) and named.strip():
                candidate = named.strip()
                if (candidate.lower().endswith((".bunnylora", ".json")) and
                        file_exists is not None and file_exists(candidate)):
                    path = candidate
                else:
                    return {"lora_hint": candidate[:80]}
            elif named is not None and named != "":
                raise ValueError(f"{label}的 LoRA 配方名称无效")
            else:
                return {}
        if rec is None and path:
            if not isinstance(path, str) or not path.strip():
                raise ValueError(f"{label}的 lora_file 应为包内文件名")
            raw = file_bytes(path.strip(), label + " LoRA 配方")
            try:
                rec = json.loads(raw.decode("utf-8-sig"))
            except ValueError:
                raise ValueError(f"{label}配方文件 {path} 无法读取") from None
        try:
            return {"recipe": validate(rec)}
        except ValueError as exc:
            raise ValueError(f"{label} LoRA 配方无效（{path or '内嵌'}）{exc}") from None

    def slots(s, key, alias, limit, label):
        paths = s.get(key) or s.get(alias) or []
        if not isinstance(paths, list):
            raise ValueError(f"{label} 的 {key} 应为素材路径数组")
        if len(paths) > limit:
            raise ValueError(f"{label} 的 {key} 共 {len(paths)} 项，最多 {limit} 项，请精简后导入")
        out = []
        for slot, path in enumerate(paths, 1):
            if path is None or (isinstance(path, str) and not path.strip()):
                out.append("")
                continue
            if not isinstance(path, str):
                raise ValueError(f"{label} 的 {key} 第 {slot} 项不是素材路径")
            if key == "pictures" and _is_tail_placeholder(path):
                out.append("@prev_tail")
            elif save_asset is not None:
                out.append(save_asset(path, key, f"{label} {key} {slot}"))
            else:
                out.append(path.replace("\\", "/").lstrip("/"))
        while out and not out[-1]:
            out.pop()
        return out

    out_segs = []
    inherited = None
    aliases = recipe_fields | {"prompt_file", "script", "text", "images", "voices", "sec", "seconds", "seed"}
    for idx, s in enumerate(segs_raw, 1):
        label = f"第 {idx} 段"
        if not isinstance(s, dict):
            raise ValueError(f"{label}必须是场记对象")
        raw_prompt = str(s.get("prompt") or s.get("script") or s.get("text") or "").strip()
        if not raw_prompt and s.get("prompt_file"):
            raw_prompt = file_bytes(s["prompt_file"], label + " prompt_file").decode("utf-8-sig").strip()
        parsed_sec, parsed_mode, prompt, inline = extract_shot_meta_ex("", raw_prompt, 5.0, 120.0)
        # Explicit cards win. Use legacy inline tags only for missing fields.
        dur = s.get("duration", s.get("seconds", s.get("sec", parsed_sec)))
        try:
            dur = float(dur)
            if not math.isfinite(dur):
                raise ValueError
        except (TypeError, ValueError, OverflowError):
            raise ValueError(f"{label}时长无效") from None
        dur = max(0.5, min(15.0, dur))
        mode_raw = str(s.get("mode", parsed_mode)).strip().lower()
        mode = "cut" if idx == 1 or mode_raw in ("cut", "切镜", "hard_cut") else "continue"

        binding = spec(s, label, inline)
        if not binding:
            if inherited is None:
                inherited = spec(obj, "manifest 顶层")
            binding = inherited
        hint = binding.get("lora_hint")
        if hint:
            if book_items is None:
                book_items = (disk_library() or {}).get("items") or []
            matched = _match_shelf_recipe_by_name(hint, book_items)
            if matched is not None:
                binding = {"recipe": matched}
        seg_item = {k:v for k,v in s.items() if k not in aliases}
        seg_item.update(
            id=str(s.get("id") or f"seg_{idx}"),
            title=str(s.get("title") or label).strip()[:48],
            duration=round(dur, 2), mode=mode, prompt=prompt.strip(),
            pictures=slots(s, "pictures", "images", 9, label),
            audios=slots(s, "audios", "voices", 3, label),
            **binding,
        )
        if s.get("seed") is not None:
            try:
                sv = int(s["seed"])
                if not 0 <= sv <= 2 ** 48 or isinstance(s["seed"], bool) or (
                        isinstance(s["seed"], float) and sv != s["seed"]):
                    raise ValueError
            except (TypeError, ValueError, OverflowError):
                raise ValueError(f"{label}的 seed 应为 0 至 {2 ** 48} 的整数") from None
            seg_item["seed"] = sv
        out_segs.append(seg_item)
    try:
        active = max(0, min(len(out_segs) - 1, int(obj.get("active_index", 0))))
    except (TypeError, ValueError, OverflowError):
        active = 0
    skip = recipe_fields | {"segments", "shots", "parts"}
    out = {k:v for k,v in obj.items() if k not in skip}
    out.update(format=PACK_FORMAT, title=str(obj.get("title") or "智能体场记包").strip()[:80],
               active_index=active, segments=out_segs)
    return out


def unpack_agent_bundle(raw_bytes, filename_hint="bundle.zip"):
    if not raw_bytes:
        raise ValueError("上传的场记包为空")
    if len(raw_bytes) > 256 * 1024 * 1024:
        raise ValueError("场记包超过 256MB 上限")
    # Pure JSON manifest without zip
    trimmed = raw_bytes.removeprefix(b"\xef\xbb\xbf").lstrip()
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
        unwrapped = {p[len(prefix):]: b for p, b in entries.items() if p[len(prefix):]}
        # Keep a lone 01-12s-cut/prompt.txt folder: its name carries timing.
        if (any(k.lower() in ("manifest.json", "bunnypack.json", "pack.json") for k in unwrapped)
                or not any("/" not in k and Path(k).suffix.lower() in (".md", ".txt") for k in unwrapped)):
            entries = unwrapped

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

    def read_file(path, label):
        key = find_entry_key(path)
        if key is None:
            raise ValueError(f"{label} 未找到包内文件 {path}")
        return entries[key]

    def save_entry(ref_path, kind=None, label="场记包"):
        actual_key = find_entry_key(ref_path)
        if actual_key is None:
            raise ValueError(f"{label} 缺少素材文件 {ref_path}")
        if kind and Path(actual_key).suffix.lower() not in (PACK_IMG_EXTS if kind == "pictures" else PACK_AUD_EXTS):
            raise ValueError(f"{label} 的素材类型不正确（{ref_path}）")
        if actual_key not in saved_cache:
            saved_cache[actual_key] = _store_pack_asset(entries[actual_key], Path(actual_key).name)
        return saved_cache[actual_key]

    def parse_bundled_recipe(ref_path, label):
        raw = read_file(ref_path, label)
        try:
            return validate(json.loads(raw.decode("utf-8-sig")))
        except ValueError as exc:
            raise ValueError(f"{label}配方文件 {ref_path} 无效，{exc}") from None

    if manifest_key is not None:
        obj = json.loads(entries[manifest_key].decode("utf-8-sig"))
        if not isinstance(obj, dict):
            raise ValueError("manifest.json 应为场记对象")
        obj["format"] = PACK_FORMAT
        if not obj.get("title"):
            obj["title"] = Path(filename_hint).stem.replace(".bunnypack", "")
        norm = normalize_pack_dict(obj, read_file=read_file, save_asset=save_entry, file_exists=find_entry_key)
        if not norm:
            raise ValueError("manifest.json 中 segments 为空")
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
        if len(imgs) > 9 or len(auds) > 3:
            raise ValueError(f"目录 {folder} 包含 {len(imgs)} 图、{len(auds)} 音，每段最多 9 图、3 音")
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
            pictures=[save_entry(x) for x in imgs],
            audios=[save_entry(x) for x in auds],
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
    return _clamp_ref_image((out.result if hasattr(out, "result") else out)[0])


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
    try:
        import torchaudio
        waveform, sample_rate = torchaudio.load(str(full))
        return dict(waveform=waveform.unsqueeze(0), sample_rate=int(sample_rate))
    except Exception:
        raw_pcm = subprocess.check_output(
            ff("-i", full, "-f", "s16le", "-ac", 2, "-ar", 48000, "pipe:1"),
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        wf = torch.frombuffer(bytearray(raw_pcm), dtype=torch.int16).float().div_(32767.0).reshape(-1, 2).T.unsqueeze(0).contiguous()
        return dict(waveform=wf, sample_rate=48000)


def timeline_from_segments(segments, default_sec, start, end, context, grid, *, validate_bodies=True):
    sections = []
    duration = 0.0
    for idx, seg in enumerate(segments, 1):
        sec_base = float(seg.get("duration") or default_sec or 5.0)
        mode_base = "cut" if idx == 1 or seg.get("mode") == "cut" else "continue"
        sec, mode_override, body = extract_shot_meta("", seg.get("prompt", ""), sec_base, 120.0)
        # Pack card controls the mode. Inline tags were parsed on import / automatic split.
        mode = mode_base
        sec = sec_base
        if idx == 1:
            mode = "cut"
        if not .25 <= sec <= 15:
            raise ValueError(f"场记包第 {idx} 段时长超出 0.25–15 秒")
        if validate_bodies and start <= idx <= (end or len(segments)):
            _validate_scene_body(idx, body, seg)
        duration += sec
        sections.append((round(duration * FPS), mode, body, seg))
    if not sections:
        raise ValueError("场记包为空，请至少保留一段有效分镜")
    end = end or len(sections)
    if not 1 <= start <= end <= len(sections):
        raise ValueError(f"分段范围 {start}-{end} 超出当前场记包总段数（共 {len(sections)} 段）")
    total_count = len(sections)
    at = 0
    prev = 0
    for k in range(total_count):
        target, mode, body, seg = sections[k]
        ctx = 0 if not prev or mode == "cut" else max((x for x in (5, 22, 39, 56) if x <= min(int(context), prev)), default=0)
        n = target - at
        if grid and k + 1 < total_count and sections[k + 1][1] != "cut":
            aligned = 5 + 17 * round((n + ctx - 5) / 17) - ctx
            if aligned >= max(6, 22 - ctx) and sections[k + 1][0] - at - aligned >= 6 and abs(n - aligned) <= min(8, n // 5):
                n = aligned
        if start - 1 <= k < end:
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
        raise ValueError("分段结束编号必须大于 0。若要一直跑到最后一段，请只在起始段后加短横线，例如 2-")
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
            val = _lora_tag_name(m)
            if val:
                lora_tag = val
            return trimmed[m.end():]
        return s

    if header:
        for m_lr in _LORA_TAG_RE.finditer(header):
            v_lr = _lora_tag_name(m_lr)
            if v_lr:
                lora_tag = v_lr
        clean_header = _LORA_TAG_RE.sub(" ", header)
        hm = re.search(r"&\s*(\d+(?:\.\d+)?)\s*([bB]?)\s*&|(\d+(?:\.\d+)?)\s*(sec|s|秒|b|拍)(?![A-Za-z0-9])", clean_header, re.I)
        if hm:
            val = float(hm.group(1) or hm.group(3))
            unit = (hm.group(2) or hm.group(4) or "s").lower()
            sec = val * (60 / bpm if unit in ("b", "拍") else 1.0)
        if re.search(r"@cut@|切镜|(?<![A-Za-z0-9])cut(?![A-Za-z0-9])", clean_header, re.I):
            mode = "cut"
        elif re.search(r"@continue@|续接|(?<![A-Za-z0-9])continue(?![A-Za-z0-9])", clean_header, re.I):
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
    total_count = len(sections)
    at = 0
    prev = 0
    for k in range(total_count):
        target, mode, body = sections[k]
        ctx = 0 if not prev or mode == "cut" else max((x for x in (5, 22, 39, 56) if x <= min(int(context), prev)), default=0)
        n = target - at
        # Retime within continuous shots only. Never move a cut or the final frame.
        if grid and k + 1 < total_count and sections[k + 1][1] != "cut":
            aligned = 5 + 17 * round((n + ctx - 5) / 17) - ctx
            if aligned >= max(6, 22 - ctx) and sections[k + 1][0] - at - aligned >= 6 and abs(n - aligned) <= min(8, n // 5):
                n = aligned
        if start - 1 <= k < end:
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
        "UNETLoader": (("diffusion_models", "unet_name"),),
        "CLIPLoader": (("text_encoders", "clip_name"),),
        "DualCLIPLoader": (("text_encoders", "clip_name1"), ("text_encoders", "clip_name2")),
        "VAELoader": (("vae", "vae_name"),),
        "LoraLoader": (("loras", "lora_name"),),
        "LoraLoaderModelOnly": (("loras", "lora_name"),),
        "CheckpointLoaderSimple": (("checkpoints", "ckpt_name"),),
    }

    def is_link(val):
        return isinstance(val, list) and len(val) == 2 and isinstance(val[0], (str, int)) and isinstance(val[1], int)

    def look(edge, stack=frozenset()):
        nid = str(edge[0])
        if nid in stack:
            return ["<cycle>", nid]
        node = prompt[nid]
        k = node["class_type"]
        x = node.get("inputs") or {}
        files = []
        for cat, field in kinds.get(k, ()):
            if field in x and isinstance(x[field], str):
                files.append(version(folder_paths.get_full_path_or_raise(cat, x[field])))
        next_stack = stack | {nid}
        return [
            k,
            int(edge[1]),  # Different outputs of a multi-model node may have different weights.
            files,
            {
                name: look(v, next_stack) if is_link(v) else v
                for name, v in sorted(x.items())
                if not (k == "ModelPreviewOverrideKJ" and name == "preview_frames")
            },
        ]

    try:
        if not isinstance(prompt, dict) or str(uid) not in prompt:
            raise KeyError("missing_prompt")
        root_in = prompt[str(uid)]["inputs"]
        return [look(root_in[i]) for i in ("model", "clip", "video_vae", "audio_vae")]
    except (KeyError, TypeError, IndexError, ValueError, OSError, AttributeError) as exc:
        logging.warning("BUNNY 无法核对外部模型链 (%s)，本次禁用跨任务复用", exc)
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


def _output_integrity(paths):
    return {p.name: [p.stat().st_size, _file_sha256(p)] for p in paths}


def _verified_outputs(paths, expected, memo=None):
    """Trust only completed exports, including any lossless partner and tail state."""
    if not isinstance(expected, dict):
        return False
    checks = []
    for p in paths:
        item = expected.get(p.name)
        if not isinstance(item, list) or len(item) != 2 or p.is_symlink() or not p.is_file():
            return False
        st = p.stat()
        if st.st_size <= 0 or st.st_size != item[0]:
            return False
        # Same-run memo only. Consecutive rerolls hard-link unchanged files.
        key = (st.st_dev, st.st_ino or str(p), st.st_size, st.st_mtime_ns)
        checks.append((p, key, item[1]))
    if memo is None:
        memo = {}
    for p, key, expected_sha in checks:
        if key not in memo:
            memo[key] = _file_sha256(p)
        if memo[key] != expected_sha:
            return False
    return True


def reuse(index, parent, i, n, lossless=False):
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
        if lossless:
            files.append(source / f"shot_{i:04d}.master.mkv")
        if any(not p.is_file() or p.stat().st_size <= 0 for p in files):
            return None
        if any(p.is_symlink() or p.resolve().parent != source.resolve() for p in files):
            return None
        if files[1].stat().st_size != n * 8000:
            return None
        if [[p.stat().st_size, p.stat().st_mtime_ns] for p in files] != record["stats"]:
            return None
        if not _verified_outputs(files, record.get("artifacts")):
            return None
        return files, load_file(str(files[2]), device="cpu"), record["artifacts"]
    except Exception as err:
        logging.warning("BUNNY 忽略失效的段缓存 %s", err)
        return None


def refs_from(kw):
    refs = {
        out: {
            f"{key}_{j - 1}": (_clamp_ref_image(kw[f"{arg}_{j}"]) if arg == "picture" else kw[f"{arg}_{j}"])
            for j in range(1, count + 1)
            if kw.get(f"{arg}_{j}") is not None
        }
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


def _file_sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for blk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(blk)
    return h.hexdigest()


def _active_slots(body, assets, label):
    return [n for n in _select_pack_seg_slot_ids(body, assets, label)
            if 1 <= n <= len(assets) and assets[n - 1]]


def _scene_ref_plan(row, global_refs, file_memo, tensor_memo):
    """Resolve only effective slots. Do not keep the decoded per-shot tensors in the plan."""
    body = row[5]
    seg = row[6] if len(row) > 6 and isinstance(row[6], dict) else {}
    pack = "pictures" in seg or "audios" in seg
    pics = seg.get("pictures") or []
    auds = seg.get("audios") or []
    probe = dict(global_refs)
    local = {}
    for assets, label, group, prefix in (
        (pics, "Picture", "ref_images", "ref_image"),
        (auds, "Audio", "ref_audios", "ref_audio"),
    ):
        if assets:
            probe[group] = {f"{prefix}_{j}": name for j, name in enumerate(assets) if name}
            local[group] = True
        elif pack and not re.search(r"<" + label + r"\s+\d+>", body, re.I):
            probe[group] = {}
    bound_prompt, source = bind_refs(body, probe)
    used = _window_video_refs(source, row[4])

    def file_key(path):
        if _is_tail_placeholder(path):
            return ["prev_tail"]
        if path not in file_memo:
            full, clean = _resolve_input_asset_path(path)
            file_memo[path] = [clean, _file_sha256(full)]
        return file_memo[path]

    def tensor_key(group, key, x):
        # Only original input tensors live for the whole job. Temporary slices
        # can reuse Python object IDs; cache by source and effective duration.
        extent = (x.shape[0] if group == "ref_videos" else
                  x["waveform"].shape[-1] if group == "ref_video_audios" else None)
        cache_key = (group, id(source[group][key]), extent)
        if cache_key not in tensor_memo:
            tensor_memo[cache_key] = digest(x)
        return tensor_memo[cache_key]

    signatures = {
        group: {key: (file_key(v) if group in local else tensor_key(group, key, v)) for key, v in slots.items()}
        for group, slots in used.items() if slots
    }
    if used.get("ref_videos"):
        signatures["video_presentation"] = ["h3.av-ordinal.1", bound_prompt]
    return dict(signature=digest(signatures), tail=_needs_previous_asset(row),
                pics=_active_slots(body, pics, "Picture"), auds=_active_slots(body, auds, "Audio"))


def _needs_previous_asset(row):
    seg = row[6] if len(row) > 6 and isinstance(row[6], dict) else {}
    pics = seg.get("pictures") or []
    return any(_is_tail_placeholder(pics[k - 1]) for k in _active_slots(row[5], pics, "Picture"))


def _history_shot(row, signature=None, plan=None):
    i, at, n, ctx, length, body = row[:6]
    seg = row[6] if len(row) > 6 and isinstance(row[6], dict) else {}
    recipe = seg.get("recipe") or (plan or {}).get("recipe") or {}
    # Only weights and model fingerprints affect the pixels, not a shelf rename.
    rows = recipe.get("rows") or []
    seed = seg.get("seed")
    if seed is None and plan and plan.get("seed_mode") != "随机 Random":
        seed = int(plan["seed"]) + i - 1
    return dict(shot=i, at=at, frames=n, context=ctx, generated=length, prompt=body,
                reference=signature, recipe=digest(rows), configured_seed=seed)


def _history_manifest(rows, w, h, context, grid, global_refs, song, pack, *,
                      scene_refs=None, plan=None, output_key=None):
    if scene_refs is None:
        fm, tm = {}, {}
        scene_refs = {r[0]: _scene_ref_plan(r, global_refs, fm, tm) for r in rows}
    signatures = {str(k): v.get("signature") for k, v in scene_refs.items()}
    return dict(version=2, size=[w, h], context=context, grid=bool(grid),
                title=str(pack.get("title") or "") if pack else "",
                kind="pack" if pack else "script", output=output_key,
                lossless=(plan or {}).get("export_quality") == "无损 Lossless",
                refs=digest(signatures), audio=digest(song) if song else None,
                shots=[_history_shot(row, signatures[str(row[0])], plan) for row in rows])


def _needs_previous(row):
    return bool(row[3] or _needs_previous_asset(row))


def _extend_continuous_range(rows, start, end):
    """Regenerate only dependent downstream shots, stopping at the first independent cut."""
    while end < len(rows) and _needs_previous(rows[end]):
        end += 1
    return end


def _select_history_run(parent, cur_root, manifest, start, end, mismatch=None):
    """Use one compatible complete film; never pull different shots from unrelated runs."""
    if start == 1 and end == len(manifest["shots"]):
        return None
    if not parent.is_dir():
        return None
    runs = sorted((d for d in parent.iterdir()
                   if d.is_dir() and not d.is_symlink() and d != cur_root
                   and re.fullmatch(r"\d{8}_\d{6}_[a-f0-9]{10}", d.name)),
                  key=lambda d: d.name, reverse=True)
    checked = {}
    for d in runs[:200]:
        try:
            full = d / "BUNNY_FULL.mp4"
            if not full.is_file() or full.is_symlink() or full.stat().st_size <= 0:
                continue
            record = json.loads((d / "recipe.json").read_text("utf-8"))
            if not isinstance(record, dict):
                continue
            previous = record.get("history_manifest")
            if not isinstance(previous, dict):
                continue
            if any(previous.get(k) != manifest.get(k) for k in
                   ("version", "size", "context", "grid", "kind", "title", "audio", "output", "lossless")):
                continue
            a, b = previous.get("shots", []), manifest["shots"]
            if len(a) != len(b):
                continue
            prior_seeds = record.get("actual_seeds") or {}
            def compatible(num, old, new):
                if start <= num <= end:
                    return True
                if not isinstance(old, dict) or not new.get("reference"):
                    return False
                # Locking the effective seeds of a reroll changes the stored
                # configuration but leaves its retained shots reproducible.
                if new.get("configured_seed") is not None and prior_seeds.get(str(num)) == new.get("configured_seed"):
                    old = dict(old, configured_seed=new["configured_seed"])
                return old == new
            changed = next((j for j, pair in enumerate(zip(a, b), 1) if not compatible(j, *pair)), None)
            if changed is not None:
                if mismatch is not None:
                    mismatch.setdefault("shot", changed)
                continue
            valid = True
            for row in a:
                idx = int(row["shot"])
                if start <= idx <= end:
                    continue  # Replaced shots are never read from history.
                paths = [d / f"shot_{idx:04d}.{ext}" for ext in ("mp4", "pcm", "safetensors")]
                if manifest.get("lossless"):
                    paths.append(d / f"shot_{idx:04d}.master.mkv")
                if (not _verified_outputs(paths, record.get("artifacts"), checked)
                        or paths[1].stat().st_size != int(row["frames"]) * 8000):
                    valid = False
                    break
            if valid:
                logging.info("[BUNNY 重抽] 已锁定同一部影片历史: %s", d.name)
                return d
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue
    return None


def _load_latest_prev_state(parent, cur_root, prev_idx, w, h, ctx, history_root=None):
    """When re-rolling segment k > 1 in `continue` mode, load the latest compatible tail state & canonical chain digest of segment k-1."""
    if not parent.is_dir() or prev_idx < 1 or ctx <= 0:
        return None, ""
    runs = [history_root] if history_root is not None else []
    for d in runs[:200]:
        sf = d / f"shot_{prev_idx:04d}.safetensors"
        if not sf.is_file() or sf.is_symlink():
            continue
        try:
            rec_f = d / "recipe.json"
            if rec_f.is_file():
                meta = json.loads(rec_f.read_text("utf-8"))
                if meta.get("size") != [w, h]:
                    continue
            st = load_file(str(sf), device="cpu")
            if "video" in st:
                if "audio" not in st or st["video"].numel() == 0:
                    continue
                pcm_f = d / f"shot_{prev_idx:04d}.pcm"
                if pcm_f.is_file():
                    prev_frames = pcm_f.stat().st_size // 8000
                    if prev_frames < ctx:
                        continue
                logging.info("[BUNNY 单段续接] 已从 %s 载入第 %d 段 AV latent 尾帧", d.name, prev_idx)
                return st, _file_sha256(sf)
            elif "frames" in st:
                if len(st["frames"]) >= ctx and tuple(st["frames"].shape[1:3]) == (h, w):
                    logging.info("[BUNNY 单段续接] 已从 %s 载入第 %d 段像素尾帧", d.name, prev_idx)
                    return st, _file_sha256(sf)
        except Exception as exc:
            logging.warning("BUNNY 跳过不可用的历史尾帧 %s (%s)", sf, exc)
    return None, ""


def _extract_prev_tail_image(prev_tail_frame, state, parent, cur_root, prev_idx, w, h, cur_shot_no, history_root=None):
    """Resolve `@prev_tail` placeholder to the actual last RGB frame tensor [1, H, W, 3] of segment `prev_idx`."""
    if isinstance(prev_tail_frame, torch.Tensor) and prev_tail_frame.ndim == 4 and len(prev_tail_frame) > 0:
        return _clamp_ref_image(prev_tail_frame[-1:].float().cpu().contiguous())
    if isinstance(state, dict) and "frames" in state and len(state["frames"]) > 0:
        return _clamp_ref_image(state["frames"][-1:].float().cpu().contiguous())
    cand_mp4s = []
    if prev_idx >= 1:
        local_m = cur_root / f"shot_{prev_idx:04d}.mp4"
        if local_m.is_file():
            cand_mp4s.append(local_m)
        if history_root is not None:
            m = history_root / f"shot_{prev_idx:04d}.mp4"
            if m.is_file() and not m.is_symlink():
                cand_mp4s.append(m)
    frame_bytes = w * h * 3
    for mp4_path in cand_mp4s:
        for extra in (["-sseof", "-0.25"], []):
            try:
                raw = subprocess.check_output(
                    ff(*extra, "-i", mp4_path, "-vf", f"scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"),
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                if len(raw) >= frame_bytes:
                    last_rgb = raw[-frame_bytes:]
                    t_img = torch.frombuffer(bytearray(last_rgb), dtype=torch.uint8).float().div_(255.0).reshape(1, h, w, 3).contiguous()
                    return _clamp_ref_image(t_img)
            except Exception:
                continue
    raise ValueError(
        f"第 {cur_shot_no} 段使用了 @prev_tail 尾帧占位，请先运行第 {max(1, prev_idx)} 段生成前置成片，或在 01 画廊替换为实拍参考图"
    )


def _try_reassemble_full_film(parent, cur_root, total_seg_count, w, h, final_dest, history_root=None, lossless=False):
    """After a partial/single-segment reroll, splice updated shot(s) with latest sibling shots into BUNNY_FULL.mp4."""
    if total_seg_count <= 1 or not parent.is_dir() or history_root is None:
        return False
    runs = [history_root] if history_root is not None else []
    chosen = {}
    for idx in range(1, total_seg_count + 1):
        mp4_cur = cur_root / f"shot_{idx:04d}.mp4"
        pcm_cur = cur_root / f"shot_{idx:04d}.pcm"
        if mp4_cur.is_file() and pcm_cur.is_file():
            chosen[idx] = (mp4_cur, pcm_cur)
            continue
        for d in runs[:200]:
            rec_f = d / "recipe.json"
            if rec_f.is_file():
                try:
                    if json.loads(rec_f.read_text("utf-8")).get("size") != [w, h]:
                        continue
                except Exception:
                    continue
            m_f = d / f"shot_{idx:04d}.mp4"
            p_f = d / f"shot_{idx:04d}.pcm"
            if m_f.is_file() and p_f.is_file() and p_f.stat().st_size > 0 and p_f.stat().st_size % 8000 == 0:
                chosen[idx] = (m_f, p_f)
                break
        if idx not in chosen:
            return False
    imported = []
    try:
        full_list = cur_root / "full_reassemble.ffconcat"
        full_pcm = cur_root / "full_reassemble.pcm"
        with full_list.open("w", encoding="ascii") as fl, full_pcm.open("wb") as fp:
            for idx in range(1, total_seg_count + 1):
                src_mp4, src_pcm = chosen[idx]
                dst_mp4 = cur_root / f"shot_{idx:04d}.mp4"
                if src_mp4 != dst_mp4 and not dst_mp4.exists():
                    imported.append(dst_mp4)
                    link_file(src_mp4, dst_mp4)
                dst_pcm = cur_root / f"shot_{idx:04d}.pcm"
                if src_pcm != dst_pcm and not dst_pcm.exists():
                    imported.append(dst_pcm)
                    link_file(src_pcm, dst_pcm)
                src_sf = src_mp4.with_suffix(".safetensors")
                dst_sf = cur_root / f"shot_{idx:04d}.safetensors"
                if src_sf != dst_sf and src_sf.is_file() and not src_sf.is_symlink() and not dst_sf.exists():
                    imported.append(dst_sf)
                    link_file(src_sf, dst_sf)
                if lossless:
                    master = src_mp4.with_suffix(".master.mkv")
                    target = dst_mp4.with_suffix(".master.mkv")
                    if master.is_symlink() or not master.is_file() or master.stat().st_size <= 0:
                        raise ValueError(f"缺少第 {idx} 段无损母版")
                    if master != target and not target.exists():
                        imported.append(target)
                        link_file(master, target)
                n_frames = src_pcm.stat().st_size // 8000
                fl.write(f"file '{dst_mp4.name}'\nduration {n_frames / FPS:.9f}\n")
                with src_pcm.open("rb") as sp:
                    shutil.copyfileobj(sp, fp)
        tmp = cur_root / "joining_full.tmp.mp4"
        run(
            "-xerror", "-copyts", "-f", "concat", "-safe", "1", "-i", full_list,
            "-f", "s16le", "-ar", 48000, "-ac", 2, "-i", full_pcm,
            "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac",
            "-b:a", "256k", "-movflags", "+faststart", tmp,
        )
        publish_mp4(tmp, final_dest)
        for item in (full_list, full_pcm):
            try:
                item.unlink(missing_ok=True)
            except OSError:
                pass
        logging.info("[BUNNY 单段重抽] 已将重抽段与其余历史段落自动重拼为完整成片 (%d 段)", total_seg_count)
        return True
    except Exception as exc:
        # A failed full concat must leave a range-only directory. Never remove
        # the original history or the shots generated by this job.
        for new_link in imported:
            new_link.unlink(missing_ok=True)
        for temp in ("full_reassemble.ffconcat", "full_reassemble.pcm", "joining_full.tmp.mp4"):
            try:
                (cur_root / temp).unlink(missing_ok=True)
            except OSError:
                pass
        logging.warning("BUNNY 单段重拼完整成片跳过 (%s)", exc)
        return False


def _validate_scene_body(idx, body, scene):
    if not body or body.startswith(("&", "@")):
        raise ValueError(f"场记包第 {idx} 段（{scene.get('title', idx)}）请填写有效提示词")


def _inline_pack(text):
    if not isinstance(text, str) or not text.lstrip().startswith("{"):
        return None
    try:
        parsed = json.loads(text)
    except (ValueError, TypeError):
        return None  # ordinary script with a leading brace
    if not isinstance(parsed, dict) or parsed.get("format") != PACK_FORMAT:
        return None
    pack = normalize_pack_dict(parsed)
    if not pack:
        raise ValueError("场记包没有有效段落")
    return pack


def _preview_grid(unique_id, prompt, extra_pnginfo):
    # Deck does not own the song input. Inspect the connected H3 node without
    # evaluating the audio source or changing any existing widget positions.
    if isinstance(prompt, dict):
        for node in prompt.values():
            if not isinstance(node, dict) or node.get("class_type") != "BunnyCombatH3":
                continue
            values = node.get("inputs") or {}
            edge = values.get("plan")
            if isinstance(edge, (tuple, list)) and edge and str(edge[0]) == str(unique_id):
                return values.get("song") is None
    workflow = extra_pnginfo.get("workflow") if isinstance(extra_pnginfo, dict) else None
    if isinstance(workflow, dict):
        links = {}
        for link in workflow.get("links") or []:
            if isinstance(link, (tuple, list)) and len(link) >= 2:
                links[str(link[0])] = str(link[1])
            elif isinstance(link, dict):
                links[str(link.get("id"))] = str(link.get("origin_id"))
        for node in workflow.get("nodes") or []:
            if not isinstance(node, dict) or node.get("type") != "BunnyCombatH3":
                continue
            ports = {s.get("name"): s.get("link") for s in node.get("inputs", []) if isinstance(s, dict)}
            if links.get(str(ports.get("plan"))) == str(unique_id):
                return ports.get("song") is None
    return True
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
                export_quality=(quality.MODES, dict(default=quality.HIGH)),
                sampling_profile=(SAMPLING_PROFILES, dict(default="basic")),
            ),
            hidden=dict(unique_id="UNIQUE_ID", extra_pnginfo="EXTRA_PNGINFO", prompt="PROMPT"),
        )

    @classmethod
    def VALIDATE_INPUTS(cls, seed_mode="固定 Fixed", context_frames="5", sampling_profile="basic", **kwargs):
        if seed_mode not in (*SEED_MODES, "", None):
            return "请在画幅与规格台选择「固定」或「随机」种子模式。"
        if str(context_frames or "5") not in CONTEXT_CHOICES:
            return "续接帧数请选择 5 / 22 / 39 / 56。"
        if sampling_profile not in SAMPLING_PROFILES:
            return "请选择基础或进阶采样档位。 / Select Basic or Advanced sampling."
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
        prompt=None,
        export_quality="高质量 High",
        sampling_profile="basic",
    ):
        if sampling_profile not in SAMPLING_PROFILES:
            raise ValueError("无效采样档位 / Invalid sampling profile")
        if export_quality not in quality.MODES:
            raise ValueError("未识别导出画质，请在 02 重新选择。")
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
        grid_preview = _preview_grid(unique_id, prompt, extra_pnginfo)
        pack_obj = _inline_pack(script)
        if pack_obj:
            segs = pack_obj["segments"]
            s_idx, e_idx = parse_range(str(shot_range or "").strip(), len(segs))
            rows_preview = list(timeline_from_segments(segs, sec_val, 1, len(segs), ctx_str, grid_preview, validate_bodies=False))
            e_idx = _extend_continuous_range(rows_preview, s_idx, e_idx)
            shots_preview = rows_preview[s_idx - 1:e_idx]
            for row in shots_preview:
                _validate_scene_body(row[0], row[5], row[6])
            preview_target_frames = max((int(row[4]) for row in shots_preview), default=max(5, round(sec_val * FPS) + 1))
        else:
            blocks_preview = split_script_blocks(script)
            if blocks_preview:
                s_idx, e_idx = parse_range(str(shot_range or "").strip(), len(blocks_preview))
                rows_preview = list(timeline(script, sec_val, 120.0, 1, len(blocks_preview), ctx_str, grid_preview))
                e_idx = _extend_continuous_range(rows_preview, s_idx, e_idx)
                shots_preview = rows_preview[s_idx - 1:e_idx]
                preview_target_frames = max((int(row[4]) for row in shots_preview), default=max(5, round(sec_val * FPS) + 1))
            else:
                preview_target_frames = max(5, round(sec_val * FPS) + 1)
        plan_out = dict(
            export_quality=export_quality,
            sampling_profile=sampling_profile,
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
        requested_low = bool(plan.get("low_vram", False))
        vram_gb = _total_vram_gb()
        auto_low = (0.0 < vram_gb <= 16.5 and "MiniMaxLowVRAMAttention" in nodes.NODE_CLASS_MAPPINGS)
        low = requested_low or auto_low
        if auto_low and not requested_low:
            logging.info("[BUNNY 低显存] %.1f GiB 自动启用 8 组注意力分块", vram_gb)
        elif 0.0 < vram_gb <= 16.5 and not requested_low:
            logging.warning("[BUNNY 低显存] 未找到 MiniMaxLowVRAMAttention；仍启用分阶段卸载，但无法自动分块，请降低 MP/时长或补齐节点")
        engine = capability()
        sol = bool(plan.get("sol", False) and engine["sol"])
        engine.update(requested=bool(plan.get("sol", False)), active=sol, low=low, low_auto=auto_low, base_seed=base_seed)
        if plan.get("sol") and not sol:
            engine["fallback_reason"] = "native_unavailable"
            logging.warning("BUNNY native SOL unavailable on this ComfyUI/GPU; using standard attention")
        profile = plan.setdefault("export_quality", quality.HIGH)
        if profile not in quality.CRF:
            raise ValueError("无效的导出画质")
        tile, overlap, crf = 256, 64, quality.CRF[profile]
        lossless = plan.get("export_quality") == "无损 Lossless"
        context = str(plan.get("context_frames", "5"))
        if context not in CONTEXT_CHOICES:
            context = "5"
        default_sec = float(plan.get("default_sec", 5.0))
        timing = "自动"
        reuse_shots = True
        global_recipe = plan["recipe"]
        methods = ["er_sde", "euler"]
        sampling_profile = plan.setdefault("sampling_profile", "basic")
        sg = schedule(sampling_profile)
        engine.update(sampling_profile=sampling_profile, sampling_steps=[len(t) - 1 for t in sg])
        global_stacks = resolve(global_recipe)
        a, b = map(int, plan["aspect"].split(":"))
        scale = math.sqrt(plan["mp"] * 1e6 / (a * b))
        w, h = [max(128, 32 * round(x * scale / 32)) for x in (a, b)]
        grid = song is None and timing.startswith("自动")
        pack_obj = normalize_pack_dict(plan.get("pack")) if isinstance(plan.get("pack"), dict) else None
        if pack_obj is None and isinstance(plan.get("script"), str) and plan["script"].lstrip().startswith("{"):
            pack_obj = _inline_pack(plan["script"])

        global_refs = refs_from(kw)
        if pack_obj:
            segs = pack_obj["segments"]
            total_seg_count = len(segs)
            start, end = parse_range(plan.get("shot_range", ""), total_seg_count)
            all_rows = list(timeline_from_segments(segs, default_sec, 1, total_seg_count, context, grid, validate_bodies=False))
            requested_end = end
            end = _extend_continuous_range(all_rows, start, end)
            shots = all_rows[start - 1:end]
            for row in shots:
                _validate_scene_body(row[0], row[5], row[6])
        else:
            blocks = split_script_blocks(plan["script"])
            if not blocks:
                raise ValueError("脚本为空，请先在导演台填写分镜提示词")
            total_seg_count = len(blocks)
            start, end = parse_range(plan.get("shot_range", ""), total_seg_count)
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
            all_rows = [(*row, inline_seg_map.get(row[0])) for row in timeline(plan["script"], default_sec, 120., 1, total_seg_count, context, grid)]
            requested_end = end
            end = _extend_continuous_range(all_rows, start, end)
            shots = all_rows[start - 1:end]
        # Compute once from actual slots. A missing file in an unrelated draft
        # invalidates history reuse but must not block an independent range.
        file_memo, tensor_memo, scene_refs = {}, {}, {}
        for row in all_rows:
            try:
                scene_refs[row[0]] = _scene_ref_plan(row, global_refs, file_memo, tensor_memo)
            except (ValueError, OSError) as exc:
                if start <= row[0] <= end:
                    raise ValueError(f"第 {row[0]} 段素材校验未通过：{exc}") from None
                scene_refs[row[0]] = dict(signature=None)

        if end != requested_end:
            logging.info("[BUNNY 重抽] 所选 %d-%d 段会影响后续续接，实际运行 %d-%d 段", start, requested_end, start, end)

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
        needs_motion = grid and any(row[3] and all_rows[row[0]-2][4] ==
                                    all_rows[row[0]-2][2] + all_rows[row[0]-2][3] for row in shots)
        if needs_motion and "MiniMaxH3MotionContext" not in nodes.NODE_CLASS_MAPPINGS:
            raise ValueError("请加载 ComfyUI-H3-Motion-Context")
        # Resolve actual SOL status before cache/history matching. ModelPatcher clones do not load weights.
        base_engine = engine_model(model, low, sol, engine)
        sol = bool(engine["active"])
        parent = Path(folder_paths.get_output_directory()) / "BUNNY_Combat"
        root = parent / (time.strftime("%Y%m%d_%H%M%S_") + uuid.uuid4().hex[:10])
        root.mkdir(parents=True)
        cache = parent / "index"
        cache.mkdir(exist_ok=True)
        sig = [[round(x, 8) for x in t.tolist()] for t in sg]
        common = digest(["combat.3.5.4.solguard.sigma", low, sol, engine.get("fallback_reason"), engine["kitchen"], models_key(prompt, unique_id),
                         methods, sig, w, h, tile, overlap, crf, context, grid, plan.get("export_quality", ""),
                         "MiniMaxChunkFeedForward" in nodes.NODE_CLASS_MAPPINGS,
                         bool(low or 0.0 < vram_gb <= 28.5)])
        history_manifest = _history_manifest(all_rows, w, h, context, grid, global_refs, song, pack_obj,
                                             scene_refs=scene_refs, plan=plan, output_key=common)
        mismatch = {}
        history_root = _select_history_run(parent, root, history_manifest, start, end, mismatch)
        if start > 1 and _needs_previous(shots[0]) and history_root is None:
            mismatch_hint = f"候选历史从第 {mismatch['shot']} 段起与当前输入不同。" if mismatch else ""
            raise ValueError(f"第 {start} 段需要上段尾帧，但找不到兼容的完整历史。{mismatch_hint}请先运行全片建立基线，再按范围重抽；不会自动切镜。")
        is_partial_range = (start > 1 or end < total_seg_count)
        force_reroll = bool(str(plan.get("shot_range", "") or "").strip())
        reroll_salt = secrets.randbelow(2 ** 47 - 1) + 1 if force_reroll else 0
        lock_seed = (base_seed + reroll_salt) % (2 ** 48) if force_reroll else base_seed
        engine.update(lock_seed=lock_seed, effective_base_seed=lock_seed)
        actual_seeds = {}
        job_artifacts = {}
        if history_root:
            previous = json.loads((history_root / "recipe.json").read_text("utf-8"))
            actual_seeds.update(previous.get("actual_seeds") or {})
        for row in shots:
            scene = row[6] or {}
            seed = int(scene["seed"]) if scene.get("seed") is not None else base_seed + row[0] - 1
            actual_seeds[str(row[0])] = (seed + reroll_salt) % (2 ** 48) if force_reroll else seed
        actual_seed_ids = {str(row[0]): row[6]["id"] for row in all_rows
                           if str(row[0]) in actual_seeds and row[6] and row[6].get("id")}
        atomic(root / "LoRA.json", global_recipe)
        atomic(
            root / "recipe.json",
            dict(
                engine=engine,
                plan=plan,
                actual_seeds=actual_seeds,
                actual_seed_ids=actual_seed_ids,
                history_manifest=history_manifest,
                history_source=history_root.name if history_root else None,
                requested_range=[start, requested_end],
                actual_range=[start, end],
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
        notify(unique_id, dict(reset=True, count=len(shots), base_seed=base_seed, lock_seed=lock_seed, engine=engine.copy()))
        if is_partial_range and history_root is None:
            logging.warning("[BUNNY 重抽] 未找到同项目完整历史；仅生成所选范围，不拼接外部影片。旧版本历史请先在本版重建完整成片。")
        total = hits = 0
        state = None
        prev_tail_frame = None
        models = None
        active_stacks = None
        chain = ""
        frames = latent = audio = guide_audio = active_refs = carry = guide = voice = None
        try:
            for j, (i, at, n, ctx, length, body, seg) in enumerate(shots, 1):
                nodes.before_node_execution()
                if j > 1:
                    # Also covers cache-hit segments and CONTINUE, after previous temporaries have left scope.
                    purge_vram_and_ram(f"段{i}·续接前显存检查与缓存释放", unload_models=False, trim_ram=False)
                if not ctx:
                    state = None
                elif j == 1 and state is None and i > 1:
                    # Single-segment / partial-range reroll starting at shot i > 1: restore tail context & canonical chain of shot i-1!
                    prev_st, prev_chain = _load_latest_prev_state(parent, root, i - 1, w, h, ctx, history_root)
                    if prev_st is not None:
                        state = prev_st
                        chain = prev_chain
                    else:
                        raise ValueError(f"第 {i - 1} 段尾帧不可用，无法续接第 {i} 段。请先运行全片建立基线。")
                if j == 1 and i > 1 and not chain and history_root is not None:
                    prev_check = history_root / f"shot_{i - 1:04d}.safetensors"
                    if prev_check.is_file() and not prev_check.is_symlink():
                        chain = _file_sha256(prev_check)
                keep = max((x for x in (5, 22, 39, 56) if x <= min(int(context), n)), default=min(5, max(1, n)))
                seed = actual_seeds[str(i)]
                last = j == len(shots)
                progress = last or j % preview_every == 0
                guide_audio = slice_audio(song, at - ctx, length) if song else None
                seg_recipe = seg_recipe_map[i]
                seg_stacks = seg_stacks_map[i]
                seg_custom_lora = bool(isinstance(seg, dict) and seg.get("recipe"))

                is_pack_seg = isinstance(seg, dict) and ("pictures" in seg or "audios" in seg)
                seg_pics = (seg.get("pictures") or []) if seg else []
                seg_auds = (seg.get("audios") or []) if seg else []
                ref_spec = scene_refs[i]
                ref_digest = digest([ref_spec["signature"], chain if ref_spec["tail"] else ""])

                key = digest([common, i, body, at, n, ctx, length, seed, ref_digest, seg_stacks, guide_audio, chain if ctx else "cut"])
                index = cache / (key + ".json")
                hit = reuse(index, parent, i, n, lossless=lossless) if reuse_shots and not force_reroll else None
                if force_reroll:
                    logging.info("[BUNNY 重抽] 第 %d 段使用新种子 %d，跳过旧缓存", i, seed)
                if ctx and (not isinstance(state, dict) or ("video" not in state and "frames" not in state)):
                    raise RuntimeError(f"第 {i} 段续接需要 {ctx} 帧，但上段没有可用上下文；不会降级为切镜。")
                if ctx and "frames" in state and len(state["frames"]) < ctx:
                    raise RuntimeError(f"第 {i} 段续接需要 {ctx} 帧，但上段仅保留 {len(state['frames'])} 帧")
                mode = "切镜" if not ctx else "AV latent" if (isinstance(state, dict) and "video" in state) else "母带锁拍" if song else "原帧"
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
                    lock_seed=lock_seed,
                    join=mode,
                    reused=bool(hit),
                )
                logging.info("BUNNY Combat %s", info)
                notify(unique_id, dict(status=info))
                begin = time.monotonic()
                total += n
                if hit:
                    files, state, shot_artifacts = hit
                    prev_tail_frame = None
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
                        models = tuple(patched(base_engine, seg_stacks))
                        active_stacks = seg_stacks
                    carry = guide = None
                    if ctx:
                        if "video" in state:
                            carry = dict(**state, n=ctx)
                        else:
                            guide = state["frames"][-ctx:].float()
                            if not song:
                                guide_audio = dict(waveform=state["wave"], sample_rate=int(state["rate"].item()))
                    # On-demand load only the assets needed by THIS segment, then free immediately after render!
                    has_pic_tag = bool(re.search(r"<Picture\s+\d+>", body, re.I))
                    has_aud_tag = bool(re.search(r"<Audio\s+\d+>", body, re.I))
                    active_refs = dict(
                        ref_images=(global_refs["ref_images"] if (not is_pack_seg or has_pic_tag) else {}),
                        ref_audios=(global_refs["ref_audios"] if (not is_pack_seg or has_aud_tag) else {}),
                        ref_videos=global_refs["ref_videos"],
                        ref_video_audios=global_refs["ref_video_audios"],
                    )
                    if seg_pics:
                        pic_ids = ref_spec["pics"]
                        active_refs["ref_images"] = {
                            f"ref_image_{k - 1}": (
                                _extract_prev_tail_image(prev_tail_frame, state, parent, root, i - 1, w, h, i, history_root)
                                if _is_tail_placeholder(seg_pics[k - 1])
                                else _load_seg_image(seg_pics[k - 1])
                            )
                            for k in pic_ids
                        }
                    if seg_auds:
                        aud_ids = ref_spec["auds"]
                        active_refs["ref_audios"] = {f"ref_audio_{k - 1}": _load_seg_audio(seg_auds[k - 1]) for k in aud_ids}
                    frames, latent = render(*models, clip, video_vae, audio_vae, active_refs, body, w, h, length, guide, guide_audio, seed, sg, methods, tile, overlap, carry, shot_no=i, low_vram=low)
                    del active_refs
                    del carry, guide, state
                    if len(frames) < ctx + n or frames.shape[1:3] != (h, w):
                        raise ValueError(f"H3 解码帧数或尺寸不符 {frames.shape}")
                    prev_tail_frame = _cpu_owned_tensor(frames[ctx + n - 1:ctx + n], torch.float32)
                    # Step 4 done -> Unload VideoVAE before AudioVAE decode!
                    purge_vram_and_ram(f"段{i}·步4视频解码完成->卸VideoVAE进音频解码", unload_models=True, trim_ram=False)
                    audio = slice_audio(song, at, n) if song else slice_audio(nodes_audio.vae_decode_audio(audio_vae, latent), ctx, n)
                    if grid and length == ctx + n:
                        v, z = latent["samples"].unbind()
                        state = dict(video=_cpu_owned_tensor(v), audio=_cpu_owned_tensor(z))
                        del v, z
                    else:
                        state = dict(frames=_cpu_owned_tensor(frames[ctx + n - keep:ctx + n], torch.float16))
                        if not song:
                            voice = slice_audio(audio, n - keep, max(1, keep - 2))
                            state.update(wave=_cpu_owned_tensor(voice["waveform"]), rate=torch.tensor(voice["sample_rate"], device="cpu"))
                            del voice
                    del latent
                    part, acc = mux(root, i, frames[ctx:ctx + n], pcm(audio, n), total, progress, crf)
                    del frames, audio
                    check = root / f"shot_{i:04d}.safetensors"
                    save_file(state, str(check))
                    files = [part, part.with_suffix(".pcm"), check]
                    if lossless:
                        master = part.with_suffix(".master.mkv")
                        if not master.is_file() or master.is_symlink() or master.stat().st_size <= 0:
                            raise RuntimeError(f"第 {i} 段无损母版没有成功写出")
                        files.append(master)
                    shot_artifacts = _output_integrity(files)
                    atomic(index, dict(run=root.name, artifacts=shot_artifacts,
                                       stats=[[p.stat().st_size, p.stat().st_mtime_ns] for p in files]))
                job_artifacts.update(shot_artifacts)
                chain = shot_artifacts[files[2].name][1]
                guide_audio = None
                # Every segment (including a cache hit) reaches the same release boundary.
                info["cleanup"] = purge_vram_and_ram(f"段{i}·步5本段完成->全清显存与内存准备下一段", unload_models=True, trim_ram=True)
                info.update(stat(), elapsed=round(time.monotonic() - begin, 2), total=total, hits=hits)
                info["generated_total"] = total
                event = dict(status=info, current=metadata(part))
                if acc:
                    event["cumulative"] = metadata(acc)
                if last:
                    final = root / "BUNNY_FULL.mp4"
                    reassembled = bool(is_partial_range and _try_reassemble_full_film(parent, root, total_seg_count, w, h, final, history_root, lossless=lossless))
                    if not reassembled:
                        if is_partial_range:
                            final = root / f"BUNNY_RANGE_{start:04d}-{end:04d}.mp4"
                        link_file(acc, final)
                    event["range_only"] = bool(is_partial_range and not reassembled)
                    event["requested_range"] = [start, requested_end]
                    event["actual_range"] = [start, end]
                    if reassembled:
                        info["total"] = sum(row[2] for row in all_rows)
                        job_artifacts = {**previous["artifacts"], **job_artifacts}
                    elif history_root:
                        actual_seeds = {str(row[0]): actual_seeds[str(row[0])] for row in shots}
                        actual_seed_ids = {k: v for k, v in actual_seed_ids.items() if k in actual_seeds}
                    info.update(actual_seeds=actual_seeds, actual_seed_ids=actual_seed_ids)
                    event.update(actual_seeds=actual_seeds, actual_seed_ids=actual_seed_ids)
                    event["final"] = metadata(final)
                    if crf == 0:
                        event["master"] = metadata(_assemble_master(root, final))
                    record = json.loads((root / "recipe.json").read_text("utf-8"))
                    record.update(actual_seeds=actual_seeds, actual_seed_ids=actual_seed_ids, artifacts=job_artifacts)
                    atomic(root / "recipe.json", record)
                    all_mp4s = sorted(root.glob("shot_*.mp4"))
                    event["all_shots"] = [
                        dict(shot=int(re.search(r"(\d+)", sp.stem).group(1)), file=metadata(sp))
                        for sp in all_mp4s
                        if re.search(r"(\d+)", sp.stem)
                    ]
                    if force_reroll:
                        event["rerolled_shot"] = i
                    for item in ("track.pcm", "list.ffconcat"):
                        try:
                            (root / item).unlink(missing_ok=True)
                        except OSError:
                            pass
                logging.info("BUNNY 完成 %s", info)
                with (root / "run.jsonl").open("a", encoding="utf8") as f:
                    print(json.dumps(info, ensure_ascii=False), file=f)
                notify(unique_id, event)
        finally:
            models = None
            base_engine = None
            active_stacks = None
            state = None
            prev_tail_frame = None
            global_refs = None
            # On sampler/decode error, locals survive into finally. Drop them before clearing.
            frames = latent = audio = guide_audio = active_refs = carry = guide = voice = None
            kw.clear()
            song = None
            purge_vram_and_ram("全片运行结束->最终显存与内存全清", unload_models=True, trim_ram=True)
            schedule_post_run_free()
        return dict(ui=dict(bunny=[event]), result=(str(final),))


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
            raise ValueError("场记包没有有效段落，请检查 JSON 格式与 segments")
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
            norm = normalize_pack_dict(json.loads(pack_in))
            if not norm:
                raise ValueError("输入的场记包没有有效段落")
            return (json.dumps(norm, ensure_ascii=False, separators=(",", ":")),)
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
        event = dict(final=metadata(p), range_only=p.name.startswith("BUNNY_RANGE_"))
        shots = sorted(run_dir.glob("shot_*.mp4"))
        last_status = None
        log_file = run_dir / "run.jsonl"
        if log_file.is_file():
            lines = [ln.strip() for ln in log_file.read_text("utf-8", "replace").splitlines() if ln.strip()]
            if lines:
                try:
                    last_status = json.loads(lines[-1])
                    event["status"] = last_status
                except Exception:
                    last_status = None
        if shots:
            event["all_shots"] = [
                dict(shot=int(re.search(r"(\d+)", sp.stem).group(1)), file=metadata(sp))
                for sp in shots
                if re.search(r"(\d+)", sp.stem)
            ]
        _restore_film_state(event, run_dir, shots)
        acc = sorted(run_dir.glob("through_*.mp4"))
        if acc:
            event["cumulative"] = metadata(acc[-1])
        notify(unique_id, event)
        return dict(ui=dict(bunny=[event]), result=(str(p),))


class MemoryCleanDeck:
    CATEGORY = "BUNNY / Combat"
    FUNCTION = "clean"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("成片路径",)

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    @classmethod
    def INPUT_TYPES(cls):
        return dict(
            required=dict(
                video_path=("STRING", dict(forceInput=True)),
            ),
            optional=dict(
                unload_models=("BOOLEAN", dict(default=True, label_on="卸载驻留模型 ON", label_off="仅清缓存 OFF")),
                trim_ram=("BOOLEAN", dict(default=True, label_on="回收系统内存 ON", label_off="跳过 OFF")),
            ),
        )

    def clean(self, video_path, unload_models=True, trim_ram=True):
        purge_vram_and_ram("画布清理节点->成片交接全清", unload_models=bool(unload_models), trim_ram=bool(trim_ram))
        schedule_post_run_free()
        return (str(video_path or ""),)


NODE_CLASS_MAPPINGS = {
    "BunnyCombatH3": Infinity,
    "BunnyCombatDeck": Deck,
    "BunnyCombatPack": PackDeck,
    "BunnyCombatScript": ScriptDeck,
    "BunnyCombatLoRA": LoraDeck,
    "BunnyCombatPlayer": PlayerDeck,
    "BunnyCombatMemoryClean": MemoryCleanDeck,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "BunnyCombatH3": "BUNNY · H3 渲染核心",
    "BunnyCombatDeck": "BUNNY · 画幅与规格台",
    "BunnyCombatPack": "BUNNY · 智能体场记包",
    "BunnyCombatScript": "BUNNY · 素材与脚本",
    "BunnyCombatLoRA": "BUNNY · LORA配方台",
    "BunnyCombatPlayer": "BUNNY · 最终成片",
    "BunnyCombatMemoryClean": "BUNNY · 显存与内存清理",
}
