// Gemini JSON üretim yardımcıları + sinematik sahne promptları
const MODELS = ["gemini-2.5-flash", "gemini-flash-latest", "gemini-flash-lite-latest"];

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
  for (let round = 0; round < 2; round++) {
    for (const model of MODELS) {
      try { return await callJson(key, prompt, model); }
      catch (e) { errors.push(e.message); }
    }
    await new Promise(r => setTimeout(r, 8000 * (round + 1)));
  }
  throw new Error("Yapay zekâ yanıtı alınamadı: " + errors.slice(-2).join(" | "));
}

// AŞAMA 1: Sabit karakter ve mekân kartı (Character & World Bible)
async function createWorldBible(key, { genre, episodeCount, episodeSeconds, idea, language }) {
  const lang = language === "en" ? "English" : "Turkish (Türkçe)";
  const prompt = `You are a premium serialized-fiction showrunner for vertical YouTube Shorts.
Design ONE binge-worthy episodic micro-series with a FIXED character and world bible.

Genre: ${genre}
Language: ${lang}
Target episode count: ${episodeCount}
Episode length: about ${episodeSeconds} seconds each.
${idea ? "User idea: " + idea : "Create the concept yourself."}

Requirements:
- Original, safe fiction. No real-person defamation, no instructions for harm, no graphic gore.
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
- Each scene object MUST have ALL of these fields:
  * "scene_id": number
  * "duration": seconds (number)
  * "narration_or_dialogue": spoken text in ${lang}
  * "voice_emotion": one of panicked, breathless, tense, whispered, calm, sorrowful, urgent, awed
  * "character_actions_and_expressions": physical action + facial micro-expressions in ENGLISH
    (e.g. eyebrows knitting, eyes widening, trembling hand gripping the doorknob, stepping back, breath fogging)
  * "visual_prompt": rich ENGLISH image prompt = fixed character/world card + the physical action/expression +
    camera angle/movement + cinematic light/lens detail. Never change character appearance.
  * "stock_query": 2-3 simple ENGLISH words naming a concrete filmable subject for stock footage fallback
    (e.g. "dark hallway", "candle flame", "foggy forest").
  * "sfx_prompt": ambient + tension sound design description in ENGLISH (e.g. distant wind, low drone, floorboard creak).
- First scene begins with the strongest possible hook. Last scene ends exactly on the cliffhanger.
- Fiction only; no real claims, no graphic gore.
- "title": max 65 chars, compelling. "description": SEO short summary + question inviting theories + hashtags with #shorts.
- "tags": 10-15 relevant search phrases.

Return ONLY JSON:
{"title":"","description":"","tags":[""],"scenes":[{"scene_id":1,"duration":10,"narration_or_dialogue":"","voice_emotion":"tense","character_actions_and_expressions":"","visual_prompt":"","stock_query":"","sfx_prompt":""}]}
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
  const prompt = `You are a viral YouTube Shorts writer-director.
Create ONE standalone vertical short video script.
Category: ${category}
Tone: ${tone}
Language of narration: ${lang}
${idea ? "Topic required: " + idea : "Pick a fascinating little-known fact yourself."}

Rules:
- Total narration at least ${words} words (about ${seconds} seconds of speech), in ${Math.max(4, Math.round(seconds / 12))}-${Math.max(6, Math.round(seconds / 9))} scenes.
- First sentence is a strong hook. End with a curiosity-provoking payoff.
- Facts must be TRUE and verifiable; no invented claims.
- Each scene object MUST have ALL fields:
  * "scene_id": number, "duration": seconds (number)
  * "narration_or_dialogue": spoken text in ${lang}
  * "voice_emotion": one of panicked, breathless, tense, whispered, calm, sorrowful, urgent, awed
  * "character_actions_and_expressions": visual action description in ENGLISH
  * "visual_prompt": rich ENGLISH cinematic image prompt matching the scene subject
  * "stock_query": 2-3 simple ENGLISH words for stock footage search
  * "sfx_prompt": ambient sound description in ENGLISH
- "title": max 65 chars compelling. "description": short + question + #shorts. "tags": 10-15 phrases.
Return ONLY JSON:
{"title":"","description":"","tags":[""],"scenes":[{"scene_id":1,"duration":8,"narration_or_dialogue":"","voice_emotion":"curious","character_actions_and_expressions":"","visual_prompt":"","stock_query":"","sfx_prompt":""}]}`;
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

module.exports = { generateJson, createWorldBible, createEpisodeScenes, createSingleScenes, generateCoverImage, generateCoverPollinations, continueSeries };
