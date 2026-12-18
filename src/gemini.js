// Gemini JSON üretim yardımcıları + sinematik sahne promptları
const fs = require("fs");
const MODELS = ["gemini-3-flash-preview", "gemini-flash-lite-latest", "gemini-flash-latest", "gemini-3.5-flash-lite"];

async function callJson(key, prompt, model) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 1.0 },
    }),
    signal: AbortSignal.timeout(75000),
  });
  const raw = await res.text();
  if (!res.ok) {
    let msg = raw.slice(0, 250);
    try { msg = JSON.parse(raw).error.message; } catch {}
    throw new Error(`${model}: ${res.status} ${msg}`);
  }
  let text = JSON.parse(raw).candidates[0].content.parts[0].text.trim();
  if (text.startsWith("```")) text = text.slice(text.indexOf("\n") + 1, text.lastIndexOf("```"));
  return JSON.parse(text);
}

async function generateJson(key, prompt) {
  const errors = [];
  for (let round = 0; round < 3; round++) {
    for (const model of MODELS) {
      try { return await callJson(key, prompt, model); }
      catch (e) { errors.push(e.message); }
    }
    await new Promise(r => setTimeout(r, 8000 * (round + 1)));
  }
  throw new Error("Yapay zekâ yanıtı alınamadı: " + errors.slice(-2).join(" | "));
}

// ---- Yaratıcı tohum havuzları: her üretimde farklı kombinasyon ----
const SEEDS = {
  structures: [
    "non-linear timeline — 'before' and 'after' scenes interleave until they collide",
    "told entirely through discovered recordings, voicemails or letters",
    "unreliable narrator — the narrator hides a key truth from the audience",
    "time loop — the protagonist relives the same night; each loop reveals more",
    "countdown — each episode is one step closer to a known deadline",
    "two parallel protagonists whose paths collide only in the finale",
    "in medias res — open on the catastrophe, then rewind to its origin",
    "nested story — a character tells a tale that slowly turns real",
    "countdown geography — each episode a different floor/room of one place",
  ],
  worlds: [
    "a decaying Ottoman-era mansion on a remote Aegean island",
    "a 1990s Turkish internet café after closing time",
    "a night ferry crossing the Bosphorus during a blackout",
    "a mountain weather station cut off by a freak blizzard",
    "an abandoned Soviet-era research outpost in Central Anatolia",
    "a late-night radio station in a half-empty tower block",
    "a fishing village where every door is open except one house",
    "the last working lighthouse on the Black Sea coast",
    "an unopened metro line beneath the city, still lit at night",
    "a luxury hotel standing empty in the dead of off-season",
    "a night-shift toll booth on a road that leads nowhere on maps",
    "a family photo studio whose old negatives reveal strangers",
    "a sleeper train crossing Anatolia with one carriage off-limits",
    "a floating fish farm anchored far offshore",
  ],
  protagonists: [
    "a retired clockmaker who notices time behaving wrong",
    "a deaf cartographer who maps sounds others cannot hear",
    "a night-shift nurse alone in a sealed hospital ward",
    "a failed stage illusionist who sees through every trick but one",
    "a courtroom sketch artist drawing things that were not there",
    "a gravedigger who finds a fresh grave dug before anyone died",
    "a sound engineer restoring a damaged voice recording",
    "a wedding videographer whose footage keeps changing",
    "a harbor crane operator who sees things on the water at night",
    "a census taker counting a house that shouldn't exist",
  ],
  engines: [
    "the person begging for help caused the disaster",
    "the safe place turns out to be the dangerous one",
    "the protagonist is what everyone else is afraid of",
    "the mystery was solved long ago — the cover-up is the horror",
    "every clue was planted by the protagonist's future self",
    "the threat is not hunting the protagonist — it is guarding them",
    "the whole town knows the truth; only the newcomer doesn't",
    "what looks supernatural has a human hand — which is worse",
    "the missing person is actually hiding FROM the protagonist",
    "the version the audience hears is the villain's telling",
  ],
};
const FORBIDDEN_TROPES = "mysterious phone messages, found diary/ledger, cursed mirror, haunted doll, sleep paralysis, stalker inside the walls, black-eyed stranger knocking at night";
const pick = a => a[Math.floor(Math.random() * a.length)];

