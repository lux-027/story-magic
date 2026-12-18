// MagicStory web sunucusu: statik dosyalar + üretim API'si
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const yt = require("./src/youtube");
const { createWorldBible, createSingleScenes, generateCoverImage, generateCoverPollinations, generateJson, continueSeries, generateEpisodeArtPrompts, generateEpisodeImage, episodeImagePrompt, episodeImagePromptCompact } = require("./src/gemini");
const { produceEpisode, OUT_ROOT } = require("./src/pipeline");
const { findCoverPhoto, download } = require("./src/stock");
const { stampCoverTitle, run: stampRun } = require("./src/videofx");
const aivid = require("./src/aivid");
const storage = require("./src/storage");

const PORT = process.env.PORT || 5173;
const ROOT = __dirname;
const ON_VERCEL = !!process.env.VERCEL;
const DATA = ON_VERCEL ? "/tmp/magicstory-data" : path.join(ROOT, "data");
const KEYS_FILE = path.join(DATA, "keys.json");
const SERIES_FILE = path.join(DATA, "series.json");
const TOMB_FILE = path.join(DATA, "deleted.json"); // silinen seri id'leri — geri ekleme yasağı
const SETTINGS_FILE = path.join(DATA, "settings.json");
const HISTORY_FILE = path.join(DATA, "history.json");
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(OUT_ROOT, { recursive: true });

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".json": "application/json", ".ico": "image/x-icon", ".ttf": "font/ttf" };

const readJson = (f, fb) => {
  try { return JSON.parse(fs.readFileSync(f, "utf8")); }
  catch {
    // yarım kalmış yazım → son sağlam yedeğe düş
    try { return JSON.parse(fs.readFileSync(f + ".bak", "utf8")); } catch { return fb; }
  }
};
const writeJson = (f, v) => {
  fs.writeFileSync(f + ".tmp", JSON.stringify(v, null, 2));
  fs.renameSync(f + ".tmp", f); // atomik — yarıda kesilse bile bozuk dosya kalmaz
  try { fs.copyFileSync(f, f + ".bak"); } catch {} // .bak = son başarılı kayıt
};
const keys = () => {
  const k = readJson(KEYS_FILE, {});
  if (process.env.GEMINI_KEY) k.gemini = process.env.GEMINI_KEY;
  if (process.env.PIXABAY_KEY) k.pixabay = process.env.PIXABAY_KEY;
  if (process.env.PEXELS_KEY) k.pexels = process.env.PEXELS_KEY;
  if (process.env.KLING_ACCESS_KEY) k.kling_access = process.env.KLING_ACCESS_KEY;
  if (process.env.KLING_SECRET_KEY) k.kling_secret = process.env.KLING_SECRET_KEY;
  if (process.env.RUNWAY_KEY) k.runway = process.env.RUNWAY_KEY;
  return k;
};
const JOBS_DIR = path.join(DATA, "jobs");
fs.mkdirSync(JOBS_DIR, { recursive: true });

// Beklenmedik hatalar sunucuyu düşürmesin — logla ve devam et
const { logErr, ERR_LOG } = require("./src/logger");
process.on("unhandledRejection", e => logErr("unhandledRejection", e));
process.on("uncaughtException", e => logErr("uncaughtException", e));
process.on("exit", c => logErr("exit", "code " + c));
process.on("SIGTERM", () => { logErr("signal", "SIGTERM"); process.exit(0); });

function jobFile(id) { return path.join(JOBS_DIR, id + ".json"); }
function readJob(id) { try { return JSON.parse(fs.readFileSync(jobFile(id), "utf8")); } catch { return null; } }
function writeJob(j) { try { fs.writeFileSync(jobFile(j.id), JSON.stringify(j)); } catch {} }

// Sunucu yeniden başladıysa yarım kalan işleri hatalı işaretle — istemci sonsuza beklemez
for (const f of fs.readdirSync(JOBS_DIR)) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(JOBS_DIR, f), "utf8"));
    if (j && !j.done) { j.done = true; j.error = "Sunucu yeniden başlatıldı — üretim yarıda kesildi."; writeJob(j); }
  } catch {}
}

function makeJob(meta = {}) {
  const id = crypto.randomBytes(6).toString("hex");
  const j = {
    id, stage: "Başlatılıyor", pct: 0, done: false, error: null, result: null, startedAt: Date.now(),
    kind: meta.kind || "job", title: meta.title || "Üretim", series: meta.series || "",
    progress(stage, pct) { this.stage = stage; this.pct = pct; writeJob(this); },
    isCancelled() { const cur = readJob(id); return !!(cur && cur.cancel); },
  };
  writeJob(j);
  return j;
}
function finishJob(j) { j.done = true; j.finishedAt = Date.now(); writeJob(j); }

// Üretilen dosya gerçekten oynanabilir mi — bozuk/yarım mp4 geçmişe düşmesin
function videoOk(result) {
  try { return !!(result?.file && fs.existsSync(result.file) && fs.statSync(result.file).size > 200 * 1024); }
  catch { return false; }
}

