import {addLanguageButton, refreshLanguage, localizedPrompt, localizedConfirm, translate as uiTranslate} from "./bunny_i18n.js";
import {app} from "../../scripts/app.js";
import {api} from "../../scripts/api.js";

const SEED_FIXED = "固定 Fixed";
const SEED_RANDOM = "随机 Random";
const CONTEXT_OPTIONS = ["5", "22", "39", "56"];
const ASPECT_OPTIONS = ["16:9", "9:16", "21:9", "1:1", "4:3", "3:4", "2:1"];
const MP_PRESETS = [
    {label: "480p", mp: 0.4, desc: "0.4 MP 速出"},
    {label: "720p", mp: 0.9, desc: "0.9 MP 标准"},
    {label: "1.1 MP", mp: 1.1, desc: "1.1 MP 甜点高清"},
    {label: "1.5 MP", mp: 1.5, desc: "1.5 MP 超清"},
    {label: "1080p", mp: 2.0, desc: "2.0 MP 精修"}
];
const SEC_PRESETS = [3, 5, 8, 10];
const elements = new WeakMap();
const THEME_STORAGE_KEY = "bunny_studio_theme_v1";
const SKIN_STORAGE_KEY = "bunny_studio_skin_v3";
const IMAGE_ACCEPT = ".png,.jpg,.jpeg,.webp,.bmp,.gif,.tif,.tiff,.avif";
const AUDIO_ACCEPT = ".wav,.mp3,.flac,.m4a,.ogg,.aac";

const BUNNY_HERO_TYPES = new Set([
    "BunnyCombatPack", "BunnyCombatScript", "BunnyCombatDeck",
    "BunnyCombatLoRA", "BunnyCombatPlayer", "BunnyCombatH3", "ModelPreviewOverrideKJ"
]);

function getBunnySkin() {
    try {
        const v = localStorage.getItem(SKIN_STORAGE_KEY);
        if (v === "saffiano" || v === "emerald") return v;
    } catch {}
    return document.documentElement.getAttribute("data-bunny-skin") === "saffiano" ? "saffiano" : "emerald";
}

function paintSkinDots(skin) {
    const isSaffiano = skin === "saffiano";
    const tip = isSaffiano
        ? "当前：Prada 黑曜绯红 · 点击切换 G1 浓郁墨翠（护眼）"
        : "当前：G1 浓郁墨翠（护眼）· 点击切换 Prada 黑曜绯红";
    for (const b of document.querySelectorAll(".ap-skin-dot")) {
        b.title = tip;
        b.setAttribute("aria-label", tip);
    }
}

function applyGraphSkin(skin) {
    try {
        const g = app?.graph;
        if (!g || !Array.isArray(g._nodes)) return;
        if (!g._nodes.some(n => String(n?.type || "").startsWith("BunnyCombat"))) return;
        const isSaffiano = skin === "saffiano";
        const heroColor = isSaffiano ? "#3A121C" : "#1A3D2F";
        const subColor = isSaffiano ? "#242426" : "#202A24";
        const bodyBg = isSaffiano ? "#161617" : "#121714";
        for (const n of g._nodes) {
            if (!n) continue;
            n.color = BUNNY_HERO_TYPES.has(n.type) ? heroColor : subColor;
            n.bgcolor = bodyBg;
        }
        if (Array.isArray(g._groups)) {
            for (const grp of g._groups) {
                if (!grp) continue;
                const t = String(grp.title || "").trim();
                if (t.startsWith("00") || t.startsWith("05")) grp.color = isSaffiano ? "#5C1024" : "#1E543F";
                else if (t.startsWith("01") || t.startsWith("02") || t.startsWith("03")) grp.color = isSaffiano ? "#3E1621" : "#193E30";
                else if (t.startsWith("04")) grp.color = isSaffiano ? "#2D2427" : "#22352D";
                else grp.color = isSaffiano ? "#222224" : "#1A211D";
            }
        }
        g.setDirtyCanvas?.(true, true);
    } catch {}
}

function setBunnySkin(skin, syncCanvas = true) {
    const next = skin === "saffiano" ? "saffiano" : "emerald";
    try {
        document.documentElement.removeAttribute("data-bunny-theme");
        localStorage.removeItem(THEME_STORAGE_KEY);
        document.documentElement.setAttribute("data-bunny-skin", next);
        localStorage.setItem(SKIN_STORAGE_KEY, next);
    } catch {}
    paintSkinDots(next);
    if (syncCanvas) applyGraphSkin(next);
    return next;
}

function el(tag, parent, cl = "", txt = "") {
    const x = document.createElement(tag);
    if (cl) x.className = cl;
    if (txt) x.textContent = txt;
    if (parent) parent.append(x);
    return x;
}

function btn(parent, title, fn, cl = "") {
    const b = el("button", parent, cl, title);
    b.type = "button";
    b.onclick = fn;
    return b;
}

function filename(name) {
    return String(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 70);
}

function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function endpoint(path, payload) {
    const res = await api.fetchApi(
        "/bunny-combat/v1/" + path,
        payload
            ? {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload)}
            : {cache: "no-store"}
    );
    if (!res.ok) {
        const x = await res.json().catch(() => ({}));
        throw Error(x.error || "请检查 BUNNY 武戏节点和 ComfyUI 连接");
    }
    return path === "share" ? res.blob() : res.json();
}

const basename = s => String(s || "").split(/[\\/]/).pop();

function hideWidget(w, keepSocket = false) {
    if (!w) return;
    if (!keepSocket) w.options = {...(w.options || {}), socketless: true};
    w.hidden = true;
    w.type = "hidden";
    w.computeSize = () => [0, -4];
    w.draw = () => {};
    w.mouse = () => false;
}

function setWidgetValue(node, w, val) {
    if (!w || w.value === val) return;
    node.graph?.beforeChange?.();
    w.value = val;
    w.callback?.(val, app.canvas, node);
    node.graph?.afterChange?.();
    node.graph?.change?.();
    node.setDirtyCanvas(true, true);
}

function redraw(n) {
    n?.graph?.change?.();
    n?.setDirtyCanvas?.(true, true);
}

function randomSeed48() {
    const buf = new Uint32Array(2);
    crypto.getRandomValues(buf);
    return ((buf[0] & 0xFFFF) * 0x100000000 + buf[1]) % 999999999999;
}

function computeResolution(aspect, mp) {
    const [a, b] = String(aspect || "16:9").split(":").map(Number);
    if (!a || !b) return [832, 480];
    const scale = Math.sqrt((Number(mp) || 0.4) * 1e6 / (a * b));
    return [Math.max(128, 32 * Math.round(a * scale / 32)), Math.max(128, 32 * Math.round(b * scale / 32))];
}

const PACK_FORMAT = "BUNNY.Pack/1";
const PACK_ACCEPT = ".zip,.json,.bunnypack";

let _packCacheRaw = "";
let _packCacheObj = null;

function parsePackObject(raw, readonly = false) {
    if (!raw) return null;
    if (typeof raw === "object" && raw?.format === PACK_FORMAT && Array.isArray(raw.segments) && raw.segments.length) return parsePackObject(JSON.stringify(raw), readonly);
    if (typeof raw !== "string") return null;
    const s = raw.trim();
    if (!s.startsWith("{")) return null;
    if (s === _packCacheRaw) {
        return _packCacheObj ? (readonly ? _packCacheObj : structuredClone(_packCacheObj)) : null;
    }
    try {
        const obj = JSON.parse(s);
        if (obj?.format === PACK_FORMAT && Array.isArray(obj.segments) && obj.segments.length) {
            const idx = Math.max(0, Math.min(obj.segments.length - 1, Math.trunc(Number(obj.active_index) || 0)));
            obj.active_index = idx;
            // Old manifests can have missing/duplicate IDs. Keep edits unambiguous.
            const seen = new Set();
            for (const [i, s] of obj.segments.entries()) {
                if (!s || typeof s !== "object" || Array.isArray(s)) return null;
                let id = String(s.id ?? "") || ("seg_" + (i + 1));
                while (seen.has(id)) id += "_" + (i + 1);
                s.id = id;
                seen.add(id);
            }
            _packCacheRaw = s;
            _packCacheObj = obj;
            return readonly ? obj : structuredClone(obj);
        }
    } catch {}
    _packCacheRaw = s;
    _packCacheObj = null;
    return null;
}

function xhrPostForm(urlPath, formData, onProgress) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", api.apiURL(urlPath), true);
        if (onProgress && xhr.upload) {
            xhr.upload.onprogress = e => {
                if (e.lengthComputable) onProgress(e.loaded, e.total);
            };
        }
        xhr.onload = () => {
            let data = {};
            try { data = JSON.parse(xhr.responseText || "{}"); } catch {}
            if (xhr.status >= 200 && xhr.status < 300) resolve(data);
            else reject(new Error(data.error || ("HTTP " + xhr.status)));
        };
        xhr.onerror = () => reject(new Error("网络中断，上传失败"));
        xhr.send(formData);
    });
}

async function uploadAssetToInput(fileObj, onProgress) {
    const form = new FormData();
    form.append("image", fileObj, fileObj.name);
    form.append("type", "input");
    const obj = await xhrPostForm("/upload/image", form, onProgress);
    if (!obj.name) throw Error("未返回文件名");
    return (obj.subfolder ? obj.subfolder + "/" : "") + obj.name;
}

async function uploadAssetsBatch(files, progCtrl, prefixLabel = "上传图片") {
    const list = [...files];
    if (!list.length) return [];
    const sizes = list.map(f => Math.max(1024, Number(f.size) || 1024));
    const totalBytes = sizes.reduce((a, b) => a + b, 0);
    const loadedArr = new Array(list.length).fill(0);
    let doneCnt = 0;

    const report = curName => {
        if (!progCtrl) return;
        const sumLoaded = loadedArr.reduce((a, b) => a + b, 0);
        const pct = Math.min(99, Math.max(1, Math.round((sumLoaded / totalBytes) * 100)));
        progCtrl.show(`${prefixLabel} ${curName ? basename(curName) + " " : ""}(${Math.min(list.length, doneCnt + 1)}/${list.length})…`, pct);
    };
    report(list[0]?.name || "");

    try {
        const paths = await Promise.all(list.map((f, idx) =>
            uploadAssetToInput(f, (loaded, tot) => {
                loadedArr[idx] = tot > 0 ? Math.min(sizes[idx], (loaded / tot) * sizes[idx]) : loaded;
                report(f.name);
            }).then(res => {
                loadedArr[idx] = sizes[idx];
                doneCnt++;
                report(f.name);
                return res;
            })
        ));
        progCtrl?.done(`已完成 ${list.length} 项上传`);
        return paths;
    } catch (err) {
        progCtrl?.hide();
        throw err;
    }
}

async function uploadPackBundle(fileObj, progCtrl) {
    const form = new FormData();
    form.append("pack", fileObj, fileObj.name);
    progCtrl?.show(`正在上传场记包 ${fileObj.name}…`, 2);
    try {
        const data = await xhrPostForm("/bunny-combat/v1/import_pack", form, (loaded, tot) => {
            if (tot > 0) progCtrl?.show(`正在上传并解包 ${fileObj.name}…`, Math.min(98, Math.round((loaded / tot) * 100)));
        });
        if (!data.pack) throw Error(data.error || "解包失败");
        progCtrl?.done(`已解包「${data.pack.title}」(${data.pack.segments.length}段)`);
        return data.pack;
    } catch (err) {
        progCtrl?.hide();
        throw err;
    }
}

function makeUploadProgress(parent) {
    const box = el("div", parent, "ap-up-box ap-num");
    box.hidden = true;
    const head = el("div", box, "ap-up-head");
    const lbl = el("span", head, "ap-up-lbl", "正在上传…");
    const pctEl = el("span", head, "ap-up-pct", "0%");
    const track = el("div", box, "ap-up-track");
    const fill = el("div", track, "ap-up-fill");
    let hideTimer = null;
    return {
        el: box,
        show(text, pct) {
            clearTimeout(hideTimer);
            box.hidden = false;
            lbl.textContent = text;
            const p = Math.max(0, Math.min(100, Math.round(pct || 0)));
            pctEl.textContent = p + "%";
            fill.style.width = p + "%";
        },
        done(text = "上传完成") {
            clearTimeout(hideTimer);
            box.hidden = false;
            lbl.textContent = text;
            pctEl.textContent = "100%";
            fill.style.width = "100%";
            hideTimer = setTimeout(() => { box.hidden = true; fill.style.width = "0%"; }, 750);
        },
        hide() {
            clearTimeout(hideTimer);
            box.hidden = true;
            fill.style.width = "0%";
        }
    };
}

function makeMoreMenu(parent, itemsBuilder) {
    const wrap = el("div", parent, "ap-more-wrap");
    const trigger = btn(wrap, "⋯", e => {
        e.stopPropagation();
        const willOpen = pop.hidden;
        for (const p of document.querySelectorAll(".ap-more-pop")) p.hidden = true;
        if (willOpen) {
            pop.replaceChildren();
            itemsBuilder(pop, () => { pop.hidden = true; });
            pop.hidden = false;
        }
    }, "ap-more-btn");
    trigger.title = "更多操作";
    const pop = el("div", wrap, "ap-more-pop");
    pop.hidden = true;
    pop.onclick = e => e.stopPropagation();
    return {wrap, trigger, pop};
}
document.addEventListener("pointerdown", e => {
    if (!e.target.closest?.(".ap-more-wrap")) {
        for (const p of document.querySelectorAll(".ap-more-pop")) p.hidden = true;
    }
});

function normLoraNameKey(s) {
    return String(s || "").trim().replace(/\.bunnylora$/i, "").replace(/[\s_]+/g, " ").trim().toLowerCase();
}

function formatLoraHint(name) {
    if (!name) return "";
    if (name.includes("@") && !/[\]】]/.test(name)) return " [lora:" + name + "]";
    return " @lora:" + name.replace(/[\\@]/g, "\\$&") + "@";
}

function parseFullScriptToPack(rawText, fallbackSec = 5.0, firstPics = [], title = "全片自动分段", summaryOnly = false) {
    const text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
    if (!text) return null;
    const sep = /(?:^|\n)[ \t]*(?:={3,}[ \t]*([^\n=]*?)[ \t]*={3,}|={3,}|-{3,})[ \t]*(?=\n|$)/g;
    const matches = [...text.matchAll(sep)];
    const blocks = [];
    if (!matches.length) {
        if (text.includes("===")) {
            for (const p of text.split("===")) if (p.trim()) blocks.push(["", p]);
        } else {
            blocks.push(["", text]);
        }
    } else {
        let pos = 0, header = "";
        for (const m of matches) {
            const chunk = text.slice(pos, m.index);
            if (chunk.trim()) blocks.push([header, chunk]);
            header = (m[1] || "").trim();
            pos = m.index + m[0].length;
        }
        const tail = text.slice(pos);
        if (tail.trim()) blocks.push([header, tail]);
    }
    if (!blocks.length) return null;
    const loraHeaderRe = /@lora\s*:\s*((?:\\[\\@]|\\(?![\\@])|[^@\\\r\n]){1,80}?)\s*@|[\[【]\s*lora\s*[:：]\s*([^\]】\r\n]{1,80}?)\s*[\]】]/gi;
    const loraStartRe = new RegExp("^\\s*(?:" + loraHeaderRe.source + ")", "i");
    const readHint = m => (m[1] ? m[1].replace(/\\([\\@])/g, "$1") : m[2] || "").trim();
    const segments = blocks.map(([header, part], idx) => {
        let sec = null, mode = null, loraTag = null;
        if (header) {
            let cleanHdr = header;
            for (const lm of header.matchAll(loraHeaderRe)) {
                const lv = readHint(lm);
                if (lv) loraTag = lv;
            }
            cleanHdr = cleanHdr.replace(loraHeaderRe, " ");
            const hm = cleanHdr.match(/&\s*(\d+(?:\.\d+)?)\s*([bB]?)\s*&|(\d+(?:\.\d+)?)\s*(s|sec|秒|b|拍)(?![A-Za-z0-9])/i);
            if (hm) {
                const val = Number(hm[1] || hm[3]);
                const unit = (hm[2] || hm[4] || "s").toLowerCase();
                sec = val * (unit === "b" || unit === "拍" ? 0.5 : 1);
            }
            if (/@cut@|切镜|(?:^|[^A-Za-z0-9])cut(?![A-Za-z0-9])/i.test(cleanHdr)) mode = "cut";
            else if (/@continue@|续接|(?:^|[^A-Za-z0-9])continue(?![A-Za-z0-9])/i.test(cleanHdr)) mode = "continue";
        }
        let body = part.trim();
        for (let k = 0; k < 6; k++) {
            const prev = body;
            const dm = body.match(/^\s*(?:&\s*(\d+(?:\.\d+)?)\s*([bB]?)\s*&|[\[\【]\s*(\d+(?:\.\d+)?)\s*(s|sec|秒|b|拍)?\s*[\]\】])/i);
            if (dm) {
                const val = Number(dm[1] || dm[3]);
                const u = (dm[2] || dm[4] || "s").toLowerCase();
                sec = val * (u === "b" || u === "拍" ? 0.5 : 1);
                body = body.slice(dm[0].length).trim();
            }
            const mm = body.match(/^\s*(?:@(cut|continue)@|[\[\【]\s*(切镜|cut|续接|continue)\s*[\]\】])/i);
            if (mm) {
                const v = (mm[1] || mm[2]).toLowerCase();
                mode = (v === "cut" || v === "切镜") ? "cut" : "continue";
                body = body.slice(mm[0].length).trim();
            }
            const lm = body.match(loraStartRe);
            if (lm) {
                const lv = readHint(lm);
                if (lv) loraTag = lv;
                body = body.slice(lm[0].length).trim();
            }
            if (body === prev) break;
        }
        const rawSec = sec ?? (Number(fallbackSec) || 5);
        const cleanSec = summaryOnly ? rawSec : Math.max(0.5, Math.min(15, Number(rawSec.toFixed(2))));
        const segObj = {
            id: `seg_${idx + 1}_${Date.now().toString(36)}`,
            title: `第 ${idx + 1} 段`,
            duration: cleanSec,
            mode: idx === 0 ? "cut" : (mode || "continue"),
            prompt: body,
            pictures: Array.isArray(firstPics) ? [...firstPics] : [],
            audios: []
        };
        if (loraTag) segObj.lora_hint = loraTag;
        return segObj;
    });
    return {format: PACK_FORMAT, title, active_index: 0, segments};
}

let _sumCacheScript = null;
let _sumCacheSec = null;
let _sumCacheVal = null;

function parseScriptSummary(script, defaultSec = 5.0) {
    const rawStr = typeof script === "string" ? script : "";
    const secKey = Number(defaultSec) || 5.0;
    if (typeof script === "string" && rawStr === _sumCacheScript && secKey === _sumCacheSec && _sumCacheVal) {
        return _sumCacheVal;
    }
    const pack = parsePackObject(script, true);
    if (pack) {
        let total = 0, empty = 0, pics = 0, customLoras = 0;
        for (const seg of pack.segments) {
            total += Number(seg.duration) || secKey;
            if (!String(seg.prompt || "").trim()) empty++;
            pics += Array.isArray(seg.pictures) ? seg.pictures.filter(Boolean).length : 0;
            if (seg?.recipe && typeof seg.recipe === "object") customLoras++;
        }
        const res = {count: pack.segments.length, seconds: Math.round(total * 24) / 24, isPack: true, empty, pics, customLoras, title: pack.title};
        if (typeof script === "string") {
            _sumCacheScript = rawStr; _sumCacheSec = secKey; _sumCacheVal = res;
        }
        return res;
    }
    const split = parseFullScriptToPack(script, secKey, [], "", true);
    const segments = split?.segments || [];
    const totalSec = segments.reduce((sum, seg) => sum + seg.duration, 0);
    const res = {count: segments.length, seconds: Math.round(totalSec * 24) / 24};
    if (typeof script === "string") {
        _sumCacheScript = rawStr; _sumCacheSec = secKey; _sumCacheVal = res;
    }
    return res;
}

