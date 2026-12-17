// AI video üretimi: sahne anahtar karesi (FLUX) → image2video API veya
// sinematik Ken Burns hareketi. Stok klip kullanmadan hikâyeyi canlandırır.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const fx = require("./videofx");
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

// Sahne anahtar karesi — karakter görünümleri + sahne yönetimi prompt'a gömülü
async function sceneKeyframe(keys, series, scene, file, seed) {
  const chars = (series.characters || []).map(c => `${c.name}: ${c.appearance_en}`).join("; ");
  const prompt = `Cinematic film still, vertical 9:16, movie quality.
Story world: ${series.world_card_en || ""}
Scene: ${scene.visual_prompt || scene.character_actions_and_expressions || ""}
Action: ${scene.character_actions_and_expressions || ""}
Characters (exact appearances): ${chars}
Visual style: ${series.visual_style_en || "cinematic, moody"}
Dramatic lighting, detailed environment, film composition. No text, no watermark.`;
  return fluxImage(prompt, file, seed);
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

// ---- Orkestrasyon: kare üret → seçili sağlayıcıyla canlandır ----
// mode: "auto" (API varsa kullan, yoksa Ken Burns) | "kenburns" | "kling" | "runway"
async function sceneVideo({ keys, series, scene, index, dir, seconds, mode, cancelled }) {
  if (cancelled && cancelled()) throw new Error("İptal edildi");
  const keyImg = path.join(dir, `key${index + 1}.jpg`);
  if (!fs.existsSync(keyImg))
    await sceneKeyframe(keys, series, scene, keyImg, Math.abs(hash(series.id + ":" + index)) % 99999 + (scene.retry || 0));

  const motionPrompt = `${scene.character_actions_and_expressions || ""}, ${scene.visual_prompt || ""}, cinematic camera movement, ${series.visual_style_en || ""}`.slice(0, 480);
  const out = path.join(dir, `ai${index + 1}.mp4`);
  const want = mode === "auto" ? (keys.kling_access && keys.kling_secret ? "kling" : keys.runway ? "runway" : "kenburns") : mode;

  const order = want === "kenburns" ? ["kenburns"] : want === "runway" ? ["runway", "kenburns"] : ["kling", "runway", "kenburns"];
  for (const prov of order) {
    if (cancelled && cancelled()) throw new Error("İptal edildi");
    try {
      if (prov === "kling" && keys.kling_access && keys.kling_secret) {
        const raw = out + ".raw.mp4";
        const r = await klingVideo(keys, keyImg, motionPrompt, seconds, raw, cancelled);
        await fx.normalizeClip(raw, out, seconds); // VID boyut/fps/dur standardına çek
        fs.unlink(raw, () => {});
        logStage(`sahne ${index + 1}: kling video`);
        return { file: out, provider: "kling", cost: r.cost };
      }
      if (prov === "runway" && keys.runway) {
        const raw = out + ".raw.mp4";
        const r = await runwayVideo(keys, keyImg, motionPrompt, seconds, raw, cancelled);
        await fx.normalizeClip(raw, out, seconds);
        fs.unlink(raw, () => {});
        logStage(`sahne ${index + 1}: runway video`);
        return { file: out, provider: "runway", cost: r.cost };
      }
      if (prov === "kenburns") {
        await kenBurns(keyImg, out, seconds, index);
        return { file: out, provider: "kenburns", cost: 0 };
      }
    } catch (e) { logErr("aivid-" + prov, e); }
  }
  throw new Error("AI sahne videosu üretilemedi");
}

module.exports = { ensureCharacterArt, sceneVideo, fluxImage };