// Üretim bitince YouTube'a otomatik yükle (ayar açıksa ve kanal bağlıysa)
async function maybeAutoUpload(result, settings, item) {
  if (!settings.autoUpload || !yt.tokens()) return;
  try {
    const id = await yt.uploadVideo({
      file: result.file, title: result.title, description: result.description, tags: result.tags,
      privacy: settings.privacy || "private", madeForKids: settings.madeForKids === true,
    });
    item.uploaded = true; item.youtubeId = id; item.uploadedAt = new Date().toISOString();
    const hist = readJson(HISTORY_FILE, []);
    const h = hist.find(x => x.fileName === item.fileName);
    if (h) { h.uploaded = true; h.youtubeId = id; h.uploadedAt = item.uploadedAt; writeJson(HISTORY_FILE, hist); }
  } catch (e) { logErr("autoUpload", e); }
}

function avgProductionMs() {
  try {
    const ds = fs.readdirSync(JOBS_DIR).map(f => {
      try {
        const fp = path.join(JOBS_DIR, f);
        const j = JSON.parse(fs.readFileSync(fp, "utf8"));
        if (!j.done || j.error || j.cancel || !j.startedAt) return null;
        const d = (j.finishedAt || fs.statSync(fp).mtimeMs) - j.startedAt;
        return d >= 30000 && d <= 3 * 3600 * 1000 ? { t: j.startedAt, d } : null;
      } catch { return null; }
    }).filter(Boolean).sort((a, b) => b.t - a.t).slice(0, 20);
    if (!ds.length) return null;
    return Math.round(ds.reduce((s, x) => s + x.d, 0) / ds.length);
  } catch { return null; }
}

// Aynı anda tek üretim — bellek sınırını korumak için (30 dk'dan eski yarım işler sayılmaz)
function productionBusy() {
  try {
    const cutoff = Date.now() - 30 * 60 * 1000;
    return fs.readdirSync(JOBS_DIR).some(f => {
      try {
        const fp = path.join(JOBS_DIR, f);
        const j = JSON.parse(fs.readFileSync(fp, "utf8"));
        return j && !j.done && fs.statSync(fp).mtimeMs > cutoff;
      } catch { return false; }
    });
  } catch { return false; }
}

function body(req) {
  return new Promise(resolve => {
    let b = "";
    req.on("data", c => b += c);
    req.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve({}); } });
  });
}

function send(res, code, data, type = "application/json") {
  const payload = type === "application/json" ? JSON.stringify(data) : data;
  res.writeHead(code, { "Content-Type": type, "Access-Control-Allow-Origin": "*" });
  res.end(payload);
}

function serveFile(res, file, req) {
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || "application/octet-stream";
  const size = fs.statSync(file).size;
  // Range isteği → video seek/metadata için şart (faststart olmadan da hızlı açılır)
  const range = req?.headers?.range;
  if (range) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    let start = m && m[1] !== "" ? parseInt(m[1]) : 0;
    let end = m && m[2] !== "" ? parseInt(m[2]) : size - 1;
    if (m && m[1] === "" && m[2] !== "") { start = Math.max(0, size - parseInt(m[2])); end = size - 1; }
    end = Math.min(end, size - 1);
    if (start >= size) { res.writeHead(416); return res.end(); }
    res.writeHead(206, {
      "Content-Type": type, "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1,
    });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": size });
  fs.createReadStream(file).pipe(res);
}

function activeSeries() {
  const list = readJson(SERIES_FILE, []);
  return list.find(s => s.active) || list[0] || null;
}
const tombstones = () => new Set(readJson(TOMB_FILE, []));
function saveSeries(series) {
  if (tombstones().has(series.id)) return; // silinmiş seriyi hiçbir arka plan işi geri getiremez
  const list = readJson(SERIES_FILE, []).filter(s => s.id !== series.id && !tombstones().has(s.id));
  list.unshift(series);
  writeJson(SERIES_FILE, list);
}

// Hikâyeye türe uygun dikey kapak fotoğrafı bulur ve kaydeder
const GENRE_COVER_Q = {
  "Korku ve Gerilim": "dark horror cinematic night",
  "Gizem": "mystery fog cinematic",
  "Bilim Kurgu": "sci-fi futuristic neon city",
  "Karanlık Fantastik": "dark fantasy epic castle",
};
async function saveSeriesCover(s, k, variant = 0) {
  const covDir = path.join(ROOT, "assets", "covers");
  fs.mkdirSync(covDir, { recursive: true });
  const setCover = (name) => {
    for (const f of fs.readdirSync(covDir)) {
      if (f.startsWith(s.id + "-") && f !== name) try { fs.unlinkSync(path.join(covDir, f)); } catch {}
    }
    s.cover = "assets/covers/" + name;
    return true;
  };
  // 0) Eski serilerde cover_query_en yok — isim+konudan İngilizce arama terimi üret
  if (!s.cover_query_en && k.gemini) {
    try {
      const r = await generateJson(k.gemini, `Give a short English stock-photo search phrase (3-6 words) that captures this story's poster image.
Story title: "${s.name}"
Concept: ${s.concept || ""}
Return ONLY JSON: {"cover_query_en":""}`);
      if (r?.cover_query_en) s.cover_query_en = r.cover_query_en;
    } catch {}
  }
  // 0b) Kapak için özel sahne tanımı — FLUX/Gemini görselini hikâyeye kilitler
  if (!s.cover_prompt_en && k.gemini) {
    try {
      const r = await generateJson(k.gemini, `Describe ONE vivid cinematic movie-poster scene (max 40 English words) that captures this story's most striking visual — a specific object, place or moment, NOT a generic portrait.
Title: "${s.name}" | Genre: ${s.genre}
Concept: ${s.concept || ""}
World: ${s.world_card_en || ""}
Return ONLY JSON: {"cover_prompt_en":""}`);
      if (r?.cover_prompt_en) s.cover_prompt_en = r.cover_prompt_en;
    } catch {}
  }
  // 1) Hikâyeye özel AI posteri — isim ve konuya birebir uygun
  if (k.gemini) {
    try {
      const img = await generateCoverImage(k.gemini, s);
      if (img?.buf?.length) {
        const name = s.id + "-" + Date.now() + "." + img.ext;
        fs.writeFileSync(path.join(covDir, name), img.buf);
        return setCover(name);
      }
    } catch (e) { logErr("coverAI", e); }
  }
  // 1b) Ücretsiz FLUX kapak — Gemini kotası doluysa devreye girer
  try {
    const img = await generateCoverPollinations(s, variant ? Date.now() % 99999 : s.id.length * 7919);
    const name = s.id + "-" + Date.now() + ".jpg";
    const file = path.join(covDir, name);
    fs.writeFileSync(file, img.buf);
    await stampCoverTitle(file, s.name, 0.86);
    return setCover(name);
  } catch (e) { logErr("coverFLUX", e); }
  // 2) Stok fotoğraf yedeği
  const url = await findCoverPhoto({
    pixabayKey: k.pixabay, pexelsKey: k.pexels,
    variant,
    queries: [
      s.cover_query_en,
      (s.world_card_en || "").split(/\s+/).slice(0, 6).join(" "),
      GENRE_COVER_Q[s.genre] || null,
    ],
  });
  if (!url) return false;
  const name = s.id + "-" + Date.now() + ".jpg";
  const file = path.join(covDir, name);
  await download(url, file);
  await stampCoverTitle(file, s.name);
  return setCover(name);
}

