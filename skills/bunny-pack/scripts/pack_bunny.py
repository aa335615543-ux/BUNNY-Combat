#!/usr/bin/env python3
"""
BUNNY Universal Agent Packager (BUNNY.Pack/1)
100% Python 3 Standard Library - Zero third-party dependencies.
Works in Antigravity, Claude Code, Codex, Cursor, ChatGPT Code Interpreter, Gemini, Windows/macOS/Linux.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

PACK_FORMAT = "BUNNY.Pack/1"
LORA_FORMAT = "BUNNY.LoRA/1"
IMG_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".avif"}
AUD_EXTS = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac"}
LORA_TAG_RE = re.compile(
    r"@lora\s*:\s*([^@\r\n]{1,80}?)\s*@|[\[\【]\s*lora\s*[:：]\s*([^\]\】\r\n]{1,80}?)\s*[\]\】]",
    re.I,
)
LEAD_META_RE = re.compile(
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


def _pull_inline_lora(text: str) -> tuple[str | None, str]:
    s = str(text or "")
    m_lead = LEAD_META_RE.match(s)
    if not m_lead:
        return None, s
    head = m_lead.group(0)
    found = None
    for m in LORA_TAG_RE.finditer(head):
        val = (m.group(1) or m.group(2) or "").strip()
        if val:
            found = val
    if not found:
        return None, s
    clean_head = LORA_TAG_RE.sub("", head)
    return found, (clean_head + s[m_lead.end():]).lstrip()


def _validate_lora_recipe(obj: dict, label: str) -> dict:
    if not isinstance(obj, dict) or obj.get("format") != LORA_FORMAT:
        raise ValueError(f"{label}不是有效的 {LORA_FORMAT} 配方 JSON")
    name = str(obj.get("name") or "").strip()
    rows = obj.get("rows")
    if not name or not isinstance(rows, list) or not rows:
        raise ValueError(f"{label}配方缺少有效的 name 或 rows 列表")
    return obj


def _safe_stem(name: str) -> str:
    s = re.sub(r"[^\w.\-\u4e00-\u9fff]+", "_", Path(name).stem).strip("._")[:36]
    return s or "asset"


def _natural_key(s: str):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", str(s))]


def _parse_folder_hint(folder_name: str, idx: int) -> tuple[float, str]:
    dur = 5.0
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:s|sec|秒)\b", folder_name, re.I)
    if m:
        dur = max(0.5, min(15.0, float(m.group(1))))
    if idx == 1 or re.search(r"(?:^|[_\-\s])(cut|切镜)(?:$|[_\-\s])", folder_name, re.I):
        mode = "cut"
    else:
        mode = "continue"
    return dur, mode


def split_full_script(raw_text: str, default_sec: float = 5.0, shared_pictures: list[str] | None = None) -> list[dict]:
    """Auto-split `===` / `---` infinite continuation script (`&1.5& @cut@ ... === &1.5& @continue@ ...`)."""
    text = str(raw_text or "").lstrip("\ufeff").replace("\r\n", "\n").strip()
    if not text:
        raise ValueError("全片提示词文本为空")
    sep = re.compile(r"(?:^|\n)[ \t]*(?:={3,}[ \t]*([^\n=]*?)[ \t]*={3,}|={3,}|-{3,})[ \t]*(?=\n|$)")
    matches = list(sep.finditer(text))
    blocks: list[tuple[str, str]] = []
    if not matches:
        if "===" in text:
            blocks = [("", p) for p in text.split("===") if p.strip()]
        else:
            blocks = [("", text)]
    else:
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

    out = []
    for idx, (header, part) in enumerate(blocks, 1):
        sec = None
        mode = None
        lora_name = None
        if header:
            for lm in LORA_TAG_RE.finditer(header):
                lv = (lm.group(1) or lm.group(2) or "").strip()
                if lv:
                    lora_name = lv
            clean_hdr = LORA_TAG_RE.sub(" ", header)
            hm = re.search(r"&\s*(\d+(?:\.\d+)?)\s*([bB]?)\s*&|(\d+(?:\.\d+)?)\s*(s|sec|秒|b|拍)\b", clean_hdr, re.I)
            if hm:
                val = float(hm.group(1) or hm.group(3))
                u = (hm.group(2) or hm.group(4) or "s").lower()
                sec = val * (0.5 if u in ("b", "拍") else 1.0)
            if re.search(r"@cut@|切镜|\bcut\b", clean_hdr, re.I):
                mode = "cut"
            elif re.search(r"@continue@|续接|\bcontinue\b", clean_hdr, re.I):
                mode = "continue"

        body = part.strip()
        for _ in range(6):
            prev = body
            dm = re.match(r"^\s*(?:&\s*(\d+(?:\.\d+)?)\s*([bB]?)\s*&|[\[\【]\s*(\d+(?:\.\d+)?)\s*(s|sec|秒|b|拍)?\s*[\]\】])", body, re.I)
            if dm:
                val = float(dm.group(1) or dm.group(3))
                u = (dm.group(2) or dm.group(4) or "s").lower()
                sec = val * (0.5 if u in ("b", "拍") else 1.0)
                body = body[dm.end():].strip()
            mm = re.match(r"^\s*(?:@(cut|continue)@|[\[\【]\s*(切镜|cut|续接|continue)\s*[\]\】])", body, re.I)
            if mm:
                v = (mm.group(1) or mm.group(2)).lower()
                mode = "cut" if v in ("cut", "切镜") else "continue"
                body = body[mm.end():].strip()
            lm = LORA_TAG_RE.match(body)
            if lm:
                lv = (lm.group(1) or lm.group(2) or "").strip()
                if lv:
                    lora_name = lv
                body = body[lm.end():].strip()
            if body == prev:
                break

        seg_item = {
            "title": f"第 {idx} 段",
            "duration": round(max(0.5, min(15.0, sec if sec is not None else default_sec)), 2),
            "mode": "cut" if idx == 1 else (mode or "continue"),
            "prompt": body,
            "pictures": list(shared_pictures or []),
            "audios": [],
        }
        if lora_name:
            seg_item["lora"] = lora_name
        out.append(seg_item)
    return out


def build_pack_from_spec(spec: dict, out_zip: Path, base_dir: Path | None = None) -> dict:
    base = (base_dir or Path.cwd()).resolve()
    raw_segs = spec.get("segments") or spec.get("shots") or spec.get("parts") or []
    if not raw_segs and spec.get("full_script"):
        raw_segs = split_full_script(
            str(spec["full_script"]),
            float(spec.get("default_sec", 5.0)),
            list(spec.get("shared_pictures") or []),
        )
    if not isinstance(raw_segs, list) or not raw_segs:
        raise ValueError("场记清单缺少非空 segments 数组（或 full_script 全片脚本）")

    # Deduplicated asset pool: sha256 -> (archive_rel_path, bytes)
    asset_pool: dict[str, tuple[str, bytes]] = {}
    manifest_segs = []

    def register_asset(src_item: str, kind: str, seg_no: int) -> str:
        p = Path(src_item)
        if not p.is_absolute():
            p = (base / p).resolve()
        if not p.is_file():
            raise FileNotFoundError(f"第 {seg_no} 段找不到{kind}文件: {src_item} (解析路径: {p})")
        ext = p.suffix.lower()
        allowed = IMG_EXTS if kind == "图片" else AUD_EXTS
        if ext not in allowed:
            raise ValueError(f"第 {seg_no} 段{kind}格式不支持 ({ext}): {p.name}")
        data = p.read_bytes()
        if not data:
            raise ValueError(f"第 {seg_no} 段{kind}文件为空: {p}")
        sha = hashlib.sha256(data).hexdigest()
        if sha not in asset_pool:
            arc_rel = f"assets/{sha[:12]}_{_safe_stem(p.name)}{ext}"
            asset_pool[sha] = (arc_rel, data)
        return asset_pool[sha][0]

    def register_lora_file(src_item: str, label: str) -> tuple[str, str]:
        p = Path(src_item)
        if not p.is_absolute():
            p = (base / p).resolve()
        if not p.is_file():
            raise FileNotFoundError(f"{label}找不到 LoRA 配方文件: {src_item} (解析路径: {p})")
        raw = p.read_bytes()
        obj = _validate_lora_recipe(json.loads(raw.decode("utf-8-sig")), f"{label} ({p.name}) ")
        clean_bytes = json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8")
        sha = hashlib.sha256(clean_bytes).hexdigest()
        if sha not in asset_pool:
            arc_rel = f"assets/{sha[:12]}_{_safe_stem(p.name)}.bunnylora"
            asset_pool[sha] = (arc_rel, clean_bytes)
        return asset_pool[sha][0], str(obj["name"]).strip()

    pack_default_lora = spec.get("lora") or spec.get("lora_name")
    pack_default_lora_file = spec.get("lora_file")
    pack_default_recipe = spec.get("recipe")

    for idx, s in enumerate(raw_segs, 1):
        if not isinstance(s, dict):
            raise ValueError(f"第 {idx} 段定义必须是对象")
        prompt = str(s.get("prompt") or s.get("script") or s.get("text") or "").strip()
        pfile = s.get("prompt_file")
        if not prompt and pfile:
            pf = Path(pfile)
            if not pf.is_absolute():
                pf = (base / pf).resolve()
            if not pf.is_file():
                raise FileNotFoundError(f"第 {idx} 段找不到 prompt_file: {pfile}")
            prompt = pf.read_text("utf-8-sig").strip()
        inline_lora, prompt = _pull_inline_lora(prompt)
        prompt = prompt.strip()
        if not prompt:
            raise ValueError(f"第 {idx} 段提示词为空，请填写 prompt 或有效的 prompt_file")

        dur = float(s.get("duration", s.get("seconds", s.get("sec", 5.0))))
        if not (0.5 <= dur <= 15.0):
            raise ValueError(f"第 {idx} 段时长 {dur}s 超出允许范围 (0.5–15.0s)")

        mode_in = str(s.get("mode", "cut" if idx == 1 else "continue")).strip().lower()
        mode = "cut" if (idx == 1 or mode_in in ("cut", "切镜", "hard_cut")) else "continue"

        raw_pics = list(s.get("pictures") or s.get("images") or [])
        raw_auds = list(s.get("audios") or s.get("voices") or [])
        if len(raw_pics) > 9:
            raise ValueError(f"第 {idx} 段参考图超过 9 张上限 (当前 {len(raw_pics)} 张)")
        if len(raw_auds) > 3:
            raise ValueError(f"第 {idx} 段参考音频超过 3 条上限 (当前 {len(raw_auds)} 条)")

        # Validate <Picture N> & <Audio N> references inside prompt!
        pic_refs = sorted({int(k) for k in re.findall(r"<Picture\s+(\d+)>", prompt, re.I)})
        aud_refs = sorted({int(k) for k in re.findall(r"<Audio\s+(\d+)>", prompt, re.I)})
        bad_pics = [k for k in pic_refs if k < 1 or k > len(raw_pics)]
        if bad_pics:
            raise ValueError(
                f"第 {idx} 段提示词引用了 <Picture {bad_pics[0]}>，但该段 pictures 只配置了 {len(raw_pics)} 张图"
            )
        bad_auds = [k for k in aud_refs if k < 1 or k > len(raw_auds)]
        if bad_auds:
            raise ValueError(
                f"第 {idx} 段提示词引用了 <Audio {bad_auds[0]}>，但该段 audios 只配置了 {len(raw_auds)} 条音频"
            )

        arc_pics = [register_asset(str(x), "图片", idx) for x in raw_pics]
        arc_auds = [register_asset(str(x), "音频", idx) for x in raw_auds]

        seg_out = {
            "id": str(s.get("id") or f"seg_{idx}"),
            "title": str(s.get("title") or f"第 {idx} 段").strip()[:48],
            "duration": round(dur, 2),
            "mode": mode,
            "prompt": prompt,
            "pictures": arc_pics,
            "audios": arc_auds,
        }

        seg_rec = s.get("recipe") if s.get("recipe") is not None else pack_default_recipe
        seg_lfile = s.get("lora_file") if s.get("lora_file") is not None else pack_default_lora_file
        seg_lname = s.get("lora") or s.get("lora_name") or inline_lora or pack_default_lora

        if isinstance(seg_rec, dict):
            seg_out["recipe"] = _validate_lora_recipe(seg_rec, f"第 {idx} 段 ")
        elif isinstance(seg_lfile, str) and seg_lfile.strip():
            arc_lr, _ = register_lora_file(seg_lfile.strip(), f"第 {idx} 段 ")
            seg_out["lora_file"] = arc_lr
        elif isinstance(seg_lname, dict):
            seg_out["recipe"] = _validate_lora_recipe(seg_lname, f"第 {idx} 段 ")
        elif isinstance(seg_lname, str) and seg_lname.strip():
            cand = Path(seg_lname.strip())
            cand_full = cand if cand.is_absolute() else (base / cand).resolve()
            if cand.suffix.lower() in (".bunnylora", ".json") and cand_full.is_file():
                arc_lr, _ = register_lora_file(str(cand_full), f"第 {idx} 段 ")
                seg_out["lora_file"] = arc_lr
            else:
                seg_out["lora"] = seg_lname.strip()[:80]

        manifest_segs.append(seg_out)

    title = str(spec.get("title") or out_zip.stem.replace(".bunnypack", "") or "智能体场记包").strip()[:80]
    manifest = {
        "format": PACK_FORMAT,
        "title": title,
        "segments": manifest_segs,
    }

    out_zip = out_zip.resolve()
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
        for arc_rel, data in asset_pool.values():
            zf.writestr(arc_rel, data)

    return {
        "output": str(out_zip),
        "size_bytes": out_zip.stat().st_size,
        "unique_assets": len(asset_pool),
        "manifest": manifest,
    }


def spec_from_directory(root_dir: Path, title: str = "") -> dict:
    root = root_dir.resolve()
    if not root.is_dir():
        raise NotADirectoryError(f"找不到分段目录: {root}")
    subdirs = sorted([d for d in root.iterdir() if d.is_dir() and not d.name.startswith(".")], key=lambda p: _natural_key(p.name))
    if not subdirs:
        subdirs = [root]

    segments = []
    for folder in subdirs:
        files = sorted([f for f in folder.iterdir() if f.is_file() and not f.name.startswith(".")], key=lambda p: _natural_key(p.name))
        txts = [f for f in files if f.suffix.lower() in (".md", ".txt")]
        imgs = [f for f in files if f.suffix.lower() in IMG_EXTS]
        auds = [f for f in files if f.suffix.lower() in AUD_EXTS]
        loras = [f for f in files if f.suffix.lower() == ".bunnylora"]
        if not txts:
            continue
        idx = len(segments) + 1
        dur, mode = _parse_folder_hint(folder.name, idx)
        seg_d = {
            "title": folder.name if folder != root else f"第 {idx} 段",
            "duration": dur,
            "mode": mode,
            "prompt": txts[0].read_text("utf-8-sig").strip(),
            "pictures": [str(f) for f in imgs[:9]],
            "audios": [str(f) for f in auds[:3]],
        }
        if loras:
            seg_d["lora_file"] = str(loras[0])
        segments.append(seg_d)
    if not segments:
        raise ValueError(f"目录 {root} 下未找到任何含提示词 (.md/.txt) 的分段子目录")
    return {"title": title or root.name, "segments": segments}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="BUNNY Universal Agent Packager (.bunnypack.zip)")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--spec", type=Path, help="JSON 构建清单路径 (或 '-' 从标准输入读取)")
    group.add_argument("--dir", type=Path, help="按子文件夹组织的分段素材目录")
    group.add_argument("--script", type=Path, help="含 === / &1.5& / @cut@ / @continue@ 的全片提示词文件路径 (或 '-')")
    parser.add_argument("--pic", action="append", default=[], help="搭配 --script 使用：绑定到各段的参考图路径（可多次传入）")
    parser.add_argument("--out", type=Path, required=True, help="输出的 .bunnypack.zip 文件路径")
    parser.add_argument("--title", type=str, default="", help="可选覆盖场记包标题")
    args = parser.parse_args(argv)

    try:
        if args.spec:
            if str(args.spec) == "-":
                spec_obj = json.loads(sys.stdin.read())
                base_dir = Path.cwd()
            else:
                spec_path = args.spec.resolve()
                spec_obj = json.loads(spec_path.read_text("utf-8-sig"))
                base_dir = spec_path.parent
            if args.title:
                spec_obj["title"] = args.title
        elif args.script:
            raw_sc = sys.stdin.read() if str(args.script) == "-" else args.script.resolve().read_text("utf-8-sig")
            base_dir = Path.cwd() if str(args.script) == "-" else args.script.resolve().parent
            spec_obj = {
                "title": args.title or (args.out.stem.replace(".bunnypack", "")),
                "segments": split_full_script(raw_sc, 5.0, args.pic),
            }
        else:
            spec_obj = spec_from_directory(args.dir, args.title)
            base_dir = args.dir.resolve()

        res = build_pack_from_spec(spec_obj, args.out, base_dir)
        m = res["manifest"]
        total_sec = sum(s["duration"] for s in m["segments"])
        print(f"[BUNNY Pack OK] {res['output']} ({res['size_bytes']} bytes)")
        print(f"  标题: {m['title']} | 段数: {len(m['segments'])} 段 | 总长: {total_sec:.1f}s | 去重物理素材: {res['unique_assets']} 个")
        for i, s in enumerate(m["segments"], 1):
            lora_lbl = (
                f"★LoRA:{s['recipe']['name']}" if isinstance(s.get("recipe"), dict)
                else (f"★LoRA文件:{Path(s['lora_file']).name}" if s.get("lora_file")
                else (f"★LoRA书架:{s['lora']}" if s.get("lora") else "随全局LoRA"))
            )
            print(f"  - [{i:02d}] {s['title']} | {s['duration']}s | {s['mode']} | {len(s['pictures'])} 图 · {len(s['audios'])} 音 | {lora_lbl}")
        return 0
    except Exception as exc:
        print(f"[BUNNY Pack ERROR] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
