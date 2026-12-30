// BUNNY Combat display-only bilingual interface. No model or project data mutation.
const labels = {
  "🎲 重抽": "🎲 Reroll",
  "仅重抽本段（新种子；有同项目历史时重拼完整成片）": "Reroll this shot with a new seed; reassemble when matching project history exists",
  "仅重抽当前显示的这一段（自动换新种子并衔接上段尾帧）": "Reroll the current shot with a new seed and preceding context",
  "所选范围完成（未重拼）": "Selected range completed (not reassembled)",
  "范围成片": "Selected-range video",
  "范围重抽完成（无匹配历史）": "Range reroll completed (no matching history)",

  "全片分段与场记包": "Shot List & Scene Packs",
  "素材与脚本": "Assets & Script",
  "画面规格": "Render Settings",
  "LORA配方台": "LoRA Mixer",
  "成片放映": "Screening Room",
  "实时预览 (TAEH3)": "Live Preview (TAEH3)",
  "后台引擎（自动托管）": "Render Engine (Automatic)",
  "BUNNY · H3 渲染核心": "BUNNY · H3 Render Core",
  "BUNNY · 素材与脚本": "BUNNY · Assets & Script",
  "BUNNY · 画幅与规格台": "BUNNY · Render Settings",
  "BUNNY · 智能体场记包": "BUNNY · Scene Pack",
  "BUNNY · LORA配方台": "BUNNY · LoRA Mixer",
  "BUNNY · 最终成片": "BUNNY · Final Film",
  "底模 · H3 UNet": "Base · H3 UNet",
  "采样 · Sigma Shift": "Sampling · Sigma Shift",
  "文本 · Qwen3VL CLIP": "Text · Qwen3VL CLIP",
  "解码 · Video VAE": "Decode · Video VAE",
  "解码 · Audio VAE": "Decode · Audio VAE",
  "0.4 MP 速出": "0.4 MP Fast",
  "0.9 MP 标准": "0.9 MP Standard",
  "1.1 MP 甜点高清": "1.1 MP Balanced HD",
  "1.5 MP 超清": "1.5 MP High Quality",
  "2.0 MP 精修": "2.0 MP Fine Detail",
  "当前：Prada 黑曜绯红 · 点击切换 G1 浓郁墨翠（护眼）": "Prada Obsidian Red · Switch to Emerald",
  "当前：G1 浓郁墨翠（护眼）· 点击切换 Prada 黑曜绯红": "Emerald · Switch to Prada Obsidian Red",
  "请检查 BUNNY 武戏节点和 ComfyUI 连接": "Check BUNNY Combat nodes and the ComfyUI connection.",
  "网络中断，上传失败": "Network interrupted; upload failed.",
  "未返回文件名": "No filename returned.",
  "上传图片": "Upload images",
  "上传参考图": "Upload reference images",
  "解包失败": "Failed to unpack",
  "正在上传…": "Uploading…",
  "上传完成": "Upload complete",
  "更多操作": "More actions",
  "全片自动分段": "Auto-split full script",
  "多段场记": "Multi-shot scene pack",
  "第 1 段": "Shot 1",
  "第 2 段": "Shot 2",
  "Turbo 8步 · v1.2": "Turbo 8-step · v1.2",
  "LightX2V 4步 · v0.1": "LightX2V 4-step · v0.1",
  "参考图预览": "Reference image preview",
  "关闭": "Close",
  "请选择 BUNNY LoRA 配方 JSON": "Select a BUNNY LoRA recipe JSON.",
  "请检查模型名、权重和文件指纹": "Check model names, weights, and file fingerprints.",
  "请选择单套 .bunnylora 或旧版配方 JSON": "Select one .bunnylora or legacy recipe JSON.",
  "无法读取配方，请选择 .bunnylora 或旧版配方 JSON": "Could not read recipe; select a .bunnylora or legacy JSON.",
  "LoRA 配方库": "LoRA Recipe Library",
  "配方库": "Recipe Library",
  "读取配方": "Import Recipe",
  "分享配方": "Share Recipe",
  "新建配方": "New Recipe",
  "搜索配方": "Search recipes",
  "配方独立保存于节点 recipes 目录，导出仅分享单个 .bunnylora 文件。": "Recipes are saved in the node's recipes folder. Export shares one .bunnylora file only.",
  "切换配方": "Switch Recipe",
  "新建": "New",
  "配方名称": "Recipe Name",
  "输入配方名称": "Enter recipe name",
  "修改名称": "Rename",
  "模型文件": "Model File",
  "一采权重": "Pass 1 Weight",
  "二采权重": "Pass 2 Weight",
  "操作": "Actions",
  "添加 LoRA": "Add LoRA",
  "拖动滑块或输入数值，0 跳过该采。": "Drag a slider or type a value; 0 skips that pass.",
  "还原": "Revert",
  "已还原本次编辑。": "Edits reverted.",
  "删除配方": "Delete Recipe",
  "仅应用": "Apply Only",
  "另存为": "Save As",
  "保存并应用": "Save & Apply",
  "工作流配方": "Workflow Recipe",
  "未命名": "Untitled",
  "编辑中": "Editing",
  "未找到配方": "No recipes found",
  "未保存": "Unsaved",
  "使用中": "Active",
  "已保存": "Saved",
  "待核对": "Needs Review",
  "修改尚未应用到工作流。": "Changes have not been applied to the workflow.",
  "已还原。": "Reverted.",
  "点击下方“添加 LoRA”选择第一个模型。": "Click Add LoRA below to choose the first model.",
  "缺失": "Missing",
  "上移": "Move Up",
  "下移": "Move Down",
  "移除 LoRA": "Remove LoRA",
  "最多可加载 64 个 LoRA。": "Up to 64 LoRAs can be loaded.",
  "替换模型": "Replace Model",
  "搜索模型名或子目录": "Search model or subfolder",
  "取消": "Cancel",
  "配方中有同名模型，请核对路径和文件版本。": "A model with this name exists in the recipe. Check the path and file version.",
  "未找到模型": "No models found",
  "显示前 150 个，请输入更精确的文件名。": "Showing the first 150; enter a more precise filename.",
  "新配方": "New Recipe",
  "命名后添加 LoRA，保存即可切换。": "Name the recipe, add LoRAs, and save to switch anytime.",
  "当前配方还有未保存的修改": "This recipe has unsaved changes",
  "保存后会同步应用到工作流。": "Saving also applies the recipe to the workflow.",
  "继续编辑": "Keep Editing",
  "放弃修改": "Discard Changes",
  "保存并继续": "Save & Continue",
  "另存为新配方": "Save as New Recipe",
  "请填写一个未使用的配方名": "Enter an unused recipe name.",
  "操作失败，请重试": "Operation failed. Please retry.",
  "正在校验并切换配方…": "Validating and switching recipe…",
  "配方库中已有同名配方。更新会覆盖原来的配比。要保留两份，请取消后选择「另存为」。": "A recipe with this name exists. Updating overwrites its weights. Cancel and choose Save As to keep both.",
  "确认更新": "Confirm Update",
  "请输入配方名称。": "Enter a recipe name.",
  "该名称已存在，请换一个名称或选择已有配方进行编辑。": "This name is already used. Choose another or edit the existing recipe.",
  "请先添加 LoRA。": "Add a LoRA first.",
  "正在校验模型指纹…": "Checking model fingerprints…",
  "已分享单个 .bunnylora 文件。": "Shared one .bunnylora file.",
  "已应用到工作流，配方库保持不变。": "Applied to the workflow; library unchanged.",
  "将删除节点磁盘上的该配方文件。已应用到画布的配比保留。": "Deletes this recipe file from disk. The weights already applied to the canvas remain.",
  "确认删除": "Confirm Delete",
  "已从配方库删除，当前工作流未改变。": "Deleted from the library; current workflow unchanged.",
  "正在读取并核对模型…": "Reading and checking models…",
  "已读取并应用。点「保存并应用」可将它存到节点磁盘。": "Imported and applied. Choose Save & Apply to save to disk.",
  "保存到节点磁盘，分享时只导出一个 .bunnylora 文件。": "Saved on the node's disk; sharing exports one .bunnylora file.",
  "替换 LoRA 模型": "Replace LoRA Model",
  "添加 LoRA 模型": "Add LoRA Model",
  "输入关键字搜索本机 LoRA（支持子目录名）…": "Search local LoRAs, including subfolders…",
  "未找到匹配的 LoRA 文件": "No matching LoRA files",
  "全片粘贴": "Paste Full Script",
  "收起粘贴": "Hide Script",
  "＋ 新增空白段": "＋ Add Empty Shot",
  "📦 选择 .bunnypack.zip": "📦 Choose .bunnypack.zip",
  "✎ 修改场记名称": "✎ Rename Scene Pack",
  "修改名称：": "Rename:",
  "✕ 清空退回单段": "✕ Clear and Return to Single Shot",
  "已退回 01 单段手动模式": "Returned to single-shot mode in 01.",
  "⚡ 自动识别时长与切镜并拆分为多段": "⚡ Auto-detect durations and cuts, then split shots",
  "📦 选场记包": "📦 Choose Scene Pack",
  "点选任意段 → 右侧 01 配图 · 03 调 LoRA": "Select any shot → assign references in 01 and LoRAs in 03.",
  "请先粘贴分镜提示词文本": "Paste the shot prompts first.",
  "本段使用专属独立 LoRA 配方（可在 03 配方台修改或恢复跟随全局）": "This shot uses its own LoRA recipe. Edit it or switch back to global in 03.",
  "配方书架中未找到同名配方，已安全回退为跟随全局配方": "No matching recipe in the library; using the global recipe.",
  "点击在右侧 01 编写提示词": "Write the prompt in 01.",
  "点击修改本段时长": "Click to edit shot duration",
  "首段": "First",
  "切镜": "Cut",
  "续接": "Continue",
  "上一段": "Previous Shot",
  "下一段": "Next Shot",
  "🎵 展开参考音频 A1–A3": "🎵 Show Reference Audio A1–A3",
  "🎵 收起参考音频": "🎵 Hide Reference Audio",
  "＋ 在此段后新增一段": "＋ Insert Shot After This",
  "⚡ 开启多段独立素材模式": "⚡ Enable Per-shot Assets",
  "✕ 清空本段参考图": "✕ Clear This Shot's Images",
  "✕ 全部启用 / 停用参考图": "✕ Enable / Disable All Images",
  "⚡ 一键自动拆入 00 分段": "⚡ Auto-split into 00 Shot List",
  "参考图": "Reference Images",
  "本段已满 9 张图，悬停图片可替换或删除": "This shot has 9 images. Hover over an image to replace or remove it.",
  "未检测到后台引擎节点": "Render engine node not found.",
  "P1–P9 已满，悬停图片点替换": "P1–P9 are full. Hover an image to replace it.",
  "拖入参考音频": "Drop reference audio",
  "放大": "Enlarge",
  "替换": "Replace",
  "移除": "Remove",
  "添加本段图": "Add Images for This Shot",
  "未找到后台引擎节点": "Render engine node not found.",
  "外部连线": "External Link",
  "看原图": "View Original",
  "清空": "Clear",
  "添加参考图（可多选或拖入）": "Add references (multi-select or drag and drop)",
  "添加参考图": "Add Reference Images",
  "提示词": "Prompt",
  "首段切镜": "First Shot / Cut",
  "无缝续接": "Continuation",
  "就绪": "Ready",
  "画面比例": "Aspect Ratio",
  "更多 ▾": "More ▾",
  "分辨率": "Resolution",
  "点击手输自定义百万像素 MP": "Click to enter a custom MP value",
  "点击手输自定义百万像素 MP (0.1 – 3.0)": "Click to enter custom MP (0.1–3.0)",
  "输入自定义百万像素 MP（0.1 – 3.0）：": "Enter custom megapixels (0.1–3.0):",
  "时长": "Duration",
  "点击手输默认单段时长（0.5 – 15 秒）": "Click to enter default shot duration (0.5–15 seconds)",
  "输入单段默认秒数（1.0 – 15.0 秒）：": "Enter default shot duration (1.0–15.0 seconds):",
  "🎲 随机": "🎲 Random",
  "🔒 固定": "🔒 Fixed",
  "随机": "Random",
  "固定": "Fixed",
  "换一个": "Reroll",
  "摇出新种子并自动固定": "Generate and lock a new seed",
  "高级": "Advanced",
  "续接帧": "Context Frames",
  "分段范围": "Shot Range",
  "全部 / 2-4": "All / 2-4",
  "低显存防爆": "Low VRAM Mode",
  "锁定上次运行种子": "Lock last run's seed",
  "锁上次种子": "Lock Last Seed",
  "导出包": "Export Bundle",
  "已导出 (.zip)": "Exported (.zip)",
  "SOL 就绪": "SOL Ready",
  "SOL 未装": "SOL Missing",
  "SOL 关": "SOL Off",
  "SOL 开": "SOL On",
  "SOL 无": "No SOL",
  "低显存": "Low VRAM",
  "标准": "Standard",
  "缺提示词": "Prompt Missing",
  "LoRA异常": "LoRA Error",
  "多段就绪": "Multi-shot Ready",
  "＋ 添加 LoRA 模型": "＋ Add LoRA Model",
  "💾 保存更改到书架 ●": "💾 Save Changes to Library ●",
  "💾 保存到配方书架": "💾 Save to Recipe Library",
  "📥 导入 .bunnylora 配方": "📥 Import .bunnylora Recipe",
  "📤 导出分享 .bunnylora": "📤 Export .bunnylora",
  "已导出 .bunnylora": "Exported .bunnylora",
  "✓ 完成移除编辑": "✓ Finish Removing",
  "🗑 移除某个 LoRA…": "🗑 Remove a LoRA…",
  "切到上一段": "Previous Shot",
  "切到下一段": "Next Shot",
  "跟随全局 · 点此独立": "Global · Make Shot-specific",
  "✕ 恢复全局": "✕ Restore Global",
  "加载中…": "Loading…",
  "点击修改当前配方名称": "Click to rename current recipe",
  "修改当前配方名称（1–80 字）：": "Rename current recipe (1–80 characters):",
  "快速切换已保存配方": "Quickly switch saved recipes",
  "全局配方为空或格式错误，请从配方库选择或导入 .bunnylora。": "Global recipe is empty or invalid. Choose or import a .bunnylora in the library.",
  "当前段": "Current Shot",
  "本段": "This Shot",
  "跟随全局 · 设为本段专属": "Global · Make Shot-specific",
  "当前正在编辑该段独立 LoRA 配方": "Editing this shot's own LoRA recipe",
  "点击为本段开启独立 LoRA 配方，不影响其他段落": "Enable a separate LoRA recipe for this shot only",
  "正在校验 LoRA 指纹…": "Checking LoRA fingerprint…",
  "保存到配方书架的名称（输入新名称即另存，保持原名则更新同名配方）：": "Recipe library name (new name saves a copy; same name updates existing):",
  "配方名称不能为空": "Recipe name cannot be empty",
  "正在保存…": "Saving…",
  "二采": "Pass 2",
  "一采": "Pass 1",
  "左右滑动调权重 · 双击精确输入数字": "Drag to adjust weights · double-click for exact values",
  "配方为空，点右上角 ⋯ 添加 LoRA": "Recipe is empty; use ⋯ to add a LoRA.",
  "关闭此 LoRA（保留原权重）": "Disable this LoRA (keep weights)",
  "启用此 LoRA": "Enable this LoRA",
  "移除此 LoRA": "Remove this LoRA",
  "切换配方…": "Switch Recipe…",
  "配方异常": "Recipe Error",
  "错误": "Error",
  "待命": "Idle",
  "历史成片": "Film History",
  "点击刷新成片库": "Refresh to load film history",
  "读取中…": "Loading…",
  "选择已完成视频": "Choose a finished video",
  "读取失败": "Failed to load",
  "刷新成片库": "Refresh Film Library",
  "单段": "Current Shot",
  "累计": "Cumulative",
  "最终成片": "Final Film",
  "切换单段": "Switch Shot",
  "下载 MP4": "Download MP4",
  "下载当前视频到本地": "Download the selected video",
  "点击全屏放大": "Click to enlarge full-screen",
  "等待成片": "Waiting for video",
  "LIVE · 实时采样预览": "LIVE · Sampling Preview",
  "开始渲染": "Rendering Started",
  "任务已启动": "Job Started",
  "全部完成": "All Complete",
  "复用": "Reused",
  "关": "Off",
  "未装": "Missing",
  "开": "On",
  "异常": "Error",
  "已启用": "Enabled",
  "已停用": "Disabled",
  "已更新": "Updated",
  "更新": "Update",
  "未找到": "Not Found",
  "已应用": "Applied",
  "已切换": "Switched",
  "已导入": "Imported",
  "已完成": "Done",
  "粘贴带 === 的全片续接脚本（可选 @lora:配方名@），或拖入 .bunnypack.zip": "Paste a full script separated by === (optional @lora:recipe name@), or drop a .bunnypack.zip.",
  "检测到 === 多段无限续接格式": "Detected === multi-shot continuation format",
  "直接输入本段提示词（点上方 P1 插入引用；粘贴含 === 的全片脚本可一键自动拆段）…": "Enter this shot's prompt. Click P1 to insert a reference; paste a script with === to auto-split…",
  "示例：\n&1.5& @cut@\n第一段画面描述…\n===\n&1.5& @continue@ @lora:BUNNY 武戏@\n第二段无缝续接描述…": "Example:\n&1.5& @cut@\nDescribe the first shot…\n===\n&1.5& @continue@ @lora:Recipe Name@\nDescribe the continuation…"
};
const key = "bunny_combat_language_v1";
const roots = ".ap-shell, dialog.bcl, dialog.ap-lightbox";
let lang = "zh";
try { lang = localStorage.getItem(key) || (navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en"); } catch {}
if (!["zh","en"].includes(lang)) lang = "zh";
const exact = Object.assign(Object.create(null),labels);
for (const [cn,en] of Object.entries(labels)) {
  if (["全片分段与场记包","素材与脚本","画面规格","LORA配方台","实时预览 (TAEH3)","成片放映"].includes(cn)) {
    const i = ["全片分段与场记包","素材与脚本","画面规格","LORA配方台","实时预览 (TAEH3)","成片放映"].indexOf(cn);
    exact["0"+i+" · "+cn] = "0"+i+" · "+en;
  }
}
const reverse = Object.fromEntries(Object.entries(exact).map(([a,b])=>[b,a]));
const patterns = [
 [/^第\s*(\d+(?:\s*\/\s*\d+)?)\s*段$/, "Shot $1"],
 [/^段\s*(\d+(?:\s*\/\s*\d+)?)$/, "Shot $1"],
 [/^图 (\d+) \/ Picture \d+$/, "Picture $1"],
 [/^音 (\d+) \/ Audio \d+$/, "Audio $1"],
 [/^(\d+)\s*图(?: · (\d+)\s*音)?$/, (_,a,b)=>a+" images"+(b?" · "+b+" audio":"")],
 [/^(\d+)\s*段(?: · (.*))?$/, (_,a,b)=>a+" shots"+(b?" · "+b:"")],
 [/^(\d+)\s*帧$/, "$1 frames"],
 [/^(\d+)\s*部$/, "$1 films"],
 [/^(\d+(?:\.\d+)?)s\/段$/, "$1s/shot"],
 [/^(\d+)段合计$/, "$1 shots total"],
 [/^(\d+) 个 LoRA( · 使用中)?$/, (_,a,b)=>a+" LoRAs"+(b?" · Active":"")],
 [/^(\d+) 个 LoRA · 按列表从上到下加载$/, "$1 LoRAs · Loaded top to bottom"],
 [/^一采 (\d+)$/, "Pass 1 · $1"], [/^二采 (\d+)$/, "Pass 2 · $1"],
 [/^我的配方\s+(\d+)$/, "My Recipes · $1"],
 [/^已完成 (\d+) 项上传$/, "Uploaded $1 items"],
 [/^正在上传场记包 (.*)…$/, "Uploading scene pack $1…"],
 [/^正在上传并解包 (.*)…$/, "Uploading and unpacking $1…"],
 [/^已解包「(.*)」\((\d+)段\)$/, "Unpacked \"$1\" ($2 shots)"],
 [/^已自动拆分为 (\d+) 段$/, "Split into $1 shots"],
 [/^已拆 (\d+) 段并匹配 (\d+) 段专属 LoRA$/, "Split into $1 shots; matched $2 shot-specific LoRA recipes"],
 [/^已拆 (\d+) 段（匹配 (\d+) 段专属 LoRA；未找到「(.*)」已随全局）$/, "Split $1 shots; matched $2 recipes; \"$3\" not found, using global"],
 [/^已自动分工「(.*)」共 (\d+) 段$/, "Created \"$1\" with $2 shots"],
 [/^⚠ 未找到:(.*)$/, "⚠ Not found: $1"],
 [/^(.*) · 共 (\d+) 段 · (.*?)(?: · (\d+)段独立LoRA)?$/, (_,a,b,c,d)=>a+" · "+b+" shots · "+c+(d?" · "+d+" custom recipes":"")],
 [/^设置「(.*)」时长（0\.5 – 15 秒）：$/, "Set duration of \"$1\" (0.5–15 seconds):"],
 [/^删除「(.*)」？$/, "Delete \"$1\"?"],
 [/^更新「(.*)」？$/, "Update \"$1\"?"],
 [/^第 (\d+) 段已满 9 张图$/, "Shot $1 already has 9 images"],
 [/^上传到第(\d+)段$/, "Upload to Shot $1"],
 [/^上传 (.*)$/, "Upload $1"],
 [/^点击插入 (<Picture \d+>)$/, "Insert $1"],
 [/^\[已启用\] (.*)$/, "[Enabled] $1"], [/^\[已停用\] (.*)$/, "[Disabled] $1"],
 [/^(.*) · 专属参考图$/, "$1 · Shot-specific References"],
 [/^添加「(.*)」专属参考图$/, "Add refs for \"$1\""],
 [/^(.*) · 提示词$/, "$1 · Prompt"],
 [/^(\d+(?:\.\d+)?)s · 首段切镜$/, "$1s · First / Cut"],
 [/^(\d+(?:\.\d+)?)s · 切镜$/, "$1s · Cut"],
 [/^(\d+(?:\.\d+)?)s · 无缝续接$/, "$1s · Continue"],
 [/^锁上次 (\d+)$/, "Lock Last $1"],
 [/^续接 (\d+)帧 · (.*)$/, (_,a,b)=>"Context "+a+" frames · "+b.replace(/段 ([\d-]+)/,"Shots $1").replace("SOL 关","SOL Off").replace("SOL 开","SOL On").replace("SOL 无","No SOL").replace("低显存","Low VRAM").replace("标准","Standard")],
 [/^(\d+)段缺词$/, "$1 shots missing prompts"],
 [/^(\d+)段\/(\d+)图(.*)$/, "$1 shots/$2 images$3"],
 [/^LoRA (\d+)异常$/, "LoRA $1 errors"],
 [/^★ 段 (\d+) 专属$/, "★ Shot $1 Custom"],
 [/^段 (\d+) 已设为专属 LoRA，调节推子或切换书架仅对本段生效$/, "Shot $1 now uses its own recipe. Slider and library changes affect only this shot."],
 [/^段 (\d+) 已恢复跟随全局配方$/, "Shot $1 now follows the global recipe"],
 [/^(.*) · 仅调节本段$/, "$1 · Editing this shot only"],
 [/^⚠ 未找到「(.*)」· 当前随全局$/, "⚠ Recipe \"$1\" not found · Using global"],
 [/^(.*) · 正在调节全局默认$/, "$1 · Editing Global Defaults"],
 [/^已更新：(.*)$/, "Updated: $1"],
 [/^已保存「(.*)」到配方书架(?:（已绑定段 (\d+)）)?$/, (_,a,b)=>"Saved \""+a+"\" to library"+(b?" (bound to shot "+b+")":"")],
 [/^输入「(.*)」(一采|二采)精确权重（-100 ~ 100）：$/, (_,a,b)=>"Enter exact "+(b==="一采"?"pass 1":"pass 2")+" weight for \""+a+"\" (-100 to 100):"],
 [/^(\d+) 异常$/, "$1 errors"],
 [/^(\d+) 个启用 LoRA 缺失\/异版：点名称替换或关开关$/, "$1 enabled LoRAs missing or mismatched. Replace or disable them."],
 [/^点击替换模型 · (.*)$/, "Replace model · $1"],
 [/^(.+) · 点击替换 · (.*)$/, "$1 · Replace · $2"],
 [/^(.+) · 点击替换本机模型$/, "$1 · Replace local model"],
 [/^已应用「(.*)」$/, "Applied \"$1\""],
 [/^已切换为「(.*)」$/, "Switched to \"$1\""],
 [/^已切换到「(.*)」。$/, "Switched to \"$1\"."],
 [/^「(.*)」已保存并应用。$/, "Saved and applied \"$1\"."],
 [/^已导入「(.*)」（点右上角 ⋯ 可存入书架）$/, "Imported \"$1\" (use ⋯ to save to library)"],
 [/^LIVE · 实时采样第 (\d+) \/ (\d+) 步$/, "LIVE · Sampling $1/$2"],
 [/^共 (\d+) 段 · 准备生成$/, "$1 shots · Preparing"],
 [/^渲染中 (.*)$/, "Rendering $1"],
 [/^缓存复用 (.*)$/, "Reusing Cache $1"],
 [/^第 (\d+) 段 · (.*)$/, "Shot $1 · $2"],
 [/^(\d+)次$/, "$1 calls"],
 [/^有 (\d+) 个损坏的配方文件，已跳过。$/, "Skipped $1 invalid recipe files."],
 [/^有 (\d+) 个 LoRA 需核对，点红色行替换，或将该行两采都设为 0。([\s\S]*)$/, "Check $1 LoRAs. Replace red rows or set both weights to zero.$2"],
 [/^上传失败[：:]\s*(.*)$/, "Upload failed: $1"],
 [/^导入失败[：:]\s*(.*)$/, "Import failed: $1"],
 [/^场记包导入失败[：:]\s*(.*)$/, "Scene pack import failed: $1"],
 [/^导出失败[：:]\s*(.*)$/, "Export failed: $1"],
 [/^替换失败[：:]\s*(.*)$/, "Replacement failed: $1"],
 [/^读取 LoRA 列表失败[：:]\s*(.*)$/, "Could not read LoRA list: $1"],
 [/^保存失败[：:]\s*(.*)$/, "Save failed: $1"],
 [/^未连接 (.*)$/, "Not connected: $1"],
 [/^缺少字段 (.*)$/, "Missing field: $1"],
 [/^工作流 · (.*?)( · 使用中)?$/, (_,a,b)=>"Workflow · "+a+(b?" · Active":"")],
 [/^(.*) · 使用中$/, "$1 · Active"],
];
export function translate(value, target=lang) {
  if (typeof value!=="string" || !value) return value;
  if(target==="zh") return value;
  const text=value.trim();
  let v=exact[text];
  if(v==null) {
    for(const [re,rep] of patterns) if(re.test(text)) {v=text.replace(re,rep);break;}
  }
  if(v==null) return value;
  return value.replace(text,()=>v);
}
const texts=new WeakMap(), attrs=new WeakMap(), titles=new WeakMap();
const managedAttrs=["title","aria-label","placeholder"];
function visibleText(t){
  const parent=t.parentElement;
  if(!parent || parent.closest("textarea,input,script,style,[contenteditable=true],.bunny-language-button"))return;
  const current=t.nodeValue;
  let mem=texts.get(t);
  if(!mem || current!==mem.rendered) mem={raw:current,rendered:current};
  const next=translate(mem.raw);
  mem.rendered=next;texts.set(t,mem);
  if(current!==next)t.nodeValue=next;
}
function scan(root){
  if(!root)return;
  const all=[root,...root.querySelectorAll("*")];
  for(const el of all){
    let mem=attrs.get(el); if(!mem){mem=new Map();attrs.set(el,mem);}
    for(const name of managedAttrs){
      if(!el.hasAttribute(name))continue;
      const current=el.getAttribute(name);
      let state=mem.get(name);
      if(!state||state.rendered!==current)state={raw:current,rendered:current};
      const val=translate(state.raw);state.rendered=val;mem.set(name,state);
      if(current!==val)el.setAttribute(name,val);
    }
  }
  const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  let t;while(t=walk.nextNode())visibleText(t);
}
let graphApp=null, observer=null, scheduled=false;
function canvasTitles(){
  const g=graphApp?.graph;
  if(!g?._nodes?.some(n=>String(n.type).startsWith("BunnyCombat")))return;
  let changed=false;
  for(const item of [...g._nodes,...(g._groups||[])]){
    if(item.type==="SetNode"||item.type==="GetNode"||typeof item.title!=="string")continue;
    let state=titles.get(item);
    if(!state||state.rendered!==item.title)state={raw:reverse[item.title]||item.title,rendered:item.title};
    if(!exact[state.raw]&&!/^图 \d+ \/ Picture \d+$|^音 \d+ \/ Audio \d+$/.test(state.raw))continue;
    let next=translate(state.raw);state.rendered=next;titles.set(item,state);
    if(item.title!==next){item.title=next;changed=true;}
  }
  if(changed)g.setDirtyCanvas?.(true,true);
}
function repaint(){
  scheduled=false;
  document.querySelectorAll(roots).forEach(scan);
  document.querySelectorAll(".bunny-language-button").forEach(b=>{
    const t=lang==="en"?"EN · 中文":"中文 · EN";
    if(b.textContent!==t)b.textContent=t;
    b.setAttribute("aria-pressed",String(lang==="en"));
  });
  canvasTitles();
}
function schedule(){if(!scheduled){scheduled=true;requestAnimationFrame(repaint);}}
export function setLanguage(next){
  lang=next==="en"?"en":"zh";
  try{localStorage.setItem(key,lang);}catch{}
  repaint();
}
export function addLanguageButton(bar,app){
  graphApp=app;
  if(!observer&&document.body){
    observer=new MutationObserver(records=>{
      for(const r of records){
        const el=r.target.nodeType===1?r.target:r.target.parentElement;
        if(el?.closest(roots)||[...r.addedNodes].some(n=>n.nodeType===1&&(n.matches(roots)||n.querySelector(roots)))){schedule();break;}
      }
    });
    observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:managedAttrs});
  }
  const button=document.createElement("button");
  button.type="button";button.className="bunny-language-button";
  button.style.cssText="font-size:12px;padding:5px 10px;white-space:nowrap;flex:none;margin-right:8px;";
  button.title="切换界面语言 / Switch UI language";
  button.textContent=lang==="en"?"EN · 中文":"中文 · EN";
  button.addEventListener("click",e=>{e.stopPropagation();setLanguage(lang==="en"?"zh":"en");});
  button.addEventListener("pointerdown",e=>e.stopPropagation());
  bar.append(button);schedule();
  setTimeout(schedule,100);
  return button;
}
export function refreshLanguage(){schedule();}
export function localizedPrompt(message,initial){return window.prompt(translate(message),initial);}
export function localizedConfirm(message){return window.confirm(translate(message));}
