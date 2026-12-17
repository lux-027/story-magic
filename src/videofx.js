// FFmpeg yardımcıları: sahne klibi dönüştürme, birleştirme, altyazı
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const ffmpeg = require("ffmpeg-static");
const { logStage } = require("./logger");

// Bellek sınırlı ortamlar (Render free ~512MB) için ffmpeg'i kısıtla
const ON_RENDER = !!process.env.RENDER;
const VID_W = parseInt(process.env.VIDEO_W) || (ON_RENDER ? 720 : 1080);
const VID_H = parseInt(process.env.VIDEO_H) || (ON_RENDER ? 1280 : 1920);
const ENC_LIMIT = ["-threads", ON_RENDER ? "1" : "2"];
const PRESET = ON_RENDER ? "ultrafast" : "veryfast";

// Render free'de RSS 460MB'ı aşarsa çalışan ffmpeg'i öldür —
// iş hata verir ama sunucu OOM'dan düşmez
let activeProc = null;
if (ON_RENDER) {
  setInterval(() => {
    if (activeProc && process.memoryUsage().rss > 460 * 1048576) {
      logStage("RSS limiti aşıldı — ffmpeg öldürülüyor");
      try { activeProc.kill("SIGKILL"); } catch {}
    }
  }, 4000).unref();
}

function run(args, timeoutMs = 300000, cwd = undefined) {
  return new Promise((resolve, reject) => {
    logStage("ffmpeg start: " + args.slice(-1)[0]);
    const p = execFile(ffmpeg, args, { timeout: timeoutMs, cwd, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (activeProc === p) activeProc = null;
      logStage("ffmpeg end: " + (err ? "FAIL " + err.message.slice(0, 80) : "ok"));
      if (err) reject(new Error("ffmpeg: " + (stderr || err.message).slice(-400)));
      else resolve(stdout);
    });
    activeProc = p;
  });
}

// ffprobe yok — ffmpeg -i çıktısındaki "Duration: HH:MM:SS.ms" satırından süre okunur
async function probeDuration(file) {
  return new Promise(resolve => {
    execFile(ffmpeg, ["-i", file], { timeout: 30000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const m = (stderr || stdout || "").match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      resolve(m ? (+m[1] * 3600) + (+m[2] * 60) + parseFloat(m[3]) : 0);
    });
  });
}

// Klibi dikey 1080x1920 / 30fps formatına çevirir; süre sesteğin altındaysa döngüler
async function normalizeClip(input, output, needSeconds) {
  const clipDur = await probeDuration(input);
  const speed = clipDur > 0 ? Math.min(1.15, Math.max(0.75, clipDur / needSeconds)) : 1;
  const args = [
    "-y", "-stream_loop", "-1", "-i", input,
    "-t", needSeconds.toFixed(3),
    "-vf", `setpts=PTS/${speed.toFixed(4)},scale=${VID_W}:${VID_H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${VID_W}:${VID_H},fps=30,eq=saturation=1.06:contrast=1.03`,
    "-c:v", "libx264", "-preset", PRESET, "-crf", "20", "-pix_fmt", "yuv420p", ...ENC_LIMIT, "-movflags", "+faststart", "-c:a", "aac", "-b:a", "96k", output,
  ];
  await run(args);
  return output;
}

// Ses + video birleştir, altyazıları yak, bölüm sonu oluştur
async function hasAudio(file) {
  return new Promise(resolve => {
    execFile(ffmpeg, ["-i", file], { timeout: 30000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      resolve(/\bAudio:/.test(stderr || stdout || ""));
    });
  });
}

async function muxScene(video, audio, output, seconds) {
  if (!(await hasAudio(video))) {
    await run([
      "-y", "-i", video, "-i", audio,
      "-t", seconds.toFixed(3),
      "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", output,
    ]);
    return output;
  }
  // video kanalından ortam sesi (varsa) çok düşük seviyede, konuşma önde
  await run([
    "-y", "-i", video, "-i", audio,
    "-t", seconds.toFixed(3),
    "-filter_complex",
    "[0:a]volume=0.14,afade=t=in:st=0:d=0.4,afade=t=out:st=" + Math.max(0, seconds - 0.6).toFixed(2) + ":d=0.6[amb];" +
    "[1:a]volume=1.0[voice];[amb][voice]amix=inputs=2:duration=first:dropout_transition=0[aout]",
    "-map", "0:v", "-map", "[aout]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", output,
  ]);
  return output;
}

