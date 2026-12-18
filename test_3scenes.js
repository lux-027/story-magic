// 3 sahnelik LTX kalite testi — aynı karakter (Selim Erdem), FLUX kare → LTX i2v
const fs = require("fs");
const path = require("path");
const { fluxImage, ltxVideo } = require("./src/aivid");

const OUT = path.join(__dirname, "data", "output");
const CHAR = "34-year-old Turkish man with hollow gaunt cheeks, tired amber-brown eyes, messy black undercut hair with premature silver streaks at the temples, wearing an ink-stained charcoal-grey oversized wool cardigan over a faded black henley, a black smudge-guard glove on his right hand";

const SCENES = [
  {
    name: "Sahne1-YakinPlan",
    keyPrompt: `Extreme close-up cinematic vertical film still. ${CHAR}. His face fills the frame, lit by cold green monitor glow against a pitch-dark soundproof booth. His tired eyes stare at something impossible just off-camera, pupils trembling. Shallow depth of field, film grain, Arri Alexa look.`,
    motion: "Slow dolly-in on a gaunt man's frightened face lit by cold green light; his eyes dart sideways, he blinks hard, swallows, a bead of sweat slides down his temple, lips part as he whispers. Subtle natural facial micro-movements, steady slow camera push-in, cinematic.",
  },
  {
    name: "Sahne2-FizikselHareket",
    keyPrompt: `Full-body cinematic vertical film still. ${CHAR}. He walks down a narrow dark hallway of an old radio station, lit by a single flickering wall lamp, clutching papers to his chest, head turned back over his shoulder mid-step. Moody teal-amber lighting, deep shadows, Arri Alexa look.`,
    motion: "A gaunt man in a charcoal cardigan walks briskly down a dark narrow hallway, clutching papers; he glances nervously over his shoulder, natural gait and swinging arm movement, flickering lamp light; handheld camera tracks behind him steadily. Cinematic, realistic walking motion.",
  },
  {
    name: "Sahne3-Dramatik",
    keyPrompt: `Dramatic cinematic vertical film still. ${CHAR}. In a dark soundproof booth he recoils in horror from his sketchbook — black soot rises off the drawing and curls into the air like smoke with purpose. His face is lit from below by an eerie glow, mouth open in shock. Cold green backlight, volumetric haze, Arri Alexa look.`,
    motion: "A gaunt man recoils in horror from a sketchbook as black soot rises off the page and swirls into the air; he stumbles back a step, hand raised defensively, face twisted in fear lit by eerie under-glow; camera slowly arcs around him, volumetric haze, dramatic cinematic tension.",
  },
];

(async () => {
  const results = [];
  for (let i = 0; i < SCENES.length; i++) {
    const s = SCENES[i];
    const keyImg = path.join(OUT, `ltx_test_key${i + 1}.jpg`);
    const rawMp4 = path.join(OUT, `ltx_test_raw${i + 1}.mp4`);
    const finalMp4 = path.join(OUT, `LTX-Test-${s.name}.mp4`);
    const t0 = Date.now();
    try {
      if (!fs.existsSync(keyImg)) { console.log(`[${s.name}] FLUX kare üretiliyor...`); await fluxImage(s.keyPrompt, keyImg, 11 + i, 512, 768); }
      console.log(`[${s.name}] LTX i2v üretiliyor...`);
      await ltxVideo(keyImg, s.motion, 4, rawMp4, null);
      fs.copyFileSync(rawMp4, finalMp4);
      results.push({ name: s.name, ok: true, sec: ((Date.now() - t0) / 1000).toFixed(0), file: finalMp4 });
      console.log(`[${s.name}] OK ${results[i].sec}s`);
    } catch (e) {
      results.push({ name: s.name, ok: false, err: e.message, sec: ((Date.now() - t0) / 1000).toFixed(0) });
      console.log(`[${s.name}] HATA: ${e.message}`);
    }
  }
  fs.writeFileSync(path.join(OUT, "ltx_test_report.json"), JSON.stringify(results, null, 1));
  console.log(JSON.stringify(results, null, 1));
})();