// AŞAMA 1: Sabit karakter ve mekân kartı (Character & World Bible)
async function createWorldBible(key, { genre, episodeCount, episodeSeconds, idea, language, avoid }) {
  const lang = language === "en" ? "English" : "Turkish (Türkçe)";
  const seed = `CREATIVE DIRECTION (mandatory — build the story AROUND these, never default to tropes):
- Narrative device: ${pick(SEEDS.structures)}
- Setting seed (adapt freely but keep its spirit): ${pick(SEEDS.worlds)}
- Protagonist archetype: ${pick(SEEDS.protagonists)}
- Twist engine: ${pick(SEEDS.engines)}
FORBIDDEN this time (overused): ${FORBIDDEN_TROPES}
${avoid ? "Existing stories — your premise must be clearly DIFFERENT from all of these: " + avoid : ""}`;

  const prompt = `You are a premium serialized-fiction showrunner for vertical YouTube Shorts.
Design ONE binge-worthy episodic micro-series with a FIXED character and world bible.

Genre: ${genre}
Language: ${lang}
Target episode count: ${episodeCount}
Episode length: about ${episodeSeconds} seconds each.
${idea ? "User idea (respect it, still apply the creative direction where compatible): " + idea : "Create the concept yourself."}

${seed}

Requirements:
- Original, surprising, specific — a premise that does NOT feel like generic creepypasta. Name specific places, objects, professions.
- No real-person defamation, no instructions for harm, no graphic gore.
- A strong central mystery and continuous escalation.
- "characters": array of 1-3 recurring characters. For EACH write:
  * "name", "role"
  * "appearance_en": a CONCRETE unchangeable visual description in ENGLISH used verbatim in every image/video prompt:
    age, face shape, hair color and style, eye details, exact outfit, notable accessories. Be extremely specific and physical.
- "world_card_en": fixed location and atmosphere description in ENGLISH: lighting, color palette, weather, time of day,
  recurring props and mood, written as reusable prompt text.
- "visual_style_en": fixed cinematic style in ENGLISH: camera type, lens, lighting style, film grain, color grade.
- "cover_query_en": a cinematic stock-photo search phrase in ENGLISH (3-6 words) for this story's poster image —
  it must capture THIS specific premise, e.g. "abandoned hospital corridor night" or "old lighthouse stormy sea".
- Episode summaries concise but concrete: place, conflict, discovery, turn.
- "hook": the exact attention-grabbing opening idea. "cliffhanger": final unresolved beat leading to next episode.
- Episode 1 must be unusually gripping and understandable without context.

Return ONLY JSON:
{"name":"","concept":"","atmosphere":"","visual_style_en":"","world_card_en":"","cover_query_en":"",
 "characters":[{"name":"","role":"","appearance_en":""}],
 "episodes":[{"number":1,"title":"","synopsis":"","hook":"","cliffhanger":"",
 "image_query_en":""}]}`;
// image_query_en: 3-5 word ENGLISH stock-photo phrase for the episode's key visual
  const series = await generateJson(key, prompt);
  series.genre = genre;
  series.targetEpisodes = episodeCount;
  series.episodeSeconds = episodeSeconds;
  series.episodes = (series.episodes || []).filter(e => e.title).sort((a, b) => a.number - b.number).slice(0, episodeCount);
  series.episodes.forEach((e, i) => { e.number = i + 1; e.status = "Planlandı"; });
  if (!series.name || series.episodes.length < Math.min(3, episodeCount))
    throw new Error("Seri planı eksik geldi, tekrar dene.");
  return series;
}