// Her bölüme kendi anını gösteren AI film karesi — stok fotoğraf KULLANILMAZ.
// Gemini image (karakter referanslı) → FLUX yedeği. Başarısız bölüm boş kalır,
// stok görsele sessizce dönülmez; sonradan yeniden üretilebilir.
const epImgRunning = new Set(); // aynı seri için iki eşzamanlı üretim dosyaları çakıştırmasın
async function saveEpisodeImages(s, k, opts = {}) {
  if (epImgRunning.has(s.id)) return { done: 0, failed: [], skipped: true };
  epImgRunning.add(s.id);
  try { return await _saveEpisodeImages(s, k, opts); }
  finally { epImgRunning.delete(s.id); }
}
async function _saveEpisodeImages(s, k, opts = {}) {
  const covDir = path.join(ROOT, "assets", "covers");
  fs.mkdirSync(covDir, { recursive: true });
  const only = opts.number ?? null;
  const need = s.episodes.filter(e =>
    (only == null || e.number === only) &&
    (opts.force || !e.image || !fs.existsSync(path.join(ROOT, e.image))));
  if (!need.length) return { done: 0, failed: [] };
  // 1) Eksik sahne tanımlarını tek Gemini çağrısında üret
  const noPrompt = need.filter(e => !e.image_prompt_en);
  if (noPrompt.length && k.gemini) {
    try {
      const r = await generateEpisodeArtPrompts(k.gemini, s, noPrompt);
      for (const q of r?.prompts || []) {
        const e = s.episodes.find(x => x.number === q.number);
        if (e && q.image_prompt_en) e.image_prompt_en = q.image_prompt_en;
      }
    } catch (e) { logErr("epPrompts", e); }
  }
  // 2) Karakter referans portreleri — seri başına bir kez, görsel tutarlılık için
  try { await aivid.ensureCharacterArt(k, s); } catch (e) { logErr("epCharArt", e); }
  const refFile = (s.characters || []).map(c => c.image).find(f => f && fs.existsSync(f));
  // 3) Bölüm başına AI görseli
  let done = 0; const failed = [];
  for (let i = 0; i < need.length; i++) {
    const e = need[i];
    opts.progress?.(`Bölüm ${e.number} görseli üretiliyor`, i, need.length);
    const base = `ep-${s.id}-${e.number}`;
    let ok = false, saved = null;
    if (k.gemini) {
      try {
        const img = await generateEpisodeImage(k.gemini, s, e, refFile);
        if (img?.buf?.length) {
          saved = base + "-" + Date.now() + "." + img.ext;
          fs.writeFileSync(path.join(covDir, saved), img.buf);
          ok = true;
        }
      } catch (err) { logErr("epImgGemini", err); }
    }
    if (!ok) {
      try {
        saved = base + "-" + Date.now() + ".jpg";
        const seed = (s.id.length * 7919 + e.number * 131 + Date.now()) % 99999;
        const fluxFile = path.join(covDir, saved);
        await aivid.fluxImage(episodeImagePromptCompact(s, e), fluxFile, seed, 832, 832);
        // pollinations köşe damgasını temizle — alttan %7 kırp
        try {
          const tmp = fluxFile + ".tmp.jpg";
          await stampRun(["-y", "-i", fluxFile, "-vf", "crop=iw:floor(ih*0.93/2)*2:0:0", "-q:v", "3", tmp]);
          fs.renameSync(tmp, fluxFile);
        } catch {}
        ok = true;
      } catch (err) { logErr("epImgFlux", err); }
    }
    if (ok) {
      for (const f of fs.readdirSync(covDir)) {
        // bölüm 1'i temizlerken bölüm 10'un dosyasını silme — numaradan sonra sınırlayıcı şart
        if (f.startsWith(base) && (f[base.length] === "-" || f[base.length] === ".") && f !== saved)
          try { fs.unlinkSync(path.join(covDir, f)); } catch {}
      }
      e.image = "assets/covers/" + saved;
      done++;
      saveSeries(s); // her görsel biter bitmez kalıcı olsun — sayfada sırayla belirir
    } else failed.push(e.number);
  }
  return { done, failed };
}

