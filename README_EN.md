# BUNNY Combat | Modular Filmmaking Workstation for MiniMax H3

**Reusable LoRA recipes and portable scene packs, not just long-video continuation.**

BUNNY Combat is a ComfyUI custom-node suite and workflow for MiniMax H3. Build reusable video-production assets out of LoRA combinations, shot prompts, references, and cut/continuation settings. Suitable for action sequences, animation, dialogue, and multi-shot storytelling.

[中文](README.md) | [Download companion Skill ZIP](https://github.com/aa335615543-ux/BUNNY-Combat/raw/refs/heads/main/skills/bunny-pack-universal-skill.zip)

**Co-created by [FourBunny / 四只兔子](https://space.bilibili.com/49344623) × [北川疯_BCFeng](https://space.bilibili.com/13295626)**

## V3.5.1 update (2026-12-30)

- **Text-only generation:** empty references no longer block rendering; importing an image enables its reference node automatically, and clearing it bypasses the node.
- **Single-shot and range rerolls:** explicit ranges generate with fresh seeds. Reassembly uses only a compatible complete history from the same project, preserving unselected shots. Without a compatible baseline, export the selected range only. Render a complete baseline once after upgrading.
- **Low-VRAM improvements:** automatically enable 8 attention chunks on GPUs with up to 16.5 GiB when MiniMaxLowVRAMAttention is available; release models and caches at sampling, decode, reuse and shot boundaries. AV latents, tail frames and tail audio use independent CPU storage.
- **Hardware regression:** RTX 4070 Ti 12GB / ComfyUI 0.47.0, 320×320, 39 frames: text-to-video followed by image-reference continuation, single-shot reroll and range reroll all passed. Each final clip has matching 1.625s audio/video duration. Peak sampled VRAM 11.26 GiB, shot-end use 3.32–3.68 GiB; no OOM. This is a minimum-resolution functional test, not a guarantee for long or high-resolution footage.
- Existing two-pass strategy, public starter recipe, companion Skill, bilingual UI and license are preserved. AV-latent @continue@ requires ComfyUI-H3-Motion-Context.

[Download V3.5.1 source ZIP](https://github.com/aa335615543-ux/BUNNY-Combat/archive/refs/tags/v3.5.1.zip)

## Two key features

### LoRA Recipe Library (.bunnylora)
- Adjust first- and second-pass weights independently via sliders or exact numerical values. Reorder, mute, or replace individual LoRAs.
- Save, switch, duplicate, import, and export individual named recipes to the node's disk library.
- Use a global recipe or a separate recipe for each shot. Per-shot edits do not affect other shots.
- Filename and SHA-256 fingerprints check local model versions. Resolve missing or mismatched models before sampling.

### Portable Scene Packs (.bunnypack.zip)
- Store shot durations, CUT/CONTINUE modes, prompt text, per-shot image/audio references, and recipe bindings in one portable package.
- Import ZIP packs with a manifest.json or folder-based assets; alternatively paste a whole script with === separators to split it automatically.
- Select a shot in panel 00, edit its references and prompt in 01, and adjust its recipe in 03.
- Up to nine reference images and three reference audio files per shot. Reuse packs with the corresponding models and assets.
- Select a shot range for focused regeneration. Continuation and hard cuts are handled separately; seamless results depend on input and model quality.

## More features
- H3 two-pass rendering, aspect ratio, megapixels, duration and seed controls.
- 5 / 22 / 39 / 56-frame continuation context, separate hard cuts, current/cumulative/final output.
- Low VRAM attention chunking, FFN chunking, selective memory release, optional SOL when supported.
- Live TAEH3 sampling preview, film playback and completed-film library.
- Click asset badges to insert references at the prompt cursor; changing shots synchronizes assets, scripts, and LoRA settings.
- Emerald Green / Obsidian Crimson themes, three-way screening comparison, and manual VRAM cleanup.
- Click **中文 / EN** in a panel header to switch the primary UI labels, tooltips and action dialogs immediately. The preference is remembered in the browser. Prompts, actual model names, recipe and scene-pack data are not rewritten. Some native ComfyUI controls and backend errors may remain Chinese.

## Included: BUNNY Pack Universal Skill v1.1.0

**[Download BUNNY Pack Skill (ZIP)](https://github.com/aa335615543-ux/BUNNY-Combat/raw/refs/heads/main/skills/bunny-pack-universal-skill.zip)**

No manual extraction needed. Drag the downloaded ZIP into your compatible skill-capable AI agent and ask it to install the Skill. Then have the agent package your shot prompts, per-shot image/audio references, durations, CUT/CONTINUE modes, and LoRA recipe bindings into a `.bunnypack.zip` for direct import in panel 00.

The packager validates reference indices, deduplicates shared assets by SHA-256, and uses only the Python 3 standard library, with no third-party packages or external API calls.

## Installation
1. Clone or extract this folder into `ComfyUI/custom_nodes/BUNNY_Combat/` (keep __init__.py, recipe.py, default.json and web/ together).
2. Use a ComfyUI build supporting MiniMax H3, ComfyUI-KJNodes (ModelPreviewOverrideKJ and Set/Get) and MiniMaxH3SigmaShift. FFmpeg must be available on PATH. Python dependencies: psutil, safetensors, torch, aiohttp.
3. Install compatible local weights: H3 UNet, Qwen3VL CLIP, Video VAE, Audio VAE and TAEH3 preview. The workflow references the exact filenames listed in the Chinese README, which can be changed in the model loaders. The starter recipe references two turbo LoRAs. If their file versions differ, reselect the local files in the recipe editor to update fingerprints.
4. Restart ComfyUI, refresh the browser, and open `workflows/BUNNY_Combat.json`. Back up personal recipes and the existing workflow before upgrades.

## Quick start
- **00 Scene Pack:** Import `examples/Starter_Scene.bunnypack.zip` or paste a full script.
- **01 Assets & Script:** Attach your own reference images/audio to each shot and write a self-contained prompt.
- **02 Render Settings:** Select resolution/aspect/seed/context/shot range. The distribution template starts at 0.4MP, 16:9 with Low VRAM Mode enabled.
- **03 LoRA Mixer:** Load or create a recipe and adjust both passes. The provided starter recipe contains only acceleration models, not private production recipes.
- Queue a short test and inspect outputs in 04/05 before running a long project.

```text
&5& @cut@
Describe the first shot, characters and environment.
===
&5& @continue@ @lora:BUNNY Starter Turbo@
Describe the next shot and its continuation with a self-contained prompt.
```

The pack example contains two shots, with an independent starter recipe bound to shot 2, original prompt text and no private assets. Replace its prompts and add your own reference files as required.

## Notes
"Unlimited" means iterative shot generation and assembly, not unlimited single-pass model duration or guaranteed execution on every GPU. VRAM, RAM, disk and model limits still apply. Test dialogue endings and joins on short clips. This release contains the V3.5.1 backend and independent bilingual display layer.

## License

This project adopts the terms of the MiniMax H3 Community License. See [LICENSE](LICENSE) and the [official H3 license](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE).

**Co-created by [FourBunny / 四只兔子](https://space.bilibili.com/49344623) × [北川疯_BCFeng](https://space.bilibili.com/13295626)**