// AŞAMA 2: Film yönetmeni sahne JSON'u (aksiyon + mimik + kamera + sfx)
async function createEpisodeScenes(key, series, episode, extraInstruction, language) {
  const lang = language === "en" ? "English" : "Turkish (Türkçe)";
  const words = Math.round(series.episodeSeconds * 2.3);
  const previous = series.episodes.filter(e => e.number < episode.number)
    .map(e => `${e.number}. ${e.title}: ${e.synopsis}`);
  const continuity = previous.length === 0 ? "This is the first episode." : "Continuity so far:\n- " + previous.join("\n- ");
  const nextEp = series.episodes.find(e => e.number === episode.number + 1);
  const nextLine = nextEp ? `Next episode will be: ${nextEp.title} — ${nextEp.synopsis}`
    : "This is the finale; resolve the central mystery but leave a haunting final image.";
  const charCards = (series.characters || []).map(c => `- ${c.name} (${c.role}): ${c.appearance_en}`).join("\n");
  const instruction = extraInstruction ? `\nIMPORTANT USER INSTRUCTION (highest priority):\n${extraInstruction}` : "";
  const prompt = `You are an elite film director and screenwriter for vertical cinematic YouTube Shorts.
Write the complete scene-by-scene production script for ONE episode as strict JSON.

Series: ${series.name}
Genre: ${series.genre}
Concept: ${series.concept}
World card (FIXED, use verbatim): ${series.world_card_en}
Visual style (FIXED, use verbatim): ${series.visual_style_en}
Characters (FIXED appearances, never change):
${charCards}
Language of narration: ${lang}

Episode ${episode.number}: ${episode.title}
Episode plan: ${episode.synopsis}
Required opening hook: ${episode.hook}
Required ending cliffhanger: ${episode.cliffhanger}
${continuity}
${nextLine}

Rules:
- Total narration MUST be at least ${words} words (about ${series.episodeSeconds} seconds of speech). Split into at least ${Math.max(6, Math.round(series.episodeSeconds/10))} scenes whose durations sum to ~${series.episodeSeconds} seconds.
- Do NOT write abstract story summary. Every scene is physical direction.
- NARRATION STYLE — this is a FILM, not a documentary. Absolutely banned:
  encyclopedic facts, history lessons, location exposition, "yıllar önce..." backstory dumps,
  neutral narrator explaining things. Required instead:
  * The first spoken line is the hook — drop the viewer mid-event or mid-discovery.
  * Narration is tense, cinematic voice-over: short sentences, present-tense urgency,
    what the character SEES/HEARS/FEELS right now — never what the world is "known for".
  * Include real character dialogue in quotes inside narration_or_dialogue
    (e.g. Cemil fısıldadı: "Bu frekans... bu frekans dün gece yayında değildi.").
  * Characters must DO things each scene: enter, notice, touch, run, hide, decide, scream.
  * Anchor every event to a NAMED character seeing, hearing or doing it. Banned:
    unnamed observers ("dışarı bakanlar gördü"), passive constructions ("duyuldu", "görüldü")
    that hide the character, and untranslated English technical words inside ${lang} narration.
  * Tension must escalate scene by scene: each scene reveals or worsens the mystery.
  * End the episode exactly on the cliffhanger moment — cut mid-reveal, never wrap up calmly.
- Each scene object MUST have ALL of these fields:
  * "scene_id": number
  * "duration": seconds (number)
  * "narration_or_dialogue": spoken text in ${lang}
  * "voice_emotion": one of panicked, breathless, tense, whispered, calm, sorrowful, urgent, awed
  * "character_actions_and_expressions": physical action + facial micro-expressions in ENGLISH
    (e.g. eyebrows knitting, eyes widening, trembling hand gripping the doorknob, stepping back, breath fogging)
  * "visual_prompt": rich ENGLISH image prompt = fixed character/world card + the physical action/expression +
    camera angle/movement + cinematic light/lens detail. Never change character appearance.
    CRITICAL: the named character MUST be visibly in frame performing the action — never an empty location.
- SHOT VARIETY (mandatory): give each scene a different framing — rotate between wide/establishing,
  medium dialogue, close-up, over-the-shoulder, tracking and extreme close-up. Never repeat the
  same framing in two consecutive scenes. State the shot type inside visual_prompt and mirror it in motion_prompt.
  * "motion_prompt": ENGLISH video-generation prompt describing ONLY what MOVES in the shot:
    who is in frame, where they start, what they do, how they move, facial expression change,
    how the camera follows them, how the shot ends.
    Hard limits: ONE physical action chain and ONE camera movement, max 450 characters;
    never describe cuts, transitions or a second event in a separate location.
    (e.g. "A frightened technician in a dark uniform rips off his headphones, hurls them onto the desk,
    spins around in panic and rushes toward the exit; handheld camera chases his movement.")
  * "stock_query": 2-3 simple ENGLISH words naming a concrete filmable subject for stock footage fallback
    (e.g. "dark hallway", "candle flame", "foggy forest").
  * "sfx_prompt": ambient + tension sound design description in ENGLISH (e.g. distant wind, low drone, floorboard creak).
- First scene begins with the strongest possible hook. Last scene ends exactly on the cliffhanger.
- Fiction only; no real claims, no graphic gore.
- "title": max 65 chars, compelling. "description": SEO short summary + question inviting theories + hashtags with #shorts.
- "tags": 10-15 relevant search phrases.

Return ONLY JSON:
{"title":"","description":"","tags":[""],"scenes":[{"scene_id":1,"duration":10,"narration_or_dialogue":"","voice_emotion":"tense","character_actions_and_expressions":"","visual_prompt":"","motion_prompt":"","stock_query":"","sfx_prompt":""}]}
${instruction}`;
  let ep = await generateJson(key, prompt);
  ep.scenes = (ep.scenes || []).filter(sc => sc.narration_or_dialogue);
  const total = ep.scenes.reduce((a, sc) => a + (sc.duration || 0), 0);
  if (total < series.episodeSeconds * 0.6) {
    const retry = await generateJson(key, prompt + `\n\nIMPORTANT: your previous answer was far too short (${Math.round(total)}s of ${series.episodeSeconds}s). Write MORE narration per scene and MORE scenes — total must reach ${series.episodeSeconds} seconds.`);
    retry.scenes = (retry.scenes || []).filter(sc => sc.narration_or_dialogue);
    if (retry.scenes.reduce((a, sc) => a + (sc.duration || 0), 0) > total) ep = retry;
  }
  if (ep.scenes.length < 3) throw new Error("Sahne listesi eksik geldi");
  if (!ep.title.toLowerCase().includes("bölüm") && language !== "en")
    ep.title = `${series.name} • Bölüm ${episode.number}: ${ep.title}`;
  if (!ep.description.includes("#shorts")) ep.description += "\n\n#shorts";
  return ep;
}


