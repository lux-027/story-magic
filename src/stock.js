// Pixabay/Pexels stok video: sahneye en uygun klip arama ve indirme
async function searchPixabay(key, query, minDuration) {
  const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}&per_page=10&safesearch=true`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("Pixabay " + res.status);
  const data = await res.json();
  const scored = (data.hits || []).map(h => {
    const tags = (h.tags || "").toLowerCase();
    let score = 0;
    for (const w of query.toLowerCase().split(/\s+/)) if (w.length > 2 && tags.includes(w)) score += 3;
    if (h.duration >= minDuration) score += 2;
    score += Math.min(2, (h.videos?.large?.width || 0) / 1000);
    return { h, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);
  return scored[0]?.h || null;
}

async function searchPexels(key, query, minDuration) {
  const res = await fetch(`https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=10&orientation=portrait`, {
    headers: { Authorization: key }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error("Pexels " + res.status);
  const data = await res.json();
  const hit = (data.videos || []).find(v => v.duration >= Math.max(3, minDuration - 2));
  if (!hit) return null;
  const file = (hit.video_files || []).filter(f => f.width <= 1080 && f.quality === "hd")[0] || hit.video_files?.[0];
  return file ? { directUrl: file.link, duration: hit.duration } : null;
}

function pixabayFile(hit) {
  const v = hit.videos || {};
  const pick = v.large || v.medium || v.small || v.tiny;
  return pick ? { directUrl: pick.url, duration: hit.duration } : null;
}

async function findClip({ pixabayKey, pexelsKey, query, altQuery, minDuration }) {
  const queries = [query, altQuery].filter(Boolean);
  for (const q of queries) {
    if (pixabayKey) {
      try {
        const hit = await searchPixabay(pixabayKey, q, minDuration);
        if (hit) { const f = pixabayFile(hit); if (f) return f; }
      } catch {}
    }
    if (pexelsKey) {
      try {
        const f = await searchPexels(pexelsKey, q, minDuration);
        if (f) return f;
      } catch {}
    }
  }
  return null;
}

async function download(url, outPath) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error("İndirme " + res.status);
  const fs = require("fs");
  const { Readable } = require("stream");
  const { pipeline } = require("stream/promises");
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(outPath));
  return outPath;
}

module.exports = { findClip, download };