async function api(req, res, url) {
  const p = url.pathname;

  if (p === "/api/state" && req.method === "GET") {
    const k = keys();
    const s = activeSeries();
    return send(res, 200, {
      keys: { gemini: !!k.gemini, pixabay: !!k.pixabay, pexels: !!k.pexels },
      youtube: { configured: !!yt.config(), connected: !!yt.tokens() },
      series: s, settings: readJson(SETTINGS_FILE, {}),
      history: readJson(HISTORY_FILE, []).slice(0, 30),
    });
  }

  if (p === "/api/keys" && req.method === "POST") {
    const b = await body(req);
    const k = keys();
    for (const f of ["gemini", "pixabay", "pexels", "kling_access", "kling_secret", "runway"]) if (b[f]) k[f] = b[f].trim();
    writeJson(KEYS_FILE, k);
    return send(res, 200, { ok: true });
  }

  if (p === "/api/aistatus" && req.method === "GET") {
    const k = keys();
    const providers = [];
    try { if (require("./src/aivid").ltxInstalled()) providers.push("LTX-Video (yerel, ücretsiz)"); } catch {}
    try { if (require("./src/aivid").wangpInstalled()) providers.push("Wan2GP (yerel, ücretsiz)"); } catch {}
    if (k.kling_access && k.kling_secret) providers.push("Kling");
    if (k.runway) providers.push("Runway");
    if (k.gemini) providers.push("Veo (Gemini — ücretli plan gerekir)");
    return send(res, 200, { providers });
  }

  if (p === "/api/schedule" && req.method === "GET") {
    return send(res, 200, loadSched());
  }

  if (p === "/api/promo" && req.method === "GET") {
    const f = featuredToday();
    const file = promoFile(f.genre);
    const img = fs.existsSync(file) && fs.statSync(file).size > 20000
      ? `assets/promo/${path.basename(file)}` : null;
    if (!img) ensurePromoBanner(); // eksikse arka planda üret
    return send(res, 200, { genre: f.genre, img });
  }

  if (p === "/api/errors" && req.method === "GET") {
    let lines = [];
    try { lines = fs.readFileSync(ERR_LOG, "utf8").split("\n").filter(Boolean); } catch {}
    return send(res, 200, { errors: lines.slice(-40) });
  }

  if (p === "/api/schedule" && req.method === "POST") {
    const b = await body(req);
    writeJson(SCHED_FILE, { ...loadSched(), ...b });
    return send(res, 200, { ok: true });
  }

  // Sekme kapatılıp açılınca devam eden üretimi geri bulmak için
  if (p === "/api/jobs/active" && req.method === "GET") {
    let job = null;
    try {
      const files = fs.readdirSync(JOBS_DIR).filter(f => f.endsWith(".json"))
        .map(f => ({ f, m: fs.statSync(path.join(JOBS_DIR, f)).mtimeMs }))
        .sort((a, b) => b.m - a.m);
      for (const x of files) {
        const j = readJob(x.f.replace(/\.json$/, ""));
        if (j && !j.done) { job = { id: j.id, kind: j.kind, title: j.title, series: j.series, pct: j.pct, stage: j.stage }; break; }
      }
    } catch {}
    return send(res, 200, { job });
  }

  if (p === "/api/jobs/cancel" && req.method === "POST") {
    const b = await body(req);
    const j = readJob(b.jobId);
    if (!j) return send(res, 404, { error: "job yok" });
    j.cancel = true;
    writeJob(j);
    return send(res, 200, { ok: true });
  }

  if (p === "/api/settings" && req.method === "POST") {
    const b = await body(req);
    writeJson(SETTINGS_FILE, { ...readJson(SETTINGS_FILE, {}), ...b });
    return send(res, 200, { ok: true });
  }

  // ---- YouTube ----
  if (p === "/api/youtube/config" && req.method === "POST") {
    const b = await body(req);
    let clientId = b.clientId, clientSecret = b.clientSecret;
    if (b.json) {
      try {
        const j = JSON.parse(b.json);
        const w = j.web || j.installed || {};
        clientId = w.client_id || clientId; clientSecret = w.client_secret || clientSecret;
      } catch { return send(res, 400, { error: "JSON okunamadı" }); }
    }
    if (!clientId || !clientSecret) return send(res, 400, { error: "clientId ve clientSecret gerekli" });
    yt.saveConfig(clientId, clientSecret);
    return send(res, 200, { ok: true });
  }

  if (p === "/api/youtube/connect" && req.method === "GET") {
    try {
      const redirect = `${proto(req)}://${req.headers.host}/api/youtube/callback`;
      res.writeHead(302, { Location: yt.authUrl(redirect) });
      return res.end();
    } catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (p === "/api/youtube/callback" && req.method === "GET") {
    const code = url.searchParams.get("code");
    const err = url.searchParams.get("error");
    if (err || !code) {
      res.writeHead(302, { Location: "/#youtube-error" });
      return res.end();
    }
    try {
      await yt.exchangeCode(code, `${proto(req)}://${req.headers.host}/api/youtube/callback`);
      res.writeHead(302, { Location: "/#youtube-connected" });
    } catch {
      res.writeHead(302, { Location: "/#youtube-error" });
    }
    return res.end();
  }

  if (p === "/api/youtube/channel" && req.method === "GET") {
    try { return send(res, 200, await yt.channelInfo()); }
    catch (e) { return send(res, 400, { error: e.message }); }
  }

  if (p === "/api/youtube/disconnect" && req.method === "POST") {
    yt.disconnect();
    return send(res, 200, { ok: true });
  }

  // ---- Seri ----
  if (p === "/api/series/list" && req.method === "GET") {
    const tombs = tombstones();
    return send(res, 200, readJson(SERIES_FILE, []).filter(s => !tombs.has(s.id)));
  }

  if (p === "/api/series/activate" && req.method === "POST") {
    const b = await body(req);
    const list = readJson(SERIES_FILE, []);
    const target = list.find(s => s.id === b.id);
    if (!target) return send(res, 404, { error: "Seri bulunamadı" });
    list.forEach(s => s.active = s.id === b.id);
    writeJson(SERIES_FILE, list);
    return send(res, 200, { ok: true });
  }

  if (p === "/api/series/plan" && req.method === "POST") {
    const b = await body(req);
    const k = keys();
    if (!k.gemini) return send(res, 400, { error: "Önce Ayarlar'dan Gemini API anahtarını kaydet." });
    const j = makeJob({ kind: "plan", title: "Hikâye planı" });
    (async () => {
      try {
        j.progress("Evren ve karakter kartı oluşturuluyor", 20);
        const avoid = readJson(SERIES_FILE, [])
          .map(s => `"${s.name}": ${(s.concept || "").slice(0, 90)}`)
          .filter(x => x.length > 8).join(" | ");
        const series = await createWorldBible(k.gemini, {
          genre: b.genre || "Korku ve Gerilim",
          episodeCount: b.episodeCount || 10,
          episodeSeconds: b.episodeSeconds || 90,
          idea: b.idea || "", language: readJson(SETTINGS_FILE, {}).language || "tr",
          avoid,
        });
        series.id = crypto.randomBytes(8).toString("hex");
        series.active = true; series.approved = false;
        j.progress("Kapak fotoğrafı bulunuyor", 88);
        try { await saveSeriesCover(series, k); } catch {}
        series.createdAt = new Date().toISOString();
        const old = readJson(SERIES_FILE, []);
        old.forEach(s => s.active = false);
        writeJson(SERIES_FILE, old);
        saveSeries(series);
        j.progress("Plan hazır", 100);
        j.result = series; finishJob(j);
        // bölüm görsellerini arka planda doldur
        saveEpisodeImages(series, k).then(ok => { if (ok) saveSeries(series); }).catch(() => {});
      } catch (e) { j.error = e.message; finishJob(j); }
    })();
    return send(res, 200, { jobId: j.id });
  }

  // Seriye devam bölümleri üret — beğenilen hikâye sürsün
  if (p === "/api/series/continue" && req.method === "POST") {
    const b = await body(req);
    const k = keys();
    if (!k.gemini) return send(res, 400, { error: "Gemini API anahtarı eksik." });
    const list = readJson(SERIES_FILE, []);
    const s = list.find(x => x.id === b.seriesId);
    if (!s) return send(res, 404, { error: "Seri bulunamadı" });
    if (productionBusy()) return send(res, 409, { error: "Zaten bir üretim sürüyor — bitince tekrar dene." });
    const j = makeJob({ kind: "plan", title: `${s.name} — devam bölümleri`, series: s.name });
    (async () => {
      try {
        j.progress("Devam bölümleri yazılıyor", 30);
        const eps = await continueSeries(k.gemini, s, Math.min(12, b.count || 5), readJson(SETTINGS_FILE, {}).language || "tr");
        if (!eps.length) throw new Error("Devam bölümleri üretilemedi — tekrar dene.");
        s.episodes.push(...eps);
        s.targetEpisodes = s.episodes.length;
        saveSeries(s);
        saveEpisodeImages(s, k).then(ok => { if (ok) saveSeries(s); }).catch(() => {});
        j.progress("Devam hazır", 100);
        j.result = { added: eps.length }; finishJob(j);
      } catch (e) { j.error = e.message; finishJob(j); }
    })();
    return send(res, 200, { jobId: j.id });
  }

  // Seriyi ve tüm dosyalarını sil
  if (p === "/api/series/delete" && req.method === "POST") {
    const b = await body(req);
    const list = readJson(SERIES_FILE, []);
    const s = list.find(x => x.id === b.seriesId);
    if (!s) return send(res, 404, { error: "Seri bulunamadı" });
    if (productionBusy()) return send(res, 409, { error: "Üretim sürüyor — bitince tekrar dene." });
    const tombs = readJson(TOMB_FILE, []);
    if (!tombs.includes(s.id)) writeJson(TOMB_FILE, [...tombs, s.id].slice(-200));
    writeJson(SERIES_FILE, list.filter(x => x.id !== s.id));
    // kapak, bölüm görselleri ve üretilmiş videoları temizle
    try {
      const covDir = path.join(ROOT, "assets", "covers");
      for (const f of fs.readdirSync(covDir)) {
        if (f.startsWith(s.id + "-") || f.startsWith("ep-" + s.id + "-")) fs.unlinkSync(path.join(covDir, f));
      }
    } catch {}
    for (const e of s.episodes || []) {
      if (e.file) try { fs.unlinkSync(path.join(OUT_ROOT, e.file)); } catch {}
    }
    return send(res, 200, { ok: true });
  }

  // Bölüm detayı — modal için: meta + üretilmişse tam hikâye metni
  if (p === "/api/episode/detail" && req.method === "GET") {
    const s = readJson(SERIES_FILE, []).find(x => x.id === url.searchParams.get("seriesId"));
    if (!s) return send(res, 404, { error: "Seri bulunamadı" });
    const e = s.episodes.find(x => x.number === +url.searchParams.get("number"));
    if (!e) return send(res, 404, { error: "Bölüm bulunamadı" });
    let text = null, sceneCount = 0, estSec = null;
    try {
      const ep = JSON.parse(fs.readFileSync(path.join(OUT_ROOT, `${s.id}-ep${e.number}`, "episode.json"), "utf8"));
      text = (ep.scenes || []).map(sc => sc.narration_or_dialogue).filter(Boolean).join("\n\n");
      sceneCount = (ep.scenes || []).length;
      estSec = Math.round((ep.scenes || []).reduce((a, sc) => a + (sc.duration || 0), 0));
    } catch {}
    return send(res, 200, {
      number: e.number, title: e.title, synopsis: e.synopsis || e.summary || "",
      hook: e.hook || "", cliffhanger: e.cliffhanger || "",
      status: e.status || "", produced: !!e.file, file: e.file || null, image: e.image || null,
      text, sceneCount, estSec,
      characters: s.characters || [], world: s.world_card_en || "",
      genre: s.genre, seriesName: s.name, episodeSeconds: s.episodeSeconds || null,
    });
  }

  // Bölüm/kapak görselleri yalnızca hikâye üretim akışında otomatik üretilir —
  // yeniden üretme arayüzü ve endpoint'leri kaldırıldı (kayıt/dosyalara dokunulmaz).

  if (p === "/api/series/approve" && req.method === "POST") {
    const b = await body(req);
    const s = (readJson(SERIES_FILE, []).find(x => x.id === b.seriesId)) || activeSeries();
    if (!s) return send(res, 400, { error: "Seri yok" });
    s.approved = true;
    saveSeries(s);
    return send(res, 200, { ok: true });
  }

  if (p === "/api/series/update" && req.method === "POST") {
    const b = await body(req);
    const s = activeSeries();
    if (!s) return send(res, 400, { error: "Aktif seri yok" });
    Object.assign(s, b);
    saveSeries(s);
    return send(res, 200, { ok: true });
  }

  if (p === "/api/episode/produce" && req.method === "POST") {
    const b = await body(req);
    const k = keys();
    if (!k.gemini) return send(res, 400, { error: "Gemini API anahtarı eksik." });
    if (!k.pixabay && !k.pexels) return send(res, 400, { error: "Pixabay veya Pexels anahtarı gerekli." });
    const allSeries = readJson(SERIES_FILE, []);
    const s = b.seriesId ? allSeries.find(x => x.id === b.seriesId) : activeSeries();
    if (!s) return send(res, 400, { error: "Seri bulunamadı" });
    // Sıralama asla bozulmaz: yalnızca dosyası olmayan ilk bölüm üretilebilir
    const nextEp = s.episodes.find(e => !e.file);
    if (!nextEp) return send(res, 400, { error: "Seri tamamlandı — tüm bölümler üretildi." });
    if (b.number && b.number !== nextEp.number) {
      const done = s.episodes.find(e => e.number === b.number && e.file);
      return send(res, 400, { error: done ? `Bölüm ${b.number} zaten üretildi.` : `Sıralama bozulamaz — önce Bölüm ${nextEp.number} üretilmeli.` });
    }
    const epNum = nextEp.number;
    const episode = nextEp;
    if (productionBusy()) return send(res, 409, { error: "Zaten bir üretim sürüyor — bitince tekrar dene." });
    const j = makeJob({ kind: "episode", title: `${s.name} — Bölüm ${epNum}`, series: s.name });
    const settings = { language: "tr", captions: true, ...readJson(SETTINGS_FILE, {}), extraInstruction: b.instruction || "" };
    (async () => {
      try {
        const result = await produceEpisode({ keys: k, series: s, episode, settings, job: j });
        if (!videoOk(result)) throw new Error("Üretilen video bozuk çıktı — tekrar dene.");
        episode.file = result.fileName; episode.title = result.title; episode.status = "Üretildi";
        episode.producedAt = new Date().toISOString();
        saveSeries(s);
        const hist = readJson(HISTORY_FILE, []);
        hist.unshift({ ...result, series: s.name, seriesId: s.id, episode: epNum, date: new Date().toISOString(), uploaded: false, durationMs: Date.now() - j.startedAt });
        writeJson(HISTORY_FILE, hist.slice(0, 60));
        await maybeAutoUpload(result, settings, hist[0]);
        j.result = result; finishJob(j);
      } catch (e) { j.error = e.message; finishJob(j); }
    })();
    return send(res, 200, { jobId: j.id });
  }

  if (p === "/api/single/produce" && req.method === "POST") {
    const b = await body(req);
    const k = keys();
    if (!k.gemini) return send(res, 400, { error: "Gemini API anahtarı eksik." });
    if (!k.pixabay && !k.pexels) return send(res, 400, { error: "Pixabay veya Pexels anahtarı gerekli." });
    if (productionBusy()) return send(res, 409, { error: "Zaten bir üretim sürüyor — bitince tekrar dene." });
    const j = makeJob({ kind: "single", title: "Tekli video" });
    (async () => runSingleJob(j, k, b))();
    return send(res, 200, { jobId: j.id });
  }

  if (p === "/api/episode/upload" && req.method === "POST") {
    const b = await body(req);
    const hist = readJson(HISTORY_FILE, []);
    const item = hist.find(h => h.fileName === b.fileName);
    if (!item) return send(res, 400, { error: "Video bulunamadı" });
    const j = makeJob({ kind: "upload", title: "YouTube yükleme" });
    (async () => {
      try {
        j.progress("YouTube'a yükleniyor", 40);
        const id = await yt.uploadVideo({
          file: path.join(OUT_ROOT, item.fileName), title: item.title,
          description: item.description, tags: item.tags,
          privacy: readJson(SETTINGS_FILE, {}).privacy || b.privacy || "private", madeForKids: readJson(SETTINGS_FILE, {}).madeForKids === true,
        });
        item.uploaded = true; item.youtubeId = id; item.uploadedAt = new Date().toISOString();
        writeJson(HISTORY_FILE, hist);
        j.progress("Yüklendi", 100);
        j.result = { youtubeId: id, url: "https://youtube.com/shorts/" + id }; finishJob(j);
      } catch (e) { j.error = e.message; finishJob(j); }
    })();
    return send(res, 200, { jobId: j.id });
  }

  // ---- Depolama yönetimi ----
  if (p === "/api/storage" && req.method === "GET") {
    try { storage.sweep(); } catch (e) { logErr("sweep", e); }
    return send(res, 200, storage.storageStats());
  }
  if (p === "/api/storage/clean" && req.method === "POST") {
    const r = storage.manualClean();
    return send(res, 200, r);
  }
  if (p === "/api/notifications" && req.method === "GET") {
    return send(res, 200, storage.pendingNotices());
  }
  if (p === "/api/notifications/confirm" && req.method === "POST") {
    const b = await body(req);
    return send(res, 200, storage.confirmCleanup(b.id));
  }
  if (p === "/api/notifications/dismiss" && req.method === "POST") {
    const b = await body(req);
    return send(res, 200, storage.dismissNotice(b.id));
  }

  if (p.startsWith("/api/jobs/") && req.method === "GET") {
    const j = readJob(p.split("/").pop());
    if (!j) return send(res, 404, { error: "job yok" });
    // Bekçi: 15 dk'dır ilerleme yazılmayan iş ölü sayılır
    if (!j.done && Date.now() - fs.statSync(jobFile(j.id)).mtimeMs > 15 * 60 * 1000) {
      j.done = true; j.error = "Üretim yanıt vermiyor — zaman aşımı."; writeJob(j);
    }
    return send(res, 200, { ...j, avgMs: avgProductionMs() });
  }

  if (p === "/api/history/delete" && req.method === "POST") {
    const b = await body(req);
    let hist = readJson(HISTORY_FILE, []);
    const item = hist.find(h => h.fileName === b.fileName);
    if (item && !item.keepFile) {
      try { fs.unlinkSync(path.join(OUT_ROOT, item.fileName)); } catch {}
    }
    hist = hist.filter(h => h.fileName !== b.fileName);
    writeJson(HISTORY_FILE, hist);
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: "endpoint yok: " + p });
}


