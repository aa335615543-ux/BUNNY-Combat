# BUNNY Combat | H3 模块化电影工作站

**不止无限续接，更重要的是让 LoRA 配方和整部影片的场记可以复用。**

BUNNY Combat 是面向 MiniMax H3 的 ComfyUI 自定义节点与工作流。把每次调好的 LoRA 配比、镜头提示词、参考素材和切镜/续接设置做成可复用的生产资产，而不是每次从头编辑节点。适用于武戏、动漫、文戏以及多段叙事视频。

[English](README_EN.md) | [下载配套 Skill ZIP](https://github.com/aa335615543-ux/BUNNY-Combat/raw/refs/heads/main/skills/bunny-pack-universal-skill.zip)

**联合创作：[四只兔子 / FourBunny](https://space.bilibili.com/49344623) × [北川疯_BCFeng](https://space.bilibili.com/13295626)**

## V3.5.1 更新（2026-12-30）

- **纯文生兼容**：没有参考图也可正常运行；导入图片自动激活对应参考节点，清空后自动旁路。
- **单段 / 区间重抽**：显式选择范围时使用新种子；只从同项目兼容的完整历史拼接，未选中片段保留。无兼容历史时仅输出选中范围。升级后先生成一次完整基线，再重抽。
- **低显存优化**：具备 MiniMaxLowVRAMAttention 时，16.5 GiB 及以下自动启用 8 组注意力分块；采样、解码、缓存命中和跨段边界主动卸载，AV latent、尾帧与尾部音频独立存放 CPU。
- **真机回归**：RTX 4070 Ti 12GB / ComfyUI 0.47.0，320×320 双段（39帧）纯文字→参考图续接、单段重抽、区间重抽三轮均通过；三次成片音画均 1.625 秒，峰值 11.26 GiB，段末约 3.32–3.68 GiB，未发生 OOM。高分辨率长片仍受硬件限制。
- 保持原双采策略、公开起步配方、场记包 Skill、中文/English 切换与许可证。@continue@ 的 AV latent 续接需要 ComfyUI-H3-Motion-Context。

[下载 V3.5.1 源码 ZIP](https://github.com/aa335615543-ux/BUNNY-Combat/archive/refs/tags/v3.5.1.zip)

## 两个核心功能

### 1. LoRA 配方库（.bunnylora）
- 一采、二采分别调权重，可视化滑块、精确数值输入、独立启停及排序。
- 将常用的武戏、动漫、文戏等组合保存进磁盘配方库；一键切换、另存、导入、导出单个配方。
- 全局配方之外，每段可以绑定独立配方，调节不影响其他段；也可恢复跟随全局。
- 通过文件名与 SHA-256 指纹核对本地 LoRA 版本，缺失或版本不匹配需先替换或关闭。

### 2. 智能体场记包（.bunnypack.zip）
- 将一整部影片的分段、时长、CUT/CONTINUE、提示词、单段参考图、参考音频和配方关联信息打包。
- 支持拖入标准 ZIP 场记包、manifest.json 或按目录组织的素材包；也支持将带 === 的全片脚本自动拆分成段。
- 在 00 场记台选段，01 素材台调整该段参考图/音频与提示词，03 配方台为该段独立调 LoRA。
- 每段最多 9 张参考图、3 段参考音频；同一套场记可在具备相关模型及素材的环境中重用。
- 支持指定分段范围，避免每次修改都从第一段开始。连续镜头与硬切分别处理，不承诺每种素材都完全无缝。

## 其他功能
- H3 双采渲染：根据全局或逐段配方自动装载 LoRA；画幅、MP、时长和种子可调。
- 连续镜头支持 5 / 22 / 39 / 56 帧续接参考；CUT 段独立处理；片段与累计视频输出及最终拼接。
- 低显存模式（注意力分块）、FFN 分块和选择性显存释放；SOL 可选，是否可用取决于本机节点/硬件。
- 预览、单段、累计、最终成片与历史成片检索。TAEH3 实时采样预览依赖相应模型和节点。
- 参考素材卡片编号可一键插入提示词光标位置，分段选择同步素材、脚本和配方。
- 翡翠绿 / 黑曜绯红两种主题，可切换三联对比放映及手动显存清理。
- **中文 / English**：工作站标题栏点击按钮即时切换界面主要标签、工具提示和操作弹窗，语言偏好保存在浏览器。不修改提示词、模型名、实际配方或场记数据。部分原生 ComfyUI 组件及后端异常可能保留中文。

## 附赠：BUNNY Pack Universal Skill v1.1.0

**[点击下载 BUNNY Pack Skill（ZIP）](https://github.com/aa335615543-ux/BUNNY-Combat/raw/refs/heads/main/skills/bunny-pack-universal-skill.zip)**

下载后无需手动解压，直接将 ZIP 拖入支持 Skill 的智能体，并告诉它「安装这个 Skill」。随后即可让智能体将各段提示词、专属参考图/音频、时长、CUT/CONTINUE 和独立 LoRA 配方打包为 `.bunnypack.zip`，直接导入工作流的 00 场记包节点。

内置自动去重、素材引用完整性校验；打包器仅依赖 Python 3 标准库，无需第三方包或外部 API。

## 安装
1. 将整个仓库置于 `ComfyUI/custom_nodes/BUNNY_Combat/`（ZIP 解压后保持 __init__.py、recipe.py、default.json 和 web/ 同级；若从 GitHub clone，仓库目录即该节点）。
2. 确保 ComfyUI 版本包含 MiniMax H3 原生节点以及 ComfyUI-KJNodes（ModelPreviewOverrideKJ、Set/Get）、Sigma Shift 节点。需可调用 FFmpeg，Python 环境需 psutil、safetensors、torch、aiohttp（后三者一般随 ComfyUI）。
3. 将下列权重放入对应 ComfyUI 模型目录，或在节点里改为自己的兼容模型：
   - H3 UNet: `minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors`
   - CLIP: `qwen3vl_32b_minimax_h3_int8_convrot.safetensors`
   - Video VAE: `minimax_h3_video_vae_int8_convrot.safetensors`
   - Audio VAE: `minimax_h3_audio_vae_fp32.safetensors`
   - TAEH3 预览: `taeh3.safetensors`
   - 启动示例配方需要 `minimax_h3_fl2v_turbo_8step_v1.2_768p_pruned_avg_rank_24_bf16.safetensors` 和 `minimax_h3_fl2v_lightx2v_turbo_4step_v0.1_comfy_resized_avg_rank_21_bf16.safetensors`。若文件版本不同，请通过配方台重新选择模型以刷新指纹；不要简单地修改哈希。
4. 重启 ComfyUI，刷新浏览器，拖入 `workflows/BUNNY_Combat.json`。旧版本升级前先备份本地 recipes 与工作流；不要在 custom_nodes 中重复保留同名节点副本。

## 快速上手
- 00：导入 `examples/Starter_Scene.bunnypack.zip`，或粘贴自定义分段脚本。
- 01：选择自己的角色/场景参考图或音频，绑定到相应段；非必要槽位旁路。参考编号与提示词一致。
- 02：设定 MP、画幅、种子、续接帧及分段范围。本分享模板默认 0.4MP、16:9、低显存模式开启。
- 03：读取或新建 LoRA 配方，选择文件、分别调整两采权重并保存。示例仅为两采加速配置，不是随附武戏/动漫/文戏成品配方。
- 排队生成，在 04/05 审核实时、当前、累计和最终画面。先用少量短段确认模型、成片和显存，长任务再逐步提升分辨率与时长。

脚本例：
```text
&5& @cut@
第一段：根据本段参考图，描述镜头中的动作与环境。
===
&5& @continue@ @lora:BUNNY Starter Turbo@
第二段：完整描述本段人物、动作和环境，并承接上一段。
```

场记包可包含 `manifest.json` 和相对路径素材。参考 examples 中最小示例（第二段绑定了独立的示例配方）；实际影片请替换样例提示词并加入自有参考。每段提示词应自包含。

## 文件说明
- `workflows/BUNNY_Combat.json`：已清空私人参考素材与脚本的分发模板。
- `web/combat.js`、`web/bunny_i18n.js`：UI 与双语言显示层。
- `default.json` / `examples/*.bunnylora`：仅含加速模型的初始配方示例。
- `recipes/` 是用户的本地配方库，默认忽略 Git 提交。成片、私人参考图、个人配方和历史记录未收录。
- `使用说明.md`：与 README 一致的中文说明，供内置导出使用。

## 注意
“无限流”是分段渲染与拼接机制，不代表单次模型无限长度，也不保证任意显卡和任意分辨率均不爆显存。机器必须有足够的磁盘、RAM、VRAM；旧版连续片段的结尾可能出现音画截断，建议先用短片测试台词和接缝。本版本包含 V3.3 节点与独立的双语显示层。

## 许可

本项目采用与 MiniMax H3 Community License 一致的许可条款，详见 [LICENSE](LICENSE) 与 [H3 官方许可](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE)。

**联合创作：[四只兔子 / FourBunny](https://space.bilibili.com/49344623) × [北川疯_BCFeng](https://space.bilibili.com/13295626)**
