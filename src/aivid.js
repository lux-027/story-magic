// AI video üretimi: sahne anahtar karesi (FLUX) → image2video API veya
// sinematik Ken Burns hareketi. Stok klip kullanmadan hikâyeyi canlandırır.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const fx = require("./videofx");
const gem = require("./gemini");
const { logStage, logErr } = require("./logger");

const POLL = "https://image.pollinations.ai/prompt/";

// ---- 1) Anahtar kare: FLUX ile sahne görseli (metinsiz, sinematik) ----
async function fluxImage(prompt, file, seed = 0, w = 720, h = 1280) {
  const url = `${POLL}${encodeURIComponent(prompt)}?width=${w}&height=${h}&seed=${seed}&nologo=true&model=flux`;
  let res, lastErr = "";
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      res = await fetch(url + (attempt ? `&r=${attempt}` : ""), { signal: AbortSignal.timeout(120000) });
      if (res.ok) break;
      lastErr = "flux HTTP " + res.status;
      if (![402, 404, 429, 500, 502, 503].includes(res.status)) break; // kalıcı hata — bekleme
      await new Promise(r => setTimeout(r, res.status === 402 || res.status === 429 ? 50000 : 5000)); // kota 45sn, geçici hata kısa
      continue;
    } catch (e) { lastErr = e.message; }
    await new Promise(r => setTimeout(r, 5000));
  }
  if (!res || !res.ok) throw new Error(lastErr || "flux yanıt yok");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10000) throw new Error("flux boş görsel");
  fs.writeFileSync(file, buf);
  return file;
}

// Karakter portreleri — her seri için sabit görsel kimlik.
// Seri başına bir kez üretilir, tüm bölümlerde aynı dosya kullanılır.
const CHAR_ROOT = path.join(__dirname, "..", "data", "chars");
async function ensureCharacterArt(keys, series) {
  const dir = path.join(CHAR_ROOT, String(series.id || "x").replace(/\W+/g, "_"));
  for (const c of series.characters || []) {
    const file = path.join(dir, `${(c.name || "k").replace(/\W+/g, "_").slice(0, 20)}.jpg`);
    if (c.image && fs.existsSync(c.image)) continue;
    if (fs.existsSync(file)) { c.image = file; continue; }
    try {
      fs.mkdirSync(dir, { recursive: true });
      const p = `Cinematic character portrait, waist-up, single person. ${c.appearance_en}.
Style: ${series.visual_style_en || "dark cinematic"}; mood: ${series.atmosphere || "tense"}.
Dramatic film lighting, sharp focus on face, background soft dark. No text.`;
      await fluxImage(p, file, Math.abs(hash(c.name)) % 99999);
      c.image = file;
      logStage("karakter görseli: " + c.name);
    } catch (e) { logErr("charArt", e); }
  }
}

function hash(s) { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return h; }

// Sahne anahtar karesi — karakter görünümleri + sahne yönetimi prompt'a gömülü.
// emphasize: QC başarısız olunca kareyi karaktere yaklaştırmak için güçlendirme
async function sceneKeyframe(keys, series, scene, file, seed, emphasize = false) {
  const chars = (series.characters || []).map(c => `${c.name}: ${c.appearance_en}`).join("; ");
  const prompt = `Cinematic film still, vertical 9:16, movie quality.
${emphasize ? "MOST IMPORTANT: a real person is clearly visible in frame, mid-action — NOT an empty location.\n" : ""}Story world: ${series.world_card_en || ""}
Scene: ${scene.visual_prompt || scene.character_actions_and_expressions || ""}
Action in progress: ${scene.character_actions_and_expressions || ""}
Characters (exact appearances): ${chars}
Visual style: ${series.visual_style_en || "cinematic, moody"}
The main character must be in frame performing the action — body language and facial expression visible.
Dramatic lighting, detailed environment, film composition. No text, no watermark.`;
  return fluxImage(prompt, file, seed);
}

