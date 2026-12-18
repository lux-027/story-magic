// Bölüm üretim hattı: sahne JSON → TTS → stok klip → FFmpeg → altyazı → final
const fs = require("fs");
const path = require("path");
const { synthesize } = require("./tts");
const { findClip, download } = require("./stock");
const fx = require("./videofx");
const { createEpisodeScenes } = require("./gemini");
const { logStage } = require("./logger");
const aivid = require("./aivid");

const OUT_ROOT = path.join(__dirname, "..", "data", "output");

async function produceEpisode({ keys, series, episode, settings, job }) {
  const log = (stage, pct) => { job.progress(stage, pct); logStage(`${series.id}-ep${episode.number} ${pct}% ${stage}`); };
  const dir = path.join(OUT_ROOT, `${series.id}-ep${episode.number}`);
  fs.mkdirSync(dir, { recursive: true });

  log("Sahne senaryosu yazılıyor", 5);
  let ep;
  if (settings.singleScenes) {
    ep = settings.singleScenes;
  } else {
    ep = await createEpisodeScenes(keys.gemini, series, episode, settings.extraInstruction, settings.language);
  }
  fs.writeFileSync(path.join(dir, "episode.json"), JSON.stringify(ep, null, 2));
  job.episodeMeta = ep;

  const voice = settings.voice || (settings.language === "en" ? "en-US-ChristopherNeural" : "tr-TR-EmelNeural");
  const sceneFiles = [];
  const allWords = [];
  let offset = 0;

  // AI video modu: karakter portreleri bir kez üretilir, sahneler AI kare + canlandırma
  const aiMode = settings.videoMode !== "stock";
  const vmode = settings.videoMode || "auto";
  // Yerel Wan2GP kuruluysa sahneler toplu üretilir — model bir kez yüklenir
  const localBatch = aiMode && vmode !== "kenburns" && aivid.wangpInstalled();
  if (aiMode) {
    try { await aivid.ensureCharacterArt(keys, series); } catch (e) { logStage("karakter artı atlandı: " + e.message); }
  }

  // Yerel toplu üretim hazırlığı: tüm sahnelerin sesi + QC'li karesi, sonra tek WanGP koşusu
  const prepared = new Array(ep.scenes.length).fill(null);
  if (localBatch) {
    for (let i = 0; i < ep.scenes.length; i++) {
      if (job.isCancelled && job.isCancelled()) throw new Error("İptal edildi");
      const sc = ep.scenes[i];
      const base = `scene${sc.scene_id || i + 1}`;
      log(`Sahne ${i + 1}/${ep.scenes.length}: ses + AI kare`, 10 + Math.round((i / ep.scenes.length) * 30));
      const audioPath = path.join(dir, base + ".mp3");
      const { words } = await synthesize(sc.narration_or_dialogue, voice, sc.voice_emotion, audioPath, settings.rate);
      const audioDur = (await fx.probeDuration(audioPath)) || sc.duration || 8;
      const dur = Math.max(2.5, audioDur);
      for (const w of words) allWords.push({ word: w.word, start: w.start + offset, end: w.end + offset });
      offset += dur;
      const { keyImg, motionPrompt } = await aivid.prepKeyframe(keys, series, sc, i, dir, job.isCancelled);
      prepared[i] = { audioPath, dur, keyImg, motionPrompt };
    }
    const tasks = prepared.map((p, i) => ({ img: p.keyImg, prompt: p.motionPrompt, seconds: p.dur, out: path.join(dir, `ai${i + 1}.raw.mp4`) }));
    log(`Sahneler yerel AI video ile canlandırılıyor (${tasks.length} sahne)`, 45);
    await aivid.wangpBatch(tasks, dir, job.isCancelled,
      (total, done) => log(`AI video üretiliyor: ${done}/${total} sahne`, 45 + Math.round((done / total) * 25)));
    let produced = 0;
    for (let i = 0; i < tasks.length; i++) {
      if (tasks[i].file) {
        const v = path.join(dir, `scene${ep.scenes[i].scene_id || i + 1}-v.mp4`);
        await fx.normalizeClip(tasks[i].file, v, prepared[i].dur);
        prepared[i].videoPath = v;
        produced++;
      } else logStage(`sahne ${i + 1}: wan2gp çıktı üretmedi`);
    }
    if (!produced) throw new Error("Yerel AI video üretimi başarısız — hiçbir sahne üretilemedi (Wan2GP hatası).");
    logStage(`wan2gp: ${produced}/${tasks.length} sahne üretildi`);
  }

  for (let i = 0; i < ep.scenes.length; i++) {
    if (job.isCancelled && job.isCancelled()) throw new Error("İptal edildi");
    const sc = ep.scenes[i];
    const base = `scene${sc.scene_id || i + 1}`;
    const prep = prepared[i];

    let audioPath, dur;
    if (prep) {
      audioPath = prep.audioPath; dur = prep.dur;
    } else {
      log(`Sahne ${i + 1}/${ep.scenes.length}: seslendirme`, 10 + Math.round((i / ep.scenes.length) * 60));
      audioPath = path.join(dir, base + ".mp3");
      const { words } = await synthesize(sc.narration_or_dialogue, voice, sc.voice_emotion, audioPath, settings.rate);
      const audioDur = (await fx.probeDuration(audioPath)) || sc.duration || 8;
      dur = Math.max(2.5, audioDur);
      for (const w of words) allWords.push({ word: w.word, start: w.start + offset, end: w.end + offset });
    }

    if (!prep) log(`Sahne ${i + 1}/${ep.scenes.length}: görüntü`, 12 + Math.round((i / ep.scenes.length) * 60));
    let videoPath = prep ? prep.videoPath : null;
    if (!videoPath && aiMode && !localBatch) {
      try {
        const r = await aivid.sceneVideo({ keys, series, scene: sc, index: i, dir, seconds: dur, mode: vmode, cancelled: job.isCancelled });
        videoPath = r.file;
        job.cost = (job.cost || 0) + (r.cost || 0);
        logStage(`sahne ${i + 1} sağlayıcı: ${r.provider}`);
      } catch (e) {
        if (e.message === "AI_VIDEO_NO_PROVIDER")
          throw new Error("Gerçek AI video için sağlayıcı yok: Ayarlar'dan 'Fotoğraf + hareket' veya 'Stok' seç ya da yerel Wan2GP kur / data/keys.json'a kling_access+kling_secret / runway ekle.");
        if (e.message === "AI_VIDEO_ALL_FAILED")
          throw new Error(`Sahne ${i + 1}: tüm AI video sağlayıcıları başarısız — üretim durduruldu (bakiye/izin kontrol et).`);
        if (e.message === "İptal edildi") throw e;
        if (vmode !== "kenburns") throw new Error(`Sahne ${i + 1}: AI video hatası — ${e.message.slice(0, 120)}`);
        logStage("AI sahne başarısız: " + e.message.slice(0, 100));
      }
    } else if (!videoPath && localBatch) {
      logStage(`sahne ${i + 1}: yerel üretim boş — stok'a düşülüyor`);
    }
    if (!videoPath && aiMode)
      throw new Error(`Sahne ${i + 1}: AI görüntü/video üretilemedi — stok klip kullanılmıyor (üretim durduruldu, yeniden deneyebilirsiniz).`);
    if (!videoPath) {
      const clipInfo = await findClip({
        pixabayKey: keys.pixabay, pexelsKey: keys.pexels,
        query: sc.stock_query, altQuery: series.genre, minDuration: dur,
      });
      if (clipInfo) {
        const rawPath = path.join(dir, base + "-raw.mp4");
        await download(clipInfo.directUrl, rawPath);
        videoPath = path.join(dir, base + "-v.mp4");
        await fx.normalizeClip(rawPath, videoPath, dur);
        fs.unlink(rawPath, () => {});
      } else {
        // klip bulunamazsa koyu atmosfer arka planı
        videoPath = path.join(dir, base + "-v.mp4");
        await fx.run(["-y", "-f", "lavfi", "-i", `color=c=0x0a0f18:s=${fx.VID_W}x${fx.VID_H}:r=30`, "-t", dur.toFixed(3), "-c:v", "libx264", "-preset", fx.PRESET, ...fx.ENC_LIMIT, videoPath]);
      }
    }

    const muxed = path.join(dir, base + ".mp4");
    await fx.muxScene(videoPath, audioPath, muxed, dur);
    sceneFiles.push(muxed);
    if (!prep) offset += dur;
  }

  if (job.isCancelled && job.isCancelled()) throw new Error("İptal edildi");
  log("Sahneler birleştiriliyor", 78);
  const joined = path.join(dir, "joined.mp4");
  await fx.concatScenes(sceneFiles, joined);

  log("Altyazılar işleniyor", 88);
  const finalName = `${series.name.replace(/[^\wçğıöşüÇĞİÖŞÜ -]/g, "").trim().slice(0, 40)} - Bölüm ${episode.number}.mp4`;
  const finalPath = path.join(OUT_ROOT, finalName);
  if (settings.captions !== false && allWords.length > 0) {
    const ass = fx.buildAss(allWords, settings.captionColor || "Sarı", settings.captionFont || "Arial", offset);
    await fx.burnSubtitles(joined, ass, finalPath);
  } else {
    fs.copyFileSync(joined, finalPath);
  }

  log("Video optimize ediliyor", 94);
  const storage = require("./storage");
  await storage.optimizeVideo(finalPath); // başarısızsa orijinali korur
  storage.cleanIntermediates(dir);        // sahne ara dosyaları (episode.json kalır)

  log("Bölüm hazır", 100);
  return {
    file: finalPath, fileName: finalName, duration: offset,
    title: ep.title, description: ep.description, tags: ep.tags, scenes: ep.scenes.length,
    cost: job.cost || 0, ai: aiMode,
  };
}

module.exports = { produceEpisode, OUT_ROOT };
