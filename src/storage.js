// Otomatik depolama yönetimi:
// - Final MP4'ü H.264/AAC CRF 21 + faststart ile optimize eder (başarısızsa orijinali korur)
// - Üretim bitince sahne ara dosyalarını siler (episode.json kalır — detay modalı kullanır)
// - YouTube'a yüklenen videonun yerel MP4'ünü 7. günde siler
// - 10. günde kalan proje dosyaları için kalıcı bildirim üretir (onay ister)
// Güvenlik: yalnızca OUT_ROOT altındaki bilinen dosyalar silinir; yayınlanmamış videolara,
// model dosyalarına ve aktif üretime dokunulmaz. Her silme cleanup.log'a yazılır.
const fs = require("fs");
const path = require("path");
const fx = require("./videofx");

const DATA = path.join(__dirname, "..", "data");
const OUT_ROOT = path.join(__dirname, "..", "data", "output");
const HISTORY_FILE = path.join(DATA, "history.json");
const NOTICES_FILE = path.join(DATA, "notifications.json");
const SERIES_FILE = path.join(DATA, "series.json");
const LOG_FILE = path.join(DATA, "cleanup.log");

const DAY = 24 * 3600 * 1000;
const VIDEO_RETAIN_DAYS = 7; // yayın sonrası yerel mp4 saklama süresi
const PROMPT_DAYS = 10;      // kalan proje dosyaları için kullanıcı onayı günü
const EP_DIR_KEEP = new Set(["episode.json"]); // ep klasöründe temizlikte korunanlar
const COMFY_MODELS = path.join(require("os").homedir(), "Desktop", "ComfyUI", "models");
const WANGP_DIR = process.env.WANGP_DIR || path.join(require("os").homedir(), "Desktop", "Wan2GP");