// Tekli video üretim gövdesi — endpoint ve zamanlayıcı ortak kullanır
async function runSingleJob(j, k, opts = {}) {
  const settings = { language: "tr", captions: true, ...readJson(SETTINGS_FILE, {}) };
  try {
    j.progress("Senaryo yazılıyor", 5);
    const scenes = await createSingleScenes(k.gemini, {
      category: opts.category || settings.category || "İlginç Bilgiler", tone: opts.tone || "Otomatik",
      seconds: opts.seconds || 45, idea: opts.idea || "", language: settings.language,
    });
    const series = { id: "single-" + j.id, name: scenes.title.replace(/[^\wçğıöşüÇĞİÖŞÜ -]/g, "").slice(0, 30) || "Tekli Video", genre: opts.category, episodes: [{ number: 1 }] };
    settings.singleScenes = scenes;
    const result = await produceEpisode({ keys: k, series, episode: series.episodes[0], settings, job: j });
    if (!videoOk(result)) throw new Error("Üretilen video bozuk çıktı — tekrar dene.");
    const hist = readJson(HISTORY_FILE, []);
    hist.unshift({ ...result, series: "Tekli video", seriesId: series.id, episode: 0, date: new Date().toISOString(), uploaded: false, durationMs: Date.now() - j.startedAt });
    writeJson(HISTORY_FILE, hist.slice(0, 60));
    await maybeAutoUpload(result, settings, hist[0]);
    j.result = result;
  } catch (e) { j.error = e.message; }
  finishJob(j);
}