// Kare kontrolü: Gemini vision ile "kişi + eylem kadrajda mı" sorusu.
// Başarısızsa güçlendirilmiş promptla en fazla 2 kez yeniden üretir.
async function checkedKeyframe(keys, series, scene, file, seed, cancelled) {
  for (let i = 0; i < 3; i++) {
    if (cancelled && cancelled()) throw new Error("İptal edildi");
    await sceneKeyframe(keys, series, scene, file, seed + i * 7331, i > 0);
    if (!keys.gemini) return;
    const expect = `${scene.character_actions_and_expressions || ""}. Characters: ${(series.characters || []).map(c => c.name + " (" + c.appearance_en + ")").join(", ") || "the story protagonist"}`;
    const qc = await gem.checkFrame(keys.gemini, file, expect);
    if (qc.ok) { if (i) logStage(`sahne karesi düzeltildi (deneme ${i + 1})`); return; }
    if (i < 2) {
      logStage(`sahne karesi reddedildi: ${qc.reason || "karakter/eylem yok"} — yeniden üretiliyor`);
      fs.unlink(file, () => {});
    } else {
      // son denemede dosyayı koru — vasat kare, üretimi kıran girdisiz ffmpeg'den iyidir
      logStage(`sahne karesi QC'den geçemedi (${qc.reason || "karakter/eylem yok"}) — yine de kullanılıyor`);
    }
  }
}

// ---- 2) Ken Burns: hareketsiz kareyi sinematik harekete çevirir (ücretsiz) ----
// varyanta göre zoom-in / zoom-out / yatay kayma — her sahne farklı hissettirir
async function kenBurns(img, out, seconds, variant = 0) {
  const fps = 30, frames = Math.ceil(seconds * fps);
  const zexpr = [
    `min(1+0.16*on/${frames},1.16)`,                       // yavaş zoom-in
    `max(1.16-0.16*on/${frames},1.0)`,                    // zoom-out
    `min(1+0.13*on/${frames},1.13)`,                      // hafif zoom-in
  ][variant % 3];
  const xexpr = [
    `(iw-iw/zoom)/2`,
    `(iw-iw/zoom)/2`,
    `(iw-iw/zoom)*(0.3+0.4*on/${frames})`,                // soldan sağa pan
  ][variant % 3];
  await fx.run([
    "-y", "-loop", "1", "-i", img, "-t", seconds.toFixed(3),
    "-vf", `scale=1440:2560:flags=lanczos,crop=1440:2400:0:0,zoompan=z='${zexpr}':x='${xexpr}':y='(ih-ih/zoom)/2':d=1:s=${fx.VID_W}x${fx.VID_H}:fps=${fps},eq=saturation=1.05:contrast=1.02`,
    "-c:v", "libx264", "-preset", fx.PRESET, "-crf", "21", "-pix_fmt", "yuv420p",
    ...fx.ENC_LIMIT, "-movflags", "+faststart", "-an", out,
  ]);
  return out;
}

// ---- 3) Kling AI image2video (ücretli API) ----
function jwt(ak, sk) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
  const p = b64({ alg: "HS256", typ: "JWT" }) + "." + b64({ iss: ak, exp: Math.floor(Date.now() / 1000) + 1800, nbf: Math.floor(Date.now() / 1000) - 5 });
  return p + "." + crypto.createHmac("sha256", sk).update(p).digest("base64url");
}
async function klingVideo(k, img, prompt, seconds, out, cancelled) {
  const token = jwt(k.kling_access, k.kling_secret);
  const imgB64 = fs.readFileSync(img).toString("base64");
  const r = await fetch("https://api.klingai.com/v1/videos/image2video", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ model_name: "kling-v1-6", image: imgB64, prompt, duration: seconds > 5 ? "10" : "5", mode: "pro" }),
    signal: AbortSignal.timeout(60000),
  });
  const d = await r.json();
  const taskId = d?.data?.task_id;
  if (!taskId) throw new Error("kling task yok: " + JSON.stringify(d).slice(0, 200));
  for (let i = 0; i < 90; i++) {
    if (cancelled && cancelled()) throw new Error("İptal edildi");
    await new Promise(r2 => setTimeout(r2, 10000));
    const s = await (await fetch(`https://api.klingai.com/v1/videos/image2video/${taskId}`, {
      headers: { Authorization: "Bearer " + jwt(k.kling_access, k.kling_secret) },
      signal: AbortSignal.timeout(30000),
    })).json();
    const st = s?.data?.task_status;
    if (st === "succeed") {
      const vurl = s.data.task_result?.videos?.[0]?.url;
      if (!vurl) throw new Error("kling video url yok");
      const vb = Buffer.from(await (await fetch(vurl)).arrayBuffer());
      fs.writeFileSync(out, vb);
      return { file: out, cost: seconds > 5 ? 0.42 : 0.21 };
    }
    if (st === "failed") throw new Error("kling başarısız: " + (s.data.task_status_msg || ""));
  }
  throw new Error("kling zaman aşımı");
}