const TAIL_PLACEHOLDER_SET = new Set(["@prev_tail", "@tail", "<prev_tail>", "prev_tail"]);
const TAIL_PLACEHOLDER_SVG = "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#17382B"/>
          <stop offset="100%" stop-color="#0E1512"/>
        </linearGradient>
      </defs>
      <rect width="240" height="240" rx="22" fill="url(#g)"/>
      <rect x="14" y="14" width="212" height="212" rx="16" fill="none" stroke="#3FA47D" stroke-width="3" stroke-dasharray="10 8" opacity="0.75"/>
      <text x="120" y="104" text-anchor="middle" fill="#8CE8C5" font-family="monospace" font-size="22" font-weight="700">@prev_tail</text>
      <text x="120" y="142" text-anchor="middle" fill="#EFECE4" font-family="sans-serif" font-size="20" font-weight="600">自动取上段尾帧</text>
    </svg>`
);

function isTailPlaceholder(val) {
    return typeof val === "string" && TAIL_PLACEHOLDER_SET.has(val.trim().toLowerCase());
}

function inputPreviewUrl(val) {
    if (!val) return "";
    if (isTailPlaceholder(val)) return TAIL_PLACEHOLDER_SVG;
    const normalized = String(val).replace(/\\/g, "/");
    const idx = normalized.lastIndexOf("/");
    const params = new URLSearchParams({type: "input"});
    if (idx >= 0) {
        params.set("subfolder", normalized.slice(0, idx));
        params.set("filename", normalized.slice(idx + 1));
    } else {
        params.set("filename", normalized);
    }
    return api.apiURL("/view?" + params.toString());
}

// ============================================================================
// SF Symbols-Inspired Minimal Vector Icon Library (1.6px clean strokes)
// ============================================================================
const ICONS = {
    tune: "M4 7h4m4 0h8M4 12h10m4 0h2M4 17h6m4 0h6M8 5v4M14 10v4M10 15v4",
    layers: "m12 3 9 4.5-9 4.5L3 7.5zM3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5",
    plus: "M12 5v14M5 12h14",
    close: "M6 6l12 12M6 18 18 6",
    search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-1.7 5.3 4.7 4.7",
    up: "m6 15 6-6 6 6",
    down: "m6 9 6 6 6-6",
    left: "m15 6-6 6 6 6",
    right: "m9 6 6 6-6 6",
    box: "m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3zm0 9 8-4.5M12 12v9m0-9L4 7.5",
    trash: "M4 6h16M9 6V4h6v2M7 6l1 14h8l1-14",
    download: "M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19h14",
    upload: "M12 15V4m-4.5 4.5L12 4l4.5 4.5M5 19h14",
    save: "M5 4h11l3 3v13H5zM8 4v5h8V4M8 20v-7h8v7",
    edit: "m4 17 11.5-11.5 3 3L7 20l-4 1z",
    reset: "M4 5v5h5M4.5 10a8 8 0 1 1 1.2 6.5",
    copy: "M9 9h11v11H9zM15 6V4H4v11h2",
    check: "m5 12.5 4.5 4.5L19 7",
    photo: "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm4.5 3.5a1.5 1.5 0 1 0 0 .01M4 16l4.5-4.5L13 16l3-3 4 4",
    audio: "M9 18V6l10-2v12M9 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm10-2a2 2 0 1 1-4 0 2 2 0 0 1 4 0z",
    dice: "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z",
    lock: "M7 11V8a5 5 0 0 1 10 0v3M5 11h14v9H5z",
    clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 4v4.5l3 1.8",
    eye: "M2.5 12S6 6.5 12 6.5 21.5 12 21.5 12 18 17.5 12 17.5 2.5 12 2.5 12zm9.5 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
    external: "M14 5h5v5M19 5l-9 9M10 6H6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4",
    help: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm-2 5.2a2.2 2.2 0 0 1 4.2.8c0 1.4-2.2 1.8-2.2 3M12 16.5h.01",
    scissors: "M6 6l12 12M18 6l-6 6M7.5 16.5a2.5 2.5 0 1 1-3.5-3.5 2.5 2.5 0 0 1 3.5 3.5zm0-9a2.5 2.5 0 1 1-3.5-3.5 2.5 2.5 0 0 1 3.5 3.5z",
    spark: "M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z",
    power: "M12 3v9M7.2 6.6a7 7 0 1 0 9.6 0",
    alert: "M12 4 3 19h18zM12 10v4M12 17h.01",
    film: "M4 5h16v14H4zM8 5v14M16 5v14M4 9.5h4M16 9.5h4M4 14.5h4M16 14.5h4"
};
setBunnySkin(getBunnySkin(), false);

function icon(parent, key, size = 18) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.style.width = size + "px";
    svg.style.height = size + "px";
    svg.style.flex = "none";
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", ICONS[key] || ICONS.spark);
    svg.append(path);
    if (key === "dice") {
        for (const [cx, cy] of [[8.5, 8.5], [15.5, 8.5], [12, 12], [8.5, 15.5], [15.5, 15.5]]) {
            const c = document.createElementNS(svg.namespaceURI, "circle");
            c.setAttribute("cx", String(cx));
            c.setAttribute("cy", String(cy));
            c.setAttribute("r", "1.25");
            c.setAttribute("fill", "currentColor");
            c.setAttribute("stroke", "none");
            svg.append(c);
        }
    }
    parent.prepend(svg);
    return svg;
}

function action(parent, key, title, fn, cls = "", tip = "") {
    const b = btn(parent, title, fn, cls);
    if (key) icon(b, key, 17);
    if (tip) {
        b.title = tip;
        b.setAttribute("aria-label", tip);
    }
    return b;
}

function shortName(file) {
    const name = basename(file).replace(/\.safetensors$/i, "");
    if (/^minimax_h3_fl2v_turbo_8step_v1\.2_768p_pruned_avg_rank_24_bf16$/i.test(name)) return "Turbo 8步 · v1.2";
    if (/^minimax_h3_fl2v_lightx2v_turbo_4step_v0\.1_comfy_resized_avg_rank_21_bf16$/i.test(name)) return "LightX2V 4步 · v0.1";
    if (/^wushuv1_copyMP3_copy_000002500$/i.test(name)) return "WUSHU v1 · 2500";
    return name.replaceAll("_", " ");
}

function openImageLightbox(url, caption = "") {
    if (!url) return;
    const dlg = el("dialog", document.body, "ap-lightbox");
    const box = el("div", dlg, "ap-lb-box");
    const bar = el("div", box, "ap-lb-bar");
    el("span", bar, "ap-lb-cap", caption || "参考图预览");
    action(bar, "close", "", () => dlg.close(), "ap-lb-close", "关闭");
    const img = el("img", box, "ap-lb-img");
    img.src = url;
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => dlg.remove(), {once: true});
    for (const evt of ["keydown", "keyup", "pointerdown", "wheel", "mousedown"]) dlg.addEventListener(evt, e => e.stopPropagation());
    dlg.showModal();
}

// ============================================================================
// Dual Luxury Design System:
//   Default: G1 浓郁墨翠护眼 (#141916 · #2F3D35 · #1F5E48 · #EFECE4)
//   Toggle : Prada 黑曜绯红 (#1A1A1A · #3D3D3D · #9B0029 · #F4F2EC)
// ============================================================================
const appleCSS = el("style", document.head);
appleCSS.textContent = `
:root {
    --color-emerald-black: #141916;
    --color-moss-pewter: #2F3D35;
    --color-racing-green: #1F5E48;
    --color-parchment: #EFECE4;

    --ap-scheme: dark;
    --ap-canvas: #121714;
    --ap-shell-bg:
        radial-gradient(95% 88% at 100% 18%, rgba(31, 94, 72, 0.62) 0%, rgba(31, 94, 72, 0.14) 52%, transparent 78%),
        linear-gradient(124deg, #121714 0%, #161D19 52%, #1B2922 100%);
    --ap-card: rgba(24, 31, 27, 0.86);
    --ap-card-bg: linear-gradient(155deg, rgba(26, 33, 29, 0.86) 0%, rgba(19, 24, 21, 0.92) 100%);
    --ap-card-solid: #1A221E;
    --ap-well: rgba(13, 17, 15, 0.88);
    --ap-ctrl: rgba(47, 61, 53, 0.46);
    --ap-hover: rgba(31, 94, 72, 0.28);
    --ap-stroke: rgba(239, 236, 228, 0.10);
    --ap-stroke-hi: rgba(66, 158, 122, 0.58);
    --ap-inset: inset 0 1px 0 rgba(239, 236, 228, 0.07);
    --ap-shadow: 0 14px 34px rgba(0, 0, 0, 0.46);
    --ap-step-shadow: inset 0 1px 0 rgba(239, 236, 228, 0.22), 0 4px 14px rgba(31, 94, 72, 0.36);
    --ap-active-shadow: inset 0 1px 0 rgba(239, 236, 228, 0.22), 0 6px 18px rgba(31, 94, 72, 0.38);
    --ap-text: #EFECE4;
    --ap-sub: rgba(239, 236, 228, 0.66);
    --ap-muted: rgba(239, 236, 228, 0.44);
    --ap-accent: #338B6A;
    --ap-accent-grad: linear-gradient(135deg, #35916E 0%, #1F5E48 58%, #154233 100%);
    --ap-accent-hi: linear-gradient(135deg, #3FA47D 0%, #267056 58%, #19503E 100%);
    --ap-accent-text: #EFECE4;
    --ap-on-accent: #EFECE4;
    --ap-accent-soft: rgba(31, 94, 72, 0.28);
    --ap-accent-ring: rgba(51, 139, 106, 0.38);
    --ap-fader-a: linear-gradient(90deg, rgba(31, 94, 72, 0.42) 0%, rgba(58, 150, 114, 0.84) 100%);
    --ap-fader-b: linear-gradient(90deg, rgba(239, 236, 228, 0.14) 0%, rgba(239, 236, 228, 0.34) 100%);
    --ap-pass2: #E2DDD0;
    --ap-green: #3FA47D;
    --ap-green-text: #EFECE4;
    --ap-green-soft: rgba(239, 236, 228, 0.11);
    --ap-amber: #E5E0D4;
    --ap-amber-grad: linear-gradient(135deg, #F5F2EA 0%, #E0DACB 100%);
    --ap-amber-text: #EFECE4;
    --ap-amber-soft: rgba(239, 236, 228, 0.12);
    --ap-on-amber: #141916;
    --ap-red: #E86A58;
    --ap-red-text: #FF9A8B;
    --ap-red-soft: rgba(232, 106, 88, 0.16);
    --ap-seg-on-bg: rgba(31, 94, 72, 0.34);
    --ap-seg-on-ink: #EFECE4;
    --ap-switch-off: rgba(47, 61, 53, 0.90);
    --ap-thumb: #EFECE4;
    --ap-track: rgba(239, 236, 228, 0.13);
    --ap-stage: #0B0F0D;
    --ap-opt-bg: #161D19;
    --ap-ref-act-hover: rgba(31, 94, 72, 0.48);
    --ap-big-btn-border: rgba(64, 80, 70, 0.78);
    --ap-big-btn-bg: linear-gradient(180deg, rgba(42, 52, 46, 0.62) 0%, rgba(20, 26, 22, 0.92) 100%);
    --ap-seg-active-border: rgba(66, 158, 122, 0.76);
    --ap-seg-active-bg: linear-gradient(108deg, rgba(31, 94, 72, 0.36) 0%, rgba(21, 29, 25, 0.92) 72%);
    --ap-seg-active-shadow: inset 0 1px 0 rgba(239, 236, 228, 0.10), 0 8px 22px rgba(31, 94, 72, 0.22);
    --ap-scope-custom-bg: linear-gradient(96deg, rgba(239, 236, 228, 0.11) 0%, rgba(31, 94, 72, 0.26) 100%);
    --ap-scope-custom-border: rgba(239, 236, 228, 0.34);
    --ap-cinema-bg: radial-gradient(80% 70% at 78% 22%, rgba(31, 94, 72, 0.30) 0%, #0B0F0D 70%);
    --ap-modal-bg: radial-gradient(85% 80% at 100% 10%, rgba(31, 94, 72, 0.38) 0%, transparent 65%), #121714;
    --ap-skin-gem-bg: linear-gradient(135deg, #2E8565 0%, #2E8565 48%, #B80C38 52%, #8F0026 100%);
    --ap-skin-gem-glow: 0 0 10px rgba(63, 164, 125, 0.45);
    --ap-font: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
    --ap-mono: "SF Mono", "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace;
}

:root[data-bunny-skin="saffiano"] {
    --color-saffiano-black: #1A1A1A;
    --color-pewter: #3D3D3D;
    --color-saffiano-red: #9B0029;
    --color-pearl: #F4F2EC;

    --ap-canvas: #161617;
    --ap-shell-bg:
        radial-gradient(95% 88% at 100% 18%, rgba(155, 0, 41, 0.38) 0%, rgba(155, 0, 41, 0.06) 52%, transparent 78%),
        linear-gradient(122deg, #141415 0%, #1A1A1A 52%, #241419 100%);
    --ap-card: rgba(26, 26, 26, 0.86);
    --ap-card-bg: linear-gradient(155deg, rgba(30, 29, 30, 0.86) 0%, rgba(20, 19, 20, 0.92) 100%);
    --ap-card-solid: #1E1D1E;
    --ap-well: rgba(14, 14, 15, 0.88);
    --ap-ctrl: rgba(61, 61, 61, 0.42);
    --ap-hover: rgba(155, 0, 41, 0.22);
    --ap-stroke: rgba(244, 242, 236, 0.11);
    --ap-stroke-hi: rgba(190, 13, 60, 0.68);
    --ap-inset: inset 0 1px 0 rgba(244, 242, 236, 0.07);
    --ap-shadow: 0 14px 34px rgba(0, 0, 0, 0.48);
    --ap-step-shadow: inset 0 1px 0 rgba(244, 242, 236, 0.22), 0 4px 14px rgba(155, 0, 41, 0.35);
    --ap-active-shadow: inset 0 1px 0 rgba(244, 242, 236, 0.22), 0 6px 18px rgba(155, 0, 41, 0.36);
    --ap-text: #F4F2EC;
    --ap-sub: rgba(244, 242, 236, 0.66);
    --ap-muted: rgba(244, 242, 236, 0.42);
    --ap-accent: #BE0D3C;
    --ap-accent-grad: linear-gradient(135deg, #BE0D3C 0%, #9B0029 58%, #6D001C 100%);
    --ap-accent-hi: linear-gradient(135deg, #D11446 0%, #AC0430 58%, #7C0020 100%);
    --ap-accent-text: #F4F2EC;
    --ap-on-accent: #F4F2EC;
    --ap-accent-soft: rgba(155, 0, 41, 0.24);
    --ap-accent-ring: rgba(155, 0, 41, 0.40);
    --ap-fader-a: linear-gradient(90deg, rgba(155, 0, 41, 0.40) 0%, rgba(196, 18, 66, 0.86) 100%);
    --ap-fader-b: linear-gradient(90deg, rgba(244, 242, 236, 0.14) 0%, rgba(244, 242, 236, 0.34) 100%);
    --ap-pass2: #E7E2D6;
    --ap-green: #D11446;
    --ap-green-text: #F4F2EC;
    --ap-green-soft: rgba(244, 242, 236, 0.11);
    --ap-amber: #E8E3D8;
    --ap-amber-grad: linear-gradient(135deg, #FAF8F3 0%, #E5DFD2 100%);
    --ap-amber-text: #F4F2EC;
    --ap-amber-soft: rgba(244, 242, 236, 0.13);
    --ap-on-amber: #1A1A1A;
    --ap-red: #FF5A4E;
    --ap-red-text: #FF8A80;
    --ap-red-soft: rgba(255, 90, 78, 0.16);
    --ap-seg-on-bg: rgba(155, 0, 41, 0.30);
    --ap-seg-on-ink: #F4F2EC;
    --ap-switch-off: rgba(61, 61, 61, 0.85);
    --ap-thumb: #F4F2EC;
    --ap-track: rgba(244, 242, 236, 0.13);
    --ap-stage: #0B0B0C;
    --ap-opt-bg: #1A1A1A;
    --ap-ref-act-hover: rgba(155, 0, 41, 0.42);
    --ap-big-btn-border: rgba(61, 61, 61, 0.95);
    --ap-big-btn-bg: linear-gradient(180deg, rgba(44, 44, 45, 0.62) 0%, rgba(22, 22, 23, 0.92) 100%);
    --ap-seg-active-border: rgba(190, 13, 60, 0.78);
    --ap-seg-active-bg: linear-gradient(108deg, rgba(155, 0, 41, 0.28) 0%, rgba(28, 22, 24, 0.92) 72%);
    --ap-seg-active-shadow: inset 0 1px 0 rgba(244, 242, 236, 0.10), 0 8px 22px rgba(155, 0, 41, 0.18);
    --ap-scope-custom-bg: linear-gradient(96deg, rgba(244, 242, 236, 0.12) 0%, rgba(155, 0, 41, 0.20) 100%);
    --ap-scope-custom-border: rgba(244, 242, 236, 0.36);
    --ap-cinema-bg: radial-gradient(80% 70% at 78% 22%, rgba(155, 0, 41, 0.22) 0%, #0B0B0C 70%);
    --ap-modal-bg: radial-gradient(85% 80% at 100% 10%, rgba(155, 0, 41, 0.28) 0%, transparent 65%), #151516;
    --ap-skin-gem-bg: linear-gradient(135deg, #B80C38 0%, #8F0026 48%, #2E8565 52%, #1B543F 100%);
    --ap-skin-gem-glow: 0 0 10px rgba(190, 13, 60, 0.45);
}

.ap-shell {
    width: 100%;
    height: 100%;
    color: var(--ap-text);
    font: 15.5px/1.5 var(--ap-font);
    background: var(--ap-shell-bg);
    border: 1px solid rgba(244, 242, 236, 0.12);
    box-shadow: var(--ap-inset);
    border-radius: 20px;
    padding: 16px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    box-sizing: border-box;
    overflow-y: auto;
    overflow-x: hidden;
    color-scheme: var(--ap-scheme);
    scrollbar-width: thin;
    scrollbar-color: var(--ap-stroke-hi) transparent;
}
.ap-shell * { box-sizing: border-box; }
.ap-shell [hidden], .ap-triple-grid[hidden], .ap-card[hidden], .ap-audio-row[hidden], .ap-help-sheet[hidden], .ap-drawer[hidden], .ap-note[hidden] {
    display: none !important;
}
.ap-num { font-variant-numeric: tabular-nums; font-feature-settings: "tnum"; }
.ap-row { display: flex; align-items: center; gap: 11px; flex-wrap: wrap; }
.ap-nowrap { flex-wrap: nowrap; }
.ap-grow { flex: 1; min-width: 0; }

/* Minimal Block Header */
.ap-banner {
    display: flex;
    align-items: center;
    gap: 11px;
    padding-bottom: 11px;
    border-bottom: 1px solid var(--ap-stroke);
    flex: none;
}
.ap-step-no {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 30px;
    min-width: 38px;
    padding: 0 9px;
    border-radius: 9px;
    background: var(--ap-accent-grad);
    color: var(--ap-on-accent);
    font: 800 14px/1 var(--ap-mono);
    letter-spacing: 0.4px;
    box-shadow: var(--ap-step-shadow);
    flex: none;
}
.ap-banner-h1 {
    font-size: 20px;
    font-weight: 750;
    letter-spacing: -0.3px;
    color: var(--ap-text);
    white-space: nowrap;
}
.ap-skin-dot {
    order: 99;
    width: 34px !important;
    height: 34px !important;
    padding: 0 !important;
    border-radius: 50% !important;
    background: var(--ap-well) !important;
    border: 1px solid var(--ap-stroke) !important;
    flex: none;
}
.ap-skin-dot:hover {
    border-color: var(--ap-stroke-hi) !important;
    background: var(--ap-hover) !important;
    transform: scale(1.06);
}
.ap-skin-gem {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--ap-skin-gem-bg);
    box-shadow: var(--ap-skin-gem-glow);
    border: 1px solid rgba(244, 242, 236, 0.36);
    display: block;
    pointer-events: none;
}

/* Minimal Single-Line Status Strip (Top of Block 02) */
.ap-preflight {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 14px;
    border-radius: 13px;
    background: var(--ap-card);
    border: 1px solid var(--ap-stroke);
    flex: none;
    overflow: hidden;
}
.ap-preflight.has-warn { border-color: var(--ap-red); background: var(--ap-red-soft); }
.ap-pf-dot {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 700;
    background: var(--ap-green-soft);
    color: var(--ap-green-text);
    flex: none;
}
.ap-pf-dot i { width: 7px; height: 7px; border-radius: 50%; background: var(--ap-green); display: block; }
.ap-preflight.has-warn .ap-pf-dot { background: var(--ap-red-soft); color: var(--ap-red-text); }
.ap-preflight.has-warn .ap-pf-dot i { background: var(--ap-red); box-shadow: 0 0 8px var(--ap-red); }
.ap-pf-line {
    font: 600 13.5px/1.3 var(--ap-mono);
    color: var(--ap-sub);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.ap-preflight.has-warn .ap-pf-line { color: var(--ap-text); }

/* Bento Card */
.ap-card {
    background: var(--ap-card-bg);
    border: 1px solid var(--ap-stroke);
    box-shadow: var(--ap-inset), var(--ap-shadow);
    backdrop-filter: blur(8px);
    border-radius: 16px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex-shrink: 0;
}
.ap-card.ap-fill { flex: 1; min-height: 0; }
.ap-card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.ap-kicker {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 13.5px;
    font-weight: 650;
    color: var(--ap-sub);
    white-space: nowrap;
}
.ap-kicker svg { color: var(--ap-accent); }

/* Controls */
.ap-shell button, .ap-shell select, .ap-shell input {
    font: inherit;
    color: var(--ap-text);
    background: var(--ap-ctrl);
    border: 1px solid var(--ap-stroke);
    border-radius: 12px;
    height: 44px;
    padding: 0 14px;
    outline: none;
    transition: background .15s ease, border-color .15s ease, color .15s ease, box-shadow .15s ease, transform .12s ease;
}
.ap-shell button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
}
.ap-shell button:hover:not(:disabled) { background: var(--ap-hover); border-color: var(--ap-stroke-hi); }
.ap-shell button:active:not(:disabled) { transform: scale(0.98); }
.ap-shell button:disabled { opacity: 0.36; cursor: default; }
.ap-shell button.ap-primary {
    background: var(--ap-accent-grad);
    border-color: transparent;
    color: var(--ap-on-accent);
    font-weight: 700;
}
.ap-shell button.ap-primary:hover:not(:disabled) { background: var(--ap-accent-hi); }
.ap-shell button.ap-ghost {
    background: transparent;
    border-color: transparent;
    color: var(--ap-sub);
    padding: 0 10px;
    height: 36px;
}
.ap-shell button.ap-ghost:hover:not(:disabled) { background: var(--ap-hover); color: var(--ap-text); }
.ap-shell input:focus, .ap-shell select:focus, .ap-shell textarea:focus {
    border-color: var(--ap-accent);
    box-shadow: 0 0 0 3px var(--ap-accent-ring);
}
.ap-shell select option { background: var(--ap-opt-bg); color: var(--ap-text); }

/* Pills */
.ap-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 11px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 650;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    color: var(--ap-sub);
    white-space: nowrap;
}
.ap-pill .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ap-muted); }
.ap-pill.blue { background: var(--ap-accent-soft); border-color: var(--ap-stroke-hi); color: var(--ap-accent-text); }
.ap-pill.blue .dot { background: var(--ap-accent); }
.ap-pill.green { background: var(--ap-green-soft); border-color: var(--ap-stroke-hi); color: var(--ap-green-text); }
.ap-pill.green .dot { background: var(--ap-green); }
.ap-pill.amber { background: var(--ap-amber-soft); border-color: var(--ap-amber); color: var(--ap-amber-text); }
.ap-pill.amber .dot { background: var(--ap-amber); }
.ap-pill.red { background: var(--ap-red-soft); border-color: var(--ap-red); color: var(--ap-red-text); }
.ap-pill.red .dot { background: var(--ap-red); box-shadow: 0 0 8px var(--ap-red); }

/* Segmented Control */
.ap-seg {
    display: inline-flex;
    align-items: center;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    border-radius: 12px;
    padding: 3px;
    gap: 3px;
}
.ap-seg button {
    height: 36px;
    border: 0;
    border-radius: 9px;
    background: transparent;
    color: var(--ap-sub);
    padding: 0 13px;
    font-size: 13.5px;
    font-weight: 600;
}
.ap-seg button:hover:not(:disabled) { color: var(--ap-text); background: var(--ap-hover); }
.ap-seg button.active {
    background: var(--ap-seg-on-bg);
    color: var(--ap-seg-on-ink);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.16);
}
.ap-seg button.active.blue {
    background: var(--ap-accent-grad);
    color: var(--ap-on-accent);
    font-weight: 700;
}
.ap-seg button.active.amber {
    background: var(--ap-amber);
    color: var(--ap-on-amber);
    font-weight: 700;
}

/* Reference Image Gallery */
.ap-ref-strip { display: flex; align-items: stretch; gap: 13px; overflow-x: auto; padding: 2px 2px 5px; scrollbar-width: thin; }
.ap-ref-card {
    position: relative;
    flex: 0 0 164px;
    height: 164px;
    border-radius: 15px;
    background: var(--ap-well);
    border: 2px solid var(--ap-stroke);
    overflow: hidden;
    cursor: pointer;
    transition: border-color .15s, transform .13s, box-shadow .15s, opacity .15s;
}
.ap-ref-card:hover { border-color: var(--ap-stroke-hi); transform: translateY(-2px); }
.ap-ref-card.enabled { border-color: var(--ap-accent); box-shadow: 0 0 0 1px var(--ap-accent-ring); }
.ap-ref-card.muted img { opacity: 0.34; filter: grayscale(0.6); }
.ap-ref-card.dragover, .ap-ref-add.dragover { border-color: var(--ap-accent); background: var(--ap-accent-soft); transform: scale(1.02); }
.ap-ref-card img { width: 100%; height: 100%; object-fit: cover; display: block; transition: opacity .15s, filter .15s; }
.ap-ref-badge {
    position: absolute;
    top: 9px;
    left: 9px;
    height: 28px !important;
    padding: 0 10px !important;
    border-radius: 8px !important;
    border: 1px solid rgba(244, 242, 236, 0.22) !important;
    background: rgba(18, 18, 19, 0.82) !important;
    backdrop-filter: blur(10px);
    color: #F4F2EC !important;
    font-size: 13px !important;
    font-weight: 750 !important;
}
.ap-ref-card.enabled .ap-ref-badge {
    background: var(--ap-accent-grad) !important;
    color: var(--ap-on-accent) !important;
    border-color: rgba(244, 242, 236, 0.2) !important;
    box-shadow: 0 4px 10px rgba(0, 0, 0, 0.45);
}
.ap-ref-actions {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 4px 5px;
    border-radius: 9px;
    background: rgba(18, 18, 19, 0.86);
    backdrop-filter: blur(10px);
    opacity: 0;
    transition: opacity .14s;
}
.ap-ref-card:hover .ap-ref-actions { opacity: 1; }
.ap-ref-actions button { height: 27px !important; min-width: 27px; padding: 0 5px !important; border: 0 !important; border-radius: 7px !important; background: transparent !important; color: #F4F2EC !important; }
.ap-ref-actions button:hover { background: var(--ap-ref-act-hover) !important; }

.ap-ref-add {
    flex: 0 0 164px;
    height: 164px;
    border-radius: 15px;
    border: 2px dashed var(--ap-stroke-hi);
    background: var(--ap-well);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--ap-sub);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: border-color .15s, background .15s, color .15s;
}
.ap-ref-add:hover { border-color: var(--ap-accent); background: var(--ap-accent-soft); color: var(--ap-text); }
.ap-ref-add.wide { flex: 1; min-width: 260px; height: 112px; flex-direction: row; gap: 12px; }

/* Audio Capsules */
.ap-audio-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 11px; }
.ap-audio-chip {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 40px;
    padding: 0 7px 0 9px;
    border-radius: 11px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    cursor: pointer;
    min-width: 0;
    transition: border-color .14s, background .14s;
}
.ap-audio-chip.enabled { background: var(--ap-accent-soft); border-color: var(--ap-accent); }
.ap-audio-chip.dragover { border-color: var(--ap-accent); background: var(--ap-accent-soft); }
.ap-audio-chip .name { flex: 1; min-width: 0; font-size: 13px; color: var(--ap-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ap-audio-chip.enabled .name { color: var(--ap-text); }
.ap-audio-chip .mini-btn { height: 28px !important; width: 28px; padding: 0 !important; border-radius: 7px !important; border: 0 !important; background: transparent !important; color: var(--ap-sub) !important; }
.ap-audio-chip .mini-btn:hover { background: var(--ap-hover) !important; color: var(--ap-text) !important; }

/* Bento Parameter Grid */
.ap-bento-3 { display: grid; grid-template-columns: 1.18fr 1.05fr 0.97fr; gap: 14px; }
.ap-hero-val {
    font-size: 32px;
    font-weight: 750;
    letter-spacing: -0.6px;
    line-height: 1.12;
    color: var(--ap-text);
    display: flex;
    align-items: baseline;
    gap: 9px;
}
.ap-hero-sub { font-size: 13.5px; font-weight: 550; color: var(--ap-sub); }

/* Visual Aspect Ratio Buttons */
.ap-aspect-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.ap-aspect-btn {
    height: 52px !important;
    padding: 0 5px !important;
    flex-direction: column;
    gap: 5px !important;
    border-radius: 11px !important;
    background: var(--ap-well) !important;
}
.ap-aspect-btn .frame { display: block; border: 2px solid var(--ap-sub); border-radius: 3px; transition: border-color .14s; }
.ap-aspect-btn span { font-size: 13px; font-weight: 650; color: var(--ap-sub); line-height: 1; }
.ap-aspect-btn.active { background: var(--ap-accent-soft) !important; border-color: var(--ap-accent) !important; }
.ap-aspect-btn.active .frame { border-color: var(--ap-accent); background: var(--ap-accent-soft); }
.ap-aspect-btn.active span { color: var(--ap-accent-text); font-weight: 750; }

/* Seed Hero Card */
.ap-seed-input-wrap { position: relative; flex: 1; min-width: 220px; display: flex; align-items: center; }
.ap-seed-input-wrap input {
    width: 100%;
    height: 46px;
    font-family: var(--ap-mono);
    font-size: 18.5px;
    font-weight: 700;
    letter-spacing: 0.5px;
    background: var(--ap-well);
    padding: 0 88px 0 15px;
    border-radius: 11px;
}
.ap-seed-input-wrap.is-random input {
    color: var(--ap-muted);
    border-color: var(--ap-amber);
    background: var(--ap-amber-soft);
}
.ap-seed-badge {
    position: absolute;
    right: 10px;
    font-size: 12px;
    font-weight: 700;
    padding: 3px 9px;
    border-radius: 7px;
    background: var(--ap-amber-soft);
    color: var(--ap-amber-text);
    pointer-events: none;
}
.ap-seed-input-wrap:not(.is-random) .ap-seed-badge { display: none; }

/* Script Editor */
.ap-script-box {
    width: 100%;
    flex: 1;
    min-height: 175px;
    resize: none;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    border-radius: 13px;
    padding: 14px 16px;
    color: var(--ap-text);
    font: 15.5px/1.7 var(--ap-font);
    outline: none;
    scrollbar-width: thin;
}
.ap-script-box::placeholder { color: var(--ap-muted); }
.ap-help-sheet {
    background: var(--ap-accent-soft);
    border: 1px solid var(--ap-stroke-hi);
    border-radius: 11px;
    padding: 10px 14px;
    font-size: 13px;
    line-height: 1.6;
    color: var(--ap-text);
}
.ap-help-sheet code { font-family: var(--ap-mono); background: var(--ap-card); color: var(--ap-accent-text); padding: 1px 6px; border-radius: 5px; font-size: 12px; }

/* Collapsible Engine Footer Bar */
.ap-foot-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 8px 14px;
    border-radius: 12px;
    background: var(--ap-card);
    border: 1px solid var(--ap-stroke);
    cursor: pointer;
    user-select: none;
    transition: background .14s, border-color .14s;
}
.ap-foot-bar:hover { background: var(--ap-hover); border-color: var(--ap-stroke-hi); }
.ap-drawer { background: var(--ap-card); border: 1px solid var(--ap-stroke); border-radius: 14px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
.ap-switch {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 38px;
    padding: 0 14px;
    border-radius: 999px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    color: var(--ap-sub);
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
}
.ap-switch .knob { width: 8px; height: 8px; border-radius: 50%; background: var(--ap-muted); transition: background .14s; }
.ap-switch.on { background: var(--ap-accent-soft); border-color: var(--ap-accent); color: var(--ap-accent-text); }
.ap-switch.on .knob { background: var(--ap-accent); }
.ap-switch.warn { border-color: var(--ap-amber); color: var(--ap-amber-text); }

/* LoRA Mixer */
.ap-lora-title { font-size: 18px; font-weight: 750; letter-spacing: -0.2px; color: var(--ap-accent-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 240px; }
.ap-mixer-head {
    display: grid;
    grid-template-columns: 54px minmax(190px, 1.35fr) minmax(190px, 1fr) minmax(190px, 1fr) 42px;
    gap: 12px;
    align-items: center;
    padding: 0 14px;
    height: 34px;
    border-radius: 9px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    font-size: 12.5px;
    font-weight: 650;
    color: var(--ap-sub);
    flex: none;
}
.ap-mixer-list { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 4px; scrollbar-width: thin; }
.ap-mixer-row {
    display: grid;
    grid-template-columns: 54px minmax(190px, 1.35fr) minmax(190px, 1fr) minmax(190px, 1fr) 42px;
    gap: 12px;
    align-items: center;
    padding: 9px 14px;
    min-height: 58px;
    border-radius: 12px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    transition: border-color .14s, background .14s, opacity .14s;
}
.ap-mixer-row:hover { border-color: var(--ap-stroke-hi); }
.ap-mixer-row.muted { opacity: 0.45; }
.ap-mixer-row.missing { border-color: var(--ap-red); background: var(--ap-red-soft); }
.ap-mixer-model { display: flex !important; flex-direction: column; align-items: flex-start !important; justify-content: center !important; height: auto !important; padding: 3px 6px !important; border: 0 !important; background: transparent !important; text-align: left; min-width: 0; gap: 2px !important; }
.ap-mixer-model:hover { background: var(--ap-hover) !important; }
.ap-mixer-model .mname { font-size: 14.5px; font-weight: 650; color: var(--ap-text); width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ap-mixer-model .mfile { font-size: 11.5px; font-weight: 450; color: var(--ap-muted); width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ap-mixer-row.missing .mname, .ap-mixer-row.missing .mfile { color: var(--ap-red-text); }

/* Toggle Switch */
.ap-ios-switch {
    position: relative;
    width: 44px;
    height: 25px !important;
    padding: 0 !important;
    border-radius: 999px !important;
    border: 0 !important;
    background: var(--ap-switch-off) !important;
    cursor: pointer;
    transition: background .16s ease;
    flex: none;
}
.ap-ios-switch::after {
    content: "";
    position: absolute;
    top: 3px;
    left: 3px;
    width: 19px;
    height: 19px;
    border-radius: 50%;
    background: var(--ap-thumb);
    box-shadow: 0 1px 4px rgba(0,0,0,0.35);
    transition: transform .16s cubic-bezier(.34,1.36,.64,1);
}
.ap-ios-switch.on { background: var(--ap-accent-grad) !important; }
.ap-ios-switch.on::after { transform: translateX(19px); }

/* Direct Mixer Sliders */
.ap-wt-cell { display: flex; align-items: center; gap: 9px; --tone: var(--ap-accent); }
.ap-wt-cell.b { --tone: var(--ap-pass2); }
.ap-wt-cell.zero { --tone: var(--ap-muted); }
.ap-wt-cell input[type=range] {
    appearance: none;
    flex: 1;
    height: 6px !important;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 99px !important;
    background: linear-gradient(90deg, var(--tone) var(--pct), var(--ap-track) var(--pct)) !important;
    cursor: pointer;
}
.ap-wt-cell input[type=range]::-webkit-slider-thumb { appearance: none; width: 17px; height: 17px; border-radius: 50%; background: var(--ap-thumb); border: 1.5px solid var(--ap-stroke-hi); box-shadow: 0 1px 4px rgba(0,0,0,0.35); }
.ap-wt-cell input[type=number] {
    appearance: textfield;
    width: 62px;
    height: 34px;
    padding: 0 6px;
    text-align: center;
    font: 14px var(--ap-mono);
    font-weight: 700;
    color: var(--tone);
    border-radius: 9px;
    background: var(--ap-card);
}
.ap-wt-cell input[type=number]::-webkit-inner-spin-button,
.ap-wt-cell input[type=number]::-webkit-outer-spin-button { appearance: none; margin: 0; }

/* Final Cinema Viewer */
.ap-prog-track { width: 100%; height: 4px; background: var(--ap-track); border-radius: 99px; overflow: hidden; flex: none; }
.ap-prog-fill { height: 100%; width: 0%; background: var(--ap-accent-grad); border-radius: 99px; transition: width .25s ease; }
.ap-cinema-stage {
    position: relative;
    flex: 1;
    min-height: 440px;
    background: var(--ap-cinema-bg);
    border: 1px solid var(--ap-stroke);
    border-radius: 15px;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
}
.ap-cinema-stage video { display: block; flex: 1 1 100%; width: 100% !important; min-width: 100%; max-width: 100% !important; height: 100% !important; max-height: 550px; background: var(--ap-stage); object-fit: contain; }
.ap-cinema-stage:not(.has-src) video { display: none !important; }
.ap-cinema-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: rgba(244, 242, 236, 0.52); pointer-events: none; }
.ap-cinema-empty .ap-note { color: rgba(244, 242, 236, 0.58); }
.ap-cinema-stage.has-src .ap-cinema-empty { display: none; }
.ap-triple-grid { flex: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 13px; align-content: start; }
.ap-triple-cell { background: var(--ap-card); border: 1px solid var(--ap-stroke); border-radius: 13px; padding: 11px; display: flex; flex-direction: column; gap: 9px; }
.ap-triple-cell video { width: 100%; aspect-ratio: 16 / 9; background: #000; object-fit: contain; border-radius: 9px; }
.ap-compare-pane { min-width: 0; }
.ap-compare-pane.active { border-color: var(--ap-accent); }
.ap-compare-pane.active .ap-kicker { color: var(--ap-text); }
.ap-compare-empty { display: grid; place-items: center; aspect-ratio: 16 / 9; border-radius: 9px; background: var(--ap-stage); }
.ap-vlink { color: var(--ap-accent-text); text-decoration: none; font-size: 13.5px; font-weight: 650; display: inline-flex; align-items: center; gap: 5px; }
.ap-vlink:hover { text-decoration: underline; }
.ap-vlink:not([href]) { opacity: 0.35; pointer-events: none; }
.ap-tab-dot { width: 7px; height: 7px; border-radius: 50%; background: transparent; }
.has-video .ap-tab-dot { background: var(--ap-green); }
.ap-note { font-size: 13.5px; color: var(--ap-sub); white-space: pre-wrap; overflow-wrap: anywhere; }
.ap-note.err { color: var(--ap-red-text); }

/* V3.0 Giant Touch Buttons, Upload Progress Bar, Overflow Menu & iPad Pill Faders */
.ap-big-btn {
    height: 54px !important;
    border-radius: 15px !important;
    border: 1px solid var(--ap-big-btn-border) !important;
    background: var(--ap-big-btn-bg) !important;
    color: var(--ap-sub) !important;
    font-size: 15px !important;
    font-weight: 700 !important;
    padding: 0 18px !important;
}
.ap-big-btn:hover:not(:disabled) { border-color: rgba(244, 242, 236, 0.30) !important; color: var(--ap-text) !important; background: var(--ap-hover) !important; }
.ap-big-btn.active {
    background: var(--ap-accent-grad) !important;
    color: var(--ap-on-accent) !important;
    border-color: rgba(244, 242, 236, 0.18) !important;
    box-shadow: var(--ap-active-shadow);
}
.ap-big-btn.soft-active {
    background: var(--ap-accent-soft) !important;
    color: var(--ap-accent-text) !important;
    border-color: var(--ap-accent) !important;
}

.ap-up-box {
    border-radius: 13px;
    padding: 11px 14px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke-hi);
    display: flex;
    flex-direction: column;
    gap: 7px;
}
.ap-up-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; font-weight: 700; }
.ap-up-lbl { color: var(--ap-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ap-up-pct { font-family: var(--ap-mono); color: var(--ap-accent-text); flex: none; }
.ap-up-track { width: 100%; height: 9px; border-radius: 99px; background: var(--ap-track); overflow: hidden; }
.ap-up-fill { height: 100%; width: 0%; border-radius: 99px; background: var(--ap-accent-grad); transition: width 0.08s linear; }

.ap-more-wrap { position: relative; flex: none; }
.ap-more-btn {
    width: 40px !important;
    height: 40px !important;
    padding: 0 !important;
    border-radius: 12px !important;
    font-size: 18px !important;
    font-weight: 800 !important;
    background: var(--ap-well) !important;
    color: var(--ap-sub) !important;
}
.ap-more-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    min-width: 190px;
    padding: 7px;
    border-radius: 15px;
    background: var(--ap-card-solid);
    border: 1px solid var(--ap-stroke-hi);
    box-shadow: 0 18px 44px rgba(0, 0, 0, 0.56);
    display: flex;
    flex-direction: column;
    gap: 4px;
    z-index: 30;
}
.ap-more-pop button {
    width: 100%;
    height: 42px !important;
    justify-content: flex-start !important;
    padding: 0 13px !important;
    border: 0 !important;
    border-radius: 10px !important;
    background: transparent !important;
    font-size: 14px !important;
    font-weight: 650 !important;
    color: var(--ap-text) !important;
}
.ap-more-pop button:hover { background: var(--ap-hover) !important; }
.ap-more-pop button.danger { color: var(--ap-red-text) !important; }

.ap-split-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 11px 16px;
    border-radius: 15px;
    background: var(--ap-accent-soft);
    border: 1.5px solid var(--ap-accent);
    flex: none;
}

/* iPad Control Center 46px Thick Pill Fader for LORA配方台 */
.ap-fader-row {
    display: grid;
    grid-template-columns: 54px minmax(170px, 1.15fr) minmax(160px, 1fr) minmax(160px, 1fr) auto;
    gap: 13px;
    align-items: center;
    padding: 12px 16px;
    border-radius: 16px;
    background: var(--ap-card);
    border: 1px solid var(--ap-stroke);
    transition: opacity .15s ease, border-color .15s ease;
}
.ap-fader-row:hover { border-color: var(--ap-stroke-hi); }
.ap-fader-row.muted { opacity: 0.45; }
.ap-fader-row.missing { border-color: var(--ap-red); background: var(--ap-red-soft); }
.ap-big-switch {
    position: relative;
    width: 52px !important;
    height: 30px !important;
    padding: 0 !important;
    border-radius: 999px !important;
    border: 0 !important;
    background: var(--ap-switch-off) !important;
    cursor: pointer;
    flex: none;
}
.ap-big-switch::after {
    content: "";
    position: absolute;
    top: 3px;
    left: 3px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--ap-thumb);
    box-shadow: 0 2px 5px rgba(0,0,0,0.35);
    transition: transform .16s cubic-bezier(.34,1.36,.64,1);
}
.ap-big-switch.on { background: var(--ap-accent-grad) !important; box-shadow: inset 0 1px 0 rgba(244, 242, 236, 0.2); }
.ap-big-switch.on::after { transform: translateX(22px); }

.ap-pill-fader {
    position: relative;
    height: 46px;
    border-radius: 14px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    overflow: hidden;
    cursor: ew-resize;
    user-select: none;
    touch-action: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 14px;
}
.ap-pill-fader:hover { border-color: var(--ap-stroke-hi); }
.ap-pill-fader .pf-fill {
    position: absolute;
    inset: 0 auto 0 0;
    width: 0%;
    background: var(--ap-fader-a);
    pointer-events: none;
}
.ap-pill-fader.pass2 .pf-fill { background: var(--ap-fader-b); }
.ap-pill-fader .pf-lbl { position: relative; z-index: 1; font-size: 12.5px; font-weight: 700; color: var(--ap-sub); pointer-events: none; }
.ap-pill-fader .pf-val { position: relative; z-index: 1; font: 800 14.5px var(--ap-mono); color: var(--ap-text); pointer-events: none; }

/* 60/120fps Hardware-Accelerated GPU Segment Transition & Agent Pack Studio */
@keyframes apSlideInNext {
    from { opacity: 0.32; transform: translate3d(24px, 0, 0); }
    to   { opacity: 1;    transform: translate3d(0, 0, 0); }
}
@keyframes apSlideInPrev {
    from { opacity: 0.32; transform: translate3d(-24px, 0, 0); }
    to   { opacity: 1;    transform: translate3d(0, 0, 0); }
}
.ap-stage-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 14px;
    will-change: transform, opacity;
}
.ap-stage-body.ap-slide-next { animation: apSlideInNext 0.26s cubic-bezier(0.22, 1, 0.36, 1); }
.ap-stage-body.ap-slide-prev { animation: apSlideInPrev 0.26s cubic-bezier(0.22, 1, 0.36, 1); }

.ap-seg-lora-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 9px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 800;
    background: rgba(244, 242, 236, 0.13);
    color: var(--ap-text);
    border: 1px solid rgba(244, 242, 236, 0.34);
    margin-right: 6px;
    vertical-align: baseline;
}
.ap-seg-lora-tag.warn {
    background: var(--ap-red-soft);
    color: var(--ap-red-text);
    border-color: var(--ap-red);
}
.ap-lora-scope {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 12px;
    border-radius: 14px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    transition: border-color .16s ease, background .16s ease;
}
.ap-lora-scope.is-custom {
    background: var(--ap-scope-custom-bg);
    border-color: var(--ap-scope-custom-border);
}
.ap-scope-pill {
    height: 40px !important;
    padding: 0 15px !important;
    border-radius: 999px !important;
    font-size: 13.5px !important;
    font-weight: 750 !important;
    background: var(--ap-ctrl) !important;
    border: 1px solid rgba(244, 242, 236, 0.18) !important;
    color: var(--ap-text) !important;
}
.ap-scope-pill:hover {
    border-color: var(--ap-stroke-hi) !important;
    background: var(--ap-accent-soft) !important;
}
.ap-scope-pill.custom-on {
    background: var(--ap-amber-grad) !important;
    border-color: var(--ap-amber) !important;
    color: var(--ap-on-amber) !important;
    font-weight: 800 !important;
    box-shadow: 0 4px 16px rgba(244, 242, 236, 0.16);
    cursor: default;
}
.ap-scope-reset {
    height: 40px !important;
    padding: 0 13px !important;
    border-radius: 999px !important;
    font-size: 13px !important;
    font-weight: 700 !important;
    background: var(--ap-card) !important;
    border: 1px solid var(--ap-stroke) !important;
    color: var(--ap-sub) !important;
}
.ap-scope-reset:hover {
    border-color: var(--ap-red) !important;
    color: var(--ap-red-text) !important;
    background: var(--ap-red-soft) !important;
}

.ap-pack-nav {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 6px;
    border-radius: 999px;
    background: var(--ap-accent-soft);
    border: 1px solid var(--ap-stroke-hi);
}
.ap-pack-nav button {
    width: 26px !important;
    height: 26px !important;
    padding: 0 !important;
    border-radius: 50% !important;
    border: 0 !important;
    background: var(--ap-card) !important;
    color: var(--ap-text) !important;
}
.ap-pack-nav .ap-pack-cur {
    font-size: 13px;
    font-weight: 700;
    color: var(--ap-accent-text);
    padding: 0 6px;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.ap-pack-drop {
    border: 2px dashed var(--ap-stroke-hi);
    border-radius: 16px;
    background: var(--ap-card);
    padding: 22px 20px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    cursor: pointer;
    text-align: center;
    transition: border-color .16s ease, background .16s ease, transform .14s ease;
}
.ap-pack-drop:hover, .ap-pack-drop.dragover {
    border-color: var(--ap-accent);
    background: var(--ap-accent-soft);
    transform: translateY(-1px);
}
.ap-pack-drop.compact {
    flex-direction: row;
    justify-content: space-between;
    padding: 13px 16px;
    border-style: solid;
    border-width: 1px;
    text-align: left;
    cursor: default;
}
.ap-pack-drop.compact:hover { transform: none; background: var(--ap-card); }
.ap-pack-icon {
    width: 48px;
    height: 48px;
    border-radius: 14px;
    background: var(--ap-accent-soft);
    color: var(--ap-accent);
    display: grid;
    place-items: center;
    flex: none;
}
.ap-seg-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-right: 3px;
    scrollbar-width: thin;
}
.ap-seg-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 15px;
    background: var(--ap-card);
    border: 1.5px solid var(--ap-stroke);
    cursor: pointer;
    transition: border-color .15s ease, background .15s ease, transform .12s ease, box-shadow .15s ease;
}
.ap-seg-item:hover { border-color: rgba(244, 242, 236, 0.24); }
.ap-seg-item.active {
    border-color: var(--ap-seg-active-border);
    background: var(--ap-seg-active-bg);
    box-shadow: var(--ap-seg-active-shadow);
}
.ap-seg-item.dragover { border-color: var(--ap-accent); transform: scale(1.01); }
.ap-seg-idx {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: var(--ap-well);
    color: var(--ap-sub);
    font: 750 14px/1 var(--ap-mono);
    display: grid;
    place-items: center;
    flex: none;
}
.ap-seg-item.active .ap-seg-idx { background: var(--ap-accent-grad); color: var(--ap-on-accent); }
.ap-seg-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.ap-seg-title {
    font-size: 15px;
    font-weight: 700;
    color: var(--ap-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.ap-seg-sub {
    font-size: 12.5px;
    color: var(--ap-sub);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.ap-seg-thumbs { display: flex; align-items: center; gap: 5px; flex: none; }
.ap-seg-thumb {
    width: 40px;
    height: 40px;
    border-radius: 9px;
    object-fit: cover;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    display: block;
}
.ap-seg-sec {
    width: 64px !important;
    height: 34px !important;
    padding: 0 6px !important;
    text-align: center;
    font: 700 13.5px var(--ap-mono) !important;
    border-radius: 9px !important;
    background: var(--ap-well) !important;
}
.ap-seg-mode {
    height: 34px !important;
    padding: 0 11px !important;
    border-radius: 9px !important;
    font-size: 12.5px !important;
    font-weight: 700 !important;
}
.ap-seg-mode.cont { background: rgba(244, 242, 236, 0.11) !important; color: var(--ap-text) !important; border-color: rgba(244, 242, 236, 0.24) !important; }
.ap-seg-mode.cut { background: var(--ap-accent-grad) !important; color: var(--ap-on-accent) !important; border-color: rgba(244, 242, 236, 0.18) !important; }
.ap-seg-item.dimmed { opacity: 0.42; }
.ap-seg-skip-tag {
    display: inline-block;
    margin-left: 7px;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 700;
    color: var(--ap-muted);
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    vertical-align: middle;
}

/* 00 Node Plan-B Compact Range Strip & Single-Row Engine Dock */
.ap-pack-dock {
    margin-top: auto;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding: 9px 13px;
    border-radius: 14px;
    background: var(--ap-card);
    border: 1px solid var(--ap-stroke);
}
.ap-dock-group {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
}
.ap-dock-lbl {
    font-size: 12px;
    font-weight: 650;
    color: var(--ap-sub);
    white-space: nowrap;
}
.ap-shell .ap-mini-seg {
    display: inline-flex;
    align-items: center;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    border-radius: 10px;
    padding: 2.5px;
    gap: 2px;
}
.ap-shell .ap-mini-seg button {
    height: 28px;
    padding: 0 10px;
    border: 0;
    border-radius: 7.5px;
    background: transparent;
    color: var(--ap-sub);
    font-size: 12.5px;
    font-weight: 650;
}
.ap-shell .ap-mini-seg button:hover:not(:disabled) {
    color: var(--ap-text);
    background: var(--ap-hover);
}
.ap-shell .ap-mini-seg button.active {
    background: var(--ap-accent-grad);
    color: var(--ap-on-accent);
    font-weight: 750;
    box-shadow: 0 1px 5px rgba(0, 0, 0, 0.28);
}
.ap-shell .ap-mini-range {
    height: 30px;
    width: 76px;
    padding: 0 8px;
    border-radius: 9px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    color: var(--ap-text);
    font: 700 12.5px var(--ap-mono);
    text-align: center;
}
.ap-shell .ap-mini-range::placeholder {
    color: var(--ap-muted);
    font-family: var(--ap-font);
    font-weight: 500;
    font-size: 12px;
}
.ap-shell .ap-mini-range.has-val {
    border-color: var(--ap-accent);
    background: var(--ap-accent-soft);
}
.ap-shell .ap-mini-range.invalid {
    border-color: var(--ap-red);
    background: var(--ap-red-soft);
    color: var(--ap-red-text);
}
.ap-shell .ap-chip-sw {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 999px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    color: var(--ap-sub);
    font-size: 12.5px;
    font-weight: 650;
}
.ap-shell .ap-chip-sw:hover:not(:disabled) {
    border-color: var(--ap-stroke-hi);
    color: var(--ap-text);
    background: var(--ap-hover);
}
.ap-shell .ap-chip-sw .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ap-muted);
    transition: background .14s ease, box-shadow .14s ease;
    flex: none;
}
.ap-shell .ap-chip-sw.on {
    background: var(--ap-accent-soft);
    border-color: var(--ap-accent);
    color: var(--ap-accent-text);
}
.ap-shell .ap-chip-sw.on .dot {
    background: var(--ap-green);
    box-shadow: 0 0 6px var(--ap-green);
}
.ap-shell .ap-chip-sw.warn {
    border-color: var(--ap-amber);
    color: var(--ap-amber-text);
}
.ap-shell .ap-dock-act {
    height: 32px;
    padding: 0 12px;
    border-radius: 999px;
    background: var(--ap-well);
    border: 1px solid var(--ap-stroke);
    color: var(--ap-text);
    font-size: 12.5px;
    font-weight: 700;
}

/* Fullscreen Image Lightbox */
dialog.ap-lightbox { margin: auto; padding: 0; border: 1px solid var(--ap-stroke-hi); border-radius: 18px; background: var(--ap-card-solid); box-shadow: 0 32px 90px rgba(0,0,0,0.68); max-width: 92vw; max-height: 92dvh; overflow: hidden; color: var(--ap-text); font-family: var(--ap-font); }
dialog.ap-lightbox::backdrop { background: rgba(0, 0, 0, 0.72); backdrop-filter: blur(12px); }
.ap-lb-box { display: flex; flex-direction: column; }
.ap-lb-bar { display: flex; align-items: center; justify-content: space-between; padding: 12px 18px; border-bottom: 1px solid var(--ap-stroke); }
.ap-lb-cap { font-size: 14.5px; font-weight: 650; color: var(--ap-text); }
.ap-lb-close { width: 32px; height: 32px; border-radius: 50%; border: 0; background: var(--ap-well); color: var(--ap-text); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
.ap-lb-close:hover { background: var(--ap-hover); }
.ap-lb-img { max-width: 88vw; max-height: 82dvh; object-fit: contain; display: block; background: var(--ap-stage); }

/* V3.5.3: wrapping rows rather than overlapping controls on compact/zoomed nodes. */
.ap-shell > * { flex-shrink: 0; min-width: 0; }
.ap-shell > .ap-seg-list { flex: 1 0 170px; }
.ap-shell > .ap-card.ap-fill { flex: 1 0 520px; }
.ap-stage-body > .ap-card.ap-fill { min-height: 240px; }
.ap-shell .ap-row.ap-nowrap { flex-wrap: wrap; }
.ap-shell .ap-row.ap-nowrap > button { flex-shrink: 0; }
.ap-banner, .ap-card-head { flex-wrap: wrap; min-width: 0; }
.ap-pack-nav { flex-wrap: wrap; max-width: 100%; }
.ap-pack-nav button.ap-nav-reroll { width: auto !important; min-width: 76px; padding: 0 10px !important; border-radius: 9px !important; white-space: nowrap; }
.ap-dock-group { max-width: 100%; min-width: 0; }
.ap-shell .ap-mini-seg { flex-wrap: wrap; max-width: 100%; }
.ap-seg-item { flex: none; flex-wrap: wrap; min-width: 0; }
.ap-seg-item .ap-seg-meta { flex: 1 1 170px; }
.ap-seg-item button { flex: none; white-space: nowrap; }
.ap-seg-thumbs { flex-wrap: wrap; max-width: 100%; }
.ap-range-explain { flex-basis: 100%; }
.ap-shared-ref-row { flex-wrap: wrap; }
.ap-shared-ref-row button { white-space: nowrap; }
.ap-shell .ap-audio-row { grid-template-columns: repeat(auto-fit,minmax(165px,1fr)); }
.ap-shell select.ap-grow { min-width: 130px; max-width: 100%; }
`;

// ============================================================================
// Dual-Theme LoRA Recipe Library Modal Stylesheet (D3 / L3 Synced)
// ============================================================================
const libraryCSS = el("style", document.head);
libraryCSS.textContent = `
dialog.bcl{--accent:var(--ap-accent);--ink:var(--ap-text);--muted:var(--ap-sub);--edge:var(--ap-stroke);--base:var(--ap-canvas);--surface:var(--ap-card-solid);position:fixed;inset:0;margin:auto;width:min(1160px,96vw);max-width:96vw;height:min(760px,92dvh);max-height:92dvh;overflow:hidden;background:var(--ap-modal-bg);color:var(--ink);border:1px solid var(--ap-stroke-hi);border-radius:18px;box-shadow:0 32px 90px rgba(0,0,0,.68);padding:0;font:13.5px/1.45 var(--ap-font);color-scheme:var(--ap-scheme);isolation:isolate}
.bcl[open]{display:flex;flex-direction:column}
.bcl::backdrop{background:rgba(0,0,0,.62);backdrop-filter:blur(12px)}
.bcl *{box-sizing:border-box;min-width:0}
.bcl :is(button,select,input){font:inherit;color:inherit}
.bcl button{display:inline-flex;align-items:center;justify-content:center;gap:6px;line-height:1;border:1px solid var(--edge);border-radius:9px;font-weight:550;cursor:pointer;white-space:nowrap;background:var(--ap-ctrl);padding:0 13px;height:34px;transition:background .15s,border-color .15s,color .15s}
.bcl button:hover:not(:disabled){background:var(--ap-hover);border-color:var(--ap-stroke-hi)}
.bcl button:disabled{opacity:.36;cursor:default}
.bcl button.primary{background:var(--ap-accent-grad);border-color:transparent;color:var(--ap-on-accent);font-weight:700}
.bcl button.primary:hover:not(:disabled){background:var(--ap-accent-hi)}
.bcl button.ghost{color:var(--muted);background:none;border:1px solid transparent;padding:0 8px;gap:5px}
.bcl button.ghost:hover:not(:disabled){background:var(--ap-hover);color:var(--ink)}
.bcl button.red,.bcl button.red:hover:not(:disabled){color:var(--ap-red-text)}
.bcl input{background:var(--ap-well);color:var(--ink);border:1px solid var(--edge);border-radius:8px;padding:7px 10px;margin:0}
.bcl :is(input,button,select):focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.bcl .row{display:flex;align-items:center;gap:10px}
.bcl .grow{flex:1}
.bcl .cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bcl .muted{color:var(--muted);font-size:12px}
.bcl .top{padding:14px 20px;border-bottom:1px solid var(--edge);background:var(--surface);flex:none}
.bcl .brand{display:grid;place-items:center;width:34px;height:34px;background:var(--ap-accent-soft);border:1px solid var(--ap-stroke-hi);color:var(--accent);border-radius:10px}
.bcl .top h2{font-size:16px;font-weight:700;line-height:1.25;margin:0}
.bcl .top small{font-size:11px;color:var(--ap-accent-text);font-weight:600}
.bcl .top .divider{height:20px;width:1px;background:var(--edge);margin:0 4px}
.bcl .body{flex:1;min-height:0;display:grid;grid-template-columns:232px minmax(0,1fr)}
.bcl .side{display:flex;flex-direction:column;padding:14px 12px 12px;background:var(--ap-well);border-right:1px solid var(--edge);min-height:0}
.bcl .side .new{width:100%;border-color:var(--ap-stroke-hi);background:var(--ap-accent-soft);color:var(--ap-accent-text);height:34px;flex:none}
.bcl .side .new:hover{background:var(--ap-hover)}
.bcl .search{display:flex;align-items:center;border:1px solid var(--edge);border-radius:9px;background:var(--surface);color:var(--muted);gap:6px;margin:10px 0;padding:0 10px;flex:none}
.bcl .search input{border:0;background:none;padding:7px 0;width:100%;font-size:12.5px;outline:none}
.bcl .search:focus-within{border-color:var(--accent)}
.bcl .slist{flex:1;min-height:0;overflow:auto;scrollbar-width:thin}
.bcl .section{color:var(--ap-muted);font-size:11px;margin:10px 8px 5px;font-weight:600}
.bcl .item{height:auto;display:flex;align-items:center;text-align:left;gap:9px;width:100%;padding:8px;background:none;border:1px solid transparent;border-radius:10px;margin-bottom:4px;line-height:1.35;justify-content:flex-start}
.bcl .item.active{background:var(--ap-accent-soft);border-color:var(--accent);color:var(--ink)}
.bcl .item .mark{color:var(--muted);background:var(--surface);border-radius:8px;width:28px;height:28px;display:grid;place-items:center;flex:none}
.bcl .active .mark{background:var(--accent);color:var(--ap-on-accent)}
.bcl .item .sub{display:block;color:var(--muted);font-size:11px;margin-top:2px;font-weight:400}
.bcl .item .dot{height:7px;width:7px;flex:none;border-radius:10px;background:var(--ap-green);margin-right:3px}
.bcl .sidefoot{padding:10px 6px 2px;border-top:1px solid var(--edge);line-height:1.5}
.bcl .main{min-height:0;display:flex;flex-direction:column;padding:0 20px;background:var(--base)}
.bcl .summary{padding:14px 0 12px;flex:none}
.bcl .recipeName{display:flex;align-items:center;gap:6px}
.bcl input.name{font-size:18px;font-weight:700;width:100%;border:1px solid transparent;background:transparent;padding:4px 7px;margin-left:-7px}
.bcl .name:hover,.bcl .name:focus{border:1px solid var(--ap-stroke-hi);background:var(--surface)}
.bcl .summary .muted{margin-top:3px}
.bcl .pill{display:inline-flex;align-items:center;gap:5px;color:var(--ap-green-text);font-size:11.5px;font-weight:600;background:var(--ap-green-soft);padding:3px 9px;border-radius:999px;white-space:nowrap}
.bcl .pill.draft{color:var(--ap-amber-text);background:var(--ap-amber-soft)}
.bcl .stats{display:flex;gap:7px;flex:none}
.bcl .stats span{border-radius:8px;background:var(--ap-accent-soft);color:var(--ap-accent-text);padding:5px 10px;font-size:12px;font-weight:650;font-variant-numeric:tabular-nums}
.bcl .stats span+span{background:var(--ap-amber-soft);color:var(--ap-pass2)}
.bcl .cols{display:grid;align-items:center;grid-template-columns:24px minmax(100px,1fr) minmax(132px,21%) minmax(132px,21%) 87px;gap:12px;padding:0 12px}
.bcl .thead{font-size:11.5px;color:var(--muted);height:32px;flex:none;background:var(--ap-well);border:1px solid var(--edge);border-radius:9px}
.bcl .thead span:nth-child(3){color:var(--ap-accent-text)}
.bcl .thead span:nth-child(4){color:var(--ap-pass2)}
.bcl .thead span:last-child{text-align:center}
.bcl .list{overflow-y:auto;overflow-x:hidden;flex:1;min-height:0;scrollbar-width:thin}
.bcl .track{min-height:56px;border-bottom:1px solid var(--edge);padding:6px 12px;transition:background .12s}
.bcl .track:hover{background:var(--ap-hover)}
.bcl .track.missing{background:var(--ap-red-soft);box-shadow:inset 3px 0 var(--ap-red)}
.bcl .missing :is(.model,.model .small,.model svg,.idx){color:var(--ap-red-text)}
.bcl .idx{font:12px var(--ap-mono);color:var(--ap-muted)}
.bcl button.model{border:0;text-align:left;justify-content:space-between;padding:3px 0;background:transparent;height:auto;min-height:36px;width:100%;font-weight:600;font-size:13.5px}
.bcl .model>span{display:block}
.bcl .model .small{font-size:11.5px;color:var(--muted);display:block;font-weight:400;margin-top:2px;line-height:1.15}
.bcl .model svg{color:var(--ap-muted)}
.bcl .weight{display:flex;align-items:center;gap:8px;--tone:var(--accent)}
.bcl .weight.b{--tone:var(--ap-pass2)}
.bcl input[type=range]{appearance:none;flex:1;border:none;height:4px;border-radius:99px;background:linear-gradient(90deg,var(--tone) var(--pct),var(--ap-track) var(--pct));padding:0;cursor:pointer}
.bcl input[type=range]::-webkit-slider-thumb{appearance:none;width:14px;height:14px;border-radius:50%;background:var(--ap-thumb);border:1.5px solid var(--ap-stroke-hi)}
.bcl input[type=number]{appearance:textfield;padding:5px 3px;width:58px;text-align:center;font:13px var(--ap-mono);color:var(--tone);height:30px;background:var(--surface);font-variant-numeric:tabular-nums}
.bcl input[type=number]::-webkit-inner-spin-button,.bcl input[type=number]::-webkit-outer-spin-button{appearance:none;margin:0}
.bcl .weight.zero{--tone:var(--ap-muted)}
.bcl .ops{display:flex;justify-content:flex-end}
.bcl .ops button{height:28px;width:28px;padding:0;border-radius:7px}
.bcl .ops .remove:hover{color:var(--ap-red-text)!important;background:var(--ap-red-soft)!important}
.bcl .tools{padding:10px 0;flex:none}
.bcl .tools .add{background:none;border:1px dashed var(--ap-stroke-hi);color:var(--ap-accent-text)}
.bcl .tools .add:hover{background:var(--ap-accent-soft);border-color:var(--accent)}
.bcl .foot{min-height:58px;border-top:1px solid var(--edge);padding:11px 20px;flex:none;background:var(--surface)}
.bcl .status{font-size:12.5px;color:var(--ap-green-text);max-height:52px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
.bcl .error{color:var(--ap-red-text)!important}
.bcl .shade{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);backdrop-filter:blur(8px);z-index:2}
.bcl .box{width:min(450px,92%);border:1px solid var(--ap-stroke-hi);background:var(--surface);padding:18px;border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,.45);max-height:94%;overflow:auto}
.bcl .box .caption{font-size:15px;font-weight:700;margin-bottom:10px;overflow-wrap:anywhere}
.bcl .box .row{margin-top:14px;justify-content:flex-end;flex-wrap:wrap}
.bcl .box input{width:100%}
.bcl .box .path{overflow-wrap:anywhere;margin:0 0 10px}
.bcl .box.pick{width:min(720px,94%);max-height:87%;display:flex;flex-direction:column}
.bcl .box.pick>div:not(.results){flex:none}
.bcl .results{overflow:auto;min-height:0;margin-top:10px}
.bcl .results button{display:block;text-align:left;white-space:normal;word-break:break-all;line-height:1.45;width:100%;height:auto;padding:8px 12px;background:none;border:0;border-radius:8px;font-weight:450}
.bcl .results button:hover{background:var(--ap-hover)}
.bcl .results button.chosen{color:var(--ap-accent-text);font-weight:650}
.bcl .mobile{display:none}
.bcl [hidden]{display:none!important}
.bcl .recipeName .name{width:clamp(115px,calc(var(--len)*1em + 20px),100%);text-overflow:ellipsis}
.bcl .recipeName .name:focus{width:100%}
`;

// ============================================================================
// Recipe Helpers & Apple Pro Modal Editor (100% compatible with recipe.py)
// ============================================================================
const loadShelf = () => endpoint("shelf");
const writeShelf = (book, id, recipe) => endpoint("shelf", {rev: book.rev, id, ...(recipe ? {recipe} : {remove: true})});
const fileAccept = ".bunnylora,.json";
const sameRecipe = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function cleanRecipe(x) {
    if (x?.format !== "BUNNY.LoRA/1" || typeof x.name !== "string" || !x.name.trim() || x.name.length > 80 || !Array.isArray(x.rows) || x.rows.length < 1 || x.rows.length > 64) {
        throw Error("请选择 BUNNY LoRA 配方 JSON");
    }
    const rows = x.rows.map(r => {
        if (!r || typeof r.file !== "string" || !r.file.toLowerCase().endsWith(".safetensors") || !Number.isFinite(r.a) || !Number.isFinite(r.b) || typeof r.sha256 !== "string") {
            throw Error("请检查模型名、权重和文件指纹");
        }
        return {file: r.file, sha256: r.sha256, a: r.a, b: r.b};
    });
    return {format: x.format, name: x.name.trim(), rows};
}

async function importOne(f) {
    if (!f || f.size > 512000) throw Error("请选择单套 .bunnylora 或旧版配方 JSON");
    let value;
    try {
        value = JSON.parse((await f.text()).replace(/^\uFEFF/, ""));
    } catch {
        throw Error("无法读取配方，请选择 .bunnylora 或旧版配方 JSON");
    }
    return endpoint("inspect", cleanRecipe(value));
}

function exportOne(d) {
    d = cleanRecipe(d);
    download(new Blob([JSON.stringify(d)], {type: "application/octet-stream"}), "BUNNY_" + filename(d.name) + ".bunnylora");
}

function issueText(report) {
    const problems = report.issues.flatMap((issue, i) => (issue ? [issue + " · " + report.recipe.rows[i].file] : []));
    return problems.length ? "有 " + problems.length + " 个 LoRA 需核对，点红色行替换，或将该行两采都设为 0。\n" + problems.join("\n") : "";
}

function editor(d, options, apply, book, changed, initial) {
    const warnings = new Map();
    const highlight = report => {
        warnings.clear();
        report.recipe.rows.forEach((r, i) => { if (report.issues[i]) warnings.set(r.file + "\n" + r.sha256, report.issues[i]); });
    };
    highlight(initial);

    const dlg = el("dialog", document.body, "bcl");
    dlg.setAttribute("aria-label", "LoRA 配方库");
    const top = el("div", dlg, "top row");
    icon(el("div", top, "brand"), "tune", 19);
    const brand = el("div", top, "grow");
    el("h2", brand, "", "LoRA 配方库");
    el("small", brand, "", "BUNNY  ·  STUDIO PRO");
    const file = el("input", top);
    file.hidden = true; file.type = "file"; file.accept = fileAccept;
    action(top, "upload", "读取配方", () => file.click(), "ghost", "读取配方");
    action(top, "download", "分享配方", () => commit("export"), "ghost", "分享配方");
    el("div", top, "divider");
    action(top, "close", "", () => askClose(), "ghost", "关闭");

    const body = el("div", dlg, "body"), side = el("aside", body, "side"), main = el("section", body, "main");
    action(side, "plus", "新建配方", () => guard(() => fresh()), "new");
    const searchRow = el("label", side, "search");
    icon(searchRow, "search", 14);
    const search = el("input", searchRow);
    search.placeholder = "搜索配方"; search.type = "search"; search.oninput = () => nav();
    const sideList = el("div", side, "slist");
    el("div", side, "muted sidefoot", "配方独立保存于节点 recipes 目录，导出仅分享单个 .bunnylora 文件。");

    const mobile = el("div", main, "mobile row");
    const select = el("select", mobile, "grow");
    select.setAttribute("aria-label", "切换配方");
    select.onchange = () => { const v = select.value; select.value = id; guard(() => choose(v)); };
    action(mobile, "plus", "新建", () => guard(() => fresh()), "new");

    const summary = el("div", main, "summary row"), meta = el("div", summary, "grow"), head = el("div", meta, "recipeName");
    const title = el("input", head, "name");
    title.maxLength = 80; title.autocomplete = "off"; title.setAttribute("aria-label", "配方名称"); title.placeholder = "输入配方名称";
    action(head, "edit", "", () => { title.focus(); title.select(); }, "ghost", "修改名称");
    const flag = el("span", head, "pill");
    const sub = el("div", meta, "muted");
    const stats = el("div", summary, "stats"), aCount = el("span", stats), bCount = el("span", stats);
    const hd = el("div", main, "cols thead");
    for (const label of ["#", "模型文件", "一采权重", "二采权重", "操作"]) el("span", hd, "", label);
    const list = el("div", main, "list");
    const tools = el("div", main, "row tools");
    action(tools, "plus", "添加 LoRA", () => picker(-1), "add");
    el("span", tools, "muted", "拖动滑块或输入数值，0 跳过该采。");
    el("span", tools, "grow");
    const revert = action(tools, "reset", "还原", () => { draft = structuredClone(original); draw(); say("已还原本次编辑。"); }, "ghost");
    const del = action(tools, "trash", "删除配方", () => removeRecipe(), "ghost red");

    const foot = el("div", dlg, "row foot");
    const status = el("div", foot, "status grow");
    status.setAttribute("role", "status");
    action(foot, null, "仅应用", () => commit("use"), "ghost");
    action(foot, "copy", "另存为", () => asNew());
    action(foot, "save", "保存并应用", () => commit("save"), "primary");

    let active = cleanRecipe(d), entry = structuredClone(active), original = structuredClone(active), draft = structuredClone(active);
    let id = book.items.find(x => sameRecipe(x.recipe, active))?.id || "canvas";
    let dirty = false, busy = false, overlay = null, temp = false;
    const say = (text, err = false) => { status.textContent = text; status.classList.toggle("error", err); };
    const currentItem = () => book.items.find(x => x.id === id);

    function nav() {
        sideList.replaceChildren(); select.replaceChildren();
        function show(group, items) {
            const q = search.value.trim().toLocaleLowerCase();
            let section = false;
            for (const item of items) {
                const rec = item.recipe, applied = sameRecipe(active, rec);
                select.add(new Option((item.id === "canvas" ? "工作流 · " : "") + rec.name + (applied ? " · 使用中" : ""), item.id));
                if (q && !rec.name.toLocaleLowerCase().includes(q)) continue;
                if (!section) { el("div", sideList, "section", group); section = true; }
                const b = btn(sideList, "", () => { if (item.id !== id || (!dirty && !applied)) guard(() => choose(item.id)); }, "item" + (item.id === id ? " active" : ""));
                b.title = rec.name;
                icon(el("span", b, "mark"), item.id === "canvas" ? "tune" : "layers", 14);
                const c = el("span", b, "grow cut");
                el("div", c, "cut", rec.name || "未命名");
                el("span", c, "sub", rec.rows.length + " 个 LoRA" + (applied ? " · 使用中" : ""));
                if (applied) el("span", b, "dot");
            }
        }
        if (id === "draft") show("编辑中", [{id, recipe: draft}]);
        if (id === "canvas" || !book.items.some(x => sameRecipe(x.recipe, entry))) show("工作流配方", [{id: "canvas", recipe: entry}]);
        show("我的配方  " + book.items.length, book.items);
        if (!sideList.children.length) el("div", sideList, "section", "未找到配方");
        select.value = id;
    }

    function update() {
        title.style.setProperty("--len", Array.from(draft.name).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : 0.67), 0));
        dirty = temp || !sameRecipe(original, draft);
        const on = sameRecipe(active, draft);
        flag.className = "pill" + (dirty ? " draft" : "");
        flag.textContent = dirty ? "未保存" : on ? "使用中" : "已保存";
        if (!dirty && list.querySelector(".missing")) { flag.classList.add("draft"); flag.textContent = "待核对"; }
        aCount.textContent = "一采 " + draft.rows.filter(x => x.a).length;
        bCount.textContent = "二采 " + draft.rows.filter(x => x.b).length;
        sub.textContent = draft.rows.length + " 个 LoRA · 按列表从上到下加载";
        del.hidden = !currentItem();
        revert.disabled = sameRecipe(original, draft);
    }

    function touch() { update(); if (id === "draft") nav(); say(dirty ? "修改尚未应用到工作流。" : "已还原。"); }
    title.oninput = () => { draft.name = title.value; touch(); };

    function weight(line, row, k) {
        const slot = el("div", line, "weight " + k);
        const slider = el("input", slot), number = el("input", slot);
        slider.type = "range"; slider.step = ".01"; slider.min = Math.min(0, row[k]); slider.max = Math.max(1.5, row[k]);
        number.type = "number"; number.step = "any"; number.min = "-100"; number.max = "100"; number.value = row[k] ?? "";
        function sync() {
            const v = row[k] ?? 0;
            if (v < Number(slider.min)) slider.min = Math.max(-100, v);
            if (v > Number(slider.max)) slider.max = Math.min(100, v);
            slider.value = v;
            slider.style.setProperty("--pct", ((slider.valueAsNumber - Number(slider.min)) / (slider.max - slider.min) * 100) + "%");
            slot.classList.toggle("zero", !v);
        }
        slider.oninput = () => { number.value = slider.value; row[k] = slider.valueAsNumber; sync(); touch(); };
        number.oninput = () => { row[k] = number.value === "" ? null : number.valueAsNumber; sync(); touch(); };
        sync();
    }

    function draw() {
        nav();
        sideList.querySelector(".active")?.scrollIntoView({block: "nearest"});
        title.value = draft.name;
        list.replaceChildren();
        if (!draft.rows.length) el("div", list, "section", "点击下方“添加 LoRA”选择第一个模型。");
        draft.rows.forEach((row, j) => {
            const line = el("div", list, "cols track");
            el("span", line, "idx", String(j + 1).padStart(2, "0"));
            const model = btn(line, "", () => picker(j), "model"), txt = el("span", model, "cut");
            const name = row.local || row.file;
            const exists = options.some(s => basename(s).toLowerCase() === basename(name).toLowerCase());
            const problem = row.local ? "" : warnings.get(row.file + "\n" + row.sha256) || (!exists ? "缺失" : "");
            line.classList.toggle("missing", !!problem);
            el("span", txt, "", (problem ? problem + " · " : "") + shortName(name));
            el("span", txt, "small cut", name);
            icon(el("span", model), "down", 14);
            model.title = problem ? problem + " · " + name + " · 点击替换本机模型" : name;
            weight(line, row, "a");
            weight(line, row, "b");
            const ops = el("div", line, "ops");
            for (const [sym, step] of [["up", -1], ["down", 1]]) {
                const b = action(ops, sym, "", () => {
                    const t = j + step;
                    [draft.rows[j], draft.rows[t]] = [draft.rows[t], row];
                    draw(); list.children[t].scrollIntoView({block: "nearest"}); touch();
                }, "ghost", step < 0 ? "上移" : "下移");
                b.disabled = !draft.rows[j + step];
            }
            action(ops, "trash", "", () => { draft.rows.splice(j, 1); draw(); touch(); }, "ghost remove", "移除 LoRA");
        });
        update();
    }

    function modal(caption, kind = "") {
        closeModal();
        overlay = el("div", dlg, "shade");
        const box = el("div", overlay, "box " + kind);
        el("div", box, "caption", caption);
        const holder = el("div", box);
        const actions = el("div", box, "row");
        overlay.onpointerdown = e => { if (e.target === overlay && !busy) closeModal(); };
        for (const section of [top, body, foot]) section.inert = true;
        return {box, holder, actions};
    }
    function closeModal() {
        overlay?.remove(); overlay = null;
        for (const section of [top, body, foot]) section.inert = false;
    }
    function picker(index) {
        if (index < 0 && draft.rows.length >= 64) { say("最多可加载 64 个 LoRA。", true); return; }
        const {box, holder, actions} = modal(index < 0 ? "添加 LoRA" : "替换模型", "pick");
        if (index >= 0) el("div", holder, "muted path", draft.rows[index].local || draft.rows[index].file);
        const q = el("input", holder);
        q.placeholder = "搜索模型名或子目录"; q.type = "search";
        const matches = el("div", box, "results");
        box.insertBefore(matches, actions);
        btn(actions, "取消", closeModal, "ghost");
        function filter() {
            matches.replaceChildren();
            const needle = q.value.toLowerCase().trim();
            const opts = options.filter(x => x.toLowerCase().includes(needle));
            for (const path of opts.slice(0, 150)) {
                const selected = draft.rows.some((r, j) => j !== index && (r.local ? r.local === path : r.file === basename(path)));
                const b = btn(matches, path, () => {
                    const previous = draft.rows[index];
                    const row = {local: path, a: previous?.a ?? 1, b: previous?.b ?? 0};
                    if (index < 0) draft.rows.push(row); else draft.rows[index] = row;
                    closeModal(); draw(); touch();
                    if (index < 0) list.scrollTop = list.scrollHeight;
                }, selected ? "chosen" : "");
                if (selected) b.title = "配方中有同名模型，请核对路径和文件版本。";
            }
            if (!opts.length) el("div", matches, "section", "未找到模型");
            if (opts.length > 150) el("div", matches, "section", "显示前 150 个，请输入更精确的文件名。");
        }
        q.oninput = filter; filter(); q.focus();
    }
    function load(id2, rec, unsaved = false) {
        id = id2; draft = structuredClone(rec); original = structuredClone(rec); temp = unsaved;
        search.value = ""; draw(); list.scrollTop = 0;
    }
    function fresh() {
        load("draft", {format: "BUNNY.LoRA/1", name: "新配方", rows: []}, true);
        say("命名后添加 LoRA，保存即可切换。");
        title.focus(); title.select();
    }
    function guard(next) {
        if (busy) return;
        if (!dirty) { next(); return; }
        const {holder, actions} = modal("当前配方还有未保存的修改");
        el("div", holder, "muted", "保存后会同步应用到工作流。");
        btn(actions, "继续编辑", closeModal, "ghost");
        btn(actions, "放弃修改", () => { closeModal(); next(); }, "red");
        btn(actions, "保存并继续", async () => { closeModal(); if (await commit("save")) next(); }, "primary").focus();
    }
    const askClose = () => guard(() => dlg.close());
    function asNew() {
        const {holder, actions} = modal("另存为新配方");
        const input = el("input", holder);
        input.placeholder = "配方名称"; input.maxLength = 80;
        input.value = draft.name.trim().slice(0, 76) + " 副本";
        btn(actions, "取消", closeModal, "ghost");
        const save = btn(actions, "保存并应用", () => {
            const v = input.value.trim();
            if (!v || book.items.some(x => x.recipe.name.toLowerCase() === v.toLowerCase())) {
                input.setCustomValidity(uiTranslate("请填写一个未使用的配方名")); input.reportValidity(); return;
            }
            closeModal(); commit("copy", v);
        }, "primary");
        input.oninput = () => input.setCustomValidity("");
        input.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) save.click(); };
        input.focus(); input.select();
    }
    async function work(fn) {
        if (busy) return false;
        busy = true;
        const sections = [top, body, foot];
        sections.forEach(x => { x.inert = true; });
        try { await fn(); return true; }
        catch (e) { say(e.message || "操作失败，请重试", true); return false; }
        finally { busy = false; sections.forEach(x => { x.inert = false; }); }
    }
    function activate(key, report, info) {
        const rec = report.recipe;
        highlight(report); apply(rec, report); active = structuredClone(rec); load(key, rec);
        const warning = issueText(report);
        say(warning || info, !!warning);
        if (warning) list.querySelector(".missing")?.scrollIntoView({block: "nearest"});
    }
    async function choose(key) {
        const source = key === "canvas" ? entry : book.items.find(x => x.id === key)?.recipe;
        if (!source) return;
        await work(async () => {
            say("正在校验并切换配方…");
            const report = await endpoint("inspect", source);
            if (dlg.open) activate(key, report, "已切换到「" + report.recipe.name + "」。");
        });
    }
    async function commit(mode, newName, overwriteID = null) {
        const conflict = book.items.find(x => x.recipe.name.toLowerCase() === draft.name.trim().toLowerCase());
        if (mode === "save" && !currentItem() && conflict && !overwriteID) {
            return new Promise(resolve => {
                const {holder, actions} = modal("更新「" + conflict.recipe.name + "」？");
                el("div", holder, "muted", "配方库中已有同名配方。更新会覆盖原来的配比。要保留两份，请取消后选择「另存为」。");
                const cancel = () => { closeModal(); resolve(false); };
                overlay.onpointerdown = e => { if (e.target === overlay) cancel(); };
                overlay.cancelAction = cancel;
                btn(actions, "取消", cancel, "ghost").focus();
                btn(actions, "确认更新", async () => { closeModal(); resolve(await commit(mode, newName, conflict.id)); }, "primary");
            });
        }
        return work(async () => {
            const payload = structuredClone(draft);
            payload.name = (newName || payload.name).trim();
            const saving = mode === "save" || mode === "copy";
            const target = mode === "save" ? currentItem() : null;
            if (!payload.name) throw Error("请输入配方名称。");
            if (saving && book.items.some(x => x.id !== (overwriteID || target?.id) && x.recipe.name.toLowerCase() === payload.name.toLowerCase())) {
                throw Error("该名称已存在，请换一个名称或选择已有配方进行编辑。");
            }
            if (!payload.rows.length) throw Error("请先添加 LoRA。");
            say("正在校验模型指纹…");
            const report = await endpoint("inspect", payload), result = report.recipe;
            if (!dlg.open) return;
            if (mode === "export") { exportOne(result); say("已分享单个 .bunnylora 文件。"); return; }
            if (saving) {
                book = await writeShelf(book, overwriteID || target?.id || null, result);
                if ((id === "canvas" && mode === "save") || entry.name === result.name) entry = structuredClone(result);
                id = book.saved; changed();
            } else {
                const match = book.items.find(x => sameRecipe(x.recipe, result));
                id = match?.id || "canvas";
                if (!match) entry = structuredClone(result);
            }
            activate(id, report, saving ? "「" + result.name + "」已保存并应用。" : "已应用到工作流，配方库保持不变。");
        });
    }
    function removeRecipe() {
        const item = currentItem();
        if (!item) return;
        const {holder, actions} = modal("删除「" + item.recipe.name + "」？");
        el("div", holder, "muted", "将删除节点磁盘上的该配方文件。已应用到画布的配比保留。");
        btn(actions, "取消", closeModal, "ghost").focus();
        btn(actions, "确认删除", () => {
            closeModal();
            work(async () => {
                book = await writeShelf(book, item.id, null); changed(); entry = structuredClone(active);
                load(book.items.find(x => sameRecipe(x.recipe, active))?.id || "canvas", active);
                say("已从配方库删除，当前工作流未改变。");
            });
        }, "red");
    }
    file.onchange = () => {
        const f = file.files?.[0]; file.value = "";
        if (!f) return;
        guard(() => work(async () => {
            say("正在读取并核对模型…");
            const [report, opts] = await Promise.all([importOne(f), endpoint("loras")]);
            if (!dlg.open) return;
            options = opts;
            const match = book.items.find(x => sameRecipe(x.recipe, report.recipe));
            if (!match) entry = structuredClone(report.recipe);
            activate(match?.id || "canvas", report, "已读取并应用。点「保存并应用」可将它存到节点磁盘。");
        }));
    };

    dlg.addEventListener("cancel", e => { e.preventDefault(); if (!busy) { if (overlay) (overlay.cancelAction || closeModal)(); else askClose(); } });
    dlg.addEventListener("close", () => dlg.remove(), {once: true});
    for (const evt of ["keydown", "keyup", "pointerdown", "wheel", "mousedown"]) dlg.addEventListener(evt, e => e.stopPropagation());
    draw();
    const info = issueText(initial);
    say(info || (book.invalid ? "有 " + book.invalid + " 个损坏的配方文件，已跳过。" : "保存到节点磁盘，分享时只导出一个 .bunnylora 文件。"), !!info || !!book.invalid);
    dlg.showModal();
    list.querySelector(".missing")?.scrollIntoView({block: "nearest"});
    return dlg;
}

// ============================================================================
// Cross-Node Graph Helpers (Two-Row Five-Module Ultra Apple Workstation)
// ============================================================================
function findNodeByType(graph, typeName) {
    if (!graph?._nodes) return null;
    const list = graph._nodes.filter(n => n?.type === typeName);
    return list.length === 1 ? list[0] : null;
}

function findMonitorNode(fromNode) {
    const g = fromNode?.graph;
    if (!g) return null;
    if (fromNode.type === "BunnyCombatH3") return fromNode;
    const deck = findDeckNode(fromNode);
    const matches = (g._nodes || []).filter(n => n.type === "BunnyCombatH3" && deck && getRefSourceNode(n, "plan") === deck);
    return matches.length === 1 ? matches[0] : findNodeByType(g, "BunnyCombatH3");
}

function findDeckNode(fromNode) {
    const g = fromNode?.graph;
    if (!g) return null;
    if (fromNode.type === "BunnyCombatDeck") return fromNode;
    const matches = (g._nodes || []).filter(n => {
        if (n.type !== "BunnyCombatDeck") return false;
        if (fromNode.type === "BunnyCombatLoRA") return getRefSourceNode(n, "recipe_in") === fromNode;
        const script = getRefSourceNode(n, "script_in") || getRefSourceNode(n, "script");
        return script === fromNode || getRefSourceNode(script, "pack_in") === fromNode;
    });
    return matches.length === 1 ? matches[0] : findNodeByType(g, "BunnyCombatDeck");
}

let _sharedEngineCaps = null;
let _sharedEngineCapsReq = null;
function fetchSharedEngineCaps() {
    if (_sharedEngineCaps) return Promise.resolve(_sharedEngineCaps);
    if (!_sharedEngineCapsReq) {
        _sharedEngineCapsReq = endpoint("engine").then(d => {
            _sharedEngineCaps = d;
            return d;
        }).catch(err => {
            _sharedEngineCapsReq = null;
            throw err;
        });
    }
    return _sharedEngineCapsReq;
}

function parseShotRangePreview(spec, total) {
    const text = String(spec ?? "").trim();
    const safeTotal = Math.max(1, Number(total) || 1);
    if (!text) return {valid: true, isAll: true, start: 1, end: safeTotal};
    const m = text.match(/^(\d+)\s*(?:([-~到至])\s*(\d*))?$/);
    if (!m) return {valid: false, isAll: false, start: 1, end: safeTotal};
    const start = Number(m[1]);
    let end = m[3] ? Number(m[3]) : (m[2] ? safeTotal : start);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > safeTotal) {
        return {valid: false, isAll: false, start, end};
    }
    return {valid: true, isAll: start === 1 && end === safeTotal, start, end};
}

async function exportWorkflowShareArchive(fromNode) {
    const deckNode = fromNode?.type === "BunnyCombatDeck" ? fromNode : findDeckNode(fromNode);
    if (!deckNode) throw new Error("未找到 02 · 画面规格节点");
    const linkedLora = getRefSourceNode(deckNode, "recipe_in") || getRefSourceNode(deckNode, "recipe");
    const loraNode = (linkedLora?.type === "BunnyCombatLoRA" ? linkedLora : null) || findNodeByType(deckNode.graph, "BunnyCombatLoRA");
    const rawRecipe = loraNode?.widgets?.find(w => w.name === "recipe")?.value ?? deckNode.widgets?.find(w => w.name === "recipe")?.value ?? "";
    const recipe = cleanRecipe(JSON.parse(String(rawRecipe).replace(/^\uFEFF/, "")));
    const data = await app.graphToPrompt();
    const workflow = JSON.parse(JSON.stringify(data.workflow));
    const archive = await endpoint("share", {workflow, recipe});
    const zipName = "BUNNY_" + filename(recipe.name) + ".zip";
    download(archive, zipName);
    return zipName;
}

function getLinkedInputNode(node, inputName) {
    if (!node?.graph) return null;
    const idx = node.inputs?.findIndex(a => a.name === inputName);
    if (idx == null || idx < 0 || node.inputs[idx].link == null) return null;
    const link = node.graph.links?.[node.inputs[idx].link];
    return (link ? node.graph.getNodeById?.(link.origin_id) : null) || node.getInputNode?.(idx) || null;
}

function constantNodeName(n) {
    return String(n?.widgets?.[0]?.value ?? n?.widgets_values?.[0] ??
        n?.widgets_values_named?.Constant ?? n?.properties?.previousName ?? "");
}

function pairedSetNode(get, nodes) {
    const key = constantNodeName(get);
    if (!key) return null;
    const pairs = nodes.filter(n => n?.type === "SetNode" && constantNodeName(n) === key);
    return pairs.length === 1 ? pairs[0] : null;
}

function getRefSourceNode(monitorNode, slotKey) {
    let cur = getLinkedInputNode(monitorNode, slotKey);
    const seen = new Set();
    while (cur && ["Reroute", "Reroute (rgthree)", "GetNode", "SetNode"].includes(cur.type)) {
        if (seen.has(cur.id)) return null;
        seen.add(cur.id);
        if (cur.type === "GetNode") {
            cur = pairedSetNode(cur, monitorNode.graph?._nodes || []);
        } else {
            cur = getLinkedInputNode(cur, cur.inputs?.[0]?.name) || cur.getInputNode?.(0) || null;
        }
    }
    return cur;
}

// ============================================================================
// Smart Reference Node Auto-Switch (Default Closed, Auto-Open on Import, Zero-Bug Guards)
// ============================================================================
let _bunnyConfiguringDepth = 0;
let _bunnyConfigSafetyTimer = null;
let _bunnyInternalRefWrite = false;
let _preQueueGuardInstalled = false;
const _savedRefNodeSnap = new Map();
const _hookedRefWidgets = new WeakSet();
const _hookedRefNodes = new WeakSet();

const MANAGED_REF_SLOTS = [
    ...Array.from({length: 9}, (_, i) => ({key: `picture_${i + 1}`, nodeType: "LoadImage", field: "image"})),
    ...Array.from({length: 3}, (_, i) => ({key: `voice_${i + 1}`, nodeType: "LoadAudio", field: "audio"})),
];

function isValidRefAssetValue(val) {
    const s = String(val ?? "").trim();
    return s !== "" && s !== "null" && s !== "undefined";
}

// The extension is registered globally. Never alter an unrelated loader on graph import.
function managedRefIdsBeforeConfigure(graph) {
    const ids = new Set();
    if (!Array.isArray(graph?.nodes)) return ids;
    const nodes = new Map(graph.nodes.map(n => [String(n?.id), n]));
    const links = new Map();
    for (const link of Object.values(graph.links || {})) {
        const [key, origin] = Array.isArray(link) ? link : [link?.id, link?.origin_id];
        if (key != null && origin != null) links.set(String(key), String(origin));
    }
    for (const monitor of graph.nodes) {
        if (monitor?.type !== "BunnyCombatH3" || !Array.isArray(monitor.inputs)) continue;
        for (const spec of MANAGED_REF_SLOTS) {
            let link = monitor.inputs.find(i => i?.name === spec.key)?.link;
            const seen = new Set();
            while (link != null && !seen.has(String(link))) {
                seen.add(String(link));
                let src = nodes.get(links.get(String(link)));
                if (src?.type === "GetNode") src = pairedSetNode(src, graph.nodes);
                if (src?.type === spec.nodeType) ids.add(String(src.id));
                if (!src || !["Reroute","Reroute (rgthree)","SetNode"].includes(src.type)) break;
                link = src.inputs?.[0]?.link;
            }
        }
    }
    return ids;
}

function iterManagedRefSlots(graph) {
    const out = [];
    if (!Array.isArray(graph?._nodes)) return out;
    const monitors = graph._nodes.filter(n => n?.type === "BunnyCombatH3");
    for (const monitor of monitors) {
        for (const spec of MANAGED_REF_SLOTS) {
            const src = getRefSourceNode(monitor, spec.key);
            if (!src || src.type !== spec.nodeType) continue;
            const widget = src.widgets?.find(w => w.name === spec.field) || null;
            out.push({monitor, ...spec, src, widget});
        }
    }
    return out;
}

function notifyAllScriptPanels(graph) {
    const g = graph || app?.graph;
    if (!Array.isArray(g?._nodes)) return;
    for (const n of g._nodes) {
        if (n?.type === "BunnyCombatScript") n.bcSyncUI?.();
    }
    g.setDirtyCanvas?.(true, true);
}

function applySmartRefMode(src, hasAsset, graph) {
    const targetMode = hasAsset ? 0 : 4;
    if (!hasAsset && src.imgs) src.imgs = null;
    if (src.mode === targetMode) return false;
    const g = graph || src.graph || app?.graph;
    g?.beforeChange?.();
    src.mode = targetMode;
    g?.afterChange?.();
    redraw(src);
    notifyAllScriptPanels(g);
    return true;
}

function ensureSmartRefSlotHook(src, fieldName) {
    if (!src || (src.type !== "LoadImage" && src.type !== "LoadAudio")) return;
    const w = src.widgets?.find(x => x.name === fieldName);
    if (!w) return;

    if (!_hookedRefNodes.has(src)) {
        _hookedRefNodes.add(src);
        for (const fnName of ["onDragDrop", "onDropFile"]) {
            const origDrop = src[fnName];
            if (typeof origDrop === "function") {
                src[fnName] = function(...args) {
                    this._bunnyUserImporting = true;
                    const finish = () => {
                        setTimeout(() => { this._bunnyUserImporting = false; }, 1600);
                        const curW = this.widgets?.find(x => x.name === fieldName);
                        if (curW && isValidRefAssetValue(curW.value)) {
                            curW._bunnyLastSeenVal = String(curW.value).trim();
                            applySmartRefMode(this, true, this.graph);
                        }
                    };
                    try {
                        const res = origDrop.apply(this, args);
                        if (res && typeof res.then === "function") {
                            return res.finally(finish);
                        }
                        finish();
                        return res;
                    } catch (err) {
                        this._bunnyUserImporting = false;
                        throw err;
                    }
                };
            }
        }
    }

    if (!_hookedRefWidgets.has(w)) {
        _hookedRefWidgets.add(w);
        w._bunnyLastSeenVal = String(w.value ?? "").trim();

        const origCb = w.callback;
        w.callback = function(val, ...rest) {
            const ret = origCb?.call(this, val, ...rest);
            if (_bunnyInternalRefWrite) return ret;
            if (_bunnyConfiguringDepth > 0 && !src._bunnyUserImporting) return ret;
            const liveVal = w.value !== undefined ? w.value : val;
            const valid = isValidRefAssetValue(liveVal);
            w._bunnyLastSeenVal = valid ? String(liveVal).trim() : "";
            applySmartRefMode(src, valid, src.graph);
            return ret;
        };

        const ownDesc = Object.getOwnPropertyDescriptor(w, "value");
        const protoDesc = !ownDesc ? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(w) || {}, "value") : null;
        const baseDesc = ownDesc || protoDesc;
        if (!baseDesc || baseDesc.configurable !== false) {
            let backingVal = w.value;
            const readRaw = baseDesc?.get ? () => baseDesc.get.call(w) : () => backingVal;
            const writeRaw = baseDesc?.set ? v => baseDesc.set.call(w, v) : v => { backingVal = v; };
            try {
                Object.defineProperty(w, "value", {
                    configurable: true,
                    enumerable: baseDesc ? baseDesc.enumerable : true,
                    get() {
                        return readRaw();
                    },
                    set(nextVal) {
                        const prevTrim = String(readRaw() ?? "").trim();
                        if (_bunnyConfiguringDepth > 0 && !_bunnyInternalRefWrite && !src._bunnyUserImporting) {
                            const snap = _savedRefNodeSnap.get(String(src.id));
                            // Block ComfyUI startup combo auto-fill (e.g. example.png) on default-closed empty slots!
                            if (snap && !isValidRefAssetValue(snap.savedVal) && snap.savedMode !== 0) {
                                writeRaw("");
                                w._bunnyLastSeenVal = "";
                                if (src.mode !== 4) src.mode = 4;
                                if (src.imgs) src.imgs = null;
                                return;
                            }
                        }
                        writeRaw(nextVal);
                        if (_bunnyInternalRefWrite) {
                            w._bunnyLastSeenVal = String(nextVal ?? "").trim();
                            return;
                        }
                        if (_bunnyConfiguringDepth > 0 && !src._bunnyUserImporting) {
                            w._bunnyLastSeenVal = String(nextVal ?? "").trim();
                            return;
                        }
                        const nextTrim = String(nextVal ?? "").trim();
                        w._bunnyLastSeenVal = nextTrim;
                        if (!isValidRefAssetValue(nextVal)) {
                            applySmartRefMode(src, false, src.graph);
                        } else if (nextTrim !== prevTrim) {
                            applySmartRefMode(src, true, src.graph);
                        }
                    }
                });
            } catch {}
        }
    }
}

function syncAndHookManagedRefSlots(monitorNode) {
    const g = monitorNode?.graph || app?.graph;
    if (!g) return;
    for (const {src, field, widget} of iterManagedRefSlots(g)) {
        ensureSmartRefSlotHook(src, field);
        if (!widget || _bunnyConfiguringDepth > 0 || _bunnyInternalRefWrite) continue;
        const curTrim = String(widget.value ?? "").trim();
        const valid = isValidRefAssetValue(curTrim);
        if (!valid) {
            widget._bunnyLastSeenVal = "";
            if (src.mode === 0) applySmartRefMode(src, false, g);
        } else if (widget._bunnyLastSeenVal !== undefined && curTrim !== widget._bunnyLastSeenVal) {
            widget._bunnyLastSeenVal = curTrim;
            if (src.mode !== 0) applySmartRefMode(src, true, g);
        }
    }
}

function reconcileConfiguredRefNodes(graph) {
    const g = graph || app?.graph;
    if (!g) return;
    _bunnyInternalRefWrite = true;
    try {
        for (const {src, field, widget} of iterManagedRefSlots(g)) {
            ensureSmartRefSlotHook(src, field);
            if (!widget) continue;
            const snap = _savedRefNodeSnap.get(String(src.id));
            if (snap) {
                if (!isValidRefAssetValue(snap.savedVal)) {
                    widget.value = "";
                    widget._bunnyLastSeenVal = "";
                    src.mode = 4;
                    if (src.imgs) src.imgs = null;
                } else {
                    widget._bunnyLastSeenVal = String(widget.value ?? "").trim();
                    if (!isValidRefAssetValue(widget.value)) src.mode = 4;
                    else src.mode = snap.savedMode;
                }
            } else if (!isValidRefAssetValue(widget.value)) {
                widget.value = "";
                widget._bunnyLastSeenVal = "";
                src.mode = 4;
                if (src.imgs) src.imgs = null;
            }
        }
    } finally {
        _bunnyInternalRefWrite = false;
    }
    notifyAllScriptPanels(g);
}

function sanitizeManagedRefNodesBeforeQueue(graph) {
    const g = graph || app?.graph;
    if (!g) return;
    let changed = false;
    for (const {src, field, widget} of iterManagedRefSlots(g)) {
        ensureSmartRefSlotHook(src, field);
        if (!isValidRefAssetValue(widget?.value) && src.mode === 0) {
            src.mode = 4;
            if (src.imgs) src.imgs = null;
            redraw(src);
            changed = true;
        }
    }
    if (changed) notifyAllScriptPanels(g);
}

function installPreQueueRefGuard() {
    if (_preQueueGuardInstalled || typeof app?.graphToPrompt !== "function") return;
    _preQueueGuardInstalled = true;
    const origGraphToPrompt = app.graphToPrompt;
    app.graphToPrompt = async function(...args) {
        try {
            sanitizeManagedRefNodesBeforeQueue(app.graph);
        } catch (err) {
            console.warn("BUNNY pre-queue ref sanitize skipped:", err);
        }
        return await origGraphToPrompt.apply(this, args);
    };
}

function findPackNode(fromNode) {
    const g = fromNode?.graph;
    if (!g) return null;
    if (fromNode?.type === "BunnyCombatPack") return fromNode;
    const script = findScriptNode(fromNode);
    const direct = getRefSourceNode(script || fromNode, "pack_in");
    if (direct?.type === "BunnyCombatPack") return direct;
    return findNodeByType(g, "BunnyCombatPack");
}

function findScriptNode(fromNode) {
    const g = fromNode?.graph;
    if (!g) return null;
    if (fromNode?.type === "BunnyCombatScript") return fromNode;
    if (fromNode.type === "BunnyCombatPack") {
        const matches = (g._nodes || []).filter(n => n.type === "BunnyCombatScript" && getRefSourceNode(n, "pack_in") === fromNode);
        if (matches.length === 1) return matches[0];
    }
    const direct = getRefSourceNode(findDeckNode(fromNode), "script_in");
    if (direct?.type === "BunnyCombatScript") return direct;
    return findNodeByType(g, "BunnyCombatScript");
}

function findLoraNode(fromNode) {
    const g = fromNode?.graph;
    if (!g) return null;
    if (fromNode?.type === "BunnyCombatLoRA") return fromNode;
    const deck = fromNode?.type === "BunnyCombatDeck" ? fromNode : findDeckNode(fromNode);
    const linked = getRefSourceNode(deck, "recipe_in");
    if (linked?.type === "BunnyCombatLoRA") return linked;
    return findNodeByType(g, "BunnyCombatLoRA");
}

function readPackFromNode(packNode) {
    const w = packNode?.widgets?.find(x => x.name === "pack_data");
    return parsePackObject(w?.value);
}

function trimRefSlots(slots) {
    const next = Array.from(slots || [], v => v || "");
    while (next.length && !next.at(-1)) next.pop();
    return next;
}

function refTags(seg, kind) {
    const re = kind === "pictures" ? /<Picture\s+(\d+)>/gi : /<Audio\s+(\d+)>/gi;
    return new Set([...String(seg.prompt || "").matchAll(re)].map(m => Number(m[1])));
}

function usesPreviousTail(seg) {
    const tags = refTags(seg, "pictures");
    return (seg.pictures || []).some((v, i) => isTailPlaceholder(v) && (!tags.size || tags.has(i + 1)));
}

// Assign slots before upload. A late response only owns the slots it reserved,
// never the surrounding segment, prompt, selection or other shots in the pack.
const packEdits = new WeakMap();
function packEditState(node) {
    if (!packEdits.has(node)) packEdits.set(node, {uploads: new Map(), importToken: null});
    return packEdits.get(node);
}

function slotKeyFor(seg, kind, index) {
    return JSON.stringify([seg.id, kind, index]);
}

function cancelSlotUploads(pNode, seg, kind, index = null) {
    const map = packEditState(pNode).uploads;
    const limit = kind === "pictures" ? 9 : 3;
    for (let i = 0; i < limit; i++) if (index == null || index === i) map.delete(slotKeyFor(seg, kind, i));
}

async function uploadSegmentMedia(pNode, seg, kind, files, progress, label, slot = null) {
    const state = packEditState(pNode);
    const limit = kind === "pictures" ? 9 : 3;
    const slots = seg[kind] || [];
    const available = Array.from({length:limit}, (_,i)=>i).filter(i =>
        slot == null ? !slots[i] && !state.uploads.has(slotKeyFor(seg, kind, i)) : slot === i);
    if (!available.length || files.length > available.length) throw Error("剩余素材槽位不足，请减少文件数或替换现有素材");
    const pending = available.slice(0, files.length).map(i => {
        const request = {i, key:slotKeyFor(seg, kind, i), prior:slots[i] || ""};
        state.uploads.set(request.key, request);
        return request;
    });
    try {
        const paths = await uploadAssetsBatch(files, progress, label);
        const live = readPackFromNode(pNode);
        const target = live?.segments.find(s => s.id === seg.id);
        if (packEdits.get(pNode) !== state || !target) return false;
        const next = [...(target[kind] || [])];
        let changed = false;
        pending.forEach((request, j) => {
            const {key,i,prior} = request;
            if (state.uploads.get(key) !== request || (next[i] || "") !== prior || !paths[j]) return;
            next[i] = paths[j];
            changed = true;
        });
        if (changed) {
            target[kind] = trimRefSlots(next);
            writePackToNode(pNode, live);
        }
        return changed;
    } finally {
        for (const r of pending) if (state.uploads.get(r.key) === r) state.uploads.delete(r.key);
    }
}

function writePackToNode(packNode, packObj, animDir = 0) {
    if (!packNode) return;
    if (!packObj) packEdits.delete(packNode);
    const w = packNode.widgets?.find(x => x.name === "pack_data");
    if (!w) return;
    const nextVal = packObj && Array.isArray(packObj.segments) && packObj.segments.length
        ? JSON.stringify({...packObj, format: PACK_FORMAT})
        : "";
    setWidgetValue(packNode, w, nextVal);
    packNode.bcSyncUI?.();
    const sc = findScriptNode(packNode);
    if (sc) {
        if (animDir) sc.bcTriggerSlide?.(animDir);
        sc.bcSyncUI?.();
    }
    const lr = findLoraNode(packNode);
    if (lr) {
        if (animDir) lr.bcTriggerSlide?.(animDir);
        lr.bcSyncUI?.();
    }
    findDeckNode(sc || packNode)?.bcSyncUI?.();
}

let rangeQueueBusy = false;
function extendContinuousRangePreview(pack, end) {
    if (!pack?.segments) return end;
    while (end < pack.segments.length) {
        const next = pack.segments[end];
        if (next.mode === "cut" && !usesPreviousTail(next)) break;
        end++;
    }
    return end;
}

async function queueRange(fromNode, spec, keepRange = false) {
    if (rangeQueueBusy) throw new Error("已有重抽任务正在提交");
    const packNode = findPackNode(fromNode);
    const scNode = findScriptNode(packNode || fromNode);
    const deckNode = findDeckNode(scNode || packNode || fromNode);
    const rangeW = deckNode?.widgets?.find(w => w.name === "shot_range");
    if (!rangeW) throw new Error("未找到 02 · 画面规格节点");
    const pack = packNode ? readPackFromNode(packNode) : null;
    const total = pack?.segments?.length || parseScriptSummary(scNode?.widgets?.find(w => w.name === "script")?.value || "", 5).count || 1;
    const preview = parseShotRangePreview(spec, total);
    if (!String(spec).trim() || !preview.valid) throw new Error("请填写有效重抽范围，例如 2-4");
    const actualEnd = extendContinuousRangePreview(pack, preview.end);
    if (typeof app?.queuePrompt !== "function") throw new Error("当前前端不支持自动入队，请点击顶栏运行");
    const prior = String(rangeW.value ?? "");
    const wanted = preview.start === preview.end ? String(preview.start) : `${preview.start}-${preview.end}`;
    rangeQueueBusy = true;
    try {
        setWidgetValue(deckNode, rangeW, wanted);
        deckNode.bcSyncUI?.();
        if ((await app.queuePrompt(0, 1)) === false) throw new Error("队列未接受任务");
        return {segNo: preview.start, start: preview.start, end: actualEnd};
    } finally {
        if (!keepRange && String(rangeW.value ?? "") === wanted) {
            setWidgetValue(deckNode, rangeW, prior);
            deckNode.bcSyncUI?.();
        }
        rangeQueueBusy = false;
    }
}
async function rerollSingleSegment(fromNode, segIdxZeroBased) {
    return queueRange(fromNode, String(Math.max(1, Number(segIdxZeroBased) + 1)));
}

function mountStudioDOM(node, name, type, wrap, defaultW, widgetH, minH = 560) {
    node.resizable = true;
    if (!Array.isArray(node.size) || node.size[0] < 480) {
        node.setSize([defaultW, widgetH + 100]);
    }
    const calcH = () => {
        const nh = Number(node.size?.[1]);
        return Number.isFinite(nh) && nh > minH ? Math.max(minH, nh - 78) : widgetH;
    };
    const widget = node.addDOMWidget(name, type, wrap, {
        serialize: false,
        hideOnZoom: false,
        minNodeSize: [Math.round(defaultW * 0.65), minH + 80],
        getHeight: calcH,
        getMinHeight: () => minH,
        getMaxHeight: calcH
    });
    // Force ComfyUI v0.44 / Nodes 2.0 `(widget.width ?? node.width) - margin*2` to ALWAYS read live `node.width`
    // instead of locking onto a stale ~200px initial widget.width!
    try {
        delete widget.width;
        Object.defineProperty(widget, "width", {
            get: () => undefined,
            set: () => {},
            configurable: true
        });
    } catch {}
    const ensureWide = () => {
        if (!Array.isArray(node.size)) return;
        const w = node.size[0] < 480 ? defaultW : node.size[0];
        const h = Math.max(minH + 80, node.size[1] || (widgetH + 100));
        if (node.size[0] !== w || node.size[1] !== h) {
            node.setSize([w, h]);
        }
        widget.computedHeight = calcH();
        node.onResize?.(node.size);
        node.setDirtyCanvas?.(true, true);
    };
    const prevResize = node.onResize;
    node.onResize = function(sz, ...rest) {
        widget.computedHeight = calcH();
        return prevResize?.call(this, sz, ...rest);
    };
    setTimeout(ensureWide, 30);
    setTimeout(ensureWide, 180);
    return {widget, ensureWide};
}

function addBlockBanner(parent, stepNo, title) {
    const bar = el("div", parent, "ap-banner");
    el("span", bar, "ap-step-no", stepNo);
    el("span", bar, "ap-banner-h1", title);
    el("span", bar, "ap-grow");
    addLanguageButton(bar, app);
    const dotBtn = btn(bar, "", () => setBunnySkin(getBunnySkin() === "emerald" ? "saffiano" : "emerald", true), "ap-skin-dot");
    el("span", dotBtn, "ap-skin-gem");
    paintSkinDots(getBunnySkin());
    return bar;
}


// Standalone Apple-style LoRA Quick Picker Dialog (used by inline mixer)
function openLoraPicker(options, currentFile, onPick) {
    const dlg = el("dialog", document.body, "bcl");
    dlg.style.cssText = "width:min(740px,92vw);height:min(620px,84dvh);";
    const top = el("div", dlg, "top row");
    icon(el("div", top, "brand"), "layers", 19);
    const titleBox = el("div", top, "grow");
    el("h2", titleBox, "", currentFile ? "替换 LoRA 模型" : "添加 LoRA 模型");
    if (currentFile) el("small", titleBox, "", currentFile);
    action(top, "close", "", () => dlg.close(), "ghost", "关闭");

    const body = el("div", dlg, "main");
    body.style.cssText = "padding:16px 22px;flex:1;min-height:0;display:flex;flex-direction:column;gap:12px;";
    const searchRow = el("label", body, "search");
    searchRow.style.margin = "0";
    icon(searchRow, "search", 16);
    const q = el("input", searchRow);
    q.type = "search"; q.placeholder = "输入关键字搜索本机 LoRA（支持子目录名）…";

    const results = el("div", body, "results");
    results.style.cssText = "flex:1;min-height:0;overflow:auto;";

    function filter() {
        results.replaceChildren();
        const needle = q.value.trim().toLowerCase();
        const opts = options.filter(x => x.toLowerCase().includes(needle));
        for (const path of opts.slice(0, 180)) {
            const b = btn(results, path, () => { dlg.close(); onPick(path); }, basename(path) === basename(currentFile) ? "chosen" : "");
            b.style.cssText = "padding:10px 14px;font-size:14px;";
        }
        if (!opts.length) el("div", results, "section", "未找到匹配的 LoRA 文件");
    }
    q.oninput = filter;
    filter();

    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => dlg.remove(), {once: true});
    for (const evt of ["keydown", "keyup", "pointerdown", "wheel", "mousedown"]) dlg.addEventListener(evt, e => e.stopPropagation());
    dlg.showModal();
    q.focus();
}

// ============================================================================
// 0. FAR-LEFT ENTRY: BunnyCombatPack (00 · 全片分段与场记包 · Paste === OR Drop Zip)
// ============================================================================
function setupPackDeck(node) {
    const packW = node.widgets?.find(w => w.name === "pack_data");
    hideWidget(packW);

    const wrap = el("div", null, "ap-shell");
    const banner = addBlockBanner(wrap, "00", "全片分段与场记包");

    const getDeck = () => findDeckNode(findScriptNode(node) || node);
    const deckField = (deck, k) => deck?.widgets?.find(w => w.name === k) || null;
    function setDeckField(k, val) {
        const deck = getDeck();
        const w = deckField(deck, k);
        if (!deck || !w) return false;
        setWidgetValue(deck, w, val);
        deck.bcSyncUI?.();
        syncDockAndRangeUI();
        return true;
    }
    function sanitizeShotRangeForTotal(newTotal) {
        const deck = getDeck();
        const rw = deckField(deck, "shot_range");
        if (!deck || !rw || rw._bunnyRerollRestore !== undefined) return;
        const cur = String(rw.value ?? "").trim();
        if (!cur) return;
        if (newTotal <= 0 || !parseShotRangePreview(cur, newTotal).valid) {
            setWidgetValue(deck, rw, "");
            deck.bcSyncUI?.();
        }
    }

    let pasteOpen = false;
    const pasteToggleBtn = btn(null, "全片粘贴", () => {
        pasteOpen = !pasteOpen;
        lastPackSig = "";
        renderPackUI();
    });
    pasteToggleBtn.style.cssText = "height:40px;padding:0 14px;border-radius:12px;font-size:13.5px;font-weight:700;";
    banner.append(pasteToggleBtn);

    const moreMenu = makeMoreMenu(null, (pop, close) => {
        const pack = readPackFromNode(node);
        btn(pop, "＋ 新增空白段", () => {
            close();
            addBlankSegment();
        });
        btn(pop, "📦 选择 .bunnypack.zip", () => {
            close();
            packInput.click();
        });
        btn(pop, "❐ 导出工作流分发包", async () => {
            close();
            try {
                flashNote("正在打包工作流与配方…");
                const zName = await exportWorkflowShareArchive(node);
                flashNote("已导出（不含素材，请见包内清单） " + zName);
            } catch (e) {
                flashNote("导出失败: " + (e.message || e), true);
            }
        });
        if (pack) {
            btn(pop, "✎ 修改场记名称", () => {
                close();
                const nv = localizedPrompt("修改名称：", pack.title || "");
                if (nv != null && nv.trim()) {
                    pack.title = nv.trim().slice(0, 80);
                    lastPackSig = "";
                    writePackToNode(node, pack);
                }
            });
            btn(pop, "✕ 清空退回单段", () => {
                close();
                pasteOpen = false;
                lastPackSig = "";
                sanitizeShotRangeForTotal(0);
                writePackToNode(node, null);
                flashNote("已退回 01 单段手动模式");
            }, "danger");
        }
    });
    banner.append(moreMenu.wrap);

    const upProg = makeUploadProgress(wrap);
    const packInput = el("input", wrap);
    packInput.type = "file"; packInput.accept = PACK_ACCEPT; packInput.hidden = true;

    const statusNote = el("div", wrap, "ap-note");
    statusNote.hidden = true;
    let noteTimer = null;
    function flashNote(msg, err = false) {
        clearTimeout(noteTimer);
        if (!msg) { statusNote.hidden = true; return; }
        statusNote.textContent = msg;
        statusNote.classList.toggle("err", err);
        statusNote.hidden = false;
        if (!err) noteTimer = setTimeout(() => { statusNote.hidden = true; }, 3400);
    }

    node.bcSeedNotice = flashNote;

    // Unified Full-Script Paste & Bundle Drop Drawer
    const pasteCard = el("div", wrap, "ap-card");
    const pasteHint = el("div", pasteCard, "ap-kicker", "粘贴带 === 的全片续接脚本（可选 @lora:配方名@），或拖入 .bunnypack.zip");
    const fullTa = el("textarea", pasteCard, "ap-script-box");
    fullTa.style.minHeight = "190px";
    fullTa.placeholder = "示例：\n&1.5& @cut@\n第一段画面描述…\n===\n&1.5& @continue@ @lora:BUNNY 武戏@\n第二段无缝续接描述…";
    fullTa.spellcheck = false;
    const pasteActions = el("div", pasteCard, "ap-row ap-nowrap");
    const splitNowBtn = btn(pasteActions, "⚡ 自动识别时长与切镜并拆分为多段", () => runFullScriptSplit(), "ap-big-btn active ap-grow");
    const pickPackBigBtn = btn(pasteActions, "📦 选场记包", () => packInput.click(), "ap-big-btn");

    // Plan B List Header: Summary on Left + Intuitive Run-Range Selector on Right
    const sumBar = el("div", wrap, "ap-row");
    sumBar.style.cssText = "padding:0 4px;justify-content:space-between;gap:8px 10px;";
    const sumTxt = el("span", sumBar, "ap-kicker ap-num");
    sumTxt.style.cssText = "color:var(--ap-accent-text);flex:1 1 200px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block;";

    const topRangeGroup = el("div", sumBar, "ap-dock-group");
    el("span", topRangeGroup, "ap-dock-lbl", "本次运行");
    const topRangeSeg = el("div", topRangeGroup, "ap-mini-seg ap-num");
    const rngAllBtn = btn(topRangeSeg, "全片", () => {
        setDeckField("shot_range", "");
        flashNote("已设为运行全片全部段落");
    });
    const rngFromBtn = btn(topRangeSeg, "从 P01 起", () => {
        const pack = parsePackObject(String(packW?.value ?? ""), true);
        const total = pack?.segments?.length || 1;
        const curNo = (pack?.active_index || 0) + 1;
        const nextSpec = curNo <= 1 ? "" : `${curNo}-${total}`;
        setDeckField("shot_range", nextSpec);
        flashNote(nextSpec ? `已设运行范围：第 ${nextSpec} 段（前序段落本次跳过）` : "已设为从首段起运行全片");
    });
    const rngOnlyBtn = btn(topRangeSeg, "仅 P01", () => {
        const pack = parsePackObject(String(packW?.value ?? ""), true);
        const curNo = (pack?.active_index || 0) + 1;
        setDeckField("shot_range", String(curNo));
        flashNote(`已设运行范围：仅运行第 ${String(curNo).padStart(2, "0")} 段`);
    });
    const topRangeInput = el("input", topRangeGroup, "ap-mini-range ap-num");
    topRangeInput.type = "text";
    topRangeInput.placeholder = "或填 2-3";
    topRangeInput.title = "支持手输单段如 2，或区间如 2-3，留空跑全片";
    const onRangeInputEdit = srcEl => {
        setDeckField("shot_range", srcEl.value.trim());
    };
    topRangeInput.oninput = () => onRangeInputEdit(topRangeInput);
    topRangeInput.onchange = () => onRangeInputEdit(topRangeInput);

    const rangeRunBtn = btn(topRangeGroup, "重抽所选范围", async () => {
        rangeRunBtn.disabled = true;
        try {
            const spec = String(deckField(getDeck(), "shot_range")?.value || "").trim();
            const result = await queueRange(node, spec, true);
            flashNote(`已提交第 ${result.start}–${result.end} 段重抽（含后续依赖续接段）`);
        } catch (e) { flashNote("重抽提交失败: " + e.message, true); }
        finally { syncDockAndRangeUI(); }
    }, "ap-primary");
    const rangeExplain = el("div", sumBar, "ap-note ap-range-explain");
        const segList = el("div", wrap, "ap-seg-list");

    // Plan B Always-Visible Single-Row Slim Engine Dock (Migrated from 02 Advanced Drawer)
    const dockBar = el("div", wrap, "ap-pack-dock ap-num");
    const dockLeft = el("div", dockBar, "ap-dock-group");
    el("span", dockLeft, "ap-dock-lbl", "续接");
    const dockCtxSeg = el("div", dockLeft, "ap-mini-seg");
    const dockCtxBtns = {};
    for (const c of CONTEXT_OPTIONS) {
        dockCtxBtns[c] = btn(dockCtxSeg, c === "5" ? "5帧" : c, () => {
            setDeckField("context_frames", c);
        });
        dockCtxBtns[c].title = `多段无缝续接重叠帧数：${c} 帧`;
    }

    const dockSolBtn = btn(dockLeft, "", () => {
        const deck = getDeck();
        const w = deckField(deck, "sol");
        if (w) setDeckField("sol", !w.value);
    }, "ap-chip-sw");
    el("span", dockSolBtn, "dot");
    const dockSolTxt = el("span", dockSolBtn, "", "SOL 加速");

    const dockLowBtn = btn(dockLeft, "", () => {
        const deck = getDeck();
        const w = deckField(deck, "low_vram");
        if (w) setDeckField("low_vram", !w.value);
    }, "ap-chip-sw");
    dockLowBtn.title = "注意力分头低显存模式（24G 卡默认已自动防爆，极限分辨率或小显存可开启）";
    el("span", dockLowBtn, "dot");
    el("span", dockLowBtn, "", "低显存");

    const dockLockBtn = btn(dockLeft, "", () => {
        const deck = getDeck();
        if (!deck || deck.bcLastSeed == null) return;
        if (lockLastRunSeed(deck)) syncDockAndRangeUI();
    }, "ap-chip-sw");
    const dockLockTxt = el("span", dockLockBtn, "", "🔒 锁上次种子");

    const dockRight = el("div", dockBar, "ap-dock-group");
    const emptyRangeWrap = el("div", dockRight, "ap-dock-group");
    el("span", emptyRangeWrap, "ap-dock-lbl", "范围");
    const emptyRangeInput = el("input", emptyRangeWrap, "ap-mini-range ap-num");
    emptyRangeInput.type = "text";
    emptyRangeInput.placeholder = "全部/2-3";
    emptyRangeInput.title = "纯文本 === 多段脚本下也可指定运行范围（如 2 或 2-3，留空跑全片）";
    emptyRangeInput.oninput = () => onRangeInputEdit(emptyRangeInput);
    emptyRangeInput.onchange = () => onRangeInputEdit(emptyRangeInput);

    const dockPurgeBtn = btn(dockRight, "🧹 清显存", async e => {
        e.stopPropagation();
        dockPurgeBtn.disabled = true;
        const oldTxt = dockPurgeBtn.textContent;
        dockPurgeBtn.textContent = "清理中…";
        try {
            const res = await endpoint("purge", {});
            const freeGb = res?.report?.vram_free_gb;
            dockPurgeBtn.textContent = freeGb != null ? `✓ 空闲 ${freeGb}G` : "✓ 已清理";
        } catch (err) {
            dockPurgeBtn.textContent = "⚠ " + (err.message || "忙碌").slice(0, 10);
        } finally {
            setTimeout(() => { dockPurgeBtn.disabled = false; dockPurgeBtn.textContent = oldTxt; }, 2600);
        }
    }, "ap-dock-act");
    dockPurgeBtn.title = "立即卸载驻留模型并清理 GPU 显存与系统内存（运行中每步也会自动清理）";

    let caps = null;
    fetchSharedEngineCaps().then(d => { caps = d; syncDockAndRangeUI(); }).catch(() => {});

    let renderedCards = [];

    function syncDockAndRangeUI() {
        const deck = getDeck();
        const hasDeck = !!deck;
        const pack = parsePackObject(String(packW?.value ?? ""), true);
        const hasPack = !!pack;
        const total = hasPack ? pack.segments.length : 1;
        const actIdx = hasPack ? Math.max(0, Math.min(total - 1, Number(pack.active_index) || 0)) : 0;
        const curNo = actIdx + 1;
        const padNo = String(curNo).padStart(2, "0");

        const rangeVal = hasDeck ? String(deckField(deck, "shot_range")?.value ?? "").trim() : "";
        const ctxVal = hasDeck ? String(deckField(deck, "context_frames")?.value || "5") : "5";
        const solOn = hasDeck ? !!deckField(deck, "sol")?.value : false;
        const lowOn = hasDeck ? !!deckField(deck, "low_vram")?.value : false;
        const lastSeed = deck?.bcLastSeed;

        emptyRangeWrap.hidden = hasPack;
        for (const inp of [topRangeInput, emptyRangeInput]) {
            inp.disabled = !hasDeck;
            if (document.activeElement !== inp) inp.value = rangeVal;
        }

        if (hasPack) {
            const preview = parseShotRangePreview(rangeVal, total);
            const fromSpec = `${curNo}-${total}`;
            const isAll = !rangeVal || (total > 1 && rangeVal === `1-${total}`);
            const isOnly = rangeVal === String(curNo);
            const isFrom = curNo > 1 && !isOnly && (rangeVal === fromSpec || rangeVal === `${curNo}-` || rangeVal === `${curNo}~`);

            rngAllBtn.disabled = !hasDeck;
            rngFromBtn.disabled = !hasDeck;
            rngOnlyBtn.disabled = !hasDeck;
            rngAllBtn.textContent = total > 1 ? `全片 1–${total}` : "全片";
            rngFromBtn.textContent = `从 P${padNo} 起`;
            rngOnlyBtn.textContent = `仅 P${padNo}`;
            rngAllBtn.classList.toggle("active", isAll);
            rngFromBtn.classList.toggle("active", isFrom);
            rngOnlyBtn.classList.toggle("active", isOnly);

            topRangeInput.classList.toggle("has-val", !!rangeVal && preview.valid);
            topRangeInput.classList.toggle("invalid", !!rangeVal && !preview.valid);
            topRangeInput.title = !preview.valid
                ? `范围「${rangeVal}」超出当前总段数（共 ${total} 段），请改为 1–${total} 或留空跑全片`
                : "支持手输单段如 2，或区间如 2-3，留空跑全片";

            const actualEnd = preview.valid ? extendContinuousRangePreview(pack, preview.end) : preview.end;
            rangeRunBtn.disabled = !hasDeck || !rangeVal || !preview.valid || rangeQueueBusy;
            rangeExplain.textContent = !rangeVal ? "全片运行 · 留空运行全部；重抽请输入范围" : !preview.valid ? "范围无效" : actualEnd > preview.end ? `实际重抽 ${preview.start}–${actualEnd} 段（包含后续续接，直至独立切镜）` : `实际重抽 ${preview.start}–${preview.end} 段`;
            for (const item of renderedCards) {
                const segNo = item.idx + 1;
                const inRun = !preview.valid || (segNo >= preview.start && segNo <= actualEnd);
                item.card.classList.toggle("dimmed", !inRun);
                item.skipTag.hidden = inRun;
            }
        } else {
            emptyRangeInput.classList.toggle("has-val", !!rangeVal);
            emptyRangeInput.classList.remove("invalid");
        }

        for (const [k, b] of Object.entries(dockCtxBtns)) {
            b.disabled = !hasDeck;
            b.classList.toggle("active", k === ctxVal);
        }

        const lastSolFallback = solOn ? solFallbackText(deck?.bcRuntimeEngine) : "";
        dockSolBtn.disabled = !hasDeck;
        dockSolBtn.classList.toggle("on", solOn && !lastSolFallback && (!caps || caps.sol));
        dockSolBtn.classList.toggle("warn", solOn && (!!lastSolFallback || (!!caps && !caps.sol)));
        dockSolTxt.textContent = lastSolFallback ? "SOL 已回退" : !caps ? "SOL 加速" : caps.sol ? "SOL 加速" : (solOn ? "SOL 未装" : "SOL 加速");
        dockSolBtn.title = lastSolFallback || (caps
            ? (caps.sol
                ? `comfy-kitchen ${caps.kitchen} · 原生 SOL CUDA 已就绪（实际稀疏/密集路径见终端日志）`
                : `comfy-kitchen ${caps.kitchen} · 当前环境未检测到兼容的原生 SOL CUDA 后端，运行时将自动回退标准注意力`)
            : "SOL 稀疏注意力硬件加速开关");

        dockLowBtn.disabled = !hasDeck;
        dockLowBtn.classList.toggle("on", lowOn);

        if (hasDeck && lastSeed != null) {
            dockLockBtn.disabled = false;
            const curFixed = isLastRunSeedLocked(deck, pack);
            dockLockBtn.classList.toggle("on", curFixed);
            dockLockTxt.textContent = `🔒 ${curFixed ? "已锁" : "锁上次"} ${String(lastSeed).slice(-6)}`;
            dockLockBtn.title = `点击将 02 画面规格台锁定为上次运行种子：${lastSeed}`;
        } else {
            dockLockBtn.disabled = true;
            dockLockBtn.classList.remove("on");
            dockLockTxt.textContent = "🔒 锁上次种子";
            dockLockBtn.title = "运行过一次任务后，可在此一键锁定上次随机出的种子";
        }
    }

    function collectInitFirstPics() {
        const sc = findScriptNode(node);
        const monitor = findMonitorNode(sc || node);
        const pics = [];
        if (monitor) {
            for (let i = 1; i <= 9; i++) {
                const src = getRefSourceNode(monitor, "picture_" + i);
                const val = src?.widgets?.find(w => w.name === "image")?.value || "";
                pics.push(isValidRefAssetValue(val) && src?.mode === 0 ? val : "");
            }
        }
        return trimRefSlots(pics);
    }

    function collectInitAudios() {
        const monitor = findMonitorNode(findScriptNode(node) || node);
        const audios = [];
        if (monitor) for (let i = 1; i <= 3; i++) {
            const src = getRefSourceNode(monitor, "voice_" + i);
            const val = src?.widgets?.find(w => w.name === "audio")?.value || "";
            audios.push(isValidRefAssetValue(val) && src?.mode === 0 ? val : "");
        }
        return trimRefSlots(audios);
    }

    async function resolvePackLoraHints(packObj) {
        const pending = packObj.segments.filter(s => !s.recipe && s.lora_hint);
        const editState = packEditState(node);
        let items = [];
        try { items = (await loadShelf()).items || []; } catch {
            if (packEdits.get(node) === editState) flashNote("无法读取配方书架，请检查分段配方", true);
            return;
        }
        const live = readPackFromNode(node);
        if (!live || packEdits.get(node) !== editState) return;
        let matched = 0;
        const missed = [], ambiguous = [];
        for (const expected of pending) {
            const s = live.segments.find(v => v.id === expected.id);
            if (!s || s.recipe || s.lora_hint !== expected.lora_hint) continue;
            const wanted = String(s.lora_hint).trim().toLowerCase();
            const exact = items.filter(it => it.recipe?.name?.trim().toLowerCase() === wanted);
            const hits = exact.length ? exact : items.filter(it => normLoraNameKey(it.recipe?.name) === normLoraNameKey(wanted));
            if (hits.length === 1 && hits[0].recipe) {
                s.recipe = structuredClone(hits[0].recipe);
                delete s.lora_hint;
                matched++;
            } else if (hits.length > 1) {
                ambiguous.push(hits.map(it => it.recipe.name).join(" / "));
            } else missed.push(s.lora_hint);
        }
        if (matched) writePackToNode(node, live);
        if (ambiguous.length) flashNote("配方名匹配多项，请在 03 明确选择：" + ambiguous.join("、"), true);
        else if (missed.length) flashNote("未找到分段配方，请在 03 核对：" + missed.join("、"), true);
        else if (matched) flashNote("已匹配专属 LoRA：" + matched);
    }

    // Match unchanged shots first. In a same-length edited gap, reuse the old
    // shot at that position only if neither end was claimed by another shot.
    function reuseShotMetadata(pack, existing) {
        const old = existing.segments;
        const matched = new Map(), taken = new Set();
        const text = s => String(s.prompt || "").trim().replace(/\r\n/g, "\n");
        const key = s => JSON.stringify([text(s), Number(s.duration), s.mode, s.recipe?.name || s.lora_hint || ""]);
        for (const identity of [key, text]) {
            const buckets = new Map();
            old.forEach((s, i) => {
                if (taken.has(i)) return;
                const k = identity(s);
                if (!buckets.has(k)) buckets.set(k, []);
                buckets.get(k).push(i);
            });
            pack.segments.forEach((s, i) => {
                if (matched.has(i)) return;
                const j = buckets.get(identity(s))?.shift();
                if (j != null) { matched.set(i,j); taken.add(j); }
            });
        }
        const selection = old[existing.active_index || 0]?.id;
        pack.segments.forEach((s, i) => {
            const j = matched.get(i) ?? (pack.segments.length === old.length && !taken.has(i) ? i : null);
            const prior = j == null ? null : old[j];
            if (!prior) return;
            s.id = prior.id;
            if (s.id === selection) pack.active_index = i;
            if (prior.title && prior.title !== "第 " + (j + 1) + " 段") s.title = prior.title;
            for (const kind of ["pictures","audios"]) if (Array.isArray(prior[kind])) s[kind] = [...prior[kind]];
            if (prior.seed != null) s.seed = prior.seed;
            if (s.lora_hint && prior.recipe && prior.recipe.name?.trim().toLowerCase() === s.lora_hint.trim().toLowerCase()) {
                s.recipe = structuredClone(prior.recipe);
                delete s.lora_hint;
            }
        });
    }

    function runFullScriptSplit(customText) {
        const raw = customText != null ? customText : fullTa.value;
        const sc = findScriptNode(node);
        const deck = findDeckNode(sc || node);
        const defSec = Number(deck?.widgets?.find(w => w.name === "default_sec")?.value ?? 5.0);
        const existing = readPackFromNode(node);
        const activeExistingPics = existing?.segments?.[existing.active_index || 0]?.pictures;
        const firstPics = activeExistingPics?.length
            ? activeExistingPics
            : (existing?.segments?.[0]?.pictures?.length ? existing.segments[0].pictures : collectInitFirstPics());
        const pack = parseFullScriptToPack(raw, defSec, firstPics, existing?.title || "全片自动分段");
        if (!pack) { flashNote("请先粘贴分镜提示词文本", true); return; }
        const sharedAudio = existing?.segments?.[existing.active_index || 0]?.audios || collectInitAudios();
        for (const seg of pack.segments) seg.audios = [...sharedAudio];
        if (existing) reuseShotMetadata(pack, existing);
        if (usesPreviousTail(pack.segments[0])) {
            flashNote("首段不能引用上一段尾帧，请先替换该素材", true);
            return;
        }
        pasteOpen = false;
        lastPackSig = "";
        packEdits.delete(node);
        sanitizeShotRangeForTotal(pack.segments.length);
        writePackToNode(node, pack, 1);
        const hasHints = pack.segments.some(s => !s.recipe && s.lora_hint);
        if (hasHints) resolvePackLoraHints(pack);
        else flashNote("已自动拆分为 " + pack.segments.length + " 段");
    }
    node.bcSplitScript = runFullScriptSplit;

    function addBlankSegment() {
        const sc = findScriptNode(node);
        const deck = findDeckNode(sc || node);
        const defSec = Number(deck?.widgets?.find(w => w.name === "default_sec")?.value ?? 5.0);
        let pack = readPackFromNode(node);
        if (!pack) {
            const curScript = String(sc?.widgets?.find(w => w.name === "script")?.value || "").trim();
            const initPics = collectInitFirstPics();
            const initAudios = collectInitAudios();
            pack = {
                format: PACK_FORMAT,
                title: "多段场记",
                active_index: 1,
                segments: [
                    {id: "seg_1", title: "第 1 段", duration: defSec, mode: "cut", prompt: curScript, pictures: [...initPics], audios: [...initAudios]},
                    {id: "seg_2", title: "第 2 段", duration: defSec, mode: "continue", prompt: "", pictures: [...initPics], audios: [...initAudios]}
                ]
            };
        } else {
            const nextNo = pack.segments.length + 1;
            const prevSeg = pack.segments[pack.segments.length - 1];
            const prevDur = prevSeg?.duration || defSec;
            const inheritPics = Array.isArray(prevSeg?.pictures) && prevSeg.pictures.length ? [...prevSeg.pictures] : collectInitFirstPics();
            pack.segments.push({id: "seg_" + Date.now(), title: `第 ${nextNo} 段`, duration: prevDur, mode: "continue", prompt: "", pictures: inheritPics, audios: [...(prevSeg?.audios || [])]});
            pack.active_index = pack.segments.length - 1;
        }
        pasteOpen = false;
        lastPackSig = "";
        writePackToNode(node, pack, 1);
    }

    async function importFile(fileObj) {
        if (!fileObj) return;
        try {
            const state = packEditState(node);
            const token = state.importToken = {};
            const before = packW?.value;
            const pack = await uploadPackBundle(fileObj, upProg);
            if (packEdits.get(node) !== state || state.importToken !== token) return;
            if (before !== packW?.value) {
                flashNote("场记在导入期间已修改，请重新导入", true);
                return;
            }
            packEdits.delete(node);
            pasteOpen = false;
            lastPackSig = "";
            sanitizeShotRangeForTotal(pack.segments.length);
            writePackToNode(node, pack, 1);
            flashNote(`已自动分工「${pack.title}」共 ${pack.segments.length} 段`);
        } catch (e) {
            flashNote("导入失败: " + e.message, true);
        }
    }

    node.bcImportFile = importFile;
    packInput.onchange = () => {
        const f = packInput.files?.[0];
        packInput.value = "";
        if (f) importFile(f);
    };

    let lastPackSig = "";
    function renderPackUI() {
        const rawPackStr = String(packW?.value ?? "");
        const sig = (pasteOpen ? "1|" : "0|") + rawPackStr;
        if (sig === lastPackSig) {
            syncDockAndRangeUI();
            return;
        }
        lastPackSig = sig;
        const pack = parsePackObject(rawPackStr);

        const showPaste = pasteOpen || !pack;
        pasteCard.hidden = !showPaste;
        pasteToggleBtn.hidden = !pack;
        pasteToggleBtn.textContent = pasteOpen ? "收起粘贴" : "全片粘贴";
        if (showPaste && pack && document.activeElement !== fullTa) {
            fullTa.value = pack.segments.map((s, i) => {
                const lTag = formatLoraHint(s.recipe?.name || s.lora_hint);
                return `&${s.duration}& @${i === 0 ? "cut" : s.mode}@${lTag}\n${s.prompt}`;
            }).join("\n===\n");
        }

        sumBar.hidden = !pack;
        segList.hidden = !pack;
        segList.replaceChildren();
        renderedCards = [];
        if (!pack) {
            syncDockAndRangeUI();
            return;
        }

        const totalSec = pack.segments.reduce((a, b) => a + (Number(b.duration) || 5), 0);
        const customCnt = pack.segments.filter(s => s?.recipe && typeof s.recipe === "object").length;
        const summaryLabel = `${pack.title || "多段场记"} · 共 ${pack.segments.length} 段 · ${totalSec.toFixed(1)}s` + (customCnt ? ` · ${customCnt}段独立LoRA` : "");
        sumTxt.textContent = summaryLabel;
        sumTxt.title = summaryLabel;

        pack.segments.forEach((seg, idx) => {
            const isAct = idx === pack.active_index;
            const card = el("div", segList, "ap-seg-item" + (isAct ? " active" : ""));
            card.style.padding = "15px 16px";

            const idxBox = el("div", card, "ap-seg-idx ap-num", String(idx + 1).padStart(2, "0"));
            idxBox.style.cssText = "width:44px;height:44px;border-radius:12px;font-size:15.5px;";

            const meta = el("div", card, "ap-seg-meta");
            const titleEl = el("div", meta, "ap-seg-title");
            titleEl.style.fontSize = "16px";
            el("span", titleEl, "", seg.title || `第 ${idx + 1} 段`);
            const skipTag = el("span", titleEl, "ap-seg-skip-tag", "本次跳过");
            skipTag.hidden = true;

            const pCount = (seg.pictures || []).filter(Boolean).length;
            const aCount = (seg.audios || []).filter(Boolean).length;
            const snippet = String(seg.prompt || "").replace(/\s+/g, " ").trim();
            const subLine = el("div", meta, "ap-seg-sub ap-num");
            if (seg.recipe?.name) {
                const badge = el("span", subLine, "ap-seg-lora-tag", "★ " + seg.recipe.name);
                badge.title = "本段使用专属独立 LoRA 配方（可在 03 配方台修改或恢复跟随全局）";
            } else if (seg.lora_hint) {
                const badge = el("span", subLine, "ap-seg-lora-tag warn", "⚠ 未找到:" + seg.lora_hint);
                badge.title = "配方书架中未找到同名配方，已安全回退为跟随全局配方";
            }
            subLine.append(document.createTextNode(
                `${pCount} 图${aCount ? " · " + aCount + " 音" : ""} · ${snippet ? snippet.slice(0, 24) : "点击在右侧 01 编写提示词"}`
            ));

            const thumbs = el("div", card, "ap-seg-thumbs");
            for (const rp of (seg.pictures || []).filter(Boolean).slice(0, 3)) {
                const im = el("img", thumbs, "ap-seg-thumb");
                im.style.cssText = "width:44px;height:44px;border-radius:11px;";
                im.src = inputPreviewUrl(rp);
                im.draggable = false;
            }
            if (pCount > 3) el("span", thumbs, "ap-pill ap-num", "+" + (pCount - 3));

            const secBtn = btn(card, Number(seg.duration ?? 5).toFixed(1) + "s", e => {
                e.stopPropagation();
                const nv = localizedPrompt(`设置「${seg.title}」时长（0.5 – 15 秒）：`, String(seg.duration ?? 5));
                if (nv != null && !Number.isNaN(parseFloat(nv))) {
                    seg.duration = Math.max(0.5, Math.min(15, Number(parseFloat(nv).toFixed(2))));
                    lastPackSig = "";
                    writePackToNode(node, pack);
                }
            }, "ap-num");
            secBtn.style.cssText = "height:44px;padding:0 14px;border-radius:12px;font:800 14.5px var(--ap-mono);background:var(--ap-well);";
            secBtn.title = "点击修改本段时长";

            const isCut = idx === 0 || seg.mode === "cut";
            const mBtn = btn(card, idx === 0 ? "首段" : (isCut ? "切镜" : "续接"), e => {
                e.stopPropagation();
                if (idx === 0) return;
                seg.mode = isCut ? "continue" : "cut";
                lastPackSig = "";
                writePackToNode(node, pack);
            }, "ap-seg-mode " + (idx === 0 ? "" : (isCut ? "cut" : "cont")));
            mBtn.style.cssText = "height:44px !important;padding:0 15px !important;border-radius:12px !important;font-size:13.5px !important;";
            mBtn.disabled = idx === 0;

            const rerollBtn = btn(card, "🎲 重抽", async e => {
                e.stopPropagation();
                rerollBtn.disabled = true;
                const oldLbl = rerollBtn.textContent;
                rerollBtn.textContent = "⏳ 入队…";
                try {
                    const {start, end} = await rerollSingleSegment(node, idx);
                    flashNote(`🎲 已提交第 ${start}–${end} 段重抽（含依赖续接段）`);
                } catch (err) {
                    flashNote("单段重抽提交失败: " + (err.message || err), true);
                } finally {
                    setTimeout(() => { rerollBtn.disabled = false; rerollBtn.textContent = oldLbl; }, 1200);
                }
            }, "ap-num");
            rerollBtn.style.cssText = "height:44px !important;padding:0 13px !important;border-radius:12px !important;font-size:13px !important;font-weight:750 !important;";
            rerollBtn.title = "重抽本段及依赖它的续接段（遇独立切镜停止）";

            card.onclick = () => {
                if (pack.active_index === idx) return;
                const dir = idx > pack.active_index ? 1 : -1;
                pack.active_index = idx;
                lastPackSig = "";
                writePackToNode(node, pack, dir);
            };
            card.oncontextmenu = e => {
                e.preventDefault();
                if (localizedConfirm(`删除「${seg.title}」？`)) {
                    if (pack.segments.length <= 1) {
                        sanitizeShotRangeForTotal(0);
                        writePackToNode(node, null);
                    } else {
                        if (idx === 0 && usesPreviousTail(pack.segments[1])) {
                            flashNote("首段不能引用上一段尾帧，请先替换该素材", true);
                            return;
                        }
                        cancelSlotUploads(node, seg, "pictures");
                        cancelSlotUploads(node, seg, "audios");
                        pack.segments.splice(idx, 1);
                        if (idx < pack.active_index) pack.active_index--;
                        pack.active_index = Math.min(pack.segments.length - 1, pack.active_index);
                        pack.segments[0].mode = "cut";
                        pack.segments.forEach((s, i) => {
                            if (i >= idx && s.title === "第 " + (i + 2) + " 段") s.title = "第 " + (i + 1) + " 段";
                        });
                        lastPackSig = "";
                        sanitizeShotRangeForTotal(pack.segments.length);
                        writePackToNode(node, pack, -1);
                    }
                }
            };

            card.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); card.classList.add("dragover"); });
            card.addEventListener("dragleave", () => card.classList.remove("dragover"));
            card.addEventListener("drop", async e => {
                e.preventDefault(); e.stopPropagation(); card.classList.remove("dragover");
                const files = [...(e.dataTransfer?.files || [])];
                if (files.length === 1 && /\.(zip|bunnypack|json)$/i.test(files[0].name)) { importFile(files[0]); return; }
                const imgs = files.filter(f => /\.(png|jpe?g|webp|bmp|gif|tiff?|avif)$/i.test(f.name) || f.type?.startsWith("image/"));
                if (!imgs.length) return;
                try {
                    await uploadSegmentMedia(node, seg, "pictures", imgs, upProg, "上传到第" + (idx + 1) + "段");
                } catch (err) {
                    flashNote("上传失败: " + err.message, true);
                }
            });

            renderedCards.push({idx, card, skipTag});
        });

        syncDockAndRangeUI();
    }

    wrap.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); });
    wrap.addEventListener("drop", e => {
        const f = e.dataTransfer?.files?.[0];
        if (f && /\.(zip|bunnypack|json)$/i.test(f.name)) {
            e.preventDefault(); e.stopPropagation();
            importFile(f);
        }
    });

    node.bcSyncUI = renderPackUI;
    for (const evt of ["pointerdown", "mousedown", "wheel"]) wrap.addEventListener(evt, e => e.stopPropagation());
    const {ensureWide} = mountStudioDOM(node, "agent_pack", "BC_AGENT_PACK", wrap, 1000, 780, 680);

    const timer = setInterval(renderPackUI, 500);
    renderPackUI();
    const oldConf = node.onConfigure;
    node.onConfigure = function(...a) { const r = oldConf?.apply(this, a); setTimeout(() => { lastPackSig = ""; ensureWide(); renderPackUI(); }, 60); return r; };
    const oldRem = node.onRemoved;
    node.onRemoved = function(...a) { packEdits.delete(node); clearInterval(timer); clearTimeout(noteTimer); return oldRem?.apply(this, a); };
    node.setSize([1000, 880]);
}

// ============================================================================
// 1. TOP-LEFT: BunnyCombatScript (Spacious Big-Touch + Real Upload Progress + Auto === Split)
// ============================================================================
function setupScriptDeck(node) {
    const scriptW = node.widgets?.find(w => w.name === "script");
    hideWidget(scriptW);

    const wrap = el("div", null, "ap-shell");
    const banner = addBlockBanner(wrap, "01", "素材与脚本");

    // Spacious Pack Segment Flipper (Only visible when 00 Pack is active)
    const packNav = el("div", null, "ap-pack-nav");
    packNav.style.padding = "4px 8px";
    packNav.hidden = true;
    const prevSegBtn = action(packNav, "left", "", () => stepPackSegment(-1), "", "上一段");
    prevSegBtn.style.cssText = "width:34px !important;height:34px !important;";
    const packNavTxt = el("span", packNav, "ap-pack-cur ap-num", "第 01 / 01 段");
    packNavTxt.style.fontSize = "14px";
    const nextSegBtn = action(packNav, "right", "", () => stepPackSegment(1), "", "下一段");
    nextSegBtn.style.cssText = "width:34px !important;height:34px !important;";
    const navRerollBtn = btn(packNav, "🎲 重抽", async e => {
        e.stopPropagation();
        const ctx = getPackCtx();
        if (!ctx) return;
        navRerollBtn.disabled = true;
        try {
            const {start, end} = await rerollSingleSegment(node, ctx.idx);
            setRefInfo(`🎲 已提交第 ${start}–${end} 段重抽（含依赖续接段）`);
        } catch (err) {
            setRefInfo("重抽失败: " + (err.message || err), true);
        } finally {
            setTimeout(() => { navRerollBtn.disabled = false; }, 1200);
        }
    });
    navRerollBtn.classList.add("ap-nav-reroll");
    navRerollBtn.style.cssText = "height:34px !important;padding:0 11px !important;border-radius:9px !important;font-size:12.5px !important;font-weight:750 !important;";
    navRerollBtn.title = "重抽当前段及依赖它的续接段（遇独立切镜停止）";
    banner.append(packNav);

    // Clean ⋯ Overflow Menu (Holds Audio drawer, Toggle/Clear All Images, Delete Current Segment)
    const more01 = makeMoreMenu(null, (pop, close) => {
        const ctx = getPackCtx();
        btn(pop, audioRow.hidden ? "🎵 展开参考音频 A1–A3" : "🎵 收起参考音频", () => {
            close();
            audioRow.hidden = !audioRow.hidden;
        });
        btn(pop, ctx ? "＋ 在此段后新增一段" : "⚡ 开启多段独立素材模式", () => {
            close();
            const pNode = findPackNode(node);
            if (!pNode) return;
            if (ctx) {
                ctx.pack.segments.splice(ctx.idx + 1, 0, {
                    id: "seg_" + Date.now(),
                    title: `第 ${ctx.pack.segments.length + 1} 段`,
                    duration: ctx.seg.duration || 5,
                    mode: "continue",
                    prompt: "",
                    pictures: [],
                    audios: []
                });
                ctx.pack.segments.forEach((s, i) => { if (/^第\s*\d+\s*段$/.test(s.title)) s.title = `第 ${i + 1} 段`; });
                ctx.pack.active_index = ctx.idx + 1;
                writePackToNode(pNode, ctx.pack, 1);
            } else {
                pNode.bcSplitScript?.(scriptArea.value || "第一段提示词\n===\n第二段提示词");
            }
        });
        btn(pop, ctx ? "✕ 清空本段参考图" : "✕ 全部启用 / 停用参考图", () => {
            close();
            toggleAllImages();
        }, ctx ? "danger" : "");
    });
    banner.append(more01.wrap);

    // Auto-detect === multi-segment paste banner inside 01!
    const splitBanner = el("div", wrap, "ap-split-banner");
    splitBanner.hidden = true;
    el("span", splitBanner, "", "检测到 === 多段无限续接格式").style.cssText = "font-size:14.5px;font-weight:750;color:var(--ap-accent-text);";
    const splitInlineBtn = btn(splitBanner, "⚡ 一键自动拆入 00 分段", () => {
        const pNode = findPackNode(node);
        if (pNode?.bcSplitScript) {
            pNode.bcSplitScript(scriptArea.value);
            splitBanner.hidden = true;
        }
    }, "ap-primary");
    splitInlineBtn.style.cssText = "height:40px;padding:0 16px;border-radius:11px;font-size:13.5px;";

    // GPU Hardware-Accelerated Stage Wrapper
    const stageBody = el("div", wrap, "ap-stage-body");
    stageBody.addEventListener("animationend", () => {
        stageBody.classList.remove("ap-slide-next", "ap-slide-prev");
    });
    node.bcTriggerSlide = dir => {
        stageBody.classList.remove("ap-slide-next", "ap-slide-prev");
        void stageBody.offsetWidth;
        stageBody.classList.add(dir >= 0 ? "ap-slide-next" : "ap-slide-prev");
    };

    function getPackCtx() {
        const pNode = findPackNode(node);
        const pack = readPackFromNode(pNode);
        if (!pNode || !pack) return null;
        const idx = Math.max(0, Math.min(pack.segments.length - 1, Number(pack.active_index) || 0));
        return {pNode, pack, idx, seg: pack.segments[idx]};
    }

    function stepPackSegment(delta) {
        const ctx = getPackCtx();
        if (!ctx || ctx.pack.segments.length <= 1) return;
        ctx.pack.active_index = (ctx.idx + delta + ctx.pack.segments.length) % ctx.pack.segments.length;
        writePackToNode(ctx.pNode, ctx.pack, delta);
    }

    // Card 1: Clean Spacious Reference Gallery + Real-time Upload Progress Bar
    const refCard = el("div", stageBody, "ap-card");
    const refHead = el("div", refCard, "ap-card-head");
    const refKicker = el("div", refHead, "ap-kicker");
    icon(refKicker, "photo", 17);
    const refKickerTxt = el("span", refKicker, "", "参考图");
    const refHeadRight = el("div", refHead, "ap-row");
    refHeadRight.style.gap = "8px";
    const pureTextToggleBtn = btn(refHeadRight, "停用参考 · 纯文字", e => {
        e.stopPropagation();
        toggleAllImages();
    });
    pureTextToggleBtn.style.cssText = "height:28px;padding:0 10px;border-radius:999px;font-size:12px;font-weight:700;";
    pureTextToggleBtn.hidden = true;
    const refCountPill = el("span", refHeadRight, "ap-pill ap-num", "0 图 · 纯文字直出");

    const sharedRefRow = el("div", refCard, "ap-row ap-shared-ref-row");
    const applyPics = btn(sharedRefRow, "图片套用全段", () => applyRefsToAll("pictures"));
    const applyAudio = btn(sharedRefRow, "音频套用全段", () => applyRefsToAll("audios"));
    const audioToggle = btn(sharedRefRow, "参考音频 A1–A3", () => { audioRow.hidden = !audioRow.hidden; });
    function removeSegmentRef(kind, index) {
        const ctx = getPackCtx();
        if (!ctx) return;
        const tags = refTags(ctx.seg, kind);
        const conflict = [...tags].filter(no => index == null || no === index + 1);
        if (conflict.length) {
            const prefix = kind === "pictures" ? "P" : "A";
            setRefInfo("请先移除提示词中的素材引用：" + conflict.map(n => prefix + n).join("、"), true);
            return;
        }
        const next = index == null ? [] : [...(ctx.seg[kind] || [])];
        if (index != null) next[index] = "";
        cancelSlotUploads(ctx.pNode, ctx.seg, kind, index);
        ctx.seg[kind] = trimRefSlots(next);
        lastRefSig = "";
        writePackToNode(ctx.pNode, ctx.pack);
    }
    function applyRefsToAll(kind) {
        const ctx = getPackCtx();
        if (!ctx) return;
        const assets = [...(ctx.seg[kind] || [])];
        if (!assets.some(Boolean)) return;
        if (kind === "pictures" && assets.some(a => /^(?:@prev_tail|@tail|<prev_tail>|prev_tail)$/i.test(a))) {
            setRefInfo("尾帧占位不能套用到首段，请先移除尾帧占位", true);
            return;
        }
        const label = kind === "pictures" ? "参考图" : "参考音频";
        const invalid = [];
        ctx.pack.segments.forEach((seg, i) => {
            const prefix = kind === "pictures" ? "P" : "A";
            const missing = [...refTags(seg, kind)].filter(n => !assets[n - 1]);
            if (missing.length) invalid.push("第 " + (i+1) + " 段 " + missing.map(n => prefix+n).join("/"));
        });
        if (invalid.length) {
            setRefInfo("未套用，以下引用会失效：" + invalid.join("、"), true);
            return;
        }
        if (ctx.pack.segments.some((s, i) => i !== ctx.idx && (s[kind] || []).length && JSON.stringify(s[kind]) !== JSON.stringify(assets))
            && !localizedConfirm(`将本段${label}覆盖至全片 ${ctx.pack.segments.length} 段？其他类型素材、提示词和 LoRA 不变。`)) return;
        for (const s of ctx.pack.segments) {
            if (s.id === ctx.seg.id) continue;
            cancelSlotUploads(ctx.pNode, s, kind);
            s[kind] = [...assets];
        }
        lastRefSig = "";
        writePackToNode(ctx.pNode, ctx.pack);
        setRefInfo(`已将本段${label}套用至全部 ${ctx.pack.segments.length} 段`);
    }
    applyPics.title = "把当前段参考图按相同编号套用到全部段落";
    applyAudio.title = "把当前段参考音频按相同编号套用到全部段落";
        const upProg = makeUploadProgress(refCard);
    const refStrip = el("div", refCard, "ap-ref-strip");
    const audioRow = el("div", refCard, "ap-audio-row");
    audioRow.hidden = false;
    const refHint = el("div", refCard, "ap-note");
    refHint.hidden = true;

    const multiImgInput = el("input", refCard);
    multiImgInput.type = "file"; multiImgInput.accept = IMAGE_ACCEPT; multiImgInput.multiple = true; multiImgInput.hidden = true;
    const singleReplaceInput = el("input", refCard);
    singleReplaceInput.type = "file"; singleReplaceInput.accept = IMAGE_ACCEPT; singleReplaceInput.hidden = true;
    let replaceSlotIdx = 1;
    let refHintTimer = null;

    function setRefInfo(msg, isErr = false) {
        clearTimeout(refHintTimer);
        if (!msg) { refHint.hidden = true; return; }
        refHint.textContent = msg;
        refHint.classList.toggle("err", isErr);
        refHint.hidden = false;
        if (!isErr) refHintTimer = setTimeout(() => { refHint.hidden = true; }, 3200);
    }

    function checkInlineSplitHint(val) {
        const hasSep = /(?:^|\n)[ \t]*(?:={3,}|-{3,})/.test(String(val || ""));
        splitBanner.hidden = !hasSep || !findPackNode(node);
    }

    function commitCurrentPrompt(nextText) {
        checkInlineSplitHint(nextText);
        const ctx = getPackCtx();
        if (ctx) {
            ctx.seg.prompt = nextText;
            writePackToNode(ctx.pNode, ctx.pack);
        } else {
            setWidgetValue(node, scriptW, nextText);
            syncScriptHud();
            findDeckNode(node)?.bcSyncUI?.();
        }
    }

    function insertAtCursor(snippet) {
        const ta = scriptArea;
        const start = ta.selectionStart ?? ta.value.length;
        const end = ta.selectionEnd ?? ta.value.length;
        const next = ta.value.slice(0, start) + snippet + ta.value.slice(end);
        ta.value = next;
        commitCurrentPrompt(next);
        ta.focus();
        const pos = start + snippet.length;
        ta.setSelectionRange(pos, pos);
    }

    function setSlotMode(monitor, key, on, defer = false) {
        const src = getRefSourceNode(monitor, key);
        if (!src) return;
        if (on && (src.type === "LoadImage" || src.type === "LoadAudio")) {
            const fname = src.type === "LoadImage" ? "image" : "audio";
            const w = src.widgets?.find(x => x.name === fname);
            if (!isValidRefAssetValue(w?.value)) on = false;
        }
        node.graph?.beforeChange?.();
        src.mode = on ? 0 : 4;
        if (!on && !isValidRefAssetValue(src.widgets?.[0]?.value) && src.imgs) src.imgs = null;
        node.graph?.afterChange?.();
        if (!defer) {
            redraw(src);
            redraw(monitor);
            syncRefs();
        }
    }

    const pendingManual = new WeakMap();

    function reserveManualUpload(src, field) {
        const request = {source:src, prior:src.widgets?.find(w => w.name === field)?.value, mode:src.mode};
        pendingManual.set(src, request);
        return request;
    }

    function canCommitManual(request, src, field) {
        return request.source === src && pendingManual.get(src) === request &&
            src.mode === request.mode && src.widgets?.find(w => w.name === field)?.value === request.prior && !getPackCtx();
    }

    function releaseManualUpload(request) {
        if (pendingManual.get(request.source) === request) pendingManual.delete(request.source);
    }

    async function uploadToSlotKey(monitor, key, fieldName, label, fileObj, defer = false) {
        const ctx = getPackCtx();
        if (ctx) {
            if (!fileObj) return false;
            try {
                const slot = Number(key.split("_")[1]) - 1;
                const kind = fieldName === "image" ? "pictures" : "audios";
                return await uploadSegmentMedia(ctx.pNode, ctx.seg, kind, [fileObj], upProg, "上传 " + label, slot);
            } catch (e) {
                setRefInfo("上传失败: " + e.message, true);
                return false;
            }
        }
        if (!fileObj || !monitor) return false;
        const src = getRefSourceNode(monitor, key);
        if (!src) { if (!defer) setRefInfo("未连接 " + key, true); return false; }
        const request = reserveManualUpload(src, fieldName);
        try {
            const relPath = defer
                ? await uploadAssetToInput(fileObj)
                : (await uploadAssetsBatch([fileObj], upProg, `上传 ${label}`))[0];
            if (!canCommitManual(request, getRefSourceNode(monitor, key), fieldName)) return false;
            const w = src.widgets?.find(y => y.name === fieldName);
            if (!w) throw Error("缺少字段 " + fieldName);
            if (Array.isArray(w.options?.values) && !w.options.values.includes(relPath)) w.options.values.push(relPath);
            w.value = relPath;
            w.callback?.(relPath, app.canvas, src);
            setSlotMode(monitor, key, true, defer);
            return true;
        } catch (e) {
            if (!defer) setRefInfo("上传失败: " + e.message, true);
            return false;
        } finally {
            releaseManualUpload(request);
        }
    }

    async function uploadBatchImages(fileList) {
        const rawFiles = [...(fileList || [])];
        if (rawFiles.length === 1 && /\.(zip|bunnypack|json)$/i.test(rawFiles[0].name)) {
            const pNode = findPackNode(node);
            if (pNode?.bcImportFile) {
                await pNode.bcImportFile(rawFiles[0]);
                return;
            }
        }
        const files = rawFiles.filter(f => f && (!f.type || f.type.startsWith("image/") || /\.(png|jpe?g|webp|bmp|gif|tiff?|avif)$/i.test(f.name)));
        if (!files.length) return;

        const ctx = getPackCtx();
        if (ctx) {
            try {
                await uploadSegmentMedia(ctx.pNode, ctx.seg, "pictures", files, upProg, "上传参考图");
            } catch (e) {
                setRefInfo("上传失败: " + e.message, true);
            }
            return;
        }

        const monitor = findMonitorNode(node);
        if (!monitor) { setRefInfo("未检测到后台引擎节点", true); return; }
        const emptySlots = [], mutedSlots = [];
        for (let i = 1; i <= 9; i++) {
            const src = getRefSourceNode(monitor, "picture_" + i);
            if (src?.type !== "LoadImage" || pendingManual.has(src)) continue;
            if (!src.widgets?.find(w => w.name === "image")?.value) emptySlots.push(i);
            else if (src.mode !== 0) mutedSlots.push(i);
        }
        const avail = [...emptySlots, ...mutedSlots];
        if (!avail.length) { setRefInfo("P1–P9 已满，悬停图片点替换", true); return; }
        if (files.length > avail.length) {
            setRefInfo("剩余素材槽位不足，请减少文件数或替换现有素材", true);
            return;
        }
        const batch = files;
        const requests = batch.map((_,i) => reserveManualUpload(getRefSourceNode(monitor, "picture_" + avail[i]), "image"));
        try {
            const paths = await uploadAssetsBatch(batch, upProg, "上传参考图");
            paths.forEach((relPath, idx) => {
                const slot = avail[idx];
                const src = getRefSourceNode(monitor, "picture_" + slot);
                if (!canCommitManual(requests[idx], src, "image")) return;
                const w = src?.widgets?.find(y => y.name === "image");
                if (w) {
                    if (Array.isArray(w.options?.values) && !w.options.values.includes(relPath)) w.options.values.push(relPath);
                    w.value = relPath;
                    w.callback?.(relPath, app.canvas, src);
                    setSlotMode(monitor, "picture_" + slot, true, true);
                }
            });
            redraw(monitor);
            lastRefSig = "";
            syncRefs();
            findDeckNode(node)?.bcSyncUI?.();
        } catch (e) {
            setRefInfo("上传失败: " + e.message, true);
        } finally {
            requests.forEach(releaseManualUpload);
        }
    }

    multiImgInput.onchange = () => { const fl = [...(multiImgInput.files || [])]; multiImgInput.value = ""; uploadBatchImages(fl); };
    singleReplaceInput.onchange = () => {
        const f = singleReplaceInput.files?.[0]; singleReplaceInput.value = "";
        const m = findMonitorNode(node);
        if (f) uploadToSlotKey(m, "picture_" + replaceSlotIdx, "image", "P" + replaceSlotIdx, f);
    };

    function toggleAllImages() {
        const ctx = getPackCtx();
        if (ctx) {
            removeSegmentRef("pictures", null);
            return;
        }
        const monitor = findMonitorNode(node);
        if (!monitor) return;
        const bound = [];
        for (let i = 1; i <= 9; i++) {
            const src = getRefSourceNode(monitor, "picture_" + i);
            if (src?.widgets?.find(w => w.name === "image")?.value) bound.push({key: "picture_" + i, src});
        }
        if (!bound.length) { multiImgInput.click(); return; }
        const turnOn = !bound.some(x => x.src.mode === 0);
        for (const x of bound) setSlotMode(monitor, x.key, turnOn, true);
        redraw(monitor);
        lastRefSig = "";
        syncRefs();
    }

    const audioChips = [];
    for (let idx = 1; idx <= 3; idx++) {
        const key = "voice_" + idx;
        const chip = el("div", audioRow, "ap-audio-chip");
        chip.style.height = "46px";
        const tag = btn(chip, "A" + idx, e => {
            e.stopPropagation();
            insertAtCursor("<Audio " + idx + ">");
        });
        tag.style.cssText = "height:30px;padding:0 11px;border:0;border-radius:8px;font-size:13px;";
        const nameEl = el("span", chip, "name", "拖入参考音频");
        const af = el("input", chip);
        af.type = "file"; af.hidden = true; af.accept = AUDIO_ACCEPT;
        const upBtn = action(chip, "upload", "", e => { e.stopPropagation(); af.click(); }, "mini-btn", "上传 A" + idx);

        chip.onclick = () => {
            const ctx = getPackCtx();
            if (ctx) {
                const curA = ctx.seg.audios?.[idx - 1];
                if (!curA) af.click();
                else {
                    removeSegmentRef("audios", idx - 1);
                }
                return;
            }
            const monitor = findMonitorNode(node);
            const src = getRefSourceNode(monitor, key);
            if (!src) return;
            const val = src.widgets?.find(w => w.name === "audio")?.value;
            if (!isValidRefAssetValue(val)) {
                if (src.mode === 0) setSlotMode(monitor, key, false);
                af.click();
            } else {
                setSlotMode(monitor, key, src.mode !== 0);
            }
        };
        af.onchange = () => {
            const f = af.files?.[0]; af.value = "";
            const m = findMonitorNode(node);
            if (f) uploadToSlotKey(m, key, "audio", "A" + idx, f);
        };
        chip.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); chip.classList.add("dragover"); });
        chip.addEventListener("dragleave", () => chip.classList.remove("dragover"));
        chip.addEventListener("drop", e => {
            e.preventDefault(); e.stopPropagation(); chip.classList.remove("dragover");
            const f = e.dataTransfer?.files?.[0];
            const m = findMonitorNode(node);
            if (f) uploadToSlotKey(m, key, "audio", "A" + idx, f);
        });
        audioChips.push({idx, key, chip, nameEl, upBtn});
    }

    let lastRefSig = "";
    function syncRefs() {
        const ctx = getPackCtx();
        if (ctx) {
            packNav.hidden = false;
            packNavTxt.textContent = `第 ${String(ctx.idx + 1).padStart(2, "0")} / ${String(ctx.pack.segments.length).padStart(2, "0")} 段`;
            prevSegBtn.disabled = ctx.pack.segments.length <= 1;
            nextSegBtn.disabled = ctx.pack.segments.length <= 1;
            refKickerTxt.textContent = `${ctx.seg.title || "本段"} · 专属参考图`;

            const pics = ctx.seg.pictures || [];
            const auds = ctx.seg.audios || [];
            applyPics.hidden = false;
            applyAudio.hidden = false;
            const picCount = pics.filter(Boolean).length;
            const audCount = auds.filter(Boolean).length;
            applyPics.disabled = !picCount || ctx.pack.segments.length < 2;
            applyAudio.disabled = !audCount || ctx.pack.segments.length < 2;
            for (const a of audioChips) {
                const val = auds[a.idx - 1] || "";
                a.chip.classList.toggle("enabled", !!val);
                a.nameEl.textContent = val ? basename(val) : "拖入参考音频";
                a.upBtn.disabled = false;
            }
            pureTextToggleBtn.hidden = true;
            refCountPill.textContent = audCount > 0
                ? (picCount + " 图 · " + audCount + " 音")
                : (picCount > 0 ? picCount + " 图" : "0 图 · 纯文字直出");
            refCountPill.className = "ap-pill ap-num" + (picCount || audCount ? " blue" : "");

            const sig = "PACK:" + JSON.stringify([ctx.idx, ctx.seg.id, ctx.seg.title, pics, auds]);
            if (sig === lastRefSig) return;
            lastRefSig = sig;

            refStrip.replaceChildren();
            pics.forEach((val, pIdx) => {
                if (!val) return;
                const slotNo = pIdx + 1;
                const tile = el("div", refStrip, "ap-ref-card enabled");
                tile.title = `P${slotNo} · ${basename(val)}`;
                const img = el("img", tile);
                img.src = inputPreviewUrl(val);
                img.draggable = false;

                const pBadge = btn(tile, "P" + slotNo, e => {
                    e.stopPropagation();
                    insertAtCursor("<Picture " + slotNo + ">");
                }, "ap-ref-badge");
                pBadge.title = `点击插入 <Picture ${slotNo}>`;

                const bar = el("div", tile, "ap-ref-actions");
                action(bar, "eye", "", e => {
                    e.stopPropagation();
                    openImageLightbox(inputPreviewUrl(val), `${ctx.seg.title} · P${slotNo} · ${basename(val)}`);
                }, "", "放大");
                action(bar, "upload", "", e => {
                    e.stopPropagation();
                    replaceSlotIdx = slotNo;
                    singleReplaceInput.click();
                }, "", "替换");
                action(bar, "close", "", e => {
                    e.stopPropagation();
                    removeSegmentRef("pictures", pIdx);
                }, "", "移除");

                tile.onclick = () => openImageLightbox(inputPreviewUrl(val), `${ctx.seg.title} · P${slotNo} · ${basename(val)}`);
                tile.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); tile.classList.add("dragover"); });
                tile.addEventListener("dragleave", () => tile.classList.remove("dragover"));
                tile.addEventListener("drop", e => {
                    e.preventDefault(); e.stopPropagation(); tile.classList.remove("dragover");
                    const f = e.dataTransfer?.files?.[0];
                    if (f) { replaceSlotIdx = slotNo; uploadToSlotKey(null, "picture_" + slotNo, "image", "P" + slotNo, f); }
                });
            });

            if (picCount < 9) {
                const addCard = el("div", refStrip, "ap-ref-add" + (picCount === 0 ? " wide" : ""));
                icon(addCard, "plus", 26);
                el("span", addCard, "", picCount === 0 ? `添加「${ctx.seg.title}」专属参考图` : "添加本段图");
                addCard.onclick = () => multiImgInput.click();
                addCard.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); addCard.classList.add("dragover"); });
                addCard.addEventListener("dragleave", () => addCard.classList.remove("dragover"));
                addCard.addEventListener("drop", e => {
                    e.preventDefault(); e.stopPropagation(); addCard.classList.remove("dragover");
                    uploadBatchImages(e.dataTransfer?.files);
                });
            }
            return;
        }

        packNav.hidden = true;
        applyPics.hidden = true;
        applyAudio.hidden = true;
        refKickerTxt.textContent = "参考图";

        const monitor = findMonitorNode(node);
        if (!monitor) {
            pureTextToggleBtn.hidden = true;
            if (lastRefSig !== "NONE") {
                lastRefSig = "NONE";
                refStrip.replaceChildren();
                const box = el("div", refStrip, "ap-ref-add wide");
                icon(box, "alert", 20);
                el("span", box, "", "未找到后台引擎节点");
            }
            return;
        }
        syncAndHookManagedRefSlots(monitor);
        const imgs = [];
        let activeImg = 0, activeAud = 0, boundImgCount = 0;
        for (let i = 1; i <= 9; i++) {
            const src = getRefSourceNode(monitor, "picture_" + i);
            const rawVal = src?.widgets?.find(w => w.name === "image")?.value || "";
            const val = isValidRefAssetValue(rawVal) ? String(rawVal).trim() : "";
            const editable = src?.type === "LoadImage";
            const enabled = !!src && src.mode === 0 && (val !== "" || !editable);
            if (val) boundImgCount++;
            if (enabled) activeImg++;
            if (val || enabled) imgs.push({idx: i, key: "picture_" + i, val, enabled, editable});
        }
        const audSnap = [];
        for (const a of audioChips) {
            const src = getRefSourceNode(monitor, a.key);
            const rawVal = src?.widgets?.find(w => w.name === "audio")?.value || "";
            const val = isValidRefAssetValue(rawVal) ? String(rawVal).trim() : "";
            const editable = src?.type === "LoadAudio";
            const enabled = !!src && src.mode === 0 && (val !== "" || !editable);
            if (enabled) activeAud++;
            a.chip.classList.toggle("enabled", enabled);
            a.nameEl.textContent = val ? basename(val) : "拖入参考音频";
            a.upBtn.disabled = !src || !editable;
            audSnap.push(val + ":" + (enabled ? 1 : 0));
        }
        if (boundImgCount > 0) {
            pureTextToggleBtn.hidden = false;
            pureTextToggleBtn.textContent = activeImg > 0 ? "停用参考 · 纯文字" : "恢复启用参考图";
            pureTextToggleBtn.title = activeImg > 0
                ? "一键暂时关闭全部参考图节点，直接进行纯文字生成（图片不删除）"
                : "一键重新开启已导入的参考图节点";
        } else {
            pureTextToggleBtn.hidden = true;
        }
        refCountPill.textContent = activeAud > 0
            ? `${activeImg} 图 · ${activeAud} 音`
            : (activeImg > 0 ? `${activeImg} 图` : "0 图 · 纯文字直出");
        refCountPill.className = "ap-pill ap-num" + (activeImg || activeAud ? " blue" : "");

        const sig = JSON.stringify([imgs.map(x => [x.idx, x.val, x.enabled, x.editable]), audSnap]);
        if (sig === lastRefSig) return;
        lastRefSig = sig;

        refStrip.replaceChildren();
        for (const item of imgs) {
            const tile = el("div", refStrip, "ap-ref-card" + (item.enabled ? " enabled" : " muted"));
            tile.title = (item.enabled ? "[已启用] " : "[已停用] ") + (item.val || "外部连线");
            if (item.val) {
                const img = el("img", tile);
                img.src = inputPreviewUrl(item.val);
                img.draggable = false;
            }
            const pBadge = btn(tile, "P" + item.idx, e => {
                e.stopPropagation();
                insertAtCursor("<Picture " + item.idx + ">");
            }, "ap-ref-badge");
            pBadge.title = "点击插入 <Picture " + item.idx + ">";

            const bar = el("div", tile, "ap-ref-actions");
            if (item.val) {
                action(bar, "eye", "", e => {
                    e.stopPropagation();
                    openImageLightbox(inputPreviewUrl(item.val), "P" + item.idx + " · " + basename(item.val));
                }, "", "看原图");
            }
            if (item.editable) {
                action(bar, "upload", "", e => {
                    e.stopPropagation();
                    replaceSlotIdx = item.idx;
                    singleReplaceInput.click();
                }, "", "替换");
                action(bar, "close", "", e => {
                    e.stopPropagation();
                    const m = findMonitorNode(node);
                    const s = getRefSourceNode(m, item.key);
                    const w = s?.widgets?.find(y => y.name === "image");
                    if (w) {
                        _bunnyInternalRefWrite = true;
                        try { w.value = ""; } finally { _bunnyInternalRefWrite = false; }
                        w.callback?.("", app.canvas, s);
                    }
                    setSlotMode(m, item.key, false);
                }, "", "清空");
            }

            tile.onclick = () => {
                if (!item.val && item.editable) {
                    setSlotMode(findMonitorNode(node), item.key, false);
                    replaceSlotIdx = item.idx;
                    singleReplaceInput.click();
                    return;
                }
                setSlotMode(findMonitorNode(node), item.key, !item.enabled);
            };
            tile.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); tile.classList.add("dragover"); });
            tile.addEventListener("dragleave", () => tile.classList.remove("dragover"));
            tile.addEventListener("drop", e => {
                e.preventDefault(); e.stopPropagation(); tile.classList.remove("dragover");
                const f = e.dataTransfer?.files?.[0];
                const m = findMonitorNode(node);
                if (f && m) uploadToSlotKey(m, item.key, "image", "P" + item.idx, f);
            });
        }

        if (imgs.length < 9) {
            const addCard = el("div", refStrip, "ap-ref-add" + (imgs.length === 0 ? " wide" : ""));
            icon(addCard, "plus", 26);
            el("span", addCard, "", imgs.length === 0 ? "添加参考图（可多选或拖入）" : "添加参考图");
            addCard.onclick = () => multiImgInput.click();
            addCard.addEventListener("dragover", e => { e.preventDefault(); e.stopPropagation(); addCard.classList.add("dragover"); });
            addCard.addEventListener("dragleave", () => addCard.classList.remove("dragover"));
            addCard.addEventListener("drop", e => {
                e.preventDefault(); e.stopPropagation(); addCard.classList.remove("dragover");
                uploadBatchImages(e.dataTransfer?.files);
            });
        }
    }

    // Card 2: Pure Uncluttered Prompt Box (All tiny ===/@cut@/&5&/? buttons stripped!)
    const scriptCard = el("div", stageBody, "ap-card ap-fill");
    const scriptHead = el("div", scriptCard, "ap-row");
    const scKick = el("div", scriptHead, "ap-kicker");
    icon(scKick, "edit", 17);
    const scKickTxt = el("span", scKick, "", "提示词");
    el("span", scriptHead, "ap-grow");
    const scHud = el("span", scriptHead, "ap-pill blue ap-num", "0 段 · 0.0s");

    const scriptArea = el("textarea", scriptCard, "ap-script-box");
    scriptArea.style.fontSize = "16px";
    scriptArea.placeholder = "直接输入本段提示词（点上方 P1 插入引用；粘贴含 === 的全片脚本可一键自动拆段）…";
    scriptArea.spellcheck = false;
    scriptArea.addEventListener("input", () => {
        commitCurrentPrompt(scriptArea.value);
    });

    function syncScriptHud() {
        const ctx = getPackCtx();
        if (ctx) {
            scKickTxt.textContent = `${ctx.seg.title || "本段"} · 提示词`;
            scHud.textContent = `${Number(ctx.seg.duration || 5).toFixed(1)}s · ${ctx.idx === 0 ? "首段切镜" : (ctx.seg.mode === "cut" ? "切镜" : "无缝续接")}`;
            return;
        }
        scKickTxt.textContent = "提示词";
        const deck = findDeckNode(node);
        const defSec = Number(deck?.widgets?.find(w => w.name === "default_sec")?.value ?? 5.0);
        const sum = parseScriptSummary(scriptW?.value || "", defSec);
        scHud.textContent = sum.count + " 段 · " + sum.seconds.toFixed(1) + "s";
    }

    let lastBoundSegKey = "";
    function syncAll() {
        syncRefs();
        const ctx = getPackCtx();
        const targetVal = ctx ? String(ctx.seg.prompt ?? "") : String(scriptW?.value ?? "");
        const segKey = ctx ? `PACK:${ctx.idx}` : "MANUAL";
        if (segKey !== lastBoundSegKey) {
            lastBoundSegKey = segKey;
            scriptArea.value = targetVal;
            checkInlineSplitHint(targetVal);
        } else if (document.activeElement !== scriptArea && scriptArea.value !== targetVal) {
            scriptArea.value = targetVal;
            checkInlineSplitHint(targetVal);
        }
        syncScriptHud();
    }

    node.bcSyncUI = syncAll;
    for (const evt of ["pointerdown", "mousedown", "wheel"]) wrap.addEventListener(evt, e => e.stopPropagation());
    const {ensureWide} = mountStudioDOM(node, "script_studio", "BC_SCRIPT_STUDIO", wrap, 1320, 780, 680);

    const timer = setInterval(syncAll, 500);
    syncAll();
    const oldConf = node.onConfigure;
    node.onConfigure = function(...a) { const r = oldConf?.apply(this, a); setTimeout(() => { lastRefSig = ""; ensureWide(); syncAll(); }, 60); return r; };
    const oldRem = node.onRemoved;
    node.onRemoved = function(...a) { clearInterval(timer); clearTimeout(refHintTimer); return oldRem?.apply(this, a); };
    node.setSize([1320, 880]);
}

// ============================================================================
// 2. BOTTOM-LEFT: BunnyCombatDeck (54-58px Giant Controls, Zero Clutter Inputs)
// ============================================================================
const EXPORT_QUALITIES = [
    ["高质量 High", "高质量", "MP4 · CRF 4，减少压缩色块，文件较大"],
    ["无损 Lossless", "无损", "高质量 MP4 + 无损 MKV 母版，磁盘占用最大"],
    ["兼容 Standard", "兼容", "MP4 · CRF 12，文件较小，暗部可能出现色块"],
];

// Only the actual pack feeding this deck may receive seed updates.
function deckPackNode(deck) {
    const script = getRefSourceNode(deck, "script_in") || getRefSourceNode(deck, "script");
    const source = script?.type === "BunnyCombatScript" ? getRefSourceNode(script, "pack_in") : script;
    return source?.type === "BunnyCombatPack" ? source : null;
}

const pendingSeedLocks = new WeakMap();

function isLastRunSeedLocked(deck, pack) {
    const run = deck?.bcLastRun;
    const field = name => deck?.widgets?.find(w => w.name === name)?.value;
    if (!run || run.packNode !== deckPackNode(deck) || (run.packNode && packEdits.get(run.packNode) !== run.packEpoch) ||
        field("seed_mode") !== SEED_FIXED ||
        Number(field("seed")) !== deck.bcLastSeed || String(field("shot_range") || "").trim()) return false;
    if (!pack) return !Object.keys(run.ids).length;
    const entries = Object.entries(run.seeds);
    return entries.length > 0 && (run.rangeOnly || entries.length === pack.segments.length) && entries.every(([shot, seed]) => {
        const seg = pack.segments[Number(shot) - 1];
        return seg?.seed === seed && String(seg?.id) === run.ids[shot];
    });
}

function lockLastRunSeed(deck) {
    const packNode = deckPackNode(deck);
    const pack = readPackFromNode(packNode);
    const field = k => deck?.widgets?.find(w => w.name === k);
    const notify = (message, error = false) => {
        deck?.bcSeedNotice?.(message, error);
        packNode?.bcSeedNotice?.(message, error);
        return !error;
    };
    const run = deck?.bcLastRun;
    const valid = seed => Number.isSafeInteger(seed) && seed >= 0 && seed <= 2 ** 48;
    if (!run || !valid(deck.bcLastSeed) || !field("seed") || !field("seed_mode") || !field("shot_range")) {
        return notify("缺少上次运行的实际种子，请先完成一次渲染。", true);
    }
    const entries = Object.entries(run.seeds);
    const mismatch = "上次运行的分段与当前场记不一致，未修改种子。";
    if (run.packNode && packEdits.get(run.packNode) !== run.packEpoch) return notify(mismatch, true);
    if (pack) {
        // Validate every ID before changing any widget, including retained shots.
        if (!entries.length || run.packNode !== packNode || (!run.rangeOnly && entries.length !== pack.segments.length)) {
            return notify(mismatch, true);
        }
        for (const [shot, seed] of entries) {
            const segment = pack.segments[Number(shot) - 1];
            if (!/^[1-9]\d*$/.test(shot) || !valid(seed) || !segment?.id || String(segment.id) !== run.ids[shot]) {
                return notify(mismatch, true);
            }
        }
        const replacing = entries.some(([shot, seed]) => {
            const old = pack.segments[Number(shot) - 1].seed;
            return old != null && old !== seed;
        });
        if (replacing) {
            const key = JSON.stringify(pack.segments.map(s => [s.id, s.seed]));
            const pending = pendingSeedLocks.get(deck);
            if (pending?.run !== run || pending.key !== key || Date.now() >= pending.until) {
                pendingSeedLocks.set(deck, {run, key, until: Date.now() + 5000});
                return notify("将覆盖已有段种子，5 秒内再次点击锁定以确认。", true);
            }
        }
        pendingSeedLocks.delete(deck);
        for (const [shot, seed] of entries) pack.segments[Number(shot) - 1].seed = seed;
        writePackToNode(packNode, pack);
    } else if (Object.keys(run.ids).length || run.packNode !== packNode) {
        return notify(mismatch, true);
    }
    setWidgetValue(deck, field("seed"), deck.bcLastSeed);
    setWidgetValue(deck, field("seed_mode"), SEED_FIXED);
    setWidgetValue(deck, field("shot_range"), "");
    deck.bcSyncUI?.();
    packNode?.bcSyncUI?.();
    return notify(pack
        ? `已锁定 ${entries.length} 段的实际种子，已清空重抽范围。`
        : "已锁定实际基准种子并清空重抽范围。纯文本无法逐段锁定历史保留片段。");
}

const SOL_FALLBACK_LABELS = {
    existing_attention_patch: "SOL 已回退：保留现有注意力补丁",
    legacy_kj_wrapper: "SOL 已回退：旧 KJ 与原生 SOL 不兼容，保留低显存路径",
    native_interface: "SOL 已回退：原生节点接口不匹配",
    native_unavailable: "SOL 已回退：当前环境没有可用的原生 SOL 内核",
};
function solFallbackText(engine) {
    return engine?.requested && !engine.active && engine.fallback_reason
        ? (SOL_FALLBACK_LABELS[engine.fallback_reason] || "SOL 已回退：保留原有注意力路径") : "";
}

function setupDeck(node) {
    const field = k => node.widgets?.find(w => w.name === k);

    for (const k of ["script", "mp", "aspect", "seed", "recipe", "seed_mode", "low_vram", "sol", "context_frames", "default_sec", "shot_range", "export_quality", "sampling_profile"]) {
        hideWidget(field(k), false);
    }

    const wrap = el("div", null, "ap-shell");
    wrap.style.gap = "10px";
    addBlockBanner(wrap, "02", "画面规格");

    // Minimal Single-Line Status Strip
    const pfBar = el("div", wrap, "ap-preflight ap-num");
    const pfDot = el("span", pfBar, "ap-pf-dot");
    el("i", pfDot);
    const pfTitleTxt = el("span", pfDot, "", "就绪");
    const pfLine = el("span", pfBar, "ap-pf-line ap-grow", "—");
    const rangeBadgeBtn = btn(pfBar, "", () => {
        setWidgetValue(node, field("shot_range"), "");
        syncUI();
        findPackNode(findScriptNode(node) || node)?.bcSyncUI?.();
    }, "ap-pill blue ap-num");
    rangeBadgeBtn.style.cssText = "height:28px !important;padding:0 11px !important;cursor:pointer;font-size:12.5px !important;font-weight:750 !important;";
    rangeBadgeBtn.title = "当前仅渲染指定分段范围 · 点击恢复渲染全片";
    rangeBadgeBtn.hidden = true;

    // Aspect Ratio Card: 3 Core Giant Buttons (16:9 / 9:16 / 21:9) + "更多 ▾"
    const CORE_ASPECTS = ["16:9", "9:16", "21:9"];
    const EXTRA_ASPECTS = ["1:1", "4:3", "3:4", "2:1"];
    let moreAspectOpen = false;

    const aspCard = el("div", wrap, "ap-card");
    const aspHead = el("div", aspCard, "ap-card-head");
    const aspKick = el("div", aspHead, "ap-kicker");
    icon(aspKick, "film", 17);
    el("span", aspKick, "", "画面比例");
    const aspValBadge = el("span", aspHead, "ap-pill blue ap-num", "16:9");

    const aspMainGrid = el("div", aspCard);
    aspMainGrid.style.cssText = "display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;";
    const aspExtraGrid = el("div", aspCard);
    aspExtraGrid.style.cssText = "display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;";
    aspExtraGrid.hidden = true;

    const aspBtns = {};
    for (const ratio of CORE_ASPECTS) {
        const b = btn(aspMainGrid, ratio, () => { setWidgetValue(node, field("aspect"), ratio); syncUI(); }, "ap-big-btn ap-num");
        b.style.height = "58px";
        aspBtns[ratio] = b;
    }
    const moreAspBtn = btn(aspMainGrid, "更多 ▾", () => {
        moreAspectOpen = !moreAspectOpen;
        aspExtraGrid.hidden = !moreAspectOpen;
        syncUI();
    }, "ap-big-btn ap-num");
    moreAspBtn.style.height = "58px";

    for (const ratio of EXTRA_ASPECTS) {
        const b = btn(aspExtraGrid, ratio, () => { setWidgetValue(node, field("aspect"), ratio); syncUI(); }, "ap-big-btn ap-num");
        b.style.height = "50px";
        aspBtns[ratio] = b;
    }

    // Side-by-Side Giant Readout Cards: Resolution & Duration
    const resTimeGrid = el("div", wrap);
    resTimeGrid.style.cssText = "display:grid;grid-template-columns:1.12fr 0.88fr;gap:14px;";

    // Resolution Card (Click Giant Number to enter custom MP)
    const resCard = el("div", resTimeGrid, "ap-card");
    const resHead = el("div", resCard, "ap-card-head");
    const resKick = el("div", resHead, "ap-kicker");
    icon(resKick, "spark", 17);
    el("span", resKick, "", "分辨率");
    const mpReadoutBtn = btn(resHead, "1.5 MP", () => promptCustomMp(), "ap-ghost ap-num");
    mpReadoutBtn.style.cssText = "height:30px;padding:0 9px;font-family:var(--ap-mono);font-size:13px;";
    mpReadoutBtn.title = "点击手输自定义百万像素 MP";

    const resHero = el("div", resCard, "ap-hero-val ap-num", "832 × 480");
    resHero.style.cursor = "pointer";
    resHero.title = "点击手输自定义百万像素 MP (0.1 – 3.0)";
    resHero.onclick = promptCustomMp;

    function promptCustomMp() {
        const cur = Number(field("mp")?.value ?? 1.5);
        const nv = localizedPrompt("输入自定义百万像素 MP（0.1 – 3.0）：", String(cur));
        if (nv != null && !Number.isNaN(parseFloat(nv))) {
            const v = Math.max(0.1, Math.min(3.0, Number(parseFloat(nv).toFixed(2))));
            setWidgetValue(node, field("mp"), v);
            syncUI();
        }
    }

    const mpGrid = el("div", resCard);
    mpGrid.style.cssText = "display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px;";
    const mpPresetBtns = [];
    const shortMpLabel = {"480p": "480p", "720p": "720p", "1.1 MP": "1.1M", "1.5 MP": "1.5M", "1080p": "1080p"};
    for (const p of MP_PRESETS) {
        const b = btn(mpGrid, shortMpLabel[p.label] || p.label, () => { setWidgetValue(node, field("mp"), p.mp); syncUI(); }, "ap-big-btn ap-num");
        b.style.cssText = "height:48px !important;padding:0 4px !important;font-size:13.5px !important;";
        b.title = p.desc;
        mpPresetBtns.push({btn: b, mp: p.mp});
    }

    // Duration Card (Click Giant Number to enter custom seconds)
    const timeCard = el("div", resTimeGrid, "ap-card");
    const timeHead = el("div", timeCard, "ap-card-head");
    const timeKick = el("div", timeHead, "ap-kicker");
    icon(timeKick, "clock", 17);
    el("span", timeKick, "", "时长");
    const segCountPill = el("span", timeHead, "ap-pill ap-num", "1 段");

    const timeHero = el("div", timeCard, "ap-hero-val ap-num");
    timeHero.style.cursor = "pointer";
    timeHero.title = "点击手输默认单段时长（1.0 – 15 秒）";
    const totalSecText = el("span", timeHero, "", "5.0s");
    const defSecSub = el("span", timeHero, "ap-hero-sub", "5s/段");
    timeHero.onclick = () => {
        const cur = Number(field("default_sec")?.value ?? 5.0);
        const nv = localizedPrompt("输入单段默认秒数（1.0 – 15.0 秒）：", String(cur));
        if (nv != null && !Number.isNaN(parseFloat(nv))) {
            const v = Math.max(1.0, Math.min(15.0, Number(parseFloat(nv).toFixed(1))));
            setWidgetValue(node, field("default_sec"), v);
            syncUI();
        }
    };

    const secGrid = el("div", timeCard);
    secGrid.style.cssText = "display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;";
    const secPresetBtns = [];
    for (const s of SEC_PRESETS) {
        const b = btn(secGrid, s + "s", () => { setWidgetValue(node, field("default_sec"), s); syncUI(); }, "ap-big-btn ap-num");
        b.style.cssText = "height:48px !important;padding:0 6px !important;font-size:14.5px !important;";
        secPresetBtns.push({btn: b, sec: s});
    }

    // Seed Card: Minimal 3-Piece 54px Giant Controls
    const seedCard = el("div", wrap, "ap-card");
    const seedRow = el("div", seedCard, "ap-row ap-nowrap");
    const seedModeBtn = btn(seedRow, "🎲 随机", () => {
        const curRandom = field("seed_mode")?.value === SEED_RANDOM;
        setWidgetValue(node, field("seed_mode"), curRandom ? SEED_FIXED : SEED_RANDOM);
        syncUI();
        findPackNode(findScriptNode(node) || node)?.bcSyncUI?.();
        if (curRandom) seedInput.focus();
    }, "ap-big-btn");
    seedModeBtn.style.minWidth = "132px";

    const seedWrap = el("div", seedRow, "ap-seed-input-wrap");
    const seedInput = el("input", seedWrap, "ap-num");
    seedInput.type = "number"; seedInput.min = "0"; seedInput.max = String(2 ** 48); seedInput.step = "1";
    seedInput.style.height = "54px";
    el("span", seedWrap, "ap-seed-badge", "随机");

    seedInput.addEventListener("input", () => {
        if (field("seed_mode")?.value === SEED_RANDOM) {
            setWidgetValue(node, field("seed_mode"), SEED_FIXED);
            syncUI();
            findPackNode(findScriptNode(node) || node)?.bcSyncUI?.();
        }
    });
    seedInput.addEventListener("change", () => {
        const raw = seedInput.value.trim();
        if (raw === "") return;
        const parsed = Math.max(0, Math.min(2 ** 48, Math.floor(Number(raw) || 0)));
        if (field("seed_mode")?.value !== SEED_FIXED) setWidgetValue(node, field("seed_mode"), SEED_FIXED);
        setWidgetValue(node, field("seed"), parsed);
        syncUI();
        findPackNode(findScriptNode(node) || node)?.bcSyncUI?.();
    });

    const rollBtn = action(seedRow, "dice", "换一个", () => {
        setWidgetValue(node, field("seed"), randomSeed48());
        setWidgetValue(node, field("seed_mode"), SEED_FIXED);
        syncUI();
        findPackNode(findScriptNode(node) || node)?.bcSyncUI?.();
    }, "ap-big-btn", "摇出新种子并自动固定");

    let clearSeedDraft = null, clearSeedUntil = 0, noticeTimer;
    const releaseBtn = btn(seedRow, "清除段种子", () => {
        const packNode = deckPackNode(node);
        const pack = readPackFromNode(packNode);
        if (!pack?.segments.some(s => s.seed != null)) return;
        const key = JSON.stringify(pack.segments.map(s => [s.id, s.seed]));
        if (key !== clearSeedDraft || Date.now() >= clearSeedUntil) {
            clearSeedDraft = key;
            clearSeedUntil = Date.now() + 5000;
            syncUI();
            return;
        }
        clearSeedDraft = null;
        for (const seg of pack.segments) delete seg.seed;
        writePackToNode(packNode, pack);
        node.bcSeedNotice("已清除全部段种子，各段将跟随基准种子。");
        syncUI();
    }, "ap-big-btn");
    releaseBtn.title = "段种子优先于基准种子。连点两次清除全部段种子，包括导入的种子。";
    const notice = el("span", seedCard, "ap-note");
    notice.hidden = true;
    node.bcSeedNotice = (message, isError = false) => {
        clearTimeout(noticeTimer);
        notice.textContent = message;
        notice.style.color = isError ? "var(--ap-red-text)" : "";
        notice.hidden = false;
        noticeTimer = setTimeout(() => { notice.hidden = true; }, 7000);
    };

    // Compact sibling row keeps the existing seed and export controls unchanged.
    const profileGroup = el("div", wrap, "ap-row");
    profileGroup.hidden = !field("sampling_profile");
    el("span", profileGroup, "ap-kicker", "采样档位");
    const profileSeg = el("div", profileGroup, "ap-mini-seg ap-num");
    const profileBtns = {};
    for (const [key, label, tip] of [
        ["basic", "基础 7+4", "原版 Sigma：一采 7 步 + 二采 4 步（11 步）"],
        ["advanced", "进阶 12+3", "进阶 Sigma：一采 12 步 + 二采 3 步（15 步）"],
    ]) {
        const b = btn(profileSeg, label, () => {
            setWidgetValue(node, field("sampling_profile"), key);
            syncUI();
        });
        b.title = tip;
        profileBtns[key] = b;
    }

    const qualityRow = el("div", wrap, "ap-row");
    qualityRow.hidden = !field("export_quality");
    el("span", qualityRow, "ap-kicker", "导出画质");
    const qualitySeg = el("div", qualityRow, "ap-seg");
    const qualityBtns = EXPORT_QUALITIES.map(([value, label, hint]) => {
        const button = btn(qualitySeg, label, () => {
            setWidgetValue(node, field("export_quality"), value);
            syncUI();
        });
        button.title = hint;
        return button;
    });
    const qualityNote = el("span", qualityRow, "ap-note ap-grow");
    // Collapsible Advanced Engine & Instant VRAM/RAM Purge Bar
    const footBar = el("div", wrap, "ap-foot-bar");
    icon(footBar, "tune", 16);
    const footSummary = el("span", footBar, "ap-note ap-grow ap-num", "续接 5帧 · SOL · 每步自动清显存");
    const quickPurgeBtn = btn(footBar, "🧹 清显存", async e => {
        e.stopPropagation();
        quickPurgeBtn.disabled = true;
        const oldTxt = quickPurgeBtn.textContent;
        quickPurgeBtn.textContent = "清理中…";
        try {
            const res = await endpoint("purge", {});
            const freeGb = res?.report?.vram_free_gb;
            quickPurgeBtn.textContent = freeGb != null ? `✓ 空闲 ${freeGb}G` : "✓ 已清理";
        } catch (err) {
            quickPurgeBtn.textContent = "⚠ " + (err.message || "忙碌").slice(0, 10);
        } finally {
            setTimeout(() => { quickPurgeBtn.disabled = false; quickPurgeBtn.textContent = oldTxt; }, 2600);
        }
    });
    quickPurgeBtn.style.cssText = "height:32px !important;padding:0 12px !important;border-radius:999px !important;font-size:12.5px !important;font-weight:750 !important;";
    quickPurgeBtn.title = "立即卸载驻留模型并清理显存与系统内存（运行中每步也会自动清理）";
    const footChevron = el("span", footBar, "ap-kicker", "高级");
    const footArrow = icon(footChevron, "down", 15);
    footArrow.style.transition = "transform .18s ease";

    const drawer = el("div", wrap, "ap-drawer");
    drawer.hidden = true;
    footBar.onclick = () => {
        drawer.hidden = !drawer.hidden;
        footArrow.style.transform = drawer.hidden ? "" : "rotate(180deg)";
    };

    const dr1 = el("div", drawer, "ap-row");
    el("span", dr1, "ap-kicker", "续接帧");
    const ctxSeg = el("div", dr1, "ap-seg");
    const ctxBtns = {};
    for (const c of CONTEXT_OPTIONS) {
        ctxBtns[c] = btn(ctxSeg, c === "5" ? "5 帧" : c + " 帧", () => { setWidgetValue(node, field("context_frames"), c); syncUI(); });
    }
    el("span", dr1, "ap-grow");
    el("span", dr1, "ap-kicker", "分段范围");
    const rangeInput = el("input", dr1);
    rangeInput.type = "text"; rangeInput.placeholder = "全部 / 2 或 2-4";
    rangeInput.style.width = "136px";
    const commitRangeInput = () => { setWidgetValue(node, field("shot_range"), rangeInput.value.trim()); syncUI(); };
    rangeInput.oninput = commitRangeInput;
    rangeInput.onchange = commitRangeInput;

    const dr2 = el("div", drawer, "ap-row");
    const lowToggle = el("div", dr2, "ap-switch");
    el("span", lowToggle, "knob");
    el("span", lowToggle, "", "低显存防爆");
    lowToggle.onclick = () => { setWidgetValue(node, field("low_vram"), !field("low_vram")?.value); syncUI(); };

    const solToggle = el("div", dr2, "ap-switch");
    el("span", solToggle, "knob");
    const solLabel = el("span", solToggle, "", "SOL");
    solToggle.onclick = () => { setWidgetValue(node, field("sol"), !field("sol")?.value); syncUI(); };

    const lockLastBtn = action(dr2, "lock", "", () => {
        lockLastRunSeed(node);
    }, "", "锁定上次运行种子");
    lockLastBtn.style.height = "38px";
    const lockLastText = el("span", lockLastBtn, "", "锁上次种子");
    lockLastBtn.disabled = true;

    el("span", dr2, "ap-grow");
    const engineBadge = el("span", dr2, "ap-note ap-num", "");
    const shareBtn = action(dr2, "copy", "导出包", async () => {
        shareBtn.disabled = true;
        try {
            await exportWorkflowShareArchive(node);
            engineBadge.textContent = "已导出（不含素材，请见包内清单）";
        } catch (e) {
            engineBadge.textContent = "导出失败: " + e.message;
        } finally {
            shareBtn.disabled = false;
        }
    });
    shareBtn.style.height = "38px";

    let caps = null;
    fetchSharedEngineCaps().then(d => { caps = d; syncUI(); }).catch(() => {});

    function getActiveScriptText() {
        const linked = getRefSourceNode(node, "script_in") || getRefSourceNode(node, "script");
        const scNode = linked?.type === "BunnyCombatScript" ? linked : null;
        const pNode = deckPackNode(node);
        const pVal = pNode?.widgets?.find(w => w.name === "pack_data")?.value;
        if (parsePackObject(pVal, true)) return pVal;
        if (scNode) {
            const w = scNode.widgets?.find(x => x.name === "script" || x.name === "text" || x.type === "customtext");
            if (w && typeof w.value === "string") return w.value;
        }
        return String(field("script")?.value || "");
    }

    function syncUI() {
        const aspectVal = field("aspect")?.value || "16:9";
        aspValBadge.textContent = aspectVal;
        for (const [k, b] of Object.entries(aspBtns)) b.classList.toggle("active", k === aspectVal);
        const inExtra = EXTRA_ASPECTS.includes(aspectVal);
        moreAspBtn.textContent = inExtra ? `${aspectVal} ▾` : "更多 ▾";
        moreAspBtn.classList.toggle("active", inExtra);
        moreAspBtn.classList.toggle("soft-active", !inExtra && moreAspectOpen);

        const mpVal = Number(field("mp")?.value ?? 0.4);
        mpReadoutBtn.textContent = mpVal + " MP";
        const [wPx, hPx] = computeResolution(aspectVal, mpVal);
        resHero.textContent = wPx + " × " + hPx;
        for (const p of mpPresetBtns) p.btn.classList.toggle("active", Math.abs(mpVal - p.mp) < 0.03);

        const secVal = Number(field("default_sec")?.value ?? 5.0);
        for (const p of secPresetBtns) p.btn.classList.toggle("active", Math.abs(secVal - p.sec) < 0.01);
        const activeText = getActiveScriptText();
        const sum = parseScriptSummary(activeText, secVal);
        const pack = parsePackObject(activeText, true);
        const seeded = pack?.segments.filter(s => s.seed != null).length || 0;
        releaseBtn.hidden = !seeded || !deckPackNode(node);
        if (seeded) {
            const armed = Date.now() < clearSeedUntil && clearSeedDraft === JSON.stringify(pack.segments.map(s => [s.id, s.seed]));
            releaseBtn.textContent = armed ? "确认清除全部段种子" : `清除段种子（${seeded}）`;
            releaseBtn.classList.toggle("warn", armed);
        }
        const profile = field("sampling_profile")?.value === "advanced" ? "advanced" : "basic";
        for (const [key, b] of Object.entries(profileBtns)) {
            b.disabled = !field("sampling_profile");
            b.classList.toggle("active", profile === key);
        }
        const quality = EXPORT_QUALITIES.find(q => q[0] === field("export_quality")?.value) || EXPORT_QUALITIES[0];
        qualityBtns.forEach((button, i) => {
            const active = quality === EXPORT_QUALITIES[i];
            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });
        qualityNote.textContent = quality[2];
        segCountPill.textContent = sum.count + " 段";
        totalSecText.textContent = sum.seconds.toFixed(1) + "s";
        defSecSub.textContent = sum.isPack ? `${sum.count}段合计` : `${secVal}s/段`;

        const isRandom = field("seed_mode")?.value === SEED_RANDOM;
        seedModeBtn.textContent = isRandom ? "🎲 随机" : "🔒 固定";
        seedModeBtn.classList.toggle("soft-active", isRandom);
        seedModeBtn.classList.toggle("active", !isRandom);
        seedWrap.classList.toggle("is-random", isRandom);
        const seedVal = field("seed")?.value ?? 11011;
        if (document.activeElement !== seedInput) seedInput.value = String(seedVal);

        if (node.bcLastSeed != null) {
            lockLastBtn.disabled = false;
            lockLastText.textContent = (isLastRunSeedLocked(node, pack) ? "已锁 " : "锁上次 ") + String(node.bcLastSeed).slice(-6);
        } else {
            lockLastBtn.disabled = true;
            lockLastText.textContent = "锁上次种子";
        }

        const ctxVal = String(field("context_frames")?.value || "5");
        for (const [k, b] of Object.entries(ctxBtns)) {
            b.classList.toggle("active", k === ctxVal);
            b.classList.toggle("blue", k === ctxVal);
        }
        const rangeVal = String(field("shot_range")?.value ?? "").trim();
        if (document.activeElement !== rangeInput) rangeInput.value = rangeVal;
        rangeBadgeBtn.hidden = !rangeVal;
        let actualLabel = rangeVal;
        if (rangeVal) {
            const request = parseShotRangePreview(rangeVal, sum.count);
            const source = pack || parseFullScriptToPack(activeText, secVal, [], "", true);
            const end = request.valid ? extendContinuousRangePreview(source, request.end) : request.end;
            if (request.valid) actualLabel = request.start === end ? String(end) : `${request.start}–${end}`;
            rangeBadgeBtn.textContent = request.valid ? `🎯 仅跑段 ${actualLabel} ✕` : "⚠ 范围无效 ✕";
            rangeBadgeBtn.title = !request.valid ? "请填写有效重抽范围，例如 2-4"
                : end > request.end ? `申请 ${rangeVal} 段，实际重抽 ${actualLabel} 段（包含后续续接，直至独立切镜）。点击恢复全片`
                : "当前仅渲染指定分段范围 · 点击恢复渲染全片";
        }

        const lowOn = !!field("low_vram")?.value;
        const solOn = !!field("sol")?.value;
        const lastSolFallback = solOn ? solFallbackText(node.bcRuntimeEngine) : "";
        lowToggle.classList.toggle("on", lowOn);
        solToggle.classList.toggle("on", solOn && !lastSolFallback && (!caps || caps.sol));
        solToggle.classList.toggle("warn", solOn && (!!lastSolFallback || (!!caps && !caps.sol)));
        solLabel.textContent = lastSolFallback ? "SOL 已回退" : !caps ? "SOL" : caps.sol ? "SOL 就绪" : "SOL 未装";
        solToggle.title = lastSolFallback || "SOL 稀疏注意力硬件加速开关";
        if (caps) engineBadge.textContent = "kitchen " + caps.kitchen + (caps.cuda ? " · CUDA" : "");

        const solShort = !solOn ? "SOL 关" : lastSolFallback ? "SOL 已回退" : !caps ? "SOL" : caps.sol ? "SOL 开" : "SOL 无";
        footSummary.textContent = "续接 " + ctxVal + "帧 · " + (rangeVal ? "段 " + actualLabel + " · " : "") + solShort + " · 每步自动清显存";
        const hasPackPanel = !!deckPackNode(node);
        footBar.hidden = hasPackPanel;
        if (hasPackPanel) drawer.hidden = true;

        const mon = findMonitorNode(node);
        let activeRefCnt = 0;
        if (sum.isPack) {
            activeRefCnt = sum.pics || 0;
        } else if (mon) {
            for (let i = 1; i <= 9; i++) {
                const s = getRefSourceNode(mon, "picture_" + i);
                if (s && s.mode === 0 && s.widgets?.find(w => w.name === "image")?.value) activeRefCnt++;
            }
        }
        const linkedLora2 = getRefSourceNode(node, "recipe_in") || getRefSourceNode(node, "recipe");
        const loraNode = linkedLora2?.type === "BunnyCombatLoRA" ? linkedLora2 : null;
        const lStat = loraNode?.bcHealth;
        const customLoraSuffix = sum.isPack && sum.customLoras > 0 ? `(${sum.customLoras}段独立)` : "";
        const loraShort = lStat
            ? (lStat.missing > 0 ? "LoRA " + lStat.missing + "异常" : "LoRA " + lStat.active + "/" + lStat.total + customLoraSuffix)
            : ("LoRA …" + customLoraSuffix);
        const warns = [];
        if (sum.count === 0 || sum.empty > 0) warns.push(sum.isPack && sum.empty > 0 ? `${sum.empty}段缺词` : "缺提示词");
        if (lStat && lStat.missing > 0) warns.push("LoRA异常");
        pfBar.classList.toggle("has-warn", warns.length > 0);
        pfTitleTxt.textContent = warns.length ? warns.join(" · ") : (sum.isPack ? "多段就绪" : "就绪");
        const refTag = sum.isPack ? `${sum.count}段/${activeRefCnt}图` : `${activeRefCnt} 图`;
        pfLine.textContent = `${refTag} · ${aspectVal} · ${wPx}×${hPx} · ${sum.seconds.toFixed(1)}s · ${isRandom ? "随机" : seedVal} · ${loraShort}`;
    }

    node.bcSyncUI = syncUI;
    for (const evt of ["pointerdown", "mousedown", "wheel"]) wrap.addEventListener(evt, e => e.stopPropagation());
    const {ensureWide} = mountStudioDOM(node, "studio_deck", "BC_STUDIO_DECK", wrap, 1320, 665, 560);

    const timer = setInterval(syncUI, 500);
    syncUI();
    const oldConf = node.onConfigure;
    node.onConfigure = function(...a) { const r = oldConf?.apply(this, a); setTimeout(() => { ensureWide(); syncUI(); }, 60); return r; };
    const oldRem = node.onRemoved;
    node.onRemoved = function(...a) { clearInterval(timer); clearTimeout(noticeTimer); return oldRem?.apply(this, a); };
    node.setSize([1320, 760]);
}

// ============================================================================
// 3. BOTTOM-CENTER: BunnyCombatLoRA (03 · LORA配方台 · 46px iPad Pill Faders)
// ============================================================================
function setupLoraDeck(node) {
    const rw = node.widgets?.find(w => w.name === "recipe");
    hideWidget(rw);

    node.properties = node.properties || {};
    node.properties.bcMuted = node.properties.bcMuted || {};

    const wrap = el("div", null, "ap-shell");
    const banner = addBlockBanner(wrap, "03", "LORA配方台");

    const healthPill = el("span", null, "ap-pill ap-num");
    el("span", healthPill, "dot");
    const healthTxt = el("span", healthPill, "", "…");
    banner.insertBefore(healthPill, banner.querySelector(".ap-grow"));

    let showDeleteBtns = false;
    const moreLora = makeMoreMenu(null, (pop, close) => {
        btn(pop, "＋ 添加 LoRA 模型", () => { close(); handlePickRow(-1); });
        btn(pop, dirty ? "💾 保存更改到书架 ●" : "💾 保存到配方书架", () => { close(); saveToShelf(); });
        btn(pop, "📥 导入 .bunnylora 配方", () => { close(); importTarget = captureTarget(); uploadIn.click(); });
        btn(pop, "📤 导出分享 .bunnylora", () => {
            close();
            try {
                const recipe = cleanRecipe(readRecipe());
                if (!recipe.rows.length) throw Error("至少保留一行 LoRA，如需停用请关闭开关。");
                exportOne(recipe);
                setStatus("已导出 .bunnylora");
            }
            catch (e) { setStatus(e.message, true); }
        });
        btn(pop, showDeleteBtns ? "✓ 完成移除编辑" : "🗑 移除某个 LoRA…", () => {
            close();
            showDeleteBtns = !showDeleteBtns;
            try { renderMixer(readRecipe()); } catch {}
        }, showDeleteBtns ? "" : "danger");
    });
    banner.append(moreLora.wrap);

    // GPU Hardware-Accelerated Stage Wrapper for 00 <-> 03 Segment Sync
    const stageBody = el("div", wrap, "ap-stage-body");
    stageBody.addEventListener("animationend", () => {
        stageBody.classList.remove("ap-slide-next", "ap-slide-prev");
    });
    node.bcTriggerSlide = dir => {
        stageBody.classList.remove("ap-slide-next", "ap-slide-prev");
        void stageBody.offsetWidth;
        stageBody.classList.add(dir >= 0 ? "ap-slide-next" : "ap-slide-prev");
    };

    // Clean Spacious Card
    const topCard = el("div", stageBody, "ap-card ap-fill");

    // Multi-Segment Scope Switcher Capsule Bar (hidden in single-shot mode)
    const segScopeBar = el("div", topCard, "ap-lora-scope");
    segScopeBar.hidden = true;
    const scopeNav = el("div", segScopeBar, "ap-pack-nav");
    const scopePrevBtn = btn(scopeNav, "◀", () => stepSegment(-1));
    scopePrevBtn.title = "切到上一段";
    const scopeCurLbl = el("span", scopeNav, "ap-pack-cur ap-num", "段 01");
    const scopeNextBtn = btn(scopeNav, "▶", () => stepSegment(1));
    scopeNextBtn.title = "切到下一段";

    const scopeHint = el("span", segScopeBar, "ap-note ap-grow", "");
    scopeHint.style.cssText = "margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";

    const scopeToggleBtn = btn(segScopeBar, "跟随全局 · 点此独立", () => toggleSegmentCustomLora(), "ap-scope-pill");
    const scopeResetBtn = btn(segScopeBar, "✕ 恢复全局", () => resetSegmentToGlobal(), "ap-scope-reset");
    scopeResetBtn.hidden = true;

    const headRow = el("div", topCard, "ap-row ap-nowrap");
    const recTitle = el("span", headRow, "ap-lora-title", "加载中…");
    recTitle.style.cursor = "pointer";
    recTitle.title = "点击修改当前配方名称";
    recTitle.onclick = () => {
        try {
            const rec = readRecipe();
            const nv = localizedPrompt("修改当前配方名称（1–80 字）：", rec.name);
            if (nv != null && nv.trim() && nv.trim() !== rec.name) {
                rec.name = nv.trim().slice(0, 80);
                commitLocal(rec, true);
                renderMixer(rec);
                markQuick();
            }
        } catch (e) { setStatus(e.message, true); }
    };
    el("span", headRow, "ap-grow");

    const quick = el("select", headRow);
    quick.style.cssText = "max-width:210px;height:46px;font-weight:700;";
    quick.title = "快速切换已保存配方";

    const libBtn = action(headRow, "tune", "配方库", async () => {
        libBtn.disabled = true;
        try { await openFullLibrary(); } catch (e) { setStatus(e.message, true); } finally { libBtn.disabled = false; }
    }, "ap-primary");
    libBtn.style.cssText = "height:46px;padding:0 18px;border-radius:13px;";

    const uploadIn = el("input", topCard);
    uploadIn.type = "file"; uploadIn.accept = fileAccept; uploadIn.hidden = true;

    // Spacious 46px Pill Fader List (No cluttered table header, no tiny number boxes!)
    const listWrap = el("div", topCard, "ap-mixer-list");
    listWrap.style.gap = "11px";

    const statusTxt = el("div", topCard, "ap-note", "");
    statusTxt.hidden = true;
    let statusTimer = null;

    function setStatus(msg, err = false) {
        clearTimeout(statusTimer);
        if (!msg) { statusTxt.hidden = true; return; }
        statusTxt.textContent = msg;
        statusTxt.classList.toggle("err", err);
        statusTxt.hidden = false;
        if (!err) statusTimer = setTimeout(() => { statusTxt.hidden = true; }, 3400);
    }

    function getLoraPackCtx() {
        const deck = findDeckNode(node);
        if ((getRefSourceNode(deck, "recipe_in") || getRefSourceNode(deck, "recipe")) !== node) return null;
        const pNode = deckPackNode(deck);
        const pack = readPackFromNode(pNode);
        if (!pNode || !pack || !Array.isArray(pack.segments) || !pack.segments.length) return null;
        const idx = Math.max(0, Math.min(pack.segments.length - 1, Number(pack.active_index) || 0));
        const seg = pack.segments[idx];
        let segRec = null;
        if (seg?.recipe && typeof seg.recipe === "object") {
            try { segRec = cleanRecipe(seg.recipe); } catch { segRec = null; }
        }
        return {pNode, pack, idx, seg, isCustom: seg?.recipe != null, segRec};
    }

    const readGlobalRecipe = () => {
        try { return cleanRecipe(JSON.parse(String(rw?.value ?? "").replace(/^\uFEFF/, ""))); }
        catch { throw Error("全局配方为空或格式错误，请从配方库选择或导入 .bunnylora。"); }
    };

    const readRecipe = () => {
        const ctx = getLoraPackCtx();
        if (ctx?.isCustom) {
            if (!ctx.segRec) throw Error("本段配方无效，请切换配方或恢复全局。");
            return structuredClone(ctx.segRec);
        }
        return readGlobalRecipe();
    };

    let currentViewSig = null, library = [], cachedLoras = null, lastIssues = new Map(), dialog = null, dirty = false;
    let activeDragCount = 0, importTarget = null, mixerRecipe = null, shelfRequest = 0;
    const latestByScope = new Map();
    const dirtyScopes = new Set();
    const scopeKey = ctx => ctx?.isCustom ? "seg:" + ctx.seg.id : "global";

    function captureTarget() {
        const ctx = getLoraPackCtx();
        const target = {
            key: scopeKey(ctx),
            packNode: ctx?.isCustom ? ctx.pNode : null,
            packEpoch: ctx?.isCustom ? packEditState(ctx.pNode) : null,
            id: ctx?.isCustom ? ctx.seg.id : null,
            before: ctx?.isCustom ? JSON.stringify(ctx.seg.recipe) : String(rw?.value ?? ""),
        };
        latestByScope.set(target.key, target);
        return target;
    }

    function latestTarget(target) {
        return target && latestByScope.get(target.key) === target;
    }

    function canEditMixer(rec) {
        if (mixerRecipe === rec && currentViewSig === computeViewSig()) return true;
        syncFromWidget();
        return false;
    }

    function markDirtyScope(key, value) {
        if (value) dirtyScopes.add(key);
        else dirtyScopes.delete(key);
    }

    // Responses may arrive after changing, deleting or reordering a segment.
    // Resolve the original scope in the latest pack, never the newly selected one.
    function writeChecked(target, rec, markDirty) {
        if (!latestTarget(target)) return false;
        const ctx = getLoraPackCtx();
        const active = target.key === scopeKey(ctx);
        if (target.packNode) {
            const matches = ctx?.pNode === target.packNode && packEdits.get(target.packNode) === target.packEpoch
                ? ctx.pack.segments.filter(s => s.id === target.id) : [];
            if (!target.id || matches.length !== 1 || JSON.stringify(matches[0].recipe) !== target.before) {
                latestByScope.delete(target.key);
                setStatus("目标段或配方已更改，已忽略过期结果。", true);
                return false;
            }
            if (!active) {
                matches[0].recipe = structuredClone(rec);
                delete matches[0].lora_hint;
                writePackToNode(target.packNode, ctx.pack);
            }
        } else {
            if (String(rw?.value ?? "") !== target.before) {
                latestByScope.delete(target.key);
                setStatus("目标段或配方已更改，已忽略过期结果。", true);
                return false;
            }
            if (!active) {
                setWidgetValue(node, rw, JSON.stringify(rec));
                findDeckNode(node)?.bcSyncUI?.();
            }
        }
        if (active) persistActiveRecipe(rec, markDirty);
        else markDirtyScope(target.key, markDirty);
        target.before = JSON.stringify(rec);
        return active;
    }

    function computeViewSig() {
        const ctx = getLoraPackCtx();
        const gRaw = String(rw?.value ?? "");
        if (!ctx) return "G|" + gRaw;
        const sRaw = ctx.isCustom ? JSON.stringify(ctx.seg.recipe) : "";
        return `P|${ctx.pack.segments.length}|${ctx.idx}|${ctx.seg?.id || ""}|${ctx.seg?.title || ""}|${ctx.isCustom ? 1 : 0}|${ctx.seg?.lora_hint || ""}|${ctx.isCustom ? sRaw : gRaw}`;
    }

    function stepSegment(delta) {
        const ctx = getLoraPackCtx();
        if (!ctx || ctx.pack.segments.length <= 1) return;
        const nextIdx = (ctx.idx + delta + ctx.pack.segments.length) % ctx.pack.segments.length;
        ctx.pack.active_index = nextIdx;
        writePackToNode(ctx.pNode, ctx.pack, delta >= 0 ? 1 : -1);
    }

    function toggleSegmentCustomLora() {
        const ctx = getLoraPackCtx();
        if (!ctx || ctx.isCustom) return;
        let baseRec;
        try { baseRec = readGlobalRecipe(); }
        catch (e) { setStatus(e.message, true); return; }
        latestByScope.delete("seg:" + ctx.seg.id);
        ctx.seg.recipe = structuredClone(baseRec);
        delete ctx.seg.lora_hint;
        currentViewSig = null;
        writePackToNode(ctx.pNode, ctx.pack, 1);
        setStatus(`段 ${String(ctx.idx + 1).padStart(2, "0")} 已设为专属 LoRA，调节推子或切换书架仅对本段生效`);
    }

    function resetSegmentToGlobal() {
        const ctx = getLoraPackCtx();
        if (!ctx) return;
        latestByScope.delete("seg:" + ctx.seg.id);
        dirtyScopes.delete("seg:" + ctx.seg.id);
        delete ctx.seg.recipe;
        delete ctx.seg.lora_hint;
        currentViewSig = null;
        writePackToNode(ctx.pNode, ctx.pack, -1);
        setStatus(`段 ${String(ctx.idx + 1).padStart(2, "0")} 已恢复跟随全局配方`);
    }

    function renderScopeBar() {
        const ctx = getLoraPackCtx();
        if (!ctx) {
            segScopeBar.hidden = true;
            return;
        }
        segScopeBar.hidden = false;
        segScopeBar.classList.toggle("is-custom", ctx.isCustom);
        const noStr = String(ctx.idx + 1).padStart(2, "0");
        const totStr = String(ctx.pack.segments.length).padStart(2, "0");
        scopeCurLbl.textContent = `段 ${noStr}/${totStr}`;
        scopePrevBtn.disabled = ctx.pack.segments.length <= 1;
        scopeNextBtn.disabled = ctx.pack.segments.length <= 1;

        if (ctx.isCustom) {
            scopeHint.textContent = `${ctx.seg?.title || "当前段"} · 仅调节本段`;
            scopeHint.style.color = "var(--ap-amber-text)";
            scopeToggleBtn.textContent = `★ 段 ${noStr} 专属`;
            scopeToggleBtn.classList.add("custom-on");
            scopeToggleBtn.title = "当前正在编辑该段独立 LoRA 配方";
            scopeResetBtn.hidden = false;
        } else {
            if (ctx.seg?.lora_hint) {
                scopeHint.textContent = `⚠ 未找到「${ctx.seg.lora_hint}」· 当前随全局`;
                scopeHint.style.color = "var(--ap-red-text)";
            } else {
                scopeHint.textContent = `${ctx.seg?.title || "当前段"} · 正在调节全局默认`;
                scopeHint.style.color = "";
            }
            scopeToggleBtn.textContent = "跟随全局 · 设为本段专属";
            scopeToggleBtn.classList.remove("custom-on");
            scopeToggleBtn.title = "点击为本段开启独立 LoRA 配方，不影响其他段落";
            scopeResetBtn.hidden = true;
        }
    }

    function rowKey(r) { return r.file + "\n" + r.sha256; }

    function updateDirtyVisual() {
        moreLora.trigger.style.borderColor = dirty ? "var(--ap-amber)" : "";
    }

    function persistActiveRecipe(rec, markDirty = true) {
        const ctx = getLoraPackCtx();
        if (ctx?.isCustom) {
            ctx.seg.recipe = structuredClone(rec);
            delete ctx.seg.lora_hint;
            const packW = ctx.pNode.widgets?.find(x => x.name === "pack_data");
            if (packW) setWidgetValue(ctx.pNode, packW, JSON.stringify({...ctx.pack, format: PACK_FORMAT}));
            currentViewSig = computeViewSig();
            ctx.pNode.bcSyncUI?.();
            findDeckNode(ctx.pNode)?.bcSyncUI?.();
        } else {
            const serialized = JSON.stringify(rec);
            setWidgetValue(node, rw, serialized);
            currentViewSig = computeViewSig();
            findDeckNode(node)?.bcSyncUI?.();
        }
        markDirtyScope(scopeKey(ctx), markDirty);
        dirty = markDirty;
        updateDirtyVisual();
    }

    function commitLocal(rec, markDirty = true) {
        latestByScope.delete(scopeKey(getLoraPackCtx()));
        persistActiveRecipe(rec, markDirty);
        scheduleInspect(rec, currentViewSig);
    }

    async function ensureLoras() {
        if (!cachedLoras) cachedLoras = await endpoint("loras");
        return cachedLoras;
    }

    async function handlePickRow(rowIdx) {
        try {
            const rec = readRecipe();
            const target = captureTarget();
            const opts = await ensureLoras();
            if (!latestTarget(target)) return;
            const prev = rowIdx >= 0 ? rec.rows[rowIdx] : null;
            openLoraPicker(opts, prev?.file || "", async pickedPath => {
                try {
                    if (!latestTarget(target)) return;
                    setStatus("正在校验 LoRA 指纹…");
                    const draft = structuredClone(rec);
                    const newRow = {local: pickedPath, a: prev?.a ?? 0.6, b: prev?.b ?? 0};
                    if (rowIdx < 0) draft.rows.push(newRow);
                    else draft.rows[rowIdx] = newRow;
                    const report = await endpoint("inspect", draft);
                    applyReport(target, report, "已更新：" + shortName(pickedPath), true);
                } catch (e) {
                    if (latestTarget(target)) setStatus("替换失败: " + e.message, true);
                }
            });
        } catch (e) {
            setStatus("读取 LoRA 列表失败: " + e.message, true);
        }
    }

    async function saveToShelf() {
        try {
            const rec = structuredClone(readRecipe());
            const ctx = getLoraPackCtx();
            const askName = localizedPrompt("保存到配方书架的名称（输入新名称即另存，保持原名则更新同名配方）：", rec.name);
            if (askName == null) return;
            const trimmed = askName.trim().slice(0, 80);
            if (!trimmed) { setStatus("配方名称不能为空", true); return; }
            rec.name = trimmed;
            const target = captureTarget();
            setStatus("正在保存…");
            const book = await loadShelf();
            const existing = book.items.find(x => x.recipe.name.toLowerCase() === rec.name.toLowerCase());
            await writeShelf(book, existing?.id || null, rec);
            const active = writeChecked(target, rec, false);
            if (active) {
                renderScopeBar();
                renderMixer(rec);
            }
            await quickSync();
            if (active && latestTarget(target)) setStatus(`已保存「${rec.name}」到配方书架` + (ctx?.isCustom ? `（已绑定段 ${String(ctx.idx + 1).padStart(2, "0")}）` : ""));
        } catch (e) {
            setStatus("保存失败: " + e.message, true);
        }
    }

    function applyReport(target, report, msg, markDirty = false) {
        if (!latestTarget(target)) return;
        const recipe = cleanRecipe(report.recipe);
        if (!writeChecked(target, recipe, markDirty)) return;
        lastIssues.clear();
        recipe.rows.forEach((r, i) => { if (report.issues?.[i]) lastIssues.set(rowKey(r), report.issues[i]); });
        renderScopeBar();
        renderMixer(recipe);
        markQuick();
        if (msg) {
            const ctx = getLoraPackCtx();
            const prefix = ctx?.isCustom ? `[段 ${String(ctx.idx + 1).padStart(2, "0")} 专属] ` : "";
            setStatus(prefix + msg, false);
        }
    }

    function scheduleInspect(rec, snapSig) {
        clearTimeout(node._bunnyInspectTimer);
        node._bunnyInspectTimer = setTimeout(async () => {
            if (activeDragCount > 0) {
                scheduleInspect(rec, snapSig);
                return;
            }
            try {
                const report = await endpoint("inspect", rec);
                if (snapSig !== computeViewSig()) return;
                lastIssues.clear();
                report.recipe.rows.forEach((r, i) => { if (report.issues?.[i]) lastIssues.set(rowKey(r), report.issues[i]); });
                if (activeDragCount === 0) renderMixer(report.recipe);
                else updateHealthPill(report.recipe);
            } catch (e) {
                if (snapSig === computeViewSig()) setStatus(e.message, true);
            }
        }, 320);
    }

    function makePillFader(rec, row, side) {
        const isB = side === "b";
        const fader = el("div", null, "ap-pill-fader" + (isB ? " pass2" : ""));
        const fill = el("div", fader, "pf-fill");
        el("span", fader, "pf-lbl", isB ? "二采" : "一采");
        const valEl = el("span", fader, "pf-val ap-num", "0.00");
        fader.title = "左右滑动调权重 · 双击精确输入数字";

        function maxRangeFor(v) { return Math.max(1.5, Math.ceil(Math.abs(v) * 10) / 10); }

        function paint() {
            const v = Number(row[side]) || 0;
            const span = maxRangeFor(v);
            const pct = Math.max(0, Math.min(100, (Math.max(0, v) / span) * 100));
            fill.style.width = pct + "%";
            valEl.textContent = Number.isInteger(v) ? v.toFixed(2) : v.toFixed(2);
            valEl.style.opacity = v === 0 ? "0.48" : "1";
        }

        function applyWeight(nextVal) {
            if (!canEditMixer(rec)) return;
            row[side] = Number.isFinite(nextVal) ? Number(nextVal.toFixed(3)) : 0;
            paint();
            const isActive = !!(row.a || row.b);
            fader.parentElement?.classList.toggle("muted", !isActive);
            const sw = fader.parentElement?.querySelector(".ap-big-switch");
            if (sw) sw.classList.toggle("on", isActive);
            commitLocal(rec, true);
            updateHealthPill(rec);
        }

        let dragging = false;
        let dragMax = 1.5;
        const moveAt = clientX => {
            const rect = fader.getBoundingClientRect();
            if (!rect.width) return;
            const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            applyWeight(Math.round(ratio * dragMax * 100) / 100);
        };

        fader.addEventListener("pointerdown", e => {
            if (e.button !== 0) return;
            if (!dragging) { dragging = true; activeDragCount++; }
            dragMax = maxRangeFor(Number(row[side]) || 0);
            try { fader.setPointerCapture(e.pointerId); } catch {}
            moveAt(e.clientX);
        });
        fader.addEventListener("pointermove", e => { if (dragging) moveAt(e.clientX); });
        const stopDrag = () => {
            if (dragging) {
                dragging = false;
                activeDragCount = Math.max(0, activeDragCount - 1);
            }
        };
        fader.addEventListener("pointerup", stopDrag);
        fader.addEventListener("pointercancel", stopDrag);
        fader.addEventListener("lostpointercapture", stopDrag);

        fader.addEventListener("dblclick", e => {
            e.stopPropagation();
            stopDrag();
            const nv = localizedPrompt(`输入「${shortName(row.file)}」${isB ? "二采" : "一采"}精确权重（-100 ~ 100）：`, String(row[side] ?? 0));
            if (nv != null && nv.trim() !== "" && !Number.isNaN(Number(nv))) {
                applyWeight(Math.max(-100, Math.min(100, Number(nv))));
            }
        });

        paint();
        return fader;
    }

    function updateHealthPill(rec) {
        let activeCount = 0, activeMissing = 0;
        for (const r of rec.rows) {
            const on = !!(r.a || r.b);
            if (on) {
                activeCount++;
                if (lastIssues.get(rowKey(r))) activeMissing++;
            }
        }
        node.bcHealth = {active: activeCount, total: rec.rows.length, missing: activeMissing};
        if (activeMissing > 0) {
            healthPill.className = "ap-pill red ap-num";
            healthTxt.textContent = activeMissing + " 异常";
            setStatus(activeMissing + " 个启用 LoRA 缺失/异版：点名称替换或关开关", true);
        } else {
            healthPill.className = "ap-pill green ap-num";
            healthTxt.textContent = activeCount + "/" + rec.rows.length;
            if (statusTxt.classList.contains("err")) setStatus("");
        }
    }

    function renderMixer(rec) {
        mixerRecipe = rec;
        recTitle.textContent = rec.name;
        listWrap.replaceChildren();
        if (!rec.rows.length) {
            el("div", listWrap, "ap-note", "配方为空，点右上角 ⋯ 添加 LoRA");
            updateHealthPill(rec);
            return;
        }
        rec.rows.forEach((row, j) => {
            const on = !!(row.a || row.b);
            const issue = lastIssues.get(rowKey(row)) || "";
            const line = el("div", listWrap, "ap-fader-row" + (!on ? " muted" : "") + (issue && on ? " missing" : ""));

            const sw = btn(line, "", () => {
                if (!canEditMixer(rec)) return;
                const scopeCtx = getLoraPackCtx();
                const scopePrefix = scopeCtx?.isCustom ? ("seg:" + (scopeCtx.seg?.id || scopeCtx.idx) + "|") : "global|";
                const k = scopePrefix + rowKey(row);
                if (row.a || row.b) {
                    node.properties.bcMuted[k] = [row.a, row.b];
                    row.a = 0; row.b = 0;
                } else {
                    const saved = node.properties.bcMuted[k] || node.properties.bcMuted[rowKey(row)];
                    row.a = saved ? saved[0] : 0.5;
                    row.b = saved ? saved[1] : 0;
                }
                commitLocal(rec, true);
                renderMixer(rec);
            }, "ap-big-switch" + (on ? " on" : ""));
            sw.title = on ? "关闭此 LoRA（保留原权重）" : "启用此 LoRA";

            const mBtn = btn(line, "", () => { if (canEditMixer(rec)) handlePickRow(j); }, "ap-mixer-model");
            el("span", mBtn, "mname", (issue ? issue + " · " : "") + shortName(row.file));
            el("span", mBtn, "mfile", row.file);
            mBtn.title = (issue ? issue + " · 点击替换 · " : "点击替换模型 · ") + row.file;

            line.append(makePillFader(rec, row, "a"));
            line.append(makePillFader(rec, row, "b"));

            if (showDeleteBtns) {
                const delBtn = action(line, "trash", "", () => {
                    if (!canEditMixer(rec)) return;
                    if (rec.rows.length <= 1) {
                        setStatus("至少保留一行 LoRA，如需停用请关闭开关。", true);
                        return;
                    }
                    rec.rows.splice(j, 1);
                    commitLocal(rec, true);
                    renderMixer(rec);
                }, "ap-ghost", "移除此 LoRA");
                delBtn.style.cssText = "width:40px;height:40px;padding:0;color:var(--ap-red-text);";
            } else {
                el("span", line);
            }
        });
        updateHealthPill(rec);
    }

    function markQuick() {
        try {
            const val = readRecipe();
            quick.value = library.find(x => sameRecipe(x.recipe, val))?.id || "";
        } catch { quick.value = ""; }
    }

    async function quickSync() {
        const request = ++shelfRequest;
        try {
            const next = (await loadShelf()).items;
            if (request !== shelfRequest) return;
            library = next;
            quick.replaceChildren(new Option("切换配方…", ""));
            quick.options[0].disabled = true;
            for (const v of library) quick.add(new Option(v.recipe.name, v.id));
            quick.hidden = library.length === 0;
            markQuick();
        } catch (e) {
            if (request !== shelfRequest) return;
            quick.hidden = true;
            setStatus(e.message, true);
        }
    }

    async function openFullLibrary() {
        const target = captureTarget();
        const [opts, book, initial] = await Promise.all([ensureLoras(), loadShelf(), endpoint("inspect", readRecipe())]);
        if (!latestTarget(target)) return;
        dialog = editor(initial.recipe, opts, (rec, rep) => applyReport(target, rep, "已应用「" + rec.name + "」", false), book, () => quickSync(), initial);
    }

    quick.onchange = async () => {
        const sel = library.find(x => x.id === quick.value);
        if (!sel) return;
        const target = captureTarget();
        try {
            const rep = await endpoint("inspect", sel.recipe);
            applyReport(target, rep, "已切换为「" + rep.recipe.name + "」", false);
        } catch (e) {
            if (latestTarget(target)) { markQuick(); setStatus(e.message, true); }
        }
    };

    uploadIn.onchange = async () => {
        const f = uploadIn.files?.[0]; uploadIn.value = "";
        const target = importTarget || captureTarget();
        importTarget = null;
        if (!f || !latestTarget(target)) return;
        try {
            const rep = await importOne(f);
            applyReport(target, rep, "已导入「" + rep.recipe.name + "」（点右上角 ⋯ 可存入书架）", true);
        } catch (e) { if (latestTarget(target)) setStatus(e.message, true); }
    };

    function syncFromWidget() {
        const nextSig = computeViewSig();
        if (!rw || currentViewSig === nextSig) return;
        currentViewSig = nextSig;
        dirty = dirtyScopes.has(scopeKey(getLoraPackCtx()));
        lastIssues.clear();
        updateDirtyVisual();
        renderScopeBar();
        markQuick();
        try {
            const rec = readRecipe();
            renderMixer(rec);
            scheduleInspect(rec, currentViewSig);
        } catch (e) {
            mixerRecipe = null;
            listWrap.replaceChildren();
            recTitle.textContent = "配方异常";
            healthPill.className = "ap-pill red";
            healthTxt.textContent = "错误";
            setStatus(e.message, true);
        }
    }

    node.bcSyncUI = syncFromWidget;
    for (const evt of ["pointerdown", "mousedown", "wheel"]) wrap.addEventListener(evt, e => e.stopPropagation());
    const {ensureWide} = mountStudioDOM(node, "lora_mixer", "BC_LORA_MIXER", wrap, 1220, 665, 560);

    const timer = setInterval(syncFromWidget, 600);
    syncFromWidget();
    quickSync();
    const oldConf = node.onConfigure;
    node.onConfigure = function(...a) {
        latestByScope.clear();
        dirtyScopes.clear();
        importTarget = null;
        const r = oldConf?.apply(this, a);
        setTimeout(() => { currentViewSig = null; ensureWide(); syncFromWidget(); }, 60);
        return r;
    };
    const oldRem = node.onRemoved;
    node.onRemoved = function(...a) {
        shelfRequest++;
        latestByScope.clear();
        clearInterval(timer); clearTimeout(statusTimer); clearTimeout(node._bunnyInspectTimer);
        dialog?.close();
        return oldRem?.apply(this, a);
    };
    node.setSize([1220, 760]);
}

// ============================================================================
// 4. TOP-RIGHT: BunnyCombatH3 (Ultra Pure Apple Cinema Monitor + LIVE Preview)
// ============================================================================
function upstreamRenderNode(node) {
    let cur = node?.type === "BunnyCombatPlayer" ? getRefSourceNode(node, "video_path") : node;
    if (cur?.type === "BunnyCombatMemoryClean") cur = getRefSourceNode(cur, "video_path");
    return cur?.type === "BunnyCombatH3" ? cur : null;
}

function syncRuntimeEngineToDeck(monitorNode, engine) {
    if (!engine) return;
    const deck = getRefSourceNode(upstreamRenderNode(monitorNode), "plan");
    if (deck?.type !== "BunnyCombatDeck") return;
    deck.bcRuntimeEngine = engine;
    deck.bcSyncUI?.();
    deckPackNode(deck)?.bcSyncUI?.();
}

function syncLastSeedToDeck(monitorNode, event) {
    const status = event?.status;
    const engine = status?.engine;
    const base = status?.lock_seed ?? engine?.lock_seed ?? engine?.effective_base_seed;
    if (!event?.final || !Number.isSafeInteger(base)) return;
    const deck = getRefSourceNode(upstreamRenderNode(monitorNode), "plan");
    if (deck?.type !== "BunnyCombatDeck") return;
    const packNode = deckPackNode(deck);
    deck.bcLastSeed = base;
    deck.bcLastRun = {
        packNode,
        packEpoch: packNode ? packEditState(packNode) : null,
        rangeOnly: !!event.range_only,
        seeds: {...(status.actual_seeds || event.actual_seeds)},
        ids: {...(status.actual_seed_ids || event.actual_seed_ids)},
    };
    deck.bcSyncUI?.();
    packNode?.bcSyncUI?.();
}

function panel(node, isStandalonePlayer = false) {
    const wrap = el("div", null, "ap-shell");
    if (isStandalonePlayer) addBlockBanner(wrap, "05", "成片放映");

    const topRow = el("div", wrap, "ap-row ap-nowrap");
    const statusBadge = el("span", topRow, "ap-pill");
    el("span", statusBadge, "dot");
    const statusText = el("span", statusBadge, "", "待命");

    const headTitle = el("span", topRow, "ap-grow ap-note ap-num", "");
    headTitle.style.cssText = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";

    const monPurgeBtn = btn(topRow, "🧹 清显存", async () => {
        monPurgeBtn.disabled = true;
        const oldTxt = monPurgeBtn.textContent;
        monPurgeBtn.textContent = "清理中…";
        try {
            const res = await endpoint("purge", {});
            const freeGb = res?.report?.vram_free_gb;
            monPurgeBtn.textContent = freeGb != null ? `✓ 空闲 ${freeGb}G` : "✓ 已清理";
        } catch (err) {
            monPurgeBtn.textContent = "⚠ " + (err.message || "运行中").slice(0, 10);
        } finally {
            setTimeout(() => { monPurgeBtn.disabled = false; monPurgeBtn.textContent = oldTxt; }, 2600);
        }
    });
    monPurgeBtn.style.cssText = "height:34px !important;padding:0 13px !important;border-radius:999px !important;font-size:12.5px !important;font-weight:750 !important;";
    monPurgeBtn.title = "立即清理 GPU 显存与系统内存";

    // Completed files remain accessible even after the next queued job starts
    // or the server is restarted. No change to active generation or its files.
    const historyRow = el("div", wrap, "ap-row");
    const historySelect = el("select", historyRow, "ap-grow");
    historySelect.title = "历史成片";
    historySelect.append(new Option("点击刷新成片库", ""));
    const historyStatus = el("span", historyRow, "ap-note", "");
    let historyFilms = [], filmsRequest = 0;
    let selectedHistory = null;
    const filmKey = film => JSON.stringify([film.final?.subfolder || film.run, film.final?.filename]);
    const reloadFilms = async () => {
        const request = ++filmsRequest;
        historyStatus.textContent = "读取中…";
        try {
            let films = [];
            const response = await api.fetchApi("/bunny-combat/v1/films", {cache:"no-store"});
            if (request !== filmsRequest) return;
            if (response.ok) {
                films = (await response.json()).films || [];
            } else {
                // Works with the previous backend while jobs are still running.
                const h = await api.fetchApi("/history?max_items=100", {cache:"no-store"});
                if (!h.ok) throw new Error("HTTP " + h.status);
                const seen = new Set();
                for (const job of Object.values(await h.json()).reverse()) {
                    for (const o of Object.values(job.outputs || {})) {
                        const event = o?.bunny?.[0];
                        if (!event?.final || !event?.status) continue;
                        const run = event.final.subfolder;
                        if (seen.has(run)) continue;
                        seen.add(run);
                        films.push({...event, run:run.split("/").pop()});
                    }
                }
            }
            if (request !== filmsRequest) return;
            if (!Array.isArray(films)) throw Error("读取失败");
            films = films.filter(f => f?.final && f?.status);
            historyFilms = films;
            historySelect.replaceChildren(new Option("选择已完成视频", ""));
            for (let i = 0; i < films.length; i++) {
                const f = films[i];
                const seconds = (Number(f.status?.total || 0) / 24).toFixed(2);
                historySelect.append(new Option(f.run + " · " + seconds + "s" + (f.range_only ? " · 范围" : ""), String(i)));
            }
            const selectedIndex = films.findIndex(f => filmKey(f) === selectedHistory);
            historySelect.value = selectedIndex < 0 ? "" : String(selectedIndex);
            if (selectedIndex < 0) selectedHistory = null;
            historyStatus.textContent = films.length + " 部";
        } catch (e) {
            if (request !== filmsRequest) return;
            historyStatus.textContent = "读取失败";
            console.warn("BUNNY completed films", e);
        }
    };
    const historyBtn = el("button", historyRow, "ap-big-btn", "刷新成片库");
    historyBtn.type = "button";
    historyBtn.onclick = reloadFilms;
    historySelect.onchange = () => {
        if (historySelect.value === "") { selectedHistory = null; return; }
        const event = historyFilms[Number(historySelect.value)];
        if (event?.final && event?.status) {
            selectedHistory = filmKey(event);
            update(event, true);
        }
    };

    const progTrack = el("div", wrap, "ap-prog-track");
    const progFill = el("div", progTrack, "ap-prog-fill");

    const urls = {current: null, cumulative: null, final: null};
    let activeTab = "final", currentFolder = null, masterUrl = null;
    let liveBlobUrl = null;
    let stepInfo = {value: 0, max: 0};

    const singleWrap = el("div", wrap, "ap-card ap-fill");
    const tabRow = el("div", singleWrap, "ap-row");
    const tabSeg = el("div", tabRow, "ap-seg");
    tabSeg.style.padding = "4px";
    const tabs = {};
    const tabDefs = isStandalonePlayer
        ? [["current", "单段"], ["cumulative", "累计"], ["final", "最终成片"]]
        : [["live", "LIVE"], ["current", "单段"], ["cumulative", "累计"], ["final", "最终成片"]];
    for (const [k, label] of tabDefs) {
        const t = el("button", tabSeg, k === activeTab ? "active blue" : "");
        t.type = "button";
        t.style.cssText = "height:42px;padding:0 18px;font-size:14.5px;";
        el("span", t, "ap-tab-dot");
        el("span", t, "", label);
        t.onclick = () => selectTab(k);
        tabs[k] = t;
    }

    const picker = el("select", tabRow);
    picker.style.cssText = "max-width:140px;height:46px;font-weight:700;";
    picker.hidden = true;
    picker.title = "切换单段";

    let comparing = false;
    const comparePanes = new Map();
    if (isStandalonePlayer) {
        const toggle = btn(tabRow, "三联对比", () => {
            comparing = !comparing;
            toggle.setAttribute("aria-pressed", String(comparing));
            toggle.classList.toggle("ap-primary", comparing);
            toggle.textContent = comparing ? "返回单窗" : "三联对比";
            selectTab(activeTab);
        }, "ap-compare-toggle");
        toggle.setAttribute("aria-pressed", "false");
        toggle.title = "并排查看单段、累计和成片。用上方标签选择要下载的视频。";
    }

    el("span", tabRow, "ap-grow");
    const dlBtn = action(tabRow, "download", "下载 MP4", () => {
        const src = activeTab === "live" ? urls.final || urls.current : urls[activeTab];
        if (!src) return;
        const a = document.createElement("a");
        a.href = src;
        a.download = "BUNNY_" + (activeTab === "final" ? "FULL" : activeTab) + "_" + Date.now() + ".mp4";
        a.click();
    }, "ap-big-btn active", "下载当前视频到本地");
    dlBtn.style.height = "48px";
    dlBtn.disabled = true;

    const masterBtn = action(tabRow, "download", "下载母版", () => {
        if (!masterUrl) return;
        const a = document.createElement("a");
        a.href = masterUrl;
        a.download = "BUNNY_MASTER_" + Date.now() + ".mkv";
        a.click();
    }, "ap-big-btn", "下载本次成片的无损 MKV 母版（FFV1 + PCM）");
    masterBtn.style.height = "48px";
    masterBtn.hidden = true;
    const singleStage = el("div", singleWrap, "ap-cinema-stage");
    const mainVideo = el("video", singleStage);
    mainVideo.controls = false;
    mainVideo.hidden = true;
    mainVideo.style.display = "none";
    mainVideo.playsInline = true;
    mainVideo.preload = "metadata";

    const liveImg = el("img", singleStage);
    liveImg.style.cssText = "display:none;width:100%;height:100%;max-height:560px;object-fit:contain;background:#050608;cursor:zoom-in;";
    liveImg.title = "点击全屏放大";
    liveImg.onclick = () => { if (liveBlobUrl) openImageLightbox(liveBlobUrl, livePillTxt.textContent); };

    const livePill = el("span", singleStage, "ap-pill red ap-num");
    livePill.style.cssText = "position:absolute;top:14px;left:14px;backdrop-filter:blur(10px);background:rgba(11,16,15,0.82);display:none;";
    el("span", livePill, "dot");
    const livePillTxt = el("span", livePill, "", "LIVE");

    const emptyHolder = el("div", singleStage, "ap-cinema-empty");
    icon(emptyHolder, "film", 36);
    const emptyNote = el("span", emptyHolder, "ap-note", "等待成片");

    const compareGrid = isStandalonePlayer ? el("div", singleWrap, "ap-triple-grid ap-compare-grid") : null;
    if (compareGrid) {
        compareGrid.hidden = true;
        for (const [kind, label] of tabDefs) {
            const pane = el("div", compareGrid, "ap-triple-cell ap-compare-pane");
            pane.setAttribute("data-kind", kind);
            const caption = el("span", pane, "ap-kicker", label);
            const video = el("video", pane);
            video.setAttribute("aria-label", label);
            video.controls = video.playsInline = true;
            video.defaultMuted = video.muted = true;
            video.autoplay = false;
            video.preload = "metadata";
            video.hidden = true;
            const note = el("span", pane, "ap-note ap-compare-empty", "等待成片");
            video.addEventListener("error", () => {
                if (!video.error || !video.hasAttribute("src")) return;
                video.hidden = true;
                note.textContent = "视频暂不可用";
                note.hidden = false;
            });
            comparePanes.set(kind, {pane, caption, video, note});
        }
    }

    // Only the visible layout owns media sources. Switching download tabs
    // leaves the playback position of each unchanged comparison pane intact.
    function syncComparison() {
        if (!compareGrid) return;
        singleStage.hidden = comparing;
        compareGrid.hidden = !comparing;
        for (const [kind, {pane, video, note}] of comparePanes) {
            pane.classList.toggle("active", activeTab === kind);
            const url = comparing ? urls[kind] : null;
            if ((video.getAttribute("src") || null) === url) continue;
            video.pause();
            video.muted = true;
            video.hidden = !url;
            note.hidden = !!url;
            note.textContent = "等待成片";
            if (url) video.setAttribute("src", url);
            else video.removeAttribute("src");
            video.load();
        }
    }

    function setFinalLabel(label) {
        if (tabs.final?.lastElementChild) tabs.final.lastElementChild.textContent = label;
        const finalPane = comparePanes.get("final");
        if (finalPane) {
            finalPane.caption.textContent = label;
            finalPane.video.setAttribute("aria-label", label);
        }
    }

    const telemetry = el("div", wrap, "ap-note ap-num", "");
    telemetry.hidden = true;

    function hideMainVideo(noteTxt = "等待成片") {
        mainVideo.pause();
        mainVideo.controls = false;
        mainVideo.hidden = true;
        mainVideo.style.display = "none";
        emptyNote.textContent = noteTxt;
        if (activeTab !== "live") singleStage.classList.remove("has-src");
    }

    function revealMainVideoIfReady() {
        if (activeTab === "live") return;
        const expected = urls[activeTab];
        if (!expected || mainVideo.getAttribute("src") !== expected) return;
        if (mainVideo.readyState >= 1 && mainVideo.videoWidth > 0) {
            mainVideo.hidden = false;
            mainVideo.style.display = "block";
            mainVideo.controls = true;
            singleStage.classList.add("has-src");
        }
    }

    mainVideo.addEventListener("loadedmetadata", revealMainVideoIfReady);
    mainVideo.addEventListener("loadeddata", revealMainVideoIfReady);
    mainVideo.addEventListener("error", () => {
        if (activeTab !== "live" && mainVideo.getAttribute("src")) {
            hideMainVideo("视频暂不可用");
        }
    });

    function setSrc(v, url) {
        if (!url) {
            hideMainVideo("等待成片");
            if (v.hasAttribute("src")) {
                v.removeAttribute("src");
                v.load();
            }
            return;
        }
        if (v.getAttribute("src") === url) {
            if (v.readyState >= 1 && v.videoWidth > 0) {
                revealMainVideoIfReady();
            } else {
                hideMainVideo("正在载入视频…");
            }
            return;
        }
        hideMainVideo("正在载入视频…");
        v.setAttribute("src", url);
        v.load();
    }

    function selectTab(k) {
        activeTab = k;
        for (const [key, t] of Object.entries(tabs)) {
            t.classList.toggle("active", key === k);
            t.classList.toggle("blue", key === k);
        }
        picker.hidden = (!comparing && k !== "current") || picker.options.length === 0;
        if (k === "live") {
            mainVideo.pause();
            mainVideo.controls = false;
            mainVideo.hidden = true;
            mainVideo.style.display = "none";
            emptyNote.textContent = "等待成片";
            liveImg.style.display = liveBlobUrl ? "block" : "none";
            livePill.style.display = liveBlobUrl ? "inline-flex" : "none";
            singleStage.classList.toggle("has-src", !!liveBlobUrl);
            dlBtn.disabled = !(urls.final || urls.current);
            return;
        }
        liveImg.style.display = "none";
        livePill.style.display = "none";
        const src = urls[k];
        setSrc(mainVideo, comparing ? null : src);
        syncComparison();
        dlBtn.disabled = !src;
    }

    picker.onchange = () => {
        urls.current = picker.value || null;
        if (comparing || activeTab === "current") selectTab("current");
    };

    function clearLiveFrame() {
        if (liveBlobUrl) { URL.revokeObjectURL(liveBlobUrl); liveBlobUrl = null; }
        liveImg.removeAttribute("src");
        tabs.live?.classList.remove("has-video");
        livePill.style.display = "none";
    }

    function clearAll() {
        currentFolder = masterUrl = null;
        masterBtn.hidden = true;
        telemetry.textContent = "";
        telemetry.hidden = true;
        liveImg.style.display = "none";
        picker.replaceChildren(); picker.hidden = true;
        setFinalLabel("最终成片");
        clearLiveFrame();
        for (const k of Object.keys(urls)) {
            urls[k] = null; tabs[k]?.classList.remove("has-video");
        }
        setSrc(mainVideo, null);
        syncComparison();
        singleStage.classList.remove("has-src");
        dlBtn.disabled = true;
        progFill.style.width = "0%";
        stepInfo = {value: 0, max: 0};
    }

    function handleLiveBlob(blob, targetId) {
        if (isStandalonePlayer || !tabs.live) return;
        if (!(blob instanceof Blob)) return;
        const activeNodeId = targetId ?? app.runningNodeId;
        if (activeNodeId != null && String(activeNodeId) !== String(node.id)) return;
        const nextUrl = URL.createObjectURL(blob);
        const prev = liveBlobUrl;
        liveBlobUrl = nextUrl;
        liveImg.src = nextUrl;
        if (prev) setTimeout(() => URL.revokeObjectURL(prev), 2000);
        tabs.live.classList.add("has-video");
        livePillTxt.textContent = stepInfo.max ? "LIVE · 实时采样第 " + stepInfo.value + " / " + stepInfo.max + " 步" : "LIVE · 实时采样预览";
        if (activeTab === "live") {
            liveImg.style.display = "block";
            livePill.style.display = "inline-flex";
            singleStage.classList.add("has-src");
        }
    }

    const onPreview = ({detail}) => handleLiveBlob(detail, null);
    const onPreviewMeta = ({detail}) => { if (detail) handleLiveBlob(detail.blob || detail, detail.displayNodeId ?? detail.nodeId ?? detail.node); };
    const onProgress = ({detail}) => {
        if (!detail) return;
        const activeId = detail.node ?? app.runningNodeId;
        if (activeId != null && String(activeId) !== String(node.id)) return;
        stepInfo = {value: Number(detail.value) || 0, max: Number(detail.max) || 0};
        if (stepInfo.max > 0) livePillTxt.textContent = "LIVE · 实时采样第 " + stepInfo.value + " / " + stepInfo.max + " 步";
    };

    const update = (d, historical = false) => {
        if (!historical && selectedHistory !== null) {
            selectedHistory = null;
            historySelect.value = "";
            clearAll();
        }
        if (d.reset) {
            if (!historical) syncRuntimeEngineToDeck(node, d.engine);
            clearAll();
            statusBadge.className = "ap-pill amber";
            statusText.textContent = "开始渲染";
            headTitle.textContent = d.count ? "共 " + d.count + " 段 · 准备生成" : "任务已启动";
            return;
        }
        const s = d.status;
        if (!s) return;
        const folder = d.final?.subfolder ?? d.current?.subfolder ?? d.cumulative?.subfolder;
        if (historical || (folder != null && currentFolder != null && folder !== currentFolder)) clearAll();
        if (folder != null) currentFolder = folder;
        if (!historical) {
            syncRuntimeEngineToDeck(node, s.engine);
            if (d.final) syncLastSeedToDeck(node, d);
        }

        const pct = d.final ? 100 : Math.min(99, Math.round(((s.position - (d.current ? 0 : 0.6)) / Math.max(1, s.count)) * 100));
        progFill.style.width = pct + "%";

        statusBadge.className = "ap-pill " + (d.final ? "green" : "amber");
        statusText.textContent = d.final ? (d.range_only ? "所选范围完成（未重拼）" : "全部完成") : (s.reused ? "缓存复用 " : "渲染中 ") + s.position + "/" + s.count;
        if (d.final) setFinalLabel(d.range_only ? "范围成片" : "最终成片");

        const cleanFree = s.cleanup?.vram_free_gb != null ? ` · 🧹已清显存(余${s.cleanup.vram_free_gb}G)` : "";
        headTitle.textContent =
            "第 " + s.shot + " 段 · " + (s.size || []).join("×") + (s.join ? " · " + s.join : "") + (s.context ? " " + s.context + "帧" : "") +
            (s.total ? (d.final ? " · 成片 " : " · 累计 ") + (s.total / 24).toFixed(2) + "s" : "") +
            (d.final && s.generated_total != null && s.generated_total !== s.total ? " · 本次生成 " + (s.generated_total / 24).toFixed(2) + "s" : "") +
            (s.hits ? " · 复用 " + s.hits + " 段" : "") + cleanFree;
        headTitle.title = headTitle.textContent;

        if (s.engine) {
            const e = s.engine;
            const fallback = solFallbackText(e);
            const solTxt = fallback ? "回退" : s.reused ? "复用" : !e.requested ? "关" : !e.active ? "未装" : e.calls != null ? e.calls + "次" : "开";
            const memTxt = s.cuda_peak_MB != null ? " · PyTorch " + (s.cuda_peak_MB / 1024).toFixed(1) + "G" : "";
            const timeTxt = s.elapsed != null ? " · " + s.elapsed + "s" : "";
            const shotSeed = s.seed ?? s.actual_seeds?.[s.shot] ?? d.actual_seeds?.[s.shot];
            const seedTxt = "基准 " + (e.base_seed ?? "—") + " · 本段种子 " + (shotSeed ?? "—");
            const stepTxt = Array.isArray(e.sampling_steps) ? " · " + e.sampling_steps.join("+") : "";
            telemetry.textContent = seedTxt + " · SOL " + solTxt + stepTxt + memTxt + timeTxt;
            telemetry.title = fallback;
            telemetry.hidden = false;
        }

        const toUrl = p => api.apiURL("/view?" + new URLSearchParams(p).toString());
        if (d.final) {
            masterUrl = d.master?.filename ? toUrl(d.master) : null;
            masterBtn.hidden = !masterUrl;
        }
        if (Array.isArray(d.all_shots) && d.all_shots.length) {
            picker.replaceChildren();
            const focusShot = Number(d.rerolled_shot || s.shot || 0);
            let selIdx = d.all_shots.length - 1;
            d.all_shots.forEach((item, idx) => {
                picker.add(new Option("第 " + item.shot + " 段", toUrl(item.file)));
                if (Number(item.shot) === focusShot) selIdx = idx;
            });
            picker.selectedIndex = selIdx;
            d = {...d, current: d.all_shots[selIdx].file};
        } else if (d.current) {
            const first = s.shot - s.position + 1;
            if (picker.options.length > s.position || (picker.options.length && !picker.options[0].value.includes(encodeURIComponent(d.current.subfolder)))) {
                picker.replaceChildren();
            }
            for (let i = first + picker.options.length; i <= s.shot; i++) {
                const file = {...d.current, filename: "shot_" + String(i).padStart(4, "0") + ".mp4"};
                picker.add(new Option("第 " + i + " 段", toUrl(file)));
            }
            picker.selectedIndex = picker.options.length - 1;
        }
        for (const k of ["current", "cumulative", "final"]) {
            if (d[k]) {
                const src = toUrl(d[k]);
                urls[k] = src;
                tabs[k].classList.add("has-video");
            }
        }
        if (isStandalonePlayer && d.final && !historical && !historyFilms.some(f => f.final?.subfolder === d.final.subfolder)) reloadFilms();
        if (d.rerolled_shot && d.current) {
            const span = d.actual_range || [d.rerolled_shot, d.rerolled_shot];
            const label = span[0] === span[1] ? `${span[0]}` : `${span[0]}–${span[1]}`;
            statusText.textContent = d.range_only ? `第 ${label} 段重抽完成（未重拼）` : `第 ${label} 段重抽完成`;
            selectTab(historical ? "final" : "current");
        } else if (d.final) {
            selectTab("final");
        } else if (d.current) {
            selectTab("current");
        } else if (d.cumulative && activeTab === "cumulative") {
            selectTab("cumulative");
        } else if (d.cumulative && comparing) {
            syncComparison();
        }
    };

    elements.set(node, update);
    if (isStandalonePlayer) reloadFilms();
    const receive = ({detail: d}) => {
        if (String(node.id) === String(d.node)) {
            update(d);
            return;
        }
        if (isStandalonePlayer) {
            const upstream = upstreamRenderNode(node);
            if (upstream && String(upstream.id) === String(d.node)) update(d);
        }
    };
    api.addEventListener("bunny.combat.v1", receive);
    api.addEventListener("b_preview", onPreview);
    api.addEventListener("b_preview_with_metadata", onPreviewMeta);
    api.addEventListener("progress", onProgress);

    const prevDrawBg = node.onDrawBackground;
    node.onDrawBackground = function(...a) {
        if (this.imgs) this.imgs = null;
        return prevDrawBg?.apply(this, a);
    };

    for (const evt of ["pointerdown", "mousedown", "wheel"]) wrap.addEventListener(evt, e => e.stopPropagation());
    const targetW = isStandalonePlayer ? 1140 : 960;
    const targetH = isStandalonePlayer ? 780 : 730;
    const {ensureWide} = mountStudioDOM(node, "reel", "BUNNY_COMBAT", wrap, targetW, targetH, 620);

    const oldConf = node.onConfigure;
    node.onConfigure = function(...a) {
        const r = oldConf?.apply(this, a);
        setTimeout(ensureWide, 60);
        setTimeout(ensureWide, 240);
        return r;
    };

    const old = node.onRemoved;
    node.onRemoved = function(...a) {
        api.removeEventListener("bunny.combat.v1", receive);
        api.removeEventListener("b_preview", onPreview);
        api.removeEventListener("b_preview_with_metadata", onPreviewMeta);
        api.removeEventListener("progress", onProgress);
        filmsRequest++;
        clearAll();
        elements.delete(node);
        return old?.apply(this, a);
    };
    node.setSize([targetW, targetH + 100]);
}

// ============================================================================
// Graph Compatibility Repair & Extension Registration
// ============================================================================
function repairCombatGraph(graph) {
    _bunnyConfiguringDepth++;
    clearTimeout(_bunnyConfigSafetyTimer);
    _bunnyConfigSafetyTimer = setTimeout(() => { _bunnyConfiguringDepth = 0; }, 1200);
    _savedRefNodeSnap.clear();
    if (Array.isArray(graph?.nodes)) {
        const managed = managedRefIdsBeforeConfigure(graph);
        for (const n of graph.nodes) {
            if (!n || !managed.has(String(n.id))) continue;
            if (n && (n.type === "LoadImage" || n.type === "LoadAudio")) {
                const rawVal = Array.isArray(n.widgets_values) ? n.widgets_values[0] : "";
                const savedVal = isValidRefAssetValue(rawVal) ? String(rawVal).trim() : "";
                const savedMode = typeof n.mode === "number" ? n.mode : (savedVal ? 0 : 4);
                // Ensure empty serialized LoadImage/LoadAudio slots always load closed (Bypassed = 4)
                if (!savedVal && n.mode === 0) n.mode = 4;
                _savedRefNodeSnap.set(String(n.id), {savedMode: savedVal ? savedMode : 4, savedVal});
            }
        }
    }
    if (!Array.isArray(graph?.nodes) || !Array.isArray(graph.links)) return;
    for (const n of graph.nodes) {
        if (n.type !== "BunnyCombatDeck" || !Array.isArray(n.widgets_values)) continue;
        const values = n.widgets_values, named = n.widgets_values_named;
        const modes = [SEED_FIXED, SEED_RANDOM];
        if (!values[5] && values.length >= 5) values[5] = modes.includes(named?.seed_mode) ? named.seed_mode : SEED_FIXED;
        if (named && !named.seed_mode && modes.includes(values[5])) named.seed_mode = values[5];
        if (!String(values[4] ?? "").trim() && named?.recipe) values[4] = named.recipe;
        if (values.length === 8) values.push("5", 5.0, "");
        const isQuality = v => EXPORT_QUALITIES.some(q => q[0] === v);
        const isProfile = v => v === "basic" || v === "advanced";
        const priorProfile = isProfile(values[12]) ? values[12]
            : isProfile(values[11]) ? values[11]
            : isProfile(named?.sampling_profile) ? named.sampling_profile : "basic";
        if (!isQuality(values[11])) values[11] = isQuality(named?.export_quality) ? named.export_quality : EXPORT_QUALITIES[0][0];
        values[12] = priorProfile;
        if (named) {
            named.export_quality = values[11];
            named.sampling_profile = values[12];
        }
        try { cleanRecipe(JSON.parse(values[4])); } catch { continue; }
        if (!Array.isArray(n.inputs)) continue;
        const slot = n.inputs.findIndex(x => x.name === "recipe" && x.link != null);
        if (slot < 0) continue;
        const link = graph.links.find(x => Array.isArray(x) && x[0] === n.inputs[slot].link && x[3] === n.id && x[4] === slot);
        if (!link) continue;
        const src = graph.nodes.find(x => x.id === link[1]);
        if (src?.type !== "Text" || link[2] !== 0 || src.inputs?.some(x => x.link != null)) continue;
        if (typeof src.widgets_values?.[0] !== "string" || src.widgets_values[0].trim() || String(src.widgets_values_named?.text ?? "").trim()) continue;
        const output = src.outputs?.[0];
        if (!Array.isArray(output?.links) || !output.links.includes(link[0])) continue;
        output.links = output.links.filter(id => id !== link[0]);
        graph.links.splice(graph.links.indexOf(link), 1);
        n.inputs.splice(slot, 1);
        for (const l of graph.links) if (Array.isArray(l) && l[3] === n.id && l[4] > slot) l[4]--;
    }
}

app.registerExtension({
    name: "BUNNY.Combat.Workstation",
    async setup() {
        installPreQueueRefGuard();
    },
    beforeConfigureGraph: repairCombatGraph,
    async afterConfigureGraph() {
        refreshLanguage();
        installPreQueueRefGuard();
        reconcileConfiguredRefNodes(app.graph);
        setTimeout(() => reconcileConfiguredRefNodes(app.graph), 90);
        setTimeout(() => {
            reconcileConfiguredRefNodes(app.graph);
            _bunnyConfiguringDepth = Math.max(0, _bunnyConfiguringDepth - 1);
        }, 420);
        // Auto-upgrade legacy single-deck canvas (e.g. restored from browser localStorage) to V2.5 split layout without losing refs/params!
        const g = app.graph;
        if (!g?._nodes) return;
        // Keep the linked TAEH3 panel visible at the template's overview zoom.
        // Standalone KJ preview nodes retain their own visibility settings.
        for (const core of g._nodes) {
            if (core?.type !== "BunnyCombatH3") continue;
            const preview = getRefSourceNode(core, "model");
            if (preview?.type !== "ModelPreviewOverrideKJ") continue;
            const widget = preview.widgets?.find(w => w.name === "preview" && w.type === "kj_preview");
            if (widget?.options && !Object.isFrozen(widget.options)) widget.options.hideOnZoom = false;
        }
        const decks = g._nodes.filter(n => n?.type === "BunnyCombatDeck");
        if (decks.length !== 1) return;
        const deck = decks[0];
        const hasScript = g._nodes.some(n => n?.type === "BunnyCombatScript");
        const hasLora = g._nodes.some(n => n?.type === "BunnyCombatLoRA");
        if (hasScript && hasLora) return;

        try {
            const LiteGraph = window.LiteGraph;
            if (!LiteGraph) return;
            if (!hasScript && LiteGraph.registered_node_types?.["BunnyCombatScript"]) {
                const sc = LiteGraph.createNode("BunnyCombatScript");
                if (sc) {
                    sc.title = "BUNNY · 素材与脚本";
                    sc.color = "#1c1e24"; sc.bgcolor = "#0b0c0f";
                    sc.pos = [deck.pos[0], Math.max(40, deck.pos[1] - 860)];
                    g.add(sc);
                    const oldText = deck.widgets?.find(w => w.name === "script")?.value || "";
                    const sw = sc.widgets?.find(w => w.name === "script");
                    if (sw && oldText) sw.value = oldText;
                    const inIdx = deck.inputs?.findIndex(i => i.name === "script_in");
                    if (inIdx != null && inIdx >= 0) sc.connect(0, deck, inIdx);
                    sc.bcSyncUI?.();
                }
            }
            if (!hasLora && LiteGraph.registered_node_types?.["BunnyCombatLoRA"]) {
                const lr = LiteGraph.createNode("BunnyCombatLoRA");
                if (lr) {
                    lr.title = "03 · LORA配方台";
                    lr.color = "#1c1e24"; lr.bgcolor = "#0b0c0f";
                    lr.pos = [deck.pos[0] + 1440, deck.pos[1]];
                    g.add(lr);
                    const oldRec = deck.widgets?.find(w => w.name === "recipe")?.value || "";
                    const lw = lr.widgets?.find(w => w.name === "recipe");
                    if (lw && oldRec) lw.value = oldRec;
                    const inIdx = deck.inputs?.findIndex(i => i.name === "recipe_in");
                    if (inIdx != null && inIdx >= 0) lr.connect(0, deck, inIdx);
                    lr.bcSyncUI?.();
                }
            }
            deck.bcSyncUI?.();
            applyGraphSkin(getBunnySkin());
            setTimeout(() => applyGraphSkin(getBunnySkin()), 140);
            setTimeout(() => applyGraphSkin(getBunnySkin()), 500);
            g.setDirtyCanvas?.(true, true);
        } catch (err) {
            console.warn("BUNNY V2.5 auto-upgrade skipped:", err);
        }
    },
    async beforeRegisterNodeDef(type, def) {
        if (def.name === "BunnyCombatH3") {
            const create = type.prototype.onNodeCreated, done = type.prototype.onExecuted;
            type.prototype.onNodeCreated = function(...a) { const r = create?.apply(this, a); panel(this, false); return r; };
            type.prototype.onExecuted = function(msg, ...a) {
                const r = done?.call(this, msg, ...a);
                if (msg?.bunny?.[0]) elements.get(this)?.(msg.bunny[0]);
                return r;
            };
        } else if (def.name === "BunnyCombatPlayer") {
            const create = type.prototype.onNodeCreated, done = type.prototype.onExecuted;
            type.prototype.onNodeCreated = function(...a) { const r = create?.apply(this, a); panel(this, true); return r; };
            type.prototype.onExecuted = function(msg, ...a) {
                const r = done?.call(this, msg, ...a);
                if (msg?.bunny?.[0]) elements.get(this)?.(msg.bunny[0]);
                return r;
            };
        } else if (def.name === "BunnyCombatDeck") {
            const prev = type.prototype.onNodeCreated;
            type.prototype.onNodeCreated = function(...a) { const r = prev?.apply(this, a); setupDeck(this); return r; };
        } else if (def.name === "BunnyCombatPack") {
            const prev = type.prototype.onNodeCreated;
            type.prototype.onNodeCreated = function(...a) { const r = prev?.apply(this, a); setupPackDeck(this); return r; };
        } else if (def.name === "BunnyCombatScript") {
            const prev = type.prototype.onNodeCreated;
            type.prototype.onNodeCreated = function(...a) { const r = prev?.apply(this, a); setupScriptDeck(this); return r; };
        } else if (def.name === "BunnyCombatLoRA") {
            const prev = type.prototype.onNodeCreated;
            type.prototype.onNodeCreated = function(...a) { const r = prev?.apply(this, a); setupLoraDeck(this); return r; };
        }
    }
});
