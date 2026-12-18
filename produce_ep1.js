// Bölüm 1'i sunucudan bağımsız, görünür loglarla üretir (endpoint mantığının aynası).
const fs = require("fs");
const { produceEpisode } = require("./src/pipeline");
const readJson = f => JSON.parse(fs.readFileSync(f, "utf8"));
const writeJson = (f, d) => fs.writeFileSync(f, JSON.stringify(d, null, 1));

const keys = readJson("data/keys.json");
const settings = { language: "tr", captions: true, ...readJson("data/settings.json") };
const allSeries = readJson("data/series.json");
const s = allSeries.find(x => x.id === "c74c2a2fa2f338e2");
const episode = s.episodes.find(e => !e.file);
if (!episode) { console.log("Bölüm yok — seri tamamlanmış."); process.exit(0); }
const epNum = episode.number;
console.log(`Üretim başlıyor: ${s.name} — Bölüm ${epNum} (${new Date().toISOString()})`);

const t0 = Date.now();
const job = {
  id: "cli-" + Date.now(),
  progress(label, pct) {
    console.log(`[${((Date.now() - t0) / 60000).toFixed(1)}dk] %${pct} ${label}`);
  },
  isCancelled() { return false; },
};

function videoOk(r) {
  try { return r && r.fileName && fs.statSync(require("path").join("data/output", r.fileName)).size > 500000; }
  catch { return false; }
}

(async () => {
  try {
    const result = await produceEpisode({ keys, series: s, episode, settings, job });
    if (!videoOk(result)) throw new Error("Üretilen video bozuk çıktı.");
    episode.file = result.fileName; episode.title = result.title; episode.status = "Üretildi";
    episode.producedAt = new Date().toISOString();
    writeJson("data/series.json", allSeries);
    const hist = readJson("data/history.json");
    hist.unshift({ ...result, series: s.name, seriesId: s.id, episode: epNum, date: new Date().toISOString(), uploaded: false, durationMs: Date.now() - t0 });
    writeJson("data/history.json", hist.slice(0, 60));
    console.log("BAŞARILI:", result.fileName, `(${((Date.now() - t0) / 60000).toFixed(1)}dk)`);
  } catch (e) {
    console.log("HATA:", e.message);
    process.exitCode = 1;
  }
})();