// Tekli video: kategori/ton bazlı kısa bilgi videosu sahne listesi
async function createSingleScenes(key, { category, tone, seconds, idea, language }) {
  const lang = language === "en" ? "English" : "Turkish (Türkçe)";
  const words = Math.round(seconds * 2.3);
  const domains = ["deep-sea biology", "lost languages", "medieval medicine", "space debris", "insect societies",
    "abandoned megastructures", "extreme weather events", "forgotten Olympic sports", "shipwreck archaeology",
    "brain anomalies", "vanished countries", "animal navigation", "food history", "ancient cryptography",
    "unsolved aviation cases", "underground cities", "sound and acoustics oddities", "botany warfare",
    "desert phenomena", "antarctic expeditions", "medieval trade routes", "everyday object origins"];
  const angles = ["tell it backwards starting from the shocking outcome", "one object passing through different owners across centuries",
    "the day everything almost didn't happen", "the last person alive who remembers it", "what the official story hides",
    "myth vs documented truth", "the smallest detail that changed everything", "a place where the laws of the ordinary bend"];
  const seed = `FRESHNESS SEED — pick an unusual subject within this domain: ${pick(domains)}.
Preferred storytelling angle: ${pick(angles)}.
Avoid the most obvious/viral facts (no honey never spoils, no octopus three hearts, no Cleopatra pyramid gap).`;
  const prompt = `You are a viral YouTube Shorts writer-director.
Create ONE standalone vertical short video script.
Category: ${category}
Tone: ${tone}
Language of narration: ${lang}
${seed}
${idea ? "Topic required (overrides seed): " + idea : "Pick a fascinating little-known subject yourself."}

Rules:
- Total narration at least ${words} words (about ${seconds} seconds of speech), in ${Math.max(4, Math.round(seconds / 12))}-${Math.max(6, Math.round(seconds / 9))} scenes.
- First sentence is a strong hook. End with a curiosity-provoking payoff.
- Facts must be TRUE and verifiable; no invented claims.
- Each scene object MUST have ALL fields:
  * "scene_id": number, "duration": seconds (number)
  * "narration_or_dialogue": spoken text in ${lang}
  * "voice_emotion": one of panicked, breathless, tense, whispered, calm, sorrowful, urgent, awed
  * "character_actions_and_expressions": visual action description in ENGLISH
  * "visual_prompt": rich ENGLISH cinematic image prompt matching the scene subject —
    the main subject/person MUST be visibly in frame, never an empty location
  * "motion_prompt": ENGLISH video-generation prompt: who moves, what they do, how the camera follows, how the shot ends
  * "stock_query": 2-3 simple ENGLISH words for stock footage search
  * "sfx_prompt": ambient sound description in ENGLISH
- "title": max 65 chars compelling. "description": short + question + #shorts. "tags": 10-15 phrases.
Return ONLY JSON:
{"title":"","description":"","tags":[""],"scenes":[{"scene_id":1,"duration":8,"narration_or_dialogue":"","voice_emotion":"curious","character_actions_and_expressions":"","visual_prompt":"","motion_prompt":"","stock_query":"","sfx_prompt":""}]}`;
  const ep = await generateJson(key, prompt);
  ep.scenes = (ep.scenes || []).filter(sc => sc.narration_or_dialogue);
  if (ep.scenes.length < 2) throw new Error("Sahne listesi eksik geldi");
  if (!ep.description.includes("#shorts")) ep.description += "\n\n#shorts";
  return ep;
}