// ---------- Otomatik zamanlayıcı ----------
const SCHED_FILE = path.join(DATA, "schedule.json");
function loadSched() { return readJson(SCHED_FILE, { enabled: false, times: ["12:30", "19:30"] }); }
const schedRan = new Set();
setInterval(async () => {
  const sc = loadSched();
  if (!sc.enabled) return;
  const now = new Date();
  const hhmm = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  const stamp = now.toDateString() + " " + hhmm;
  if (!sc.times.includes(hhmm) || schedRan.has(stamp)) return;
  schedRan.add(stamp);
  const k = keys();
  if (!k.gemini || (!k.pixabay && !k.pexels)) return;
  if (productionBusy()) return;
  if (sc.mode === "single") {
    const j = makeJob({ kind: "single", title: "Tekli video" });
    runSingleJob(j, k, {});
    return;
  }
  const s = activeSeries();
  if (!s || !s.approved) return;
  const ep = s.episodes.find(e => !e.file);
  if (!ep) return;
  const j = makeJob({ kind: "episode", title: `${s.name} — Bölüm ${ep.number}`, series: s.name });
  const sSettings = { language: "tr", captions: true, ...readJson(SETTINGS_FILE, {}) };
  try {
    const result = await produceEpisode({ keys: k, series: s, episode: ep, settings: sSettings, job: j });
    if (!videoOk(result)) throw new Error("Üretilen video bozuk çıktı — tekrar dene.");
    ep.file = result.fileName; ep.title = result.title; ep.status = "Üretildi";
    ep.producedAt = new Date().toISOString();
    saveSeries(s);
    const hist = readJson(HISTORY_FILE, []);
    hist.unshift({ ...result, series: s.name, seriesId: s.id, episode: ep.number, date: new Date().toISOString(), uploaded: false, durationMs: Date.now() - j.startedAt });
    writeJson(HISTORY_FILE, hist.slice(0, 60));
    await maybeAutoUpload(result, sSettings, hist[0]);
    j.result = result;
  } catch (e) { j.error = e.message; }
  finishJob(j);
}, 30000);

