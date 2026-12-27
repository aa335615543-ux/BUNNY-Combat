---
name: bunny-pack
description: 【BUNNY智能体场记包 · 全平台通用】零专有依赖的多段视频素材、提示词与分段 LoRA 配方一键封包技能，为 ComfyUI「00 · 全片分段与场记包」(BunnyCombatPack) 生成标准 .bunnypack.zip 剧组包。支持每段独立配置专属参考图(P1–P9)、参考音频(A1–A3)、提示词、时长、切镜/续接及可选本段独立 LoRA 配方（书架名匹配或随包内嵌 .bunnylora，未指定默认跟随全局），自动完成跨段同素材 SHA256 去重与 <Picture N>/<Audio N> 引用完整性校验。兼容所有智能体（Antigravity / Claude Code / Codex / Cursor / ChatGPT / Gemini）及任意操作系统。
compatibility: Portable to any AI agent (local CLI or cloud sandbox) with standard file access or Python 3 stdlib — zero third-party pip packages, zero external API calls, zero proprietary runtime required.
version: 1.1.0
---

# BUNNY 智能体场记包封包规范（Universal Agent Pack · `BUNNY.Pack/1`）

当用户完成多段（或单段）H3 视频分镜提示词创作，并希望**将各段不同的参考图、参考音频与提示词打包成一个文件拖入 ComfyUI「00 · 智能体场记包」自动分工**时，按本技能执行。

## 核心边界与设计准则

1. **轻量专注与按需独立 LoRA**：场记包封装每段的**参考图（`P1–P9`）**、**参考音频（`A1–A3`）**、**本段提示词（`prompt`）**、**本段时长（`duration`，0.5–15s）**、**衔接模式（`mode`：`cut` 切镜 / `continue` 续接）**以及**可选的本段独立 LoRA 配方**；绝不篡改用户在 ComfyUI「02 · 画面规格」设定的画幅比例、分辨率与种子。LoRA 默认**跟随画布全局配方**，仅当某段显式指定 `"lora": "配方名"`（自动匹配云端书架，未找到安全回退全局）、`"lora_file": "xxx.bunnylora"`（随包携带）或段头写 `@lora:配方名@` 时才对该段启用独立配方。
2. **每段独立 `<Picture 1>` 命名空间**：每一段都拥有自己独立的 `pictures`（对应本段的 `<Picture 1>..<Picture 9>`）与 `audios`（对应本段的 `<Audio 1>..<Audio 3>`）。写多段提示词时，**每一段都可以直接从 `<Picture 1>` 自然编号**，无需手工跨段改写成 `<Picture 5>`、`<Picture 8>`。
3. **跨段复用自动去重**：若同一张主角图或场景图在多段中重复登场，打包器会按文件 `SHA256` 自动去重——压缩包内物理上只存 1 份，ComfyUI 解包后也只存 1 份。

---

## 标准工作流（任何智能体通用三步法）

### 第一步：核对每段素材与标签映射
按段落顺序列出清单，确保：
- 第 1 段 `mode` 固定为 `"cut"`；第 2 段起若画面动作连续无缝接力设为 `"continue"`，若换场/跳切设为 `"cut"`；
- 每段 `prompt` 正文中出现的最高 `<Picture K>` 编号 **必须 `<=` 该段 `pictures` 数组长度**；最高 `<Audio K>` 编号 **必须 `<=` 该段 `audios` 数组长度**。

### 第二步：调用零依赖标准库脚本一键封包（首选）
本技能内置纯 Python 3 标准库脚本 `scripts/pack_bunny.py`（**零第三方依赖**，Windows / macOS / Linux / 云端沙盒直接运行）：

#### 方式 A：通过 JSON 清单精准封包（推荐，支持跨段共享同一本地图片路径）
1. 编写临时构建清单 `build_spec.json`：
```json
{
  "title": "雪山神庙武戏",
  "segments": [
    {
      "title": "第 1 段 · 暴雪对峙",
      "duration": 5.0,
      "mode": "cut",
      "prompt": "subject_definitions:\n- <Subject 1>: 刀客，来自 <Picture 1>...\n...",
      "pictures": ["D:/assets/hero.png", "D:/assets/temple.jpg"],
      "audios": []
    },
    {
      "title": "第 2 段 · 破柱斩击",
      "duration": 10.0,
      "mode": "continue",
      "lora": "BUNNY 武戏",
      "prompt_file": "D:/prompts/part2_prompt.md",
      "pictures": ["D:/assets/part1_tail.png", "D:/assets/hero.png", "D:/assets/boss.png"],
      "audios": ["D:/assets/blade_clash.wav"]
    }
  ]
}
```
2. 执行打包与自动校验：
```bash
python "<本技能目录>/scripts/pack_bunny.py" --spec build_spec.json --out "./雪山神庙武戏.bunnypack.zip"
```

#### 方式 B：直接将 `===` 无限续接全片提示词自动拆段封包
若用户输入了形如 `&1.5& @cut@ ... === &1.5& @continue@ @lora:BUNNY 武戏@ ...` 的整篇多段续接提示词，打包器支持自动剥离每段的 `&时长&`、`@cut@/@continue@` 及可选 `@lora:配方名@` 并拆分为独立段落（也可在 `build_spec.json` 顶层传 `"full_script": "..."`）：
```bash
python "<本技能目录>/scripts/pack_bunny.py" --script full_prompt.md --out "./无限续接场记.bunnypack.zip"
```
*(注：用户也可直接将该 `===` 全片文本粘贴到 ComfyUI「00 · 全片分段与场记包」或「01 · 素材与脚本」框中一键自动拆段)*

#### 方式 C：直接扫描分段文件夹封包
若素材已按子目录（如 `01_5s_cut/`、`02_10s_continue/`）整理好：
```bash
python "<本技能目录>/scripts/pack_bunny.py" --dir "./my_shots_folder" --out "./成片场记.bunnypack.zip"
```

#### 方式 D：无 Python 环境时的纯协议直出
若当前智能体无 Python 运行权限，直接按 [references/pack-spec.md](references/pack-spec.md) 的 `BUNNY.Pack/1` 开放规范生成包含 `manifest.json` + `assets/*` 的 `.bunnypack.zip`。

### 第三步：交付给用户
向用户输出生成的 `.bunnypack.zip` 文件路径及一段清晰的段落分工表（段号、时长、切镜/续接、本段 `P1..Pn` 对应图名），提示用户：**直接将该 `.bunnypack.zip` 拖入 ComfyUI 左上角「00 · 智能体场记包」节点即可自动完成全部分段与素材绑定**。