// Biten seriye devam bölümleri — hikâye kaldığı yerden yeni bir yayla sürer
async function continueSeries(key, series, count, language) {
  const lang = language === "en" ? "English" : "Turkish (Türkçe)";
  const existing = (series.episodes || []).map(e => `${e.number}. ${e.title}: ${e.synopsis || e.summary || ""}`).join("\n");
  const start = Math.max(0, ...series.episodes.map(e => e.number)) + 1;
  const prompt = `You are the showrunner of a hit serialized YouTube Shorts series.
The audience loved it and demands MORE episodes — continue the story with a fresh arc.

Series: ${series.name}
Genre: ${series.genre}
Concept: ${series.concept}
World card (FIXED): ${series.world_card_en}
Characters (FIXED): ${(series.characters || []).map(c => `${c.name} (${c.role}): ${c.appearance_en}`).join(" | ")}
Language: ${lang}

Episodes so far:
${existing}

Write ${count} NEW episodes numbered ${start}..${start + count - 1} that continue naturally —
escalate the mystery, introduce a new threat or revelation, keep the same world and characters.
Each: "title", "synopsis" (concrete: place, conflict, discovery, turn), "hook", "cliffhanger".
Return ONLY JSON: {"episodes":[{"number":${start},"title":"","synopsis":"","hook":"","cliffhanger":""}]}`;
  const r = await generateJson(key, prompt);
  const eps = (r.episodes || []).filter(e => e.title).slice(0, count);
  eps.forEach((e, i) => { e.number = start + i; e.status = "Planlandı"; });
  return eps;
}