function proto(req) {
  return req.headers["x-forwarded-proto"] || "http";
}

// ---- Öne çıkan banner: günün türüne göre FLUX ile geniş banner üretilir ----
const PROMO_DIR = path.join(ROOT, "assets", "promo");
const FEATURED = [
  { genre: "Korku ve Gerilim", en: "dark horror corridor, shadowy silhouette figure in fog, flickering cold light, dread atmosphere" },
  { genre: "Gizem", en: "noir mystery scene, detective evidence board with red strings, rainy window, dim lamp light" },
  { genre: "Bilim Kurgu", en: "futuristic sci-fi megacity panorama at dusk, neon lights, spacecraft in sky, epic scale" },
  { genre: "Karanlık Fantastik", en: "dark enchanted forest, glowing magical mist between twisted trees, ethereal light rays" },
];
const featuredToday = () => FEATURED[Math.floor(Date.now() / 86400000) % FEATURED.length];
const promoSlug = g => g.toLowerCase().replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "");
const promoFile = g => path.join(PROMO_DIR, `banner-${promoSlug(g)}.jpg`);
async function ensurePromoBanner() {
  const f = featuredToday();
  const file = promoFile(f.genre);
  if (fs.existsSync(file) && fs.statSync(file).size > 20000) return;
  try {
    fs.mkdirSync(PROMO_DIR, { recursive: true });
    const prompt = `Wide cinematic banner image, horizontal 2:1 film still. Scene: ${f.en}. Dramatic movie lighting, atmospheric depth, high detail, film grain. No text, no letters, no watermark.`;
    await aivid.fluxImage(prompt, file, 7331, 1280, 640);
  } catch (e) { logErr("promoBanner", e); }
}

