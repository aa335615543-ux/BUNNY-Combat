# `BUNNY.Pack/1` 开放场记包协议规范

本协议为 100% 开放、无专有二进制头的标准 ZIP 归档协议（推荐扩展名 `.bunnypack.zip`，普通 `.zip` 亦完全兼容），可由任何语言（Python / Node.js / Bash / Rust / Go）生成并直接拖入 ComfyUI `BunnyCombatPack`（`00 · 智能体场记包`）节点解包分工。

## 1. 压缩包内部目录结构

```text
<片名>.bunnypack.zip
├── manifest.json                 # UTF-8 编码，描述全片标题与每段素材/提示词分工
└── assets/                       # 按内容 SHA256 前 12 位去重存放的所有图片与音频
    ├── 8f3a1c902b1e_hero.png
    ├── 4d21e77a09c3_temple.jpg
    ├── c901ab23ef45_part1_tail.png
    └── 77e2a109bc88_clash.wav
```

## 2. `manifest.json` 标准字段定义

```json
{
  "format": "BUNNY.Pack/1",
  "title": "雪山神庙决战",
  "segments": [
    {
      "id": "seg_1",
      "title": "第 1 段 · 暴雪对峙",
      "duration": 5.0,
      "mode": "cut",
      "prompt": "本段完整 H3 提示词正文（其中 <Picture 1> 对应下方 pictures[0]，<Picture 2> 对应 pictures[1]）",
      "pictures": [
        "assets/8f3a1c902b1e_hero.png",
        "assets/4d21e77a09c3_temple.jpg"
      ],
      "audios": []
    },
    {
      "id": "seg_2",
      "title": "第 2 段 · 破柱斩击",
      "duration": 10.0,
      "mode": "continue",
      "prompt": "第二段完整提示词正文（<Picture 1> 对应下方 pictures[0] 尾帧图，<Picture 2> 对应 pictures[1] 主角图，<Audio 1> 对应 audios[0]）",
      "pictures": [
        "assets/c901ab23ef45_part1_tail.png",
        "assets/8f3a1c902b1e_hero.png"
      ],
      "audios": [
        "assets/77e2a109bc88_clash.wav"
      ]
    }
  ]
}
```

## 3. 字段约束与容错兼容规则

| 字段 | 类型 | 必填 | 约束与说明 |
| :--- | :--- | :--- | :--- |
| `format` | `string` | 是 | 固定为 `"BUNNY.Pack/1"` |
| `title` | `string` | 否 | 场记包显示名称（1–80 字符） |
| `segments` | `array` | 是 | 按播放顺序排列的分段数组（兼容别名 `shots` / `parts`） |
| `segments[].title` | `string` | 否 | 分段短标题，默认 `"第 N 段"` |
| `segments[].duration` | `number` | 是 | 本段生成时长（秒），范围 `0.5` – `15.0`（兼容别名 `seconds` / `sec`） |
| `segments[].mode` | `string` | 是 | `"cut"`（硬切新镜头，第 1 段强制为 `"cut"`）或 `"continue"`（续接上段尾帧运动上下文） |
| `segments[].prompt` | `string` | 是 | 本段提示词全文（也可通过包内相对路径 `prompt_file` 引用独立文本文件） |
| `segments[].pictures` | `string[]` | 否 | 包内图片相对路径列表，最多 9 张，按数组顺序依次映射为本段的 `<Picture 1>` 至 `<Picture 9>`。支持 `.png/.jpg/.jpeg/.webp/.bmp/.gif/.tif/.tiff/.avif` |
| `segments[].audios` | `string[]` | 否 | 包内音频相对路径列表，最多 3 条，按数组顺序依次映射为本段的 `<Audio 1>` 至 `<Audio 3>`。支持 `.wav/.mp3/.flac/.m4a/.ogg/.aac` |
| `segments[].lora` | `string` | 否 | 本段期望绑定的云端配方书架名称（如 `"BUNNY 武戏"`，不区分大小写与空格/下划线）。若书架存在同名配方则自动绑定为该段专属 LoRA；若未找到或省略则安全回退为「跟随全局配方」（不报错阻断） |
| `segments[].lora_file` | `string` | 否 | 包内随附的 `.bunnylora` 配方文件相对路径（如 `"assets/xxx.bunnylora"`），解包后直接内嵌绑定为该段专属 LoRA |
| `segments[].recipe` | `object` | 否 | 直接内嵌的标准 `BUNNY.LoRA/1` 配方 JSON 对象（优先级最高；省略 `lora` / `lora_file` / `recipe` 时该段默认跟随画布全局 LoRA） |

## 4. 免 `manifest.json` 文件夹直压兼容模式

若在无脚本环境下手工打包，也可不写 `manifest.json`，直接按自然序子文件夹压缩为 `.zip`：
- `01_5s_cut/` 内放 1 个提示词文件（`.md` 或 `.txt`）+ `P1_xxx.png`、`P2_xxx.jpg`；
- `02_10s_continue/` 内放 1 个提示词文件 + 本段图片与音频；
拖入 `00 · 智能体场记包` 节点后，后端会自动从文件夹名识别时长与 `cut/continue` 模式，并按文件名自然序自动绑定 `P1..Pn` 与 `A1..An`。