// Hikâyeye özel AI film afişi üretir (stok foto yerine)
async function generateCoverImage(key, series) {
  const prompt = `Cinematic vertical movie poster key art for a YouTube Shorts series.
Title: "${series.name}"
Genre: ${series.genre}
Story concept: ${series.concept}
${series.cover_prompt_en ? `Key poster scene (depict exactly): ${series.cover_prompt_en}\n` : ""}Visual style (use verbatim): ${series.visual_style_en}
The image MUST capture this specific story's premise — like a real streaming-service poster.
Dramatic lighting, film-poster composition, high detail, moody atmosphere.
IMPORTANT: render the exact title "${series.name}" visibly IN the artwork — integrated naturally into the scene
(written on an object, engraved, handwritten, printed, painted — whatever fits this story's theme).
Spell it EXACTLY as given, in its original language. Only the title text; no other letters, logos or watermarks.
Vertical 9:16 orientation.`;
  const models = ["gemini-2.5-flash-image", "gemini-2.0-flash-exp-image-generation"];
  let lastErr;
  for (const model of models) {
    for (const cfg of [
      { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "9:16" } },
      { responseModalities: ["IMAGE"] },
    ]) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: cfg,
          }),
          signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) { lastErr = model + ": " + res.status; continue; }
        const data = await res.json();
        for (const part of data.candidates?.[0]?.content?.parts || []) {
          if (part.inlineData?.data) {
            const mime = part.inlineData.mimeType || "image/png";
            return { buf: Buffer.from(part.inlineData.data, "base64"), ext: mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png" };
          }
        }
        lastErr = model + ": görsel yok";
      } catch (e) { lastErr = model + ": " + e.message; }
    }
  }
  throw new Error("AI kapak üretilemedi: " + lastErr);
}