async function handler(req, res) {
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith("/api/")) {
    api(req, res, url).catch(e => send(res, 500, { error: e.message }));
    return;
  }
  if (url.pathname.startsWith("/media/")) {
    const file = path.join(OUT_ROOT, decodeURIComponent(url.pathname.slice(7)));
    if (!file.startsWith(OUT_ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    return serveFile(res, file, req);
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    return res.end("not found");
  }
  serveFile(res, file, req);
}

if (require.main === module) {
  const server = http.createServer((req, res) => { handler(req, res).catch(e => { try { send(res, 500, { error: e.message }); } catch {} }); });
  server.listen(PORT, () => console.log(`MagicStory: http://localhost:${PORT}`));
  // Yayın sonrası depolama süpürmesi: açılışta + 6 saatte bir
  try { storage.sweep(); } catch (e) { logErr("sweep", e); }
  setInterval(() => { try { storage.sweep(); } catch (e) { logErr("sweep", e); } }, 6 * 3600 * 1000);
  // Kapağı olmayan serilere arka planda kapak fotoğrafı çek
  setTimeout(async () => {
    try {
      const k = keys();
      const list = readJson(SERIES_FILE, []);
      let changed = false;
      for (const s of list) {
        const coverPath = s.cover?.startsWith("assets/") ? path.join(ROOT, s.cover)
          : s.cover ? path.join(OUT_ROOT, s.cover) : null;
        if (!(coverPath && fs.existsSync(coverPath))) {
          if (s.cover) s.cover = undefined;
          try { if (await saveSeriesCover(s, k)) changed = true; } catch {}
        }
        // eksik bölüm görselleri kapak olsa da doldurulur
        try { const r = await saveEpisodeImages(s, k); if (r?.done) changed = true; } catch {}
      }
      if (changed) {
        // backfill sırasında silinen/eski kopya kalmasın — güncel dosyayla birleştir
        const tombs = tombstones();
        const byId = new Map(list.map(s => [s.id, s]));
        const merged = readJson(SERIES_FILE, [])
          .map(s => (byId.has(s.id) && !tombs.has(s.id)) ? byId.get(s.id) : s)
          .filter(s => !tombs.has(s.id));
        writeJson(SERIES_FILE, merged);
      }
      try { await ensurePromoBanner(); } catch {}
    } catch (e) { logErr("coverBackfill", e); }
  }, 5000);
}
module.exports = handler;