// ---- 4) Runway image2video (ücretli API) ----
async function runwayVideo(k, img, prompt, seconds, out, cancelled) {
  const imgUri = "data:image/jpeg;base64," + fs.readFileSync(img).toString("base64");
  const r = await fetch("https://api.dev.runwayml.com/v1/image_to_video", {
    method: "POST",
    headers: { Authorization: "Bearer " + k.runway, "X-Runway-Version": "2024-11-06", "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gen4_turbo", promptImage: [{ uri: imgUri, position: "first" }], promptText: prompt, ratio: "720:1280", duration: seconds > 5 ? 10 : 5 }),
    signal: AbortSignal.timeout(60000),
  });
  const d = await r.json();
  if (!d?.id) throw new Error("runway task yok: " + JSON.stringify(d).slice(0, 200));
  for (let i = 0; i < 90; i++) {
    if (cancelled && cancelled()) throw new Error("İptal edildi");
    await new Promise(r2 => setTimeout(r2, 10000));
    const s = await (await fetch("https://api.dev.runwayml.com/v1/tasks/" + d.id, {
      headers: { Authorization: "Bearer " + k.runway, "X-Runway-Version": "2024-11-06" },
      signal: AbortSignal.timeout(30000),
    })).json();
    if (s?.status === "SUCCEEDED") {
      const vurl = s.output?.[0];
      if (!vurl) throw new Error("runway video url yok");
      fs.writeFileSync(out, Buffer.from(await (await fetch(vurl)).arrayBuffer()));
      return { file: out, cost: seconds > 5 ? 0.50 : 0.25 };
    }
    if (s?.status === "FAILED") throw new Error("runway başarısız: " + (s.failure || ""));
  }
  throw new Error("runway zaman aşımı");
}

// ---- 5) Veo image2video — Gemini API üzerinden (paid tier gerekir) ----
async function veoVideo(k, img, prompt, seconds, out, cancelled) {
  const model = "veo-2.0-generate-001";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:predictLongRunning`, {
    method: "POST",
    headers: { "x-goog-api-key": k.gemini, "Content-Type": "application/json" },
    body: JSON.stringify({
      instances: [{ prompt, image: { bytesBase64Encoded: fs.readFileSync(img).toString("base64"), mimeType: "image/jpeg" } }],
      parameters: { aspectRatio: "9:16", durationSeconds: Math.min(8, Math.max(5, Math.round(seconds))), sampleCount: 1 },
    }),
    signal: AbortSignal.timeout(60000),
  });
  const d = await r.json();
  if (!d.name) throw new Error("veo op yok: " + JSON.stringify(d?.error?.message || d).slice(0, 200));
  for (let i = 0; i < 120; i++) {
    if (cancelled && cancelled()) throw new Error("İptal edildi");
    await new Promise(r2 => setTimeout(r2, 10000));
    const s = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/${d.name}`, {
      headers: { "x-goog-api-key": k.gemini }, signal: AbortSignal.timeout(30000),
    })).json();
    if (s.error) throw new Error("veo: " + (s.error.message || ""));
    if (s.done) {
      const vurl = s.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
      if (!vurl) throw new Error("veo video uri yok");
      const vres = await fetch(vurl, { headers: { "x-goog-api-key": k.gemini }, signal: AbortSignal.timeout(120000) });
      fs.writeFileSync(out, Buffer.from(await vres.arrayBuffer()));
      return { file: out, cost: 0.5 * Math.min(8, Math.max(5, Math.round(seconds))) };
    }
  }
  throw new Error("veo zaman aşımı");
}

