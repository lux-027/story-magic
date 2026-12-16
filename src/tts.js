// Edge TTS: ücretsiz neural seslendirme + duygu bazlı prosodi + kelime zamanlamaları
const fs = require("fs");
const path = require("path");
const os = require("os");
const { MsEdgeTTS, OUTPUT_FORMAT } = require("msedge-tts");

const VOICES = {
  tr: ["tr-TR-EmelNeural", "tr-TR-AhmetNeural"],
  en: ["en-US-ChristopherNeural", "en-US-JennyNeural"],
};

const EMOTIONS = {
  panicked:   { rate: "+18%", pitch: "+12Hz", volume: "+0%" },
  breathless: { rate: "+12%", pitch: "+4Hz",  volume: "-8%" },
  tense:      { rate: "+5%",  pitch: "-2Hz",  volume: "+0%" },
  whispered:  { rate: "-8%",  pitch: "-4Hz",  volume: "-25%" },
  calm:       { rate: "+0%",  pitch: "+0Hz",  volume: "+0%" },
  sorrowful:  { rate: "-6%",  pitch: "-5Hz",  volume: "-5%" },
  urgent:     { rate: "+15%", pitch: "+3Hz",  volume: "+5%" },
  awed:       { rate: "-4%",  pitch: "+2Hz",  volume: "+0%" },
};

function escapeSsml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function addRate(a, b) {
  const pa = parseInt(a) || 0, pb = parseInt(b) || 0;
  const t = pa + pb;
  return (t >= 0 ? "+" : "") + t + "%";
}

async function synthesize(text, voice, emotion, outPath, rateAdjust) {
  const em = { ...(EMOTIONS[emotion] || EMOTIONS.calm) };
  if (rateAdjust) em.rate = addRate(em.rate, rateAdjust);
  const ssml =
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.slice(0, 5)}">` +
    `<voice name="${voice}"><prosody pitch="${em.pitch}" rate="${em.rate}" volume="${em.volume}">${escapeSsml(text)}</prosody></voice></speak>`;
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lr-tts-"));
    let tts = null;
    try {
      tts = new MsEdgeTTS();
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
      const { audioFilePath, metadataFilePath } = await Promise.race([
        tts.rawToFile(dir, ssml),
        new Promise((_, rej) => setTimeout(() => rej(new Error("TTS zaman aşımı (90sn)")), 90000)),
      ]);
      fs.copyFileSync(audioFilePath, outPath);
      let words = [];
      if (metadataFilePath && fs.existsSync(metadataFilePath)) {
        try {
          const raw = fs.readFileSync(metadataFilePath, "utf8").trim();
          const docs = [];
          if (raw.startsWith("[")) docs.push(...JSON.parse(raw));
          else if (raw.startsWith("{")) {
            try { docs.push(JSON.parse(raw)); }
            catch { for (const line of raw.split("\n")) { try { docs.push(JSON.parse(line)); } catch {} } }
          }
          for (const docu of docs) {
            const arr = docu.Metadata || (docu.Type ? [docu] : []);
            for (const m of arr) {
              if (m.Type !== "WordBoundary") continue;
              const d = m.Data;
              if (d?.text?.Text) words.push({ word: d.text.Text, start: d.Offset / 1e7, end: (d.Offset + d.Duration) / 1e7 });
            }
          }
        } catch {}
      }
      try { tts.close(); } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
      return { outPath, words };
    } catch (e) {
      lastErr = e;
      try { tts?.close(); } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw new Error("Seslendirme başarısız: " + (lastErr?.message || lastErr));
}

module.exports = { synthesize, VOICES, EMOTIONS };