// Ücretsiz FLUX görüntü servisi — API anahtarı gerektirmez (Gemini yedeği)
async function generateCoverPollinations(series, seed) {
  const scene = series.cover_prompt_en || series.cover_query_en || (series.world_card_en || "").split(/\s+/).slice(0, 14).join(" ");
  const prompt = `Cinematic vertical movie poster key art. Scene: ${scene}. Genre: ${series.genre}. Story: ${series.concept || ""}. Visual style: ${series.visual_style_en || "cinematic, moody"}. Dramatic lighting, film poster composition, high detail, atmospheric. NO text, NO letters, NO title, no logos, no watermark.`;
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=720&height=1280&seed=${seed ?? (Date.now() % 99999)}&nologo=true&model=flux`;
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error("pollinations HTTP " + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10000) throw new Error("pollinations boş görsel döndü");
  return { buf, ext: "jpg" };
}

// ---- Bölüm görselleri: her bölüme özel AI film karesi (stok foto YOK) ----

// Bölümün görsel promptunu kurar — karakter + eylem + mekân + duygu hepsi gömülü.
function episodeImagePrompt(series, episode) {
  const chars = (series.characters || []).map(c => `${c.name}: ${c.appearance_en}`).join("; ");
  return `Cinematic film still from a ${series.genre} story — one key moment, movie quality.
Story: "${series.name}" — ${series.concept || ""}
Episode ${episode.number}: ${episode.title} — ${episode.synopsis || episode.summary || ""}
Depict exactly this moment: ${episode.image_prompt_en || episode.synopsis || episode.title}
${chars ? `Characters in frame (exact appearances, never change face, hair or outfit): ${chars}` : "The protagonist is clearly in frame."}
World and atmosphere: ${series.world_card_en || ""}
Visual style: ${series.visual_style_en || "cinematic, moody, film grain"}
A real person is clearly visible in frame, mid-action — facial expression and body language tell the story, NOT an empty location.
Dramatic cinematic lighting, professional camera composition, depth, photorealistic detail.
NO text, no letters, no title, no logos, no watermark.`;
}

// Eksik bölümler için tek seferde sahne tanımı üretir → e.image_prompt_en
async function generateEpisodeArtPrompts(key, series, episodes) {
  const charCards = (series.characters || []).map(c => `- ${c.name} (${c.role}): ${c.appearance_en}`).join("\n");
  return generateJson(key, `You are the stills photographer of a ${series.genre} series.
For each episode below describe ONE vivid cinematic film-still moment (max 45 English words) capturing its most important event.
Rules: name WHO is in frame, WHAT they are doing mid-action, WHERE, and their facial expression/emotion.
A person MUST be in frame — never an empty location or object-only shot. No text visible in the scene.
Characters (fixed appearances):
${charCards || "- (no named characters)"}
World: ${series.world_card_en || ""}
Episodes:
${episodes.map(e => `${e.number}. ${e.title}: ${e.synopsis || e.summary || ""}`).join("\n")}
Return ONLY JSON: {"prompts":[{"number":${episodes[0].number},"image_prompt_en":""}]}`);
}

// FLUX (pollinations) için kısa sürüm — GET isteği URL'e sığmalı, yoksa CDN 404 verir.
function episodeImagePromptCompact(series, episode) {
  const char = (series.characters || [])[0];
  const parts = [
    `Cinematic film still, ${series.genre} story.`,
    (episode.image_prompt_en || episode.synopsis || episode.title || "").slice(0, 300),
    char ? `Character: ${String(char.appearance_en || "").slice(0, 220)}` : "The protagonist is clearly in frame.",
    String(series.visual_style_en || "cinematic, moody").slice(0, 140),
    "dramatic lighting, photorealistic, film composition. No text, no watermark.",
  ];
  return parts.filter(Boolean).join(" ");
}

// Gemini görsel modeliyle bölüm karesi üretir; karakter referans portresi verilirse
// yüz/saç/kıyafet tutarlılığı için modele ekler. Başarısızsa hata fırlatır (aranan taraf FLUX'a düşer).
async function generateEpisodeImage(key, series, episode, refFile) {
  const prompt = episodeImagePrompt(series, episode) +
    (refFile ? "\nThe attached reference portrait is the main character — keep the SAME face, hair, outfit and overall look." : "");
  const parts = [{ text: prompt }];
  if (refFile) {
    try {
      parts.push({ inline_data: { mime_type: "image/jpeg", data: fs.readFileSync(refFile).toString("base64") } });
    } catch {}
  }
  const models = ["gemini-2.5-flash-image"];
  let lastErr;
  for (const model of models) {
    for (const cfg of [
      { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "1:1" } },
      { responseModalities: ["IMAGE"] },
    ]) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: cfg }),
          signal: AbortSignal.timeout(90000),
        });
        if (!res.ok) { lastErr = model + ": " + res.status; continue; }
        const data = await res.json();
        for (const part of data.candidates?.[0]?.content?.parts || []) {
          if (part.inlineData?.data) {
            const mime = part.inlineData.mimeType || "image/png";
            return { buf: Buffer.from(part.inlineData.data, "base64"), ext: mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png" };
          }
        }
        lastErr = model + ": görsel yok";
      } catch (e) { lastErr = model + ": " + e.message; }
    }
  }
  throw new Error("bölüm görseli üretilemedi: " + lastErr);
}

// Sahne karesi kalite kontrolü — görselde karakter ve eylem var mı?
// Boş ortam / figürsüz kare üretilirse false döner, pipeline yeniden üretir.
async function checkFrame(key, file, expect) {
  let b64;
  try { b64 = fs.readFileSync(file).toString("base64"); } catch { return { ok: false, reason: "dosya okunamadı" }; }
  const q = `You are a film QA inspector. Judge this generated keyframe for a story scene.
Expected: ${expect}
Reply ONLY JSON: {"person_visible":true/false,"action_visible":true/false,"ok":true/false,"reason":"short english reason"}
"ok" is true ONLY if a person is clearly visible AND the described action/pose is happening in frame.
An empty room, landscape or object shot is NOT ok even if beautiful.`;
  for (const model of MODELS) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: q }, { inline_data: { mime_type: "image/jpeg", data: b64 } }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0 },
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) continue;
      const text = (await res.json()).candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) continue;
      const d = JSON.parse(text.trim().replace(/^```\w*\n?/, "").replace(/```$/, ""));
      if (typeof d.ok === "boolean") return d;
    } catch { continue; }
  }
  return { ok: true, reason: "qc atlandı" }; // kontrol yapılamazsa üretimi durdurma
}

module.exports = { generateJson, createWorldBible, createEpisodeScenes, createSingleScenes, generateCoverImage, generateCoverPollinations, continueSeries, checkFrame, episodeImagePrompt, episodeImagePromptCompact, generateEpisodeArtPrompts, generateEpisodeImage };