// ---- 6) Wan2GP — yerel, ücretsiz image2video (Fun InP 1.3B) ----
// Kurulum: WANGP_DIR (varsayılan Desktop\Wan2GP) altında venv + wgp.py
const WANGP_DIR = process.env.WANGP_DIR || path.join(require("os").homedir(), "Desktop", "Wan2GP");
const WANGP_PY = path.join(WANGP_DIR, "venv", "Scripts", "python.exe");
const WANGP_MODEL = process.env.WANGP_MODEL || "fun_inp_1.3B";

// Wan2GP bu makinede (GTX 1660S / Turing) siyah video üretiyor — yalnızca
// WANGP_ENABLE=1 env ile açılır. Yoksa "auto" modu sağlayıcı sanıp saatlerce takılır.
function wangpInstalled() {
  if (process.env.WANGP_ENABLE !== "1") return false;
  return fs.existsSync(WANGP_PY) && fs.existsSync(path.join(WANGP_DIR, "wgp.py"));
}

// Tüm sahneleri tek WanGP sürecinde üretir — model yalnızca bir kez yüklenir.
// tasks: [{img, prompt, seconds, out}] → her elemana {file} atanır, hatalılar task.error ile döner.
async function wangpBatch(tasks, workdir, cancelled, onLog) {
  const before = new Set(fs.readdirSync(workdir).filter(f => f.endsWith(".mp4")));
  const settings = tasks.map(t => ({
    model_type: WANGP_MODEL,
    mode: "generate",
    prompt: t.prompt,
    negative_prompt: "blurry, distorted, ugly, low quality, watermark, text, extra limbs",
    image_start: t.img.replace(/\\/g, "/"),
    resolution: "480x832",
    video_length: Math.min(81, Math.max(33, Math.round(t.seconds * 16 / 4) * 4 + 1)),
    num_inference_steps: 20,
    guidance_scale: 5.0,
    seed: -1,
    image_mode: 0,
    repeat_generation: 1,
    batch_size: 1,
    multi_prompts_gen_type: "0",
  }));
  const qfile = path.join(workdir, "wangp_queue.json");
  fs.writeFileSync(qfile, JSON.stringify(settings, null, 2));

  await new Promise((resolve, reject) => {
    const child = execFile(WANGP_PY, [path.join(WANGP_DIR, "wgp.py"), "--process", qfile, "--output-dir", workdir],
      { cwd: WANGP_DIR, maxBuffer: 64 * 1024 * 1024, timeout: 0 }, (err, stdout) => {
        if (err && !/completed/i.test(stdout || "")) reject(new Error("wan2gp: " + (stdout || "").slice(-300) + " " + err.message));
        else resolve();
      });
    const tick = setInterval(() => {
      if (cancelled && cancelled()) { clearInterval(tick); child.kill("SIGTERM"); reject(new Error("İptal edildi")); }
      if (onLog) onLog(tasks.length, fs.readdirSync(workdir).filter(f => f.endsWith(".mp4") && !before.has(f)).length);
    }, 15000);
    child.on("exit", () => clearInterval(tick));
    child.on("error", e => { clearInterval(tick); reject(e); });
  });

  // Üretilen mp4'leri sıraya göre task'lara eşle (mtime sırası = task sırası)
  const produced = fs.readdirSync(workdir).filter(f => f.endsWith(".mp4") && !before.has(f))
    .map(f => ({ f, t: fs.statSync(path.join(workdir, f)).mtimeMs })).sort((a, b) => a.t - b.t);
  tasks.forEach((t, i) => {
    if (produced[i]) {
      fs.renameSync(path.join(workdir, produced[i].f), t.out);
      t.file = t.out;
    } else t.error = "wan2gp çıktı üretmedi";
  });
  return tasks;
}

