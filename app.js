// MagicStory web istemcisi — backend API bağlantısı
const $ = id => document.getElementById(id);
async function api(path, method = "GET", body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

function note(el, msg, isErr) {
  if (!el) return;
  el.style.display = "block";
  el.classList.toggle("err", !!isErr);
  el.textContent = msg;
}

function topProgress(pct) {
  const bar = $("topbar");
  bar.classList.add("active");
  bar.querySelector(".fill").style.width = Math.min(100, pct) + "%";
  if (pct >= 100) setTimeout(() => { bar.classList.remove("active"); bar.querySelector(".fill").style.width = "0%"; }, 900);
}

async function pollJob(jobId, onUpdate) {
  for (;;) {
    await new Promise(r => setTimeout(r, 1500));
    const j = await api("/api/jobs/" + jobId);
    if (onUpdate) onUpdate(j);
    if (j.done) {
      if (j.error) throw new Error(j.error);
      return j.result;
    }
  }
}

function selVal(sel) {
  const v = sel?.value || "";
  return parseInt(v) || v;
}

function selectedCardName(stripId) {
  const el = document.querySelector(`#${stripId} .vcard.sel b`);
  return el ? el.textContent.trim() : "";
}

// ---------- Seri planı ----------
function renderSeries(series) {
  const list = $("epList");
  if (!list || !series) return;
  list.innerHTML = series.episodes.map(e => `
    <div class="epcard"><div class="epnum">${e.number}</div><div>
      <b>${e.title || "Bölüm " + e.number}</b>
      <p>${e.summary || ""}</p>
      ${e.file ? `<video class="video-inline" controls preload="metadata" src="/media/${encodeURIComponent(e.file)}"></video>` : ""}
    </div></div>`).join("");
  const h = document.querySelector(".series-only .panel:last-child .panel-head p");
  if (h) h.textContent = `${series.name} — ${series.episodes.filter(x => x.file).length}/${series.episodes.length} bölüm üretildi`;
}

async function createPlan() {
  const btn = $("planBtn");
  btn.disabled = true;
  note($("epProgress"), "Evren ve karakter kartı yazılıyor — 20-40 saniye sürebilir…");
  topProgress(20);
  try {
    const genreMap = { "Korku ve Gerilim": "Korku ve Gerilim", "Gizem": "Gizem", "Bilim Kurgu": "Bilim Kurgu", "Karanlık Fantastik": "Karanlık Fantastik" };
    const genre = genreMap[selectedCardName("genreStrip")] || "Korku ve Gerilim";
    const { jobId } = await api("/api/series/plan", "POST", {
      genre,
      episodeCount: selVal($("epCountSel")) || 10,
      episodeSeconds: selVal($("epDurSel")) || 90,
      idea: $("ideaInput").value.trim(),
    });
    const series = await pollJob(jobId, j => { topProgress(j.pct); note($("epProgress"), j.stage + "…"); });
    renderSeries(series);
    topProgress(100);
    note($("epProgress"), `✔ "${series.name}" planlandı — ${series.episodes.length} bölüm. Karakterler tüm seride sabit. Onaylayıp üretimi başlatabilirsin.`);
  } catch (e) {
    note($("epProgress"), "Hata: " + e.message, true);
    topProgress(100);
  }
  btn.disabled = false;
}

async function produceNext(number) {
  note($("epProgress"), "Bölüm üretimi başladı…");
  try {
    await api("/api/series/approve", "POST");
    const { jobId } = await api("/api/episode/produce", "POST", number ? { number } : {});
    const result = await pollJob(jobId, j => { topProgress(j.pct); note($("epProgress"), j.stage + "… %" + j.pct); note($("studioProgress"), j.stage + "… %" + j.pct); });
    topProgress(100);
    note($("epProgress"), `✔ "${result.title}" hazır — ${Math.round(result.duration)} sn, ${result.scenes} sahne.`);
    // yönlendirme adresi metni
const ru = $("redirectUriText");
if (ru) ru.textContent = location.origin + "/api/youtube/callback";

loadState();
  } catch (e) {
    note($("epProgress"), "Hata: " + e.message, true);
    note($("studioProgress"), "Hata: " + e.message, true);
    topProgress(100);
  }
}

// ---------- YouTube ----------
async function refreshYoutube(connected) {
  const pill = document.querySelector(".channel-pill");
  try {
    const ch = await api("/api/youtube/channel");
    $("ytStatus").textContent = "BAĞLI";
    $("ytStatus").classList.remove("off");
    $("ytTitle").textContent = ch.title;
    $("ytText").textContent = "Kanal bağlı — otomatik yükleme aktif.";
    $("ytBtn").textContent = "Bağlantıyı kes";
    const av = $("ytAvatar");
    if (ch.thumbnail) { av.src = ch.thumbnail; av.style.display = "block"; }
    const link = $("ytChannelLink");
    if (ch.customUrl) { link.href = "https://youtube.com/" + ch.customUrl; link.style.display = "inline-block"; }
    else if (ch.id) { link.href = "https://youtube.com/channel/" + ch.id; link.style.display = "inline-block"; }
    $("subs").textContent = Number(ch.subscribers).toLocaleString("tr");
    $("views").textContent = Number(ch.views).toLocaleString("tr");
    $("vids").textContent = ch.videos;
    if (pill) pill.innerHTML = '<span class="dot" style="background:var(--accent)"></span> ' + ch.title;
  } catch {
    $("ytStatus").textContent = "BAĞLI DEĞİL";
    $("ytStatus").classList.add("off");
    $("ytTitle").textContent = "YouTube kanalını bağla";
    $("ytText").textContent = "Önce aşağıya Google OAuth istemcini kaydet, sonra bağlan.";
    $("ytBtn").textContent = "YouTube'a bağlan";
    const av2 = $("ytAvatar"); if (av2) av2.style.display = "none";
    const lk = $("ytChannelLink"); if (lk) lk.style.display = "none";
    if (pill) pill.innerHTML = '<span class="dot"></span> YouTube bağlı değil';
  }
}

async function ytConnectClick() {
  const st = await api("/api/state");
  if (st.youtube.connected) {
    if (confirm("YouTube bağlantısı kesilsin mi?")) {
      await api("/api/youtube/disconnect", "POST");
      refreshYoutube();
    }
    return;
  }
  if (!st.youtube.configured) {
    alert("YouTube bağlantısı henüz yönetici tarafından ayarlanmadı.");
    return;
  }
  location.href = "/api/youtube/connect";
}

// ---------- Geçmiş ----------
function renderHistory(history) {
  const grid = $("historyGrid");
  if (!grid) return;
  if (!history.length) {
    grid.innerHTML = '<p class="sub">Henüz üretilmiş video yok. İçerik ve ses sayfasından seri oluştur.</p>';
    return;
  }
  grid.innerHTML = history.map(h => `
    <article class="history-card">
      <video class="video-inline" style="margin:0;border-radius:0;height:200px;object-fit:cover" controls preload="metadata" src="/media/${encodeURIComponent(h.fileName)}"></video>
      <div class="info">
        <h3>${h.title}</h3>
        <p>${new Date(h.date).toLocaleDateString("tr")} · ${Math.round(h.duration)} sn · ${h.series} B${h.episode}</p>
        <div class="actions">
          <span class="status">${h.uploaded ? "Yüklendi" : "Yerel"}</span>
          ${!h.uploaded ? `<button class="btn-primary" style="padding:5px 10px;font-size:12px" onclick="uploadVideo('${h.fileName}')">YouTube'a yükle</button>` : h.youtubeId ? `<a class="btn-secondary" style="padding:5px 10px;font-size:12px;text-decoration:none" href="https://youtube.com/shorts/${h.youtubeId}" target="_blank">Aç</a>` : ""}
          <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="deleteVideo('${h.fileName}',this)">Sil</button>
        </div>
      </div>
    </article>`).join("");
}

window.uploadVideo = async fileName => {
  try {
    const { jobId } = await api("/api/episode/upload", "POST", { fileName, privacy: "private" });
    const r = await pollJob(jobId, j => topProgress(j.pct));
    topProgress(100);
    alert("Yüklendi: " + r.url);
    // yönlendirme adresi metni
const ru = $("redirectUriText");
if (ru) ru.textContent = location.origin + "/api/youtube/callback";

loadState();
  } catch (e) { alert("Yükleme hatası: " + e.message); topProgress(100); }
};

window.deleteVideo = async (fileName, btn) => {
  if (!confirm("Video dosyası da silinsin mi?")) return;
  await api("/api/history/delete", "POST", { fileName });
  btn.closest(".history-card").remove();
};

// ---------- Ayarlar ----------
async function saveKeys() {
  const gemini = $("geminiKeyInput").value.trim();
  const pixabay = $("pixabayKeyInput").value.trim();
  if (!gemini && !pixabay) return;
  await api("/api/keys", "POST", { gemini, pixabay });
  $("keysStatus").textContent = "✓ Kaydedildi";
  $("geminiKeyInput").value = ""; $("pixabayKeyInput").value = "";
  setTimeout(() => $("keysStatus").textContent = "", 2000);
}

async function saveYtConfig() {
  try {
    await api("/api/youtube/config", "POST", {
      clientId: $("ytClientId").value.trim(),
      clientSecret: $("ytClientSecret").value.trim(),
    });
    $("ytConfigStatus").textContent = "✓ Kaydedildi — şimdi yukarıdan bağlanabilirsin";
  } catch (e) { $("ytConfigStatus").textContent = "Hata: " + e.message; }
}

async function saveSettings() {
  const lang = document.querySelectorAll(".single-only .panel")[1]?.querySelectorAll("select")[0]?.value;
  await api("/api/settings", "POST", {
    language: lang === "English" ? "en" : "tr",
    captionColor: document.querySelectorAll(".fselect")[3]?.value || "Sarı",
  });
}

// ---------- Başlatma ----------
async function loadState() {
  try {
    const st = await api("/api/state");
    
    renderHistory(st.history);
    if (st.series) renderSeries(st.series);
    refreshYoutube();
    // stüdyo KPI
    const kpis = document.querySelectorAll("#studioPage .kpi b");
    if (kpis.length >= 2) {
      const today = st.history.filter(h => new Date(h.date).toDateString() === new Date().toDateString()).length;
      kpis[0].textContent = today;
      kpis[1].textContent = st.history.length;
    }
  } catch {}
}

$("planBtn")?.addEventListener("click", createPlan);
$("approveBtn")?.addEventListener("click", () => produceNext());
$("regenBtn")?.addEventListener("click", createPlan);
$("produceBtn")?.addEventListener("click", () => produceNext());
$("saveKeysBtn")?.addEventListener("click", saveKeys);
$("saveYtConfigBtn")?.addEventListener("click", saveYtConfig);
document.querySelector("#youtubePage .btn-primary")?.removeAttribute("onclick");
$("ytBtn")?.addEventListener("click", ytConnectClick);

// OAuth geri dönüş bildirimi
if (location.hash === "#youtube-connected") {
  alert("YouTube kanalı bağlandı!");
  history.replaceState(null, "", location.pathname);
} else if (location.hash === "#youtube-error") {
  alert("YouTube bağlantısı başarısız. İstemci bilgilerini ve yönlendirme adresini kontrol et.");
  history.replaceState(null, "", location.pathname);
}

// yönlendirme adresi metni
const ru = $("redirectUriText");
if (ru) ru.textContent = location.origin + "/api/youtube/callback";

loadState();
