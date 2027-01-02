# BUNNY Combat 3.5.4 · Modular Filmmaking Workstation for MiniMax H3

[中文](README.md) · [Download workstation ZIP](https://github.com/aa335615543-ux/BUNNY-Combat/raw/refs/heads/main/releases/BUNNY-Combat-3.5.4.zip) · [Download standalone Skill ZIP](https://github.com/aa335615543-ux/BUNNY-Combat/raw/refs/heads/main/skills/bunny-pack-universal-skill.zip) · [Changelog](CHANGELOG_3.5.4.md)

## What's new in 3.5.4 (since GitHub 3.5.1)

- **Sampling:** Basic 7+4 and Advanced 12+3 custom Sigma profiles, independent of export quality.
- **Export:** High CRF 4, Standard CRF 12, or lossless FFV1/PCM master; adaptive low-contrast grid correction on export copies only.
- **Compatibility:** Native ComfyUI SOL with interface/legacy KJ safeguards and visible fallback; fixed 256/64 Video VAE tiles; existing VRAM cleanup and low-memory chunking retained.
- **Rerolls and caching:** Dependency-aware reroll ranges, per-shot seed locking, actual reference/model/audio/output integrity checks, history restoration and full-film reassembly fixes. Older history remains viewable; generate a fresh full baseline before rerolling.
- **Scene packs and recipes:** Preserve slot numbers; fix asynchronous uploads/shot switching, recipe import and matching, duration/CUT parsing, redistribution and bilingual display.
- **References and playback:** Separate `<VideoAudio N>` labels, aligned video/audio reference windows, A1–A3 displayed by default, side-by-side shot/cumulative/final comparison; real-time preview and film history fixes.
- **Scene Pack Skill updated:** Shot-specific recipes take precedence over global defaults; exact recipe matching and ambiguity handling, SHA-256 validation, empty slots/shot IDs/seeds, legacy duration/CUT tags and escaped @ in recipe names. ZIP limits: 256 MiB, 320 files, 128 MiB per file. Download the standalone Skill ZIP and install it in a compatible agent.

See the [full changelog](CHANGELOG_3.5.4.md) for the 37 tracked fixes and additions. The compatibility patch passed static and simulated migration, sampling and SOL fallback checks; this combined package has not yet had a full GPU render regression. Test a short film on your own setup first.

## Upgrade

Back up personal recipes, workflows and modified settings. Stop ComfyUI and move the old extension outside custom_nodes. Rename the new folder to `BUNNY_Combat` and install one copy under `ComfyUI/custom_nodes/`. Keep `quality.py` beside `__init__.py`. Restore personal recipes, restart ComfyUI, refresh the browser and load the included workflow. Panel 02 should show three export options. Clear the range and render a short full baseline with the selected quality before rerolling. Old files remain in history and keep their original quality.

## Export quality in panel 02

| Selection | Output and tradeoffs |
| --- | --- |
| High (default) | H.264 MP4 at CRF 4. Reduces recurring low-contrast eight-pixel grid edges before encoding. Intended for haze, gradients and dark backgrounds. Larger files and more CPU time. |
| Lossless | The High MP4 plus an FFV1/PCM MKV master from the original 8-bit RGB frames and stereo 48 kHz PCM. This master preserves any artifacts already in the source. Reserve space for individual shots and the assembled movie. Download the master in 05 or find it alongside the MP4. |
| Standard | Previous CRF 12 encoding for smaller MP4 files. Smooth areas may show more blocking. |

All MP4s use AAC audio and 24 fps video. Check the saved file before evaluating a streamed or re-encoded version. VAE tiles stay at 256 with a minimum overlap of 64. Motion Context is required for latent continuation. 

Rerolls can extend through dependent shots. Review the effective range before submitting. Lock the actual seeds of the chosen result in the scene cards and save the workflow to retain a selection. Plain scripts can only lock the base seed. Check model and media versions when moving between computers. Workflow distribution includes a list of asset paths and no private media or model files. Review the text and paths before sharing.

## Multiple inputs

In a six-shot, 30-second test at 1344 × 736, two of four continuations showed abrupt changes in framing or light despite a 56-frame context. The cause remains unconfirmed. To keep a shot continuous, describe the same setting, lighting and camera position in adjoining shots. Review each transition in panel 05. If needed, use the previous shot's last frame as an image reference and check the effective range before rerolling.

Use the original slot numbers for `<Picture 1>` through `<Picture 9>` and `<Audio 1>` through `<Audio 3>`. Optional `video_1` and `video_2` accept 24 fps RGB frame batches of at least five frames. Connect each soundtrack to the matching `video_audio_1` or `video_audio_2` port. Use `<Video 1>` for the first video and `<VideoAudio 1>` for its sound. Keep independent audio labels unchanged. The runner aligns the video length to H3's 5 + 17k frame grid and trims the corresponding soundtrack to the same window. The separate `song` input supplies the final master audio track.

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
- Node 04 keeps the linked KJ preview visible at the template's default zoom. In node 05, use the comparison button to view the selected shot, cumulative video and final film side by side. The panes start muted and paused. Return to the single player to release them.
- Click asset badges to insert references at the prompt cursor; changing shots synchronizes assets, scripts, and LoRA settings.
- Emerald Green / Obsidian Crimson themes, three-way screening comparison, and manual VRAM cleanup.
- Click **中文 / EN** in a panel header to switch the primary UI labels, tooltips and action dialogs immediately. The preference is remembered in the browser. Prompts, actual model names, recipe and scene-pack data are not rewritten. Some native ComfyUI controls and backend errors may remain Chinese.

## Included: BUNNY Pack Universal Skill

**[Download BUNNY Pack Skill (ZIP)](skills/bunny-pack-universal-skill.zip)**

No manual extraction needed. Drag the downloaded ZIP into your compatible skill-capable AI agent and ask it to install the Skill. Then have the agent package your shot prompts, per-shot image/audio references, durations, CUT/CONTINUE modes, and LoRA recipe bindings into a `.bunnypack.zip` for direct import in panel 00.

The packager validates reference indices, deduplicates shared assets by SHA-256, and uses only the Python 3 standard library, with no third-party packages or external API calls.

## Installation
1. Clone or extract this folder into `ComfyUI/custom_nodes/BUNNY_Combat/` (keep __init__.py, recipe.py, default.json and web/ together).
2. Use a ComfyUI build supporting MiniMax H3, ComfyUI-KJNodes (ModelPreviewOverrideKJ and Set/Get) and MiniMaxH3SigmaShift. FFmpeg must be available on PATH. Enable libx264, AAC and, for masters, FFV1 and PCM. Install requirements.txt in the ComfyUI Python environment with torch, safetensors and aiohttp. ComfyUI 0.44.0 or later is recommended.
3. Install compatible local weights: H3 UNet, Qwen3VL CLIP, Video VAE, Audio VAE and TAEH3 preview. The workflow references the exact filenames listed in the Chinese README, which can be changed in the model loaders. The starter recipe references two turbo LoRAs. If their file versions differ, reselect the local files in the recipe editor to update fingerprints.
4. Restart ComfyUI, refresh the browser, and open `workflows/BUNNY_Combat.json`. Back up personal recipes and the existing workflow before upgrades.

## Quick start
- **00 Scene Pack:** Import `examples/Starter_Scene.bunnypack.zip` or paste a full script.
- **01 Assets & Script:** Attach your own reference images/audio to each shot and write a self-contained prompt.
- **02 Render Settings:** Select resolution/aspect/seed/context/shot range. The distribution template starts at 0.4MP, 16:9 with High export, SOL on auto and Low VRAM off. Automatic low-memory handling can apply on cards up to 16.5 GiB with the required node.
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
"Unlimited" means iterative shot generation and assembly, not unlimited single-pass model duration or guaranteed execution on every GPU. VRAM, RAM, disk and model limits still apply. Test dialogue endings and joins on short clips. This release contains the V3.5.4 backend and independent bilingual display layer.

## License

This project adopts the terms of the MiniMax H3 Community License. See [LICENSE](LICENSE) and the [official H3 license](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE).

**Co-created by [FourBunny / 四只兔子](https://space.bilibili.com/49344623) × [北川疯_BCFeng](https://space.bilibili.com/13295626)**

## Sampling profiles and SOL compatibility patch

- Panel 02 offers Basic 7+4 (default) and Advanced 12+3, independent of export quality. Advanced Sigma curve credited to [Acheng / Mr.CheerFul](https://space.bilibili.com/152078897): 12 er_sde steps, then 3 Euler steps, bridge 0.453, no new noise. Older 3.5.3 sampling and 3.5.4 export quality settings are migrated independently.
- SOL checks the native node interface and existing attention patches. Incompatible legacy KJ wrappers retain their low-VRAM path; fallback and its reason are shown. Not all GPUs support native SOL.
- Sampling profile, actual SOL status and export quality participate in cache identity. Render a complete baseline after changing them. Older files remain viewable. VAE tiles remain 256/64.