async function concatScenes(files, output) {
  const list = files.map(f => "file '" + f.replace(/'/g, "'\\''") + "'").join("\n");
  const listPath = output + ".list.txt";
  fs.writeFileSync(listPath, list);
  try {
    await run(["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c:v", "copy", "-c:a", "copy", output]);
  } catch {
    await run(["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c:v", "libx264", "-preset", PRESET, "-crf", "19", ...ENC_LIMIT, "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", output]);
  }
  fs.unlinkSync(listPath);
  return output;
}

// ASS altyazı: kelime kelime büyük yazı
function buildAss(allWords, color, font, totalSec) {
  const colors = { "Sarı": "&H0000E5FF", "Beyaz": "&H00FFFFFF", "Yeşil": "&H0066FF33", "Turuncu": "&H000099FF" };
  const ass = colors[color] || colors["Sarı"];
  const safeFont = (font || "Arial").replace(/[^\w ]/g, "");
  let out = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Main,${safeFont},64,${ass},&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,7,2,2,60,60,420,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const fmt = t => {
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = (t % 60);
    return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
  };
  const words = allWords.filter(w => w.start < totalSec + 1);
  // kelimeleri 2-3'lü gruplar halinde göster
  for (let i = 0; i < words.length; i += 2) {
    const group = words.slice(i, i + 2);
    const text = group.map(w => w.word).join(" ").toUpperCase();
    const start = group[0].start, end = Math.min(group[group.length - 1].end + 0.08, totalSec);
    if (end <= start) continue;
    out += `Dialogue: 0,${fmt(start)},${fmt(end)},Main,,0,0,0,,${text.replace(/[{}\\]/g, "")}\n`;
  }
  return out;
}

async function burnSubtitles(input, assContent, output) {
  const assPath = output + ".ass";
  fs.writeFileSync(assPath, assContent, "utf8");
  const file = path.basename(assPath);
  const outputName = path.basename(output);
  await run([
    "-y", "-i", path.resolve(input),
    "-vf", `subtitles='${file}'`,
    "-c:v", "libx264", "-preset", PRESET, "-crf", "19", ...ENC_LIMIT, "-c:a", "copy", "-movflags", "+faststart", outputName,
  ], 600000, path.dirname(assPath));
  return output;
}

// Stok kapak fotoğrafına film-afişi tarzı seri ismi damgalar
// (AI kapakta isim görselin içinde üretiliyor; bu, stok yedeği için)
async function stampCoverTitle(imgPath, title, cropRatio = 0.96) {
  const safeTitle = (title || "").toLocaleUpperCase("tr").replace(/[{}\\]/g, "").trim();
  if (!safeTitle) return imgPath;
  const dir = path.dirname(imgPath);
  const assPath = imgPath + ".ass";
  const outPath = imgPath + ".titled.jpg";
  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Tag,Arial,24,&H00C8C8C8,&H000000FF,&H90000000,&H80000000,-1,0,0,0,100,100,6,0,1,1.2,0.8,2,60,60,225,1
Style: Main,Georgia,62,&H00FFFFFF,&H000000FF,&H90000000,&H80000000,-1,0,0,0,100,100,3,0,1,3.2,1.6,2,50,50,140,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:10.00,Tag,,0,0,0,,MAGICSTORY ÖZGÜN DİZİSİ
Dialogue: 0,0:00:00.00,0:00:10.00,Main,,0,0,0,,${safeTitle}
`;
  fs.writeFileSync(assPath, ass, "utf8");
  try {
    await run([
      "-y", "-i", path.resolve(imgPath),
      "-vf", `crop=iw:ih*${cropRatio},drawbox=x=0:y=ih-ih/4:w=iw:h=ih/4:color=black@0.32:t=fill,subtitles='${path.basename(assPath)}'`,
      "-q:v", "3", path.basename(outPath),
    ], 120000, dir);
    fs.unlinkSync(assPath);
    fs.renameSync(outPath, imgPath);
  } catch (e) {
    logStage("kapak yazısı basılamadı: " + e.message.slice(0, 120));
    try { fs.unlinkSync(assPath); } catch {}
    try { fs.unlinkSync(outPath); } catch {}
  }
  return imgPath;
}

module.exports = { run, probeDuration, normalizeClip, muxScene, concatScenes, buildAss, burnSubtitles, hasAudio, stampCoverTitle, VID_W, VID_H, PRESET, ENC_LIMIT };