// Toplu üretim öncesi sahne hazırlığı: QC'li kare + hareket promptu
async function prepKeyframe(keys, series, scene, index, dir, cancelled) {
  const keyImg = path.join(dir, `key${index + 1}.jpg`);
  if (!fs.existsSync(keyImg))
    await checkedKeyframe(keys, series, scene, keyImg, Math.abs(hash(series.id + ":" + index)) % 99999 + (scene.retry || 0), cancelled);
  const motionPrompt = (scene.motion_prompt ||
    `${scene.character_actions_and_expressions || ""}, ${scene.visual_prompt || ""}, cinematic camera movement`).slice(0, 480);
  return { keyImg, motionPrompt };
}

// ---- Orkestrasyon: kare üret (QC'li) → seçili sağlayıcıyla canlandır ----
// mode: "auto" | "kling" | "runway" | "veo" | "kenburns" (bilinçli ücretsiz mod)
// Ken Burns'e sessiz düşüş YOK — gerçek AI sağlayıcı yoksa sahne hata verir.
async function sceneVideo({ keys, series, scene, index, dir, seconds, mode, cancelled }) {
  if (cancelled && cancelled()) throw new Error("İptal edildi");
  const { keyImg, motionPrompt } = await prepKeyframe(keys, series, scene, index, dir, cancelled);
  const out = path.join(dir, `ai${index + 1}.mp4`);

  if (mode === "wangp" && !wangpInstalled())
    throw new Error("Yerel Wan2GP kapalı — bu donanımda (GTX 1660S) siyah video ürettiği için WANGP_ENABLE=1 ile açılana kadar devre dışı.");

  const avail = [];
  if (wangpInstalled()) avail.push("wangp"); // yerel + ücretsiz — ilk tercih
  if (keys.kling_access && keys.kling_secret) avail.push("kling");
  if (keys.runway) avail.push("runway");
  if (keys.gemini) avail.push("veo"); // billing açıksa çalışır, yoksa submit'te elenir

  let order;
  if (mode === "kenburns") order = ["kenburns"];
  else if (mode === "auto") order = avail;
  else order = avail.includes(mode) ? [mode, ...avail.filter(p => p !== mode)] : avail;
  if (!order.length)
    throw new Error("AI_VIDEO_NO_PROVIDER");

  for (const prov of order) {
    if (cancelled && cancelled()) throw new Error("İptal edildi");
    try {
      if (prov === "kenburns") {
        await kenBurns(keyImg, out, seconds, index);
        return { file: out, provider: "kenburns", cost: 0 };
      }
      if (prov === "wangp") {
        const raw = out + ".raw.mp4";
        const [t] = await wangpBatch([{ img: keyImg, prompt: motionPrompt, seconds, out: raw }], dir, cancelled);
        if (!t.file) throw new Error(t.error || "wan2gp başarısız");
        await fx.normalizeClip(t.file, out, seconds);
        fs.unlink(t.file, () => {});
        logStage(`sahne ${index + 1}: wan2gp (yerel) video`);
        return { file: out, provider: "wangp", cost: 0 };
      }
      const raw = out + ".raw.mp4";
      const r = prov === "kling" ? await klingVideo(keys, keyImg, motionPrompt, seconds, raw, cancelled)
        : prov === "runway" ? await runwayVideo(keys, keyImg, motionPrompt, seconds, raw, cancelled)
        : await veoVideo(keys, keyImg, motionPrompt, seconds, raw, cancelled);
      await fx.normalizeClip(raw, out, seconds); // VID boyut/fps/dur standardına çek
      fs.unlink(raw, () => {});
      logStage(`sahne ${index + 1}: ${prov} video`);
      return { file: out, provider: prov, cost: r.cost };
    } catch (e) {
      if (e.message === "İptal edildi") throw e;
      logErr("aivid-" + prov, e);
    }
  }
  throw new Error("AI_VIDEO_ALL_FAILED");
}

module.exports = { ensureCharacterArt, sceneVideo, fluxImage, checkedKeyframe, wangpInstalled, wangpBatch, sceneKeyframe, prepKeyframe };