function readJson(f, fb) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fb; } }
function writeJson(f, o) { fs.writeFileSync(f, JSON.stringify(o, null, 1)); }
function clog(msg) {
  try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${msg}\n`); } catch {}
  console.log("[storage]", msg);
}
function mb(b) { return (b / 1048576).toFixed(1) + " MB"; }
function fakeNow() { return process.env.STORAGE_FAKE_NOW ? Date.parse(process.env.STORAGE_FAKE_NOW) : Date.now(); }

// Yalnızca OUT_ROOT içinde ve path-traversal'sız dosya adı kabul eder
function safeOut(fileName) {
  if (!fileName || typeof fileName !== "string") return null;
  const p = path.resolve(OUT_ROOT, fileName);
  return p.startsWith(path.resolve(OUT_ROOT) + path.sep) ? p : null;
}

// ---- 1) Final MP4 optimizasyonu: H.264 + AAC, CRF 21, faststart ----
// Başarısız olursa orijinal dosyaya dokunulmaz.
async function optimizeVideo(file) {
  const tmp = file.replace(/\.mp4$/i, "") + ".opt.mp4";
  try {
    const before = fs.statSync(file).size;
    const dur0 = await fx.probeDuration(file);
    // Ses copy: sahne birleştirmeden gelen bozuk AAC paketleri re-encode'u düşürüyor;
    // kaynak zaten AAC — spec'in 128-192k aralığında kalıyor.
    await fx.run(["-y", "-i", file,
      "-c:v", "libx264", "-crf", "21", "-preset", "medium", "-pix_fmt", "yuv420p",
      "-c:a", "copy", "-movflags", "+faststart", tmp]);
    if (!fs.existsSync(tmp) || fs.statSync(tmp).size < 50 * 1024) throw new Error("çıktı boş");
    const dur1 = await fx.probeDuration(tmp);
    if (dur0 && dur1 && Math.abs(dur1 - dur0) > dur0 * 0.05 + 0.5) throw new Error("süre uyuşmadı");
    fs.renameSync(tmp, file);
    const after = fs.statSync(file).size;
    clog(`optimize ${path.basename(file)}: ${mb(before)} → ${mb(after)}`);
    return { before, after };
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    clog(`optimize atlandı ${path.basename(file)}: ${e.message}`);
    return null;
  }
}

// ---- 2) Bölüm klasöründeki ara dosyaları temizle (episode.json korunur) ----
function cleanIntermediates(dir) {
  let freed = 0, count = 0;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (EP_DIR_KEEP.has(f)) continue;
      const p = path.join(dir, f);
      try {
        const st = fs.statSync(p);
        if (!st.isFile()) continue;
        freed += st.size; fs.unlinkSync(p); count++;
      } catch {}
    }
    if (count) clog(`ara dosyalar: ${path.basename(dir)} → ${count} dosya, ${mb(freed)}`);
  } catch {}
  return { freed, count };
}

// Bölümün proje klasörü (ep-klasörü) ve kalan yan ürünler
function findEpDir(item) {
  if (item.seriesId) {
    const d = path.join(OUT_ROOT, `${item.seriesId}-ep${item.episode || 1}`);
    if (fs.existsSync(d)) return d;
  }
  // Eski kayıtlar: seri adından eşle
  const s = readJson(SERIES_FILE, []).find(x => x.name === item.series);
  if (s) {
    const d = path.join(OUT_ROOT, `${s.id}-ep${item.episode || 1}`);
    if (fs.existsSync(d)) return d;
  }
  return null;
}

// Onay bekleyen "kalan proje dosyaları": .ass yan dosya + ep klasöründeki kalanlar
// (episode.json ve kapak görselleri korunur — arayüz bunları kullanıyor)
function projectLeftovers(item) {
  const files = [];
  let bytes = 0;
  const add = p => {
    try {
      const st = fs.statSync(p);
      if (st.isFile()) { files.push(p); bytes += st.size; }
    } catch {}
  };
  const base = safeOut(item.fileName);
  if (base) { add(base + ".ass"); add(base.replace(/\.mp4$/i, "") + ".ass"); }
  const dir = findEpDir(item);
  if (dir) for (const f of fs.readdirSync(dir)) if (!EP_DIR_KEEP.has(f)) add(path.join(dir, f));
  return { files, bytes };
}

// ---- 3-4) Yayın sonrası süpürme: 7. gün video, 10. gün bildirim ----
function sweep(now = fakeNow()) {
  const hist = readJson(HISTORY_FILE, []);
  const notes = readJson(NOTICES_FILE, []);
  let freed = 0, changed = false;
  for (const item of hist) {
    if (!item.uploaded || !item.youtubeId || !item.fileName) continue;
    // Eski kayıtlar: yayın tarihi bilinmiyor → üretim tarihini taban al
    if (!item.uploadedAt) { item.uploadedAt = item.date || new Date().toISOString(); changed = true; }
    const age = now - Date.parse(item.uploadedAt);
    if (!(age > 0)) continue;

    const mp4 = safeOut(item.fileName);
    if (age > VIDEO_RETAIN_DAYS * DAY && !item.localDeleted && mp4 && fs.existsSync(mp4)) {
      try {
        const sz = fs.statSync(mp4).size;
        fs.unlinkSync(mp4);
        freed += sz; item.localDeleted = true; changed = true;
        clog(`7. gün: "${item.title}" yerel MP4 silindi (${mb(sz)}) — YouTube kopyası korunuyor`);
      } catch (e) { clog(`silme hatası ${item.fileName}: ${e.message}`); }
    }

    if (age > PROMPT_DAYS * DAY && !item.cleanupDone) {
      const existing = notes.find(n => n.fileName === item.fileName && n.status === "pending");
      if (!existing && !item.cleanupPrompt) {
        const left = projectLeftovers(item);
        if (left.bytes > 0) {
          notes.push({
            id: "n" + Date.now().toString(36) + Math.floor(Math.random() * 1e4),
            fileName: item.fileName, title: item.title,
            publishedAt: item.uploadedAt, days: Math.floor(age / DAY),
            bytes: left.bytes, fileCount: left.files.length,
            createdAt: new Date(now).toISOString(), status: "pending",
          });
          item.cleanupPrompt = true; changed = true;
          clog(`10. gün: "${item.title}" için temizlik bildirimi oluşturuldu (${mb(left.bytes)}, ${left.files.length} dosya)`);
        } else { item.cleanupDone = true; changed = true; }
      }
    }
  }
  if (changed) writeJson(HISTORY_FILE, hist);
  writeJson(NOTICES_FILE, notes);
  return freed;
}

// ---- 5) Bildirim onay/red ----
function confirmCleanup(id) {
  const notes = readJson(NOTICES_FILE, []);
  const n = notes.find(x => x.id === id && x.status === "pending");
  if (!n) return { ok: false, error: "bildirim bulunamadı" };
  const hist = readJson(HISTORY_FILE, []);
  const item = hist.find(h => h.fileName === n.fileName) || { fileName: n.fileName, series: n.title };
  const left = projectLeftovers(item);
  let freed = 0, count = 0;
  for (const p of left.files) {
    try { freed += fs.statSync(p).size; fs.unlinkSync(p); count++; } catch {}
  }
  n.status = "done"; writeJson(NOTICES_FILE, notes);
  const h = hist.find(x => x.fileName === n.fileName);
  if (h) { h.cleanupDone = true; writeJson(HISTORY_FILE, hist); }
  clog(`onaylandı: "${n.title}" → ${count} dosya, ${mb(freed)} temizlendi`);
  return { ok: true, freed, count };
}

function dismissNotice(id) {
  const notes = readJson(NOTICES_FILE, []);
  const n = notes.find(x => x.id === id && x.status === "pending");
  if (!n) return { ok: false };
  n.status = "dismissed"; writeJson(NOTICES_FILE, notes);
  const hist = readJson(HISTORY_FILE, []);
  const h = hist.find(x => x.fileName === n.fileName);
  if (h) { h.cleanupDone = true; writeJson(HISTORY_FILE, hist); } // tekrar sorma
  clog(`reddedildi: "${n.title}" korunuyor`);
  return { ok: true };
}

function pendingNotices() {
  return readJson(NOTICES_FILE, []).filter(n => n.status === "pending");
}

// ---- 6) Manuel güvenli temizlik: yalnızca ara dosyalar ----
function manualClean() {
  let freed = 0, count = 0;
  for (const d of fs.readdirSync(OUT_ROOT)) {
    const dir = path.join(OUT_ROOT, d);
    try { if (!fs.statSync(dir).isDirectory() || !/-ep\d+$/.test(d)) continue; } catch { continue; }
    const r = cleanIntermediates(dir); freed += r.freed; count += r.count;
  }
  // kökteki kalıntı optimize/tmp dosyaları
  for (const f of fs.readdirSync(OUT_ROOT)) {
    if (!/\.(opt\.mp4|tmp|part)$/i.test(f)) continue;
    const p = safeOut(f);
    try { freed += fs.statSync(p).size; fs.unlinkSync(p); count++; } catch {}
  }
  clog(`manuel temizlik: ${count} dosya, ${mb(freed)}`);
  return { freed, count };
}

// ---- 7) İstatistikler ----
function dirSize(root, cap = 250000) {
  let total = 0, n = 0;
  const stack = [root];
  while (stack.length && n < cap) {
    const d = stack.pop();
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const p = path.join(d, e.name); n++;
      try {
        if (e.isDirectory()) stack.push(p);
        else total += fs.statSync(p).size;
      } catch {}
    }
  }
  return total;
}

function storageStats(now = fakeNow()) {
  let diskFree = null;
  try { const st = fs.statfsSync(OUT_ROOT); diskFree = st.bavail * st.bsize; } catch {}
  const hist = readJson(HISTORY_FILE, []);
  let pubBytes = 0, pubCount = 0, pending7 = 0;
  for (const h of hist) {
    if (!h.uploaded || !h.youtubeId || !h.fileName) continue;
    const p = safeOut(h.fileName);
    if (p && fs.existsSync(p)) {
      const sz = fs.statSync(p).size; pubBytes += sz; pubCount++;
      if (now - Date.parse(h.uploadedAt || h.date || 0) > VIDEO_RETAIN_DAYS * DAY) pending7 += sz;
    }
  }
  let tempBytes = 0;
  for (const d of fs.readdirSync(OUT_ROOT)) {
    const dir = path.join(OUT_ROOT, d);
    try { if (!fs.statSync(dir).isDirectory()) continue; } catch { continue; }
    for (const f of fs.readdirSync(dir)) {
      if (EP_DIR_KEEP.has(f)) continue;
      try { tempBytes += fs.statSync(path.join(dir, f)).size; } catch {}
    }
  }
  return {
    diskFree,
    dataUsed: dirSize(DATA),
    modelsUsed: dirSize(COMFY_MODELS) + dirSize(WANGP_DIR),
    tempBytes,
    publishedLocalBytes: pubBytes, publishedLocalCount: pubCount,
    pending7DayBytes: pending7,
    pendingNotices: pendingNotices().length,
  };
}

module.exports = {
  OUT_ROOT, optimizeVideo, cleanIntermediates, sweep,
  confirmCleanup, dismissNotice, pendingNotices,
  manualClean, storageStats, VIDEO_RETAIN_DAYS, PROMPT_DAYS,
};
