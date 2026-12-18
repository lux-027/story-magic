// MagicStory web istemcisi — tam işlevsel sürüm
const $ = id => document.getElementById(id);

async function api(path, method = "GET", body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || ("HTTP " + res.status));
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------- Toast bildirimleri ----------
function toast(msg, kind = "ok", ms = 4200) {
  const t = document.createElement("div");
  t.className = "toast " + (kind === "err" ? "err" : kind === "ok" ? "ok" : "");
  t.textContent = msg;
  $("toasts").appendChild(t);
  setTimeout(() => { t.style.opacity = "0"; t.style.transition = "opacity .4s"; setTimeout(() => t.remove(), 420); }, ms);
}

function topProgress(pct) {
  const fill = document.querySelector("#topbar .fill");
  fill.style.width = Math.min(100, pct) + "%";
  if (pct >= 100) setTimeout(() => { fill.style.width = "0%"; }, 900);
}

// ---------- Üretim yükleme paneli ----------
const STEP_DEFS = ["Senaryo yazılıyor", "Seslendirme üretiliyor", "Görüntüler işleniyor", "Kurgu ve altyazı", "Video hazır"];

function stageToStep(stage) {
  const s = (stage || "").toLowerCase();
  if (s.includes("senaryo") || s.includes("evren") || s.includes("karakter")) return 0;
  if (s.includes("seslendirme")) return 1;
  if (s.includes("görüntü") || s.includes("görsel") || s.includes("klip")) return 2;
  if (s.includes("birleş") || s.includes("altyazı") || s.includes("kurgu")) return 3;
  if (/\bhazır\b/.test(s)) return 4;
  return 1;
}

let prodTarget = 0, prodShown = 0, prodTimer = null, prodStartTime = 0, prodStageText = "", prodAvgMs = 0;
let activeJobId = null, prodMinimized = false, prodTitleText = "", prodLive = null;
const PRODUCE_BTNS = ["singleProduceBtn", "singleStudioBtn", "produceBtn", "planBtn"];

function lockProduceButtons(lock) {
  for (const id of PRODUCE_BTNS) {
    const b = $(id);
    if (b) b.disabled = lock;
  }
  document.querySelectorAll("#sdEpisodes .btn-primary").forEach(b => b.disabled = lock);
}

function prodShow(title) {
  prodTitleText = title || "Video üretiliyor";
  $("prodTitle").textContent = prodTitleText;
  $("chipTitle").textContent = prodTitleText;
  $("prodOverlay").classList.add("show");
  $("prodChip").style.display = "none";
  prodMinimized = false;
  lockProduceButtons(true);
  prodTarget = 0; prodShown = 0; prodStartTime = Date.now(); prodAvgMs = 0;
  prodUpdate(0, "Hazırlanıyor");
  clearInterval(prodTimer);
  prodTimer = setInterval(() => {
    // hedefe akıcı yaklaş; uzun aşamalarda yavaşça kendiliğinden ilerle
    if (prodShown < prodTarget) prodShown = Math.min(prodTarget, prodShown + (prodTarget - prodShown) * 0.12 + 0.15);
    else if (prodTarget < 95) prodShown = Math.min(prodTarget + 6, prodShown + 0.08);
    paintProd();
  }, 120);
  if (prodLive) renderHistory(historyData);
}
function fmtElapsed() {
  const s = Math.floor((Date.now() - prodStartTime) / 1000);
  return s < 60 ? s + " sn" : Math.floor(s / 60) + " dk " + (s % 60) + " sn";
}
function fmtDur(ms) {
  const s = Math.round(ms / 1000);
  return s < 60 ? s + " sn" : Math.floor(s / 60) + " dk " + (s % 60) + " sn";
}
function paintProd() {
  const C = 169.6;
  const pct = Math.min(100, prodShown);
  $("ringFg").style.strokeDashoffset = C - (C * pct / 100);
  $("prodPct").textContent = Math.round(pct);
  $("prodStage").textContent = prodStageText + " · " + fmtElapsed();
  $("prodBar").style.width = pct + "%";
  $("prodAvg").textContent = prodAvgMs ? "Ortalama üretim süresi: ~" + fmtDur(prodAvgMs) : "";
  const chipC = 169.6;
  $("chipRing").style.strokeDashoffset = chipC - (chipC * pct / 100);
  $("chipPct").textContent = "%" + Math.round(pct) + " · " + prodStageText;
  const lp = $("prodLivePct"), ls = $("prodLiveStage");
  if (lp) lp.textContent = "%" + Math.round(pct);
  if (ls) ls.textContent = prodStageText || "Hazırlanıyor";
}
function stageDetail(stage) {
  const s = stage || "";
  if (/senaryo/i.test(s)) return "Yapay zekâ sahne senaryosunu yazıyor";
  if (/evren|karakter/i.test(s)) return "Evren ve karakter kartları oluşturuluyor";
  const m = s.match(/Sahne (\d+)\/(\d+)/i);
  if (m && /seslendirme/i.test(s)) return `Sahne ${m[1]}/${m[2]} — duygulu seslendirme üretiliyor`;
  if (m && /görüntü|görsel|klip/i.test(s)) return `Sahne ${m[1]}/${m[2]} — görüntü bulunuyor ve işleniyor`;
  if (/birleş/i.test(s)) return "Sahneler tek videoda birleştiriliyor";
  if (/altyazı/i.test(s)) return "Kelime zamanlamalı altyazılar işleniyor";
  if (/\bhazır\b/i.test(s)) return "Video hazır";
  if (/hazırlanıyor/i.test(s)) return "Üretim hazırlanıyor";
  return s;
}
function prodUpdate(pct, stage) {
  prodTarget = Math.max(prodTarget, pct || 0);
  prodStageText = stageDetail(stage);
  const cur = stageToStep(stage);
  $("prodSteps").innerHTML = STEP_DEFS.map((label, i) => {
    const done = i < cur || pct >= 100;
    const cls = done ? "done" : i === cur ? "run" : "";
    const mark = done ? "✓" : i === cur ? "●" : "";
    return `<div class="pstep ${cls}"><span class="sdot">${mark}</span>${label}</div>`;
  }).join("");
  paintProd();
}
function prodHide() {
  prodTarget = 100;
  activeJobId = null;
  prodLive = null;
  renderHistory(historyData);
  setTimeout(() => {
    clearInterval(prodTimer);
    $("prodOverlay").classList.remove("show");
    $("prodChip").style.display = "none";
    lockProduceButtons(false);
  }, 900);
}

// minimize / maximize / cancel
window.prodMaximize = () => {
  prodMinimized = false;
  $("prodChip").style.display = "none";
  $("prodOverlay").classList.add("show");
};
$("prodMinimize")?.addEventListener("click", () => {
  prodMinimized = true;
  $("prodOverlay").classList.remove("show");
  $("prodChip").style.display = "flex";
});
// Site içi onay penceresi — native confirm() yerine
function confirmDialog(msg, yesText = "Evet") {
  return new Promise(res => {
    const m = $("confirmModal");
    $("confirmMsg").textContent = msg;
    $("confirmYes").textContent = yesText;
    m.classList.add("open");
    const done = v => { m.classList.remove("open"); res(v); };
    $("confirmYes").onclick = () => done(true);
    $("confirmNo").onclick = () => done(false);
    m.onclick = e => { if (e.target === m) done(false); };
  });
}

window.prodCancelNow = async () => {
  if (!activeJobId) return;
  if (!(await confirmDialog("Üretim iptal edilsin mi? Şu ana kadarki işlem silinir.", "Evet, iptal et"))) return;
  try { await api("/api/jobs/cancel", "POST", { jobId: activeJobId }); } catch {}
};
$("prodCancel")?.addEventListener("click", window.prodCancelNow);

// panel açıkken aşağı kaydırma veya boş alana tıklama → arka plana al
$("prodOverlay")?.addEventListener("wheel", e => {
  if (e.deltaY > 10) $("prodMinimize")?.click();
}, { passive: true });
$("prodOverlay")?.addEventListener("click", e => {
  if (e.target === $("prodOverlay")) $("prodMinimize")?.click();
});

async function pollJob(jobId, title) {
  activeJobId = jobId;
  for (;;) {
    await new Promise(r => setTimeout(r, 1500));
    let j;
    try {
      j = await api("/api/jobs/" + jobId);
    } catch (e) {
      if (e.status === 404) throw new Error("Üretim kaydı bulunamadı — sunucu yeniden başlatılmış, tekrar üret.");
      throw e;
    }
    if (j.avgMs) prodAvgMs = j.avgMs;
    prodUpdate(j.pct || 0, j.stage);
    topProgress(j.pct || 0);
    if (j.done) {
      if (j.error) {
        if (j.error === "İptal edildi") { toast("Üretim iptal edildi."); const err = new Error("İptal edildi"); err.cancelled = true; throw err; }
        throw new Error(j.error);
      }
      prodUpdate(100, "Video hazır");
      return j.result;
    }
  }
}

function selVal(sel) {
  const v = sel?.value || "";
  const n = parseInt(v);
  return isNaN(n) ? v : n;
}
function selectedCardName(stripId) {
  const el = document.querySelector(`#${stripId} .vcard.sel b`);
  return el ? el.textContent.trim() : "";
}

// ---------- Sayfa geçişi ----------
window.showPage = id => {
  document.querySelectorAll(".app-page").forEach(x => x.classList.remove("active"));
  $(id).classList.add("active");
  document.querySelectorAll("nav button").forEach(x => x.classList.toggle("active", x.dataset.page === id));
  if (id === "historyPage") renderHistory(historyData);
  if (id === "youtubePage") loadStorage();
  if (id === "seriesPage") {
    if ($("seriesDetail")) $("seriesDetail").style.display = "none";
    if ($("seriesGrid")) $("seriesGrid").style.display = "";
    if ($("seriesCreate")) $("seriesCreate").style.display = "";
  }
  window.scrollTo(0, 0);
};

// ---------- Görsel kart listeleri ----------
const cats = [
  ["Karışık", "mixed", "Her videoda farklı"], ["İlginç Bilgiler", "facts", "Aklına gelmeyen gerçekler"],
  ["Gizemli Olaylar", "mystery", "Çözülemeyen dosyalar"], ["Korku ve Gerilim", "horror", "Tüyler ürperten anlar"],
  ["Tarih Sırları", "history", "Karanlık sayfalar"],
  ["Uzay ve Bilim", "space", "Evrenin derinlikleri"], ["Psikoloji Bilgileri", "psychology", "Zihnin oyunları"],
  ["Hayvanlar Dünyası", "animals", "Vahşi doğanın sırları"], ["Teknoloji", "technology", "Geleceğin icatları"],
  ["Dünya Rekorları", "records", "İmkansızı başaranlar"], ["Ülkeler ve Kültürler", "culture", "Dünyanın renkleri"],
  ["İnsan Vücudu", "body", "Bedenin mucizeleri"], ["Doğa Olayları", "nature", "Doğanın gücü"],
  ["Okyanus Sırları", "ocean", "Derinlerdeki dünya"], ["Motivasyon", "motivation", "İlham veren hikâyeler"],
  ["Çocuklar: Hayvan Bilgileri", "kids-animals", "Minikler için"], ["Çocuklar: Kısa Masallar", "fairy", "Minikler için"],
];
const tones = [
  ["Otomatik", "auto", "Yapay zekâ seçsin"], ["Merak uyandırıcı", "curious", "İzleyiciyi bağlar"],
  ["Gizemli", "mystery-tone", "Gerilimli anlatım"], ["Eğlenceli", "fun", "Neşeli üslup"],
  ["Enerjik", "energetic", "Hızlı ve dinamik"], ["Ciddi ve bilgilendirici", "serious", "Belgesel tarzı"],
  ["Duygusal", "emotional", "Hissettiren anlatım"],
];
const genres = [
  ["Korku ve Gerilim", "mystery", "Varsayılan ve en güçlü"], ["Gizem", "curious", "Dedektiflik tarzı"],
  ["Bilim Kurgu", "space", "Fütüristik evrenler"], ["Karanlık Fantastik", "fairy", "Büyülü ama ürkütücü"],
];

function buildCards(id, list, selIdx) {
  const el = $(id);
  if (!el) return;
  el.innerHTML = list.map(([n, img, d], i) => `
    <div class="vcard${i === selIdx ? " sel" : ""}" data-name="${n}">
      <img src="assets/${img}.jpg" alt="${n}" onerror="this.style.display='none'">
      <div class="cap"><b>${n}</b><span>${d}</span></div>
    </div>`).join("");
  el.addEventListener("click", e => {
    const card = e.target.closest(".vcard");
    if (!card) return;
    el.querySelectorAll(".vcard").forEach(c => c.classList.remove("sel"));
    card.classList.add("sel");
    saveSettings();
  });
}
buildCards("catStrip", cats, 1);

buildCards("toneStrip", tones, 0);
buildCards("genreStrip", genres, 0);

// ---------- Mod seçici ----------
$("modeSeg")?.addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  document.querySelectorAll("#modeSeg button").forEach(x => x.classList.remove("active"));
  b.classList.add("active");
  document.body.className = "mode-" + b.dataset.mode;
});

// ---------- Ayarlar: manuel kaydetme ----------
const CAP_FONTS = {
  "Modern": "Segoe UI", "Güçlü": "Arial Black", "Sinematik": "Impact", "Temiz": "Trebuchet MS",
  "Klasik": "Georgia", "El Yazısı": "Comic Sans MS", "Konsol": "Consolas", "Retro": "Courier New", "Yuvarlak": "Verdana",
};
const CAP_COLORS = { "Sarı": "#ffe500", "Beyaz": "#ffffff", "Yeşil": "#33ff66", "Turuncu": "#ff9900" };

function collectSettings() {
  return {
    language: $("setLang").value,
    rate: $("setRate").value,
    captionColor: $("setCapColor").value,
    captionFont: CAP_FONTS[$("setCapFont").value] || "Segoe UI",
    category: selectedCardName("catStrip"),
    tone: selectedCardName("toneStrip"),
    privacy: $("setPrivacy").value,
    madeForKids: $("setKids").value === "yes",
    autoUpload: $("setAutoUpload")?.value === "yes",
    videoMode: $("vidModeSel")?.value || "auto",
  };
}
// Ayar değişti — Kaydet + Geri al butonları aktifleşir
function saveSettings() {
  const b = $("settingsSaveBtn");
  if (b) b.disabled = false;
  const r = $("settingsRevertBtn");
  if (r) r.style.display = "";
}
["setLang", "setRate", "setCapColor", "setCapFont", "setPrivacy", "setKids", "setAutoUpload", "singleDurSel", "vidModeSel"].forEach(id => {
  $(id)?.addEventListener("change", () => { saveSettings(); updateCapPreview(); });
});
$("settingsSaveBtn")?.addEventListener("click", async () => {
  await saveSettingsNow();
  savedFormSnapshot = snapshotForm();
  const b = $("settingsSaveBtn");
  if (b) b.disabled = true;
  const r = $("settingsRevertBtn");
  if (r) r.style.display = "none";
  toast("Ayarlar kaydedildi");
});
// Geri al — son kaydedilen ayarlara döner, değişiklikler uygulanmaz
let savedFormSnapshot = null;
function snapshotForm() {
  return {
    language: $("setLang")?.value, rate: $("setRate")?.value, captionColor: $("setCapColor")?.value,
    captionFont: $("setCapFont")?.value, privacy: $("setPrivacy")?.value, kids: $("setKids")?.value,
    dur: $("singleDurSel")?.value, videoMode: $("vidModeSel")?.value, autoUpload: $("setAutoUpload")?.value,
    category: selectedCardName("catStrip"), tone: selectedCardName("toneStrip"),
  };
}
function restoreForm(s) {
  if (!s) return;
  if (s.language && $("setLang")) $("setLang").value = s.language;
  if (s.rate && $("setRate")) $("setRate").value = s.rate;
  if (s.captionColor && $("setCapColor")) $("setCapColor").value = s.captionColor;
  if (s.captionFont && $("setCapFont")) $("setCapFont").value = s.captionFont;
  if (s.privacy && $("setPrivacy")) $("setPrivacy").value = s.privacy;
  if (s.kids && $("setKids")) $("setKids").value = s.kids;
  if (s.dur && $("singleDurSel")) $("singleDurSel").value = s.dur;
  if (s.videoMode && $("vidModeSel")) $("vidModeSel").value = s.videoMode;
  if (s.autoUpload && $("setAutoUpload")) $("setAutoUpload").value = s.autoUpload;
  if (s.category) selectCardByName("catStrip", s.category);
  if (s.tone) selectCardByName("toneStrip", s.tone);
  updateCapPreview();
}
$("settingsRevertBtn")?.addEventListener("click", () => {
  restoreForm(savedFormSnapshot);
  const b = $("settingsSaveBtn");
  if (b) b.disabled = true;
  $("settingsRevertBtn").style.display = "none";
  toast("Değişiklikler geri alındı");
});

// AI video anahtarları — /api/keys'a yazılır, durum gösterilir
$("aiKeysSaveBtn")?.addEventListener("click", async () => {
  const payload = {};
  const acc = $("keyKlingAcc")?.value.trim(), sec = $("keyKlingSec")?.value.trim(), rw = $("keyRunway")?.value.trim();
  if (acc) payload.kling_access = acc;
  if (sec) payload.kling_secret = sec;
  if (rw) payload.runway = rw;
  if (!Object.keys(payload).length) { toast("Kaydedilecek anahtar yok"); return; }
  await fetch("/api/keys", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  $("keyKlingAcc").value = $("keyKlingSec").value = $("keyRunway").value = "";
  refreshAiKeyState();
  const f = $("aiKeysSaved");
  if (f) { f.style.opacity = "1"; setTimeout(() => f.style.opacity = "0", 1800); }
});
async function refreshAiKeyState() {
  const el = $("aiKeyState");
  if (!el) return;
  try {
    const d = await (await fetch("/api/aistatus")).json();
    el.textContent = d.providers.length
      ? "Aktif: " + d.providers.join(", ") + " — gerçek AI video üretilir"
      : "Sağlayıcı yok — 'AI video' modu hata verir";
    el.style.color = d.providers.length ? "var(--ok)" : "var(--muted)";
  } catch { el.textContent = "—"; }
}
refreshAiKeyState();

function updateCapPreview() {
  const t = $("capPrevText");
  if (!t) return;
  t.style.color = CAP_COLORS[$("setCapColor").value] || "#ffe500";
  t.style.fontFamily = '"' + (CAP_FONTS[$("setCapFont").value] || "Segoe UI") + '",sans-serif';
}
updateCapPreview();

function applySettings(st) {
  if (!st) return;
  if (st.language && $("setLang")) $("setLang").value = st.language;
  if (st.rate && $("setRate")) $("setRate").value = st.rate;
  if (st.captionColor && $("setCapColor")) $("setCapColor").value = st.captionColor;
  if (st.privacy && $("setPrivacy")) $("setPrivacy").value = st.privacy;
  if ($("setKids")) $("setKids").value = st.madeForKids ? "yes" : "no";
  if (st.category) selectCardByName("catStrip", st.category);
  if (st.tone) selectCardByName("toneStrip", st.tone);
  if (st.videoMode && $("vidModeSel")) $("vidModeSel").value = st.videoMode;
  if ($("setAutoUpload")) $("setAutoUpload").value = st.autoUpload ? "yes" : "no";
  updateCapPreview();
  savedFormSnapshot = snapshotForm();
}
function selectCardByName(stripId, name) {
  const el = $(stripId);
  if (!el) return;
  const card = [...el.querySelectorAll(".vcard")].find(c => c.dataset.name === name);
  if (card) {
    el.querySelectorAll(".vcard").forEach(c => c.classList.remove("sel"));
    card.classList.add("sel");
  }
}

// ---------- Tekli video üretimi ----------
async function startSingleProduce(idea) {
  prodLive = { kind: "single", title: "Tekli video" };
  prodShow("Tekli video üretiliyor");
  try {
    const st = await api("/api/state");
    const { jobId } = await api("/api/single/produce", "POST", {
      category: st.settings?.category || selectedCardName("catStrip") || "İlginç Bilgiler",
      tone: st.settings?.tone || "Otomatik",
      seconds: selVal($("singleDurSel")) || 45,
      idea: idea || "",
    });
    const result = await pollJob(jobId);
    topProgress(100);
    toast(`"${result.title}" hazır — Geçmiş sayfasında izleyebilirsin.`);
    loadState();
  } catch (e) {
    if (!e.cancelled) toast("Üretim hatası: " + e.message, "err");
  }
  prodHide();
}

$("singleProduceBtn")?.addEventListener("click", async () => {
  const btn = $("singleProduceBtn");
  btn.disabled = true;
  await saveSettingsNow();
  const idea = $("topicInput")?.value.trim() || "";
  showPage("studioPage");
  await startSingleProduce(idea);
  btn.disabled = false;
});
async function saveSettingsNow() {
  try { await api("/api/settings", "POST", collectSettings()); } catch {}
}

// ---------- Seri / Hikâyeler ----------
let allSeries = [];
let openSeriesId = null;

function coverSrc(s) {
  return s?.cover ? (s.cover.startsWith("assets/") ? "/" + s.cover : "/media/" + s.cover) : "assets/" + (GENRE_COVERS[s?.genre] || "mystery") + ".jpg";
}

function seriesRowHtml(s, sel, onClick) {
  const done = s.episodes.filter(e => e.file).length;
  const finished = done >= s.episodes.length;
  return `<div class="srow${sel ? " sel" : ""}" onclick="${onClick}">
    <img class="srow-img" src="${coverSrc(s)}" alt="" onerror="this.src='assets/${GENRE_COVERS[s.genre] || "mystery"}.jpg'">
    <div class="srow-info">
      <b>${s.name}</b>
      <span>${s.genre || "Hikâye"} · ${done}/${s.episodes.length} bölüm üretildi</span>
    </div>
    <span class="srow-tag${finished ? " done" : ""}">${finished ? "Bitti" : "Aktif"}</span>
  </div>`;
}

function seriesCardEl(s) {
  const done = s.episodes.filter(e => e.file).length;
  const finished = done >= s.episodes.length;
  return `<div class="scard" onclick="openSeries('${s.id}')">
    <img class="scard-img" src="${coverSrc(s)}" alt="" onerror="this.src='assets/${GENRE_COVERS[s.genre] || "mystery"}.jpg'">
    <span class="scard-tag${finished ? " done" : ""}">${finished ? "Bitti" : "Aktif"}</span>
    <div class="scard-body">
      <b>${s.name}</b>
      <span>${s.genre || "Hikâye"} · ${done}/${s.episodes.length} bölüm üretildi</span>
    </div>
  </div>`;
}
function renderSeriesGrid() {
  const grid = $("seriesGrid");
  if (!grid) return;
  grid.innerHTML = allSeries.length
    ? allSeries.map(seriesCardEl).join("")
    : '<p class="sub">Henüz hikâye yok — İçerik ve ses sayfasından ilk serini oluştur.</p>';
}

window.shareSite = async () => {
  const data = {
    title: "MagicStory — Otomatik Shorts Stüdyosu",
    text: "Yapay zekâyla Türkçe YouTube Shorts hikâyeleri üret — senaryo, seslendirme, görüntü ve altyazı otomatik.",
    url: location.origin,
  };
  try {
    if (navigator.share) { await navigator.share(data); return; }
    throw new Error("no share api");
  } catch (e) {
    if (e.name === "AbortError") return; // kullanıcı paylaşımı kapattı
    try {
      await navigator.clipboard.writeText(`${data.text}\n${data.url}`);
      toast("Bağlantı panoya kopyalandı — istediğin yerde paylaş.");
    } catch {
      toast("Bağlantı: " + data.url, "err");
    }
  }
};

// Stüdyo promo bandı: eğik kapak kolajı + reklam kartları
function renderPromo() {
  const collage = $("promoCollage");
  if (collage) {
    const genreImgs = ["mystery", "curious", "space", "fairy", "horror", "history", "nature", "facts"].map(g => "assets/" + g + ".jpg");
    const pool = [...allSeries.map(s => coverSrc(s)), ...genreImgs, ...genreImgs].slice(0, 12);
    collage.innerHTML = pool.map(src => `<img src="${src}" alt="" onerror="this.remove()">`).join("");
  }
  const box = $("promoCards");
  if (!box) return;
  const count = {};
  for (const s of allSeries) count[s.genre] = (count[s.genre] || 0) + s.episodes.filter(e => e.file).length;
  const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  // tür adı → görsel dosyası (kategori kartlarının görselleri)
  const imgOf = {};
  [...cats, ...genres].forEach(([n, f]) => { if (!imgOf[n]) imgOf[n] = f; });
  const gAsset = g => "assets/" + (imgOf[g] || "mystery") + ".jpg";

  const featGenre = promoData?.genre || "Korku ve Gerilim";
  const pool = [{ tag: "ÖNE ÇIKAN", title: featGenre, sub: "Günün öne çıkan türü — hemen dene", genre: featGenre,
    img: promoData?.img || gAsset(featGenre) }];
  if (top && top[1] > 0)
    pool.push({ tag: "EN ÇOK ÜRETİLEN", title: top[0], sub: `${top[1]} bölüm üretildi — seriye devam et`, genre: top[0], img: gAsset(top[0]) });
  const last = allSeries[0];
  if (last) pool.push({ tag: "SON HİKÂYEN", title: last.name, sub: `${last.episodes.length} bölümlük seri`, genre: last.genre, sid: last.id, img: coverSrc(last) });
  // tür kartları: veri kartlarında kullanılmayan her tür, kendi görseliyle
  const used = new Set(pool.map(c => c.genre));
  for (const [n, f] of cats.map(c => [c[0], c[1]]).concat(genres.map(g => [g[0], g[1]])))
    if (!used.has(n)) pool.push({ tag: "KEŞFET", title: n, sub: "Bu türde video veya hikâye üret", genre: n, img: "assets/" + f + ".jpg" });

  promoPool = pool;
  promoOffset = 0;
  renderPromoWindow();
  startPromoRotation();
}
let promoPool = [], promoOffset = 0, promoTimer = null;
function renderPromoWindow() {
  const box = $("promoCards");
  if (!box) return;
  const n = promoPool.length;
  const vis = n <= 3 ? promoPool : [0, 1, 2].map(i => promoPool[(promoOffset + i) % n]);
  box.innerHTML = vis.map(c => `
    <div class="promo-card promo-slide" onclick="promoGo('${c.sid || ""}','${c.genre}')">
      <img src="${c.img}" alt="" onerror="this.style.display='none'">
      <div class="pc-txt"><span class="pc-tag">${c.tag}</span><b>${c.title}</b><span class="pc-sub">${c.sub}</span></div>
    </div>`).join("");
}
// 3 kart birlikte kayar — her 10 sn bir sonraki üçlü
function startPromoRotation() {
  if (promoTimer) return;
  promoTimer = setInterval(() => {
    if (document.hidden || promoPool.length <= 3) return;
    promoOffset = (promoOffset + 3) % promoPool.length;
    renderPromoWindow();
  }, 10000);
}
let promoData = null, promoLoading = false;
function loadPromo() {
  if (promoLoading) return;
  promoLoading = true;
  fetch("/api/promo").then(r => r.json()).then(d => { promoData = d; promoLoading = false; renderPromo(); })
    .catch(() => { promoLoading = false; });
}
loadPromo();
window.promoGo = (sid, genre) => {
  showPage("contentPage");
  if (sid) { openSeries(sid); return; }
  selectCardByName("catStrip", genre);
  selectCardByName("genreStrip", genre);
  toast(`"${genre}" seçildi — ister tekli video ister hikâye üret.`);
};

window.openSeries = id => {
  openSeriesId = id;
  showPage("seriesPage");
  $("seriesGrid").style.display = "none";
  if ($("seriesCreate")) $("seriesCreate").style.display = "none";
  $("seriesDetail").style.display = "block";
  renderDetail();
  window.scrollTo(0, 0);
};

function renderDetail() {
  const s = allSeries.find(x => x.id === openSeriesId);
  if (!s) return;
  $("sdName").textContent = s.name;
  $("sdMeta").textContent = `${s.genre} · ${s.episodes.length} bölüm · ~${s.episodeSeconds || 90} sn`;
  const poster = $("sdPoster");
  if (poster) { poster.src = coverSrc(s); poster.style.display = ""; poster.onerror = () => { poster.style.display = "none"; }; }
  const done = s.episodes.filter(e => e.file).length;
  $("sdCount").textContent = `${done}/${s.episodes.length}`;
  if (s.characters && s.characters.length) {
    $("sdWorldPanel").style.display = "block";
    $("sdChars").innerHTML = s.characters.map(c => `
      <div style="background:#17181c;border:1px solid var(--line);border-radius:11px;padding:13px 15px;margin-bottom:9px">
        <b style="font-size:13.5px">${c.name}</b> <span style="color:var(--muted);font-size:12px">— ${c.role || ""}</span>
        <p style="font-size:12px;color:var(--muted);margin-top:5px;line-height:1.55">${c.appearance_en || ""}</p>
      </div>`).join("") +
      (s.world_card_en ? `<div style="background:#17181c;border:1px solid var(--line);border-radius:11px;padding:13px 15px"><b style="font-size:13px">Mekân ve atmosfer</b><p style="font-size:12px;color:var(--muted);margin-top:5px;line-height:1.55">${s.world_card_en}</p></div>` : "");
  }
  renderEpisodesPage(s, epPage);
}

const EP_PAGE_SIZE = 6;
let epPage = 0;

function epCover(s) {
  const covers = { "Korku ve Gerilim": "mystery", "Gizem": "curious", "Bilim Kurgu": "space", "Karanlık Fantastik": "fairy" };
  return covers[s.genre] || "mystery";
}

window.continueSeriesModal = () => {
  if (openSeriesId) $("continueModal").classList.add("open");
};
$("continueModalClose").addEventListener("click", () => $("continueModal").classList.remove("open"));
$("continueModal").addEventListener("click", e => { if (e.target.id === "continueModal") e.target.classList.remove("open"); });
document.querySelectorAll("#continueModal [data-cmode]").forEach(btn => btn.addEventListener("click", async () => {
  $("continueModal").classList.remove("open");
  const s = allSeries.find(x => x.id === openSeriesId);
  if (!s) return;
  prodShow(`"${s.name}" devam bölümleri yazılıyor`);
  prodLive({ kind: "plan", series: s.name, title: `${s.name} — devam bölümleri` });
  try {
    const { jobId } = await api("/api/series/continue", "POST", { seriesId: s.id, count: +btn.dataset.cmode });
    const job = await pollJob(jobId);
    if (job.status === "error") throw new Error(job.error || "Devam üretilemedi.");
    toast(`${job.result?.added || ""} yeni bölüm eklendi — devam sezonu hazır.`);
  } catch (e) { toast(e.message, "err"); }
  prodHide();
  await refreshSeries();
  renderDetail();
}));

window.deleteSeries = async () => {
  const s = allSeries.find(x => x.id === openSeriesId);
  if (!s) return;
  if (!(await confirmDialog(`"${s.name}" silinsin mi? Tüm bölümler, kapaklar ve videolar kalıcı olarak silinir.`, "Evet, sil"))) return;
  try {
    await api("/api/series/delete", "POST", { seriesId: s.id });
    toast("Hikâye silindi.");
    openSeriesId = null;
    $("seriesDetail").style.display = "none";
    $("seriesGrid").style.display = "";
    if ($("seriesCreate")) $("seriesCreate").style.display = "";
    await refreshSeries();
  } catch (e) { toast(e.message, "err"); }
};

window.epGoPage = n => {
  const s = allSeries.find(x => x.id === openSeriesId);
  if (!s) return;
  const pages = Math.ceil(s.episodes.length / EP_PAGE_SIZE);
  epPage = Math.max(0, Math.min(pages - 1, n));
  renderEpisodesPage(s, epPage);
};

function renderEpisodesPage(s, page) {
  const pages = Math.ceil(s.episodes.length / EP_PAGE_SIZE);
  const items = s.episodes.slice(page * EP_PAGE_SIZE, page * EP_PAGE_SIZE + EP_PAGE_SIZE);
  const cover = coverSrc(s);
  $("sdEpisodes").innerHTML = `<div class="eplist">` + items.map(e => `
    <div class="srow flat" style="cursor:pointer;flex-wrap:wrap${e.file ? ";grid-column:1/-1" : ""}" onclick="openEpModal('${s.id}',${e.number})">
      <div class="srow-thumb">
        <img class="srow-img" src="${e.image ? "/" + e.image : cover}" alt="" onerror="this.onerror=null;this.src='${cover}'">
        <span class="srow-eb">${e.number}</span>
      </div>
      <div class="srow-info">
        <b>${e.title || "Bölüm " + e.number}</b>
        <span style="white-space:normal">${e.summary || e.synopsis || ""}</span>
      </div>
      ${e.file
        ? '<span class="srow-tag done">Hazır</span><video class="video-inline" controls preload="metadata" onclick="event.stopPropagation()" src="/media/' + encodeURIComponent(e.file) + '"></video>'
        : `<button class="btn-primary" style="padding:8px 18px;font-size:12.5px;flex-shrink:0" onclick="event.stopPropagation();produceEp('${s.id}',${e.number},this)">Stüdyoda üret</button>`}
    </div>`).join("") + `</div>` +
    (pages > 1 ? `<div style="display:flex;gap:7px;justify-content:center;margin-top:16px">` +
      Array.from({ length: pages }, (_, i) => `<button onclick="epGoPage(${i})" style="min-width:34px;height:34px;border-radius:9px;border:1px solid ${i === page ? "var(--accent)" : "var(--line)"};background:${i === page ? "rgba(76,194,255,.15)" : "var(--input)"};color:${i === page ? "var(--accent)" : "var(--muted)"};font-size:13px;font-weight:650;cursor:pointer">${i + 1}</button>`).join("") + `</div>` : "");
}

// ---------- Bölüm detay modalı ----------
// Karta tıkla → küçük modal; X / dışarı / ESC ile kapanır. Üretim başlatmaz.
let epModalKey = null;
window.openEpModal = async (seriesId, number) => {
  const s = allSeries.find(x => x.id === seriesId);
  const e = s?.episodes.find(x => x.number === number);
  if (!e) return;
  epModalKey = seriesId + ":" + number;
  const cover = coverSrc(s);
  $("epmImg").src = e.image ? "/" + e.image : cover;
  $("epmImg").onerror = function () { this.onerror = null; this.src = cover; };
  $("epmStatus").textContent = e.file ? "Hazır" : (e.status || "Planlandı");
  $("epmStatus").className = "srow-tag" + (e.file ? " done" : "");
  $("epmTitle").textContent = `Bölüm ${e.number}${e.title ? " — " + e.title : ""}`;
  $("epmMeta").textContent = `${s.name} · ${s.genre} · ~${s.episodeSeconds || 90} sn`;
  $("epmSynopsis").textContent = e.synopsis || e.summary || "—";
  $("epmTextWrap").style.display = "none"; $("epmText").textContent = "";
  $("epmHookWrap").style.display = "none"; $("epmHook").textContent = "";
  $("epmCharsWrap").style.display = (s.characters || []).length ? "" : "none";
  $("epmChars").innerHTML = (s.characters || []).map(c =>
    `<div class="epm-char"><b>${c.name}</b> — ${c.role || ""}<span>${c.appearance_en || ""}</span></div>`).join("");
  $("epmWorldWrap").style.display = s.world_card_en ? "" : "none";
  $("epmWorld").textContent = s.world_card_en || "";
  $("epModal").classList.add("open");
  // üretilmişse tam hikâye metnini detaydan çek; değilse kanca/cliffhanger göster
  try {
    const d = await api(`/api/episode/detail?seriesId=${seriesId}&number=${number}`);
    if (!$("epModal").classList.contains("open") || epModalKey !== seriesId + ":" + number) return;
    if (d.estSec) $("epmMeta").textContent = `${d.seriesName} · ${d.genre} · ~${d.estSec} sn · ${d.sceneCount} sahne`;
    if (d.text) { $("epmText").textContent = d.text; $("epmTextWrap").style.display = ""; }
    else if (d.hook || d.cliffhanger) {
      $("epmHook").textContent = (d.hook ? "Kanca: " + d.hook : "") + (d.hook && d.cliffhanger ? "\n" : "") + (d.cliffhanger ? "Bölüm sonu: " + d.cliffhanger : "");
      $("epmHookWrap").style.display = "";
    }
  } catch {}
};
function closeEpModal() { $("epModal")?.classList.remove("open"); epModalKey = null; }
$("epModalX")?.addEventListener("click", closeEpModal);
$("epModal")?.addEventListener("click", e => { if (e.target.id === "epModal") closeEpModal(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") closeEpModal(); });

window.produceEp = async (seriesId, number, btn) => {
  if (btn) { btn.disabled = true; btn.textContent = "Üretiliyor…"; }
  await saveSettingsNow();
  try { await api("/api/series/activate", "POST", { id: seriesId }); } catch {}
  await refreshSeries();
  showPage("studioPage");
  prodLive = { kind: "series", title: `Bölüm ${number}`, series: (allSeries.find(x => x.id === seriesId) || {}).name || "Hikâye" };
  prodShow(`Bölüm ${number} üretiliyor`);
  try {
    const { jobId } = await api("/api/episode/produce", "POST", { seriesId, number });
    const result = await pollJob(jobId);
    topProgress(100);
    toast(`"${result.title}" hazır — ${Math.round(result.duration)} sn, ${result.scenes} sahne.`);
    loadState();
  } catch (e) {
    if (!e.cancelled) toast("Üretim hatası: " + e.message, "err");
    if (btn) { btn.disabled = false; btn.textContent = "Stüdyoda üret"; }
  }
  prodHide();
};

async function createPlan() {
  const btn = $("planBtn");
  btn.disabled = true;
  prodShow("Hikâye evreni kuruluyor");
  try {
    const { jobId } = await api("/api/series/plan", "POST", {
      genre: selectedCardName("genreStrip") || "Korku ve Gerilim",
      episodeCount: selVal($("epCountSel")) || 10,
      episodeSeconds: selVal($("epDurSel")) || 90,
      idea: $("ideaInput").value.trim(),
    });
    const series = await pollJob(jobId);
    topProgress(100);
    toast(`"${series.name}" hazır — hikâye sayfası açılıyor.`);
    await refreshSeries();
    openSeries(series.id);
  } catch (e) {
    if (!e.cancelled) toast("Plan hatası: " + e.message, "err");
  }
  prodHide();
  btn.disabled = false;
}
$("planBtn")?.addEventListener("click", createPlan);
$("backToSeries")?.addEventListener("click", () => {
  $("seriesDetail").style.display = "none";
  $("seriesGrid").style.display = "";
  if ($("seriesCreate")) $("seriesCreate").style.display = "";
  refreshSeries();
});
$("gotoSeriesBtn")?.addEventListener("click", () => showPage("seriesPage"));

async function refreshSeries() {
  try { allSeries = await api("/api/series/list"); } catch { allSeries = []; }
  renderSeriesGrid();
  renderStudioSeries();
  renderPromo();
}

// ---------- Stüdyo: hızlı üretim ----------
$("produceBtn")?.addEventListener("click", async () => {
  const btn = $("produceBtn");
  btn.disabled = true;
  await saveSettingsNow();
  prodLive = { kind: "series", title: "Sıradaki bölüm", series: (allSeries.find(x => x.active) || {}).name || "Hikâye" };
  prodShow("Sıradaki bölüm üretiliyor");
  try {
    const { jobId } = await api("/api/episode/produce", "POST", {});
    const result = await pollJob(jobId);
    topProgress(100);
    toast(`"${result.title}" hazır.`);
    loadState();
  } catch (e) {
    if (!e.cancelled) toast("Üretim hatası: " + e.message, "err");
  }
  prodHide();
  btn.disabled = false;
});

// ---------- Zamanlama ----------
const SLOT_LABELS = ["Sabah yayını", "Öğle yayını", "Akşam yayını"];
const SLOT_DEFAULTS = ["09:30", "12:30", "19:30"];
let savedTimes = ["12:30", "19:30"];

function renderSlots(count, times) {
  const grid = $("slotGrid");
  if (!grid) return;
  grid.innerHTML = Array.from({ length: count }, (_, i) => `
    <div class="slot"><span class="status">${i + 1}. SLOT</span><br>
    <input type="text" class="slotInput" data-i="${i}" value="${times[i] || SLOT_DEFAULTS[i] || "19:30"}">
    <p>${SLOT_LABELS[i] || "Yayın"}</p></div>`).join("");
}

$("schedCount")?.addEventListener("change", () => {
  renderSlots(selVal($("schedCount")) || 1, readSlotInputs());
});

function readSlotInputs() {
  return [...document.querySelectorAll(".slotInput")].map(el => el.value.trim()).filter(t => /^\d{1,2}:\d{2}$/.test(t));
}

async function loadSched() {
  if (schedDirty) {
    try { const sc2 = await api("/api/schedule"); updateAutoUI(sc2.enabled, sc2.times, sc2.mode); } catch {}
    return;
  }
  try {
    const sc = await api("/api/schedule");
    savedTimes = sc.times || savedTimes;
    const count = sc.count || savedTimes.length || 1;
    $("schedCount").value = String(count);
    if (sc.days) $("schedDays").value = sc.days;
    renderSlots(count, savedTimes);
    updateAutoUI(sc.enabled, sc.times, sc.mode);
    setTimeout(() => setSchedDirty(false), 0);
  } catch {}
}
function updateAutoUI(enabled, times, mode) {
  const b = $("autoBtn");
  const st = $("autoStatus");
  if (b) b.textContent = enabled ? "Otomatiği durdur" : "Otomatiği başlat";
  if (st) {
    st.textContent = enabled ? "OTOMATİK AÇIK" : "OTOMATİK KAPALI";
    st.classList.toggle("ok", !!enabled);
    st.classList.toggle("off", !enabled);
  }
  const kind = mode === "single" ? "tekli video" : "sıradaki bölüm";
  const desc = $("autoDesc");
  if (desc) desc.textContent = enabled
    ? `Açık — ${(times || []).join(" ve ")} saatlerinde ${kind} üretilecek.`
    : "Açıkken, Zamanlama sayfasındaki saatlerde seçtiğin içerik kendiliğinden üretilir.";
  const next = nextSlot(times || []);
  if ($("kpiNext")) $("kpiNext").textContent = enabled && next ? next : "—";
}
function nextSlot(times) {
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const mins = times.map(t => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  }).filter(x => !isNaN(x)).sort((a, b) => a - b);
  if (!mins.length) return null;
  const next = mins.find(m => m > cur);
  const t = next !== undefined ? next : mins[0];
  const suffix = next !== undefined ? "bugün" : "yarın";
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")} ${suffix}`;
}
let schedDirty = false;
function setSchedDirty(dirty) {
  schedDirty = dirty;
  const b = $("schedSaveBtn");
  if (!b) return;
  b.disabled = !dirty;
  b.style.opacity = dirty ? "1" : ".45";
}
// herhangi bir zamanlama kontrolü değişince Kaydet aktifleşir
document.getElementById("schedSection")?.addEventListener("input", () => setSchedDirty(true));
document.getElementById("schedSection")?.addEventListener("change", () => setSchedDirty(true));

$("schedSaveBtn")?.addEventListener("click", async () => {
  const times = readSlotInputs();
  await api("/api/schedule", "POST", {
    times,
    count: selVal($("schedCount")),
    days: $("schedDays").value,
  });
  setSchedDirty(false);
  const fl = $("schedStatus");
  fl.style.opacity = "1";
  setTimeout(() => fl.style.opacity = "0", 2200);
  const sc = await api("/api/schedule");
  updateAutoUI(sc.enabled, sc.times, sc.mode);
});
$("autoBtn")?.addEventListener("click", async () => {
  const sc = await api("/api/schedule");
  if (sc.enabled) {
    await api("/api/schedule", "POST", { enabled: false });
    updateAutoUI(false, sc.times, sc.mode);
    toast("Otomatik üretim durduruldu.");
    return;
  }
  $("autoModal").classList.add("open");
});
$("autoModalClose")?.addEventListener("click", () => $("autoModal").classList.remove("open"));
$("autoModal")?.addEventListener("click", e => { if (e.target.id === "autoModal") e.target.classList.remove("open"); });
document.querySelectorAll("#autoModal [data-amode]").forEach(btn => {
  btn.addEventListener("click", async () => {
    $("autoModal").classList.remove("open");
    const mode = btn.dataset.amode;
    await api("/api/schedule", "POST", { enabled: true, mode });
    const updated = await api("/api/schedule");
    updateAutoUI(updated.enabled, updated.times, updated.mode);
    if (mode === "single") {
      toast("Otomatik üretim açıldı — saatlerinde tekli video üretilecek.");
    } else {
      const st = await api("/api/state").catch(() => null);
      const nextEp = st?.series?.episodes?.find(e => !e.file);
      toast(nextEp
        ? `Otomatik üretim açıldı — sıradaki Bölüm ${nextEp.number} üretilecek, sıralama korunur.`
        : "Otomatik üretim açıldı — saatlerinde sıradaki bölüm üretilecek.");
    }
  });
});

// ---------- YouTube ----------
async function refreshYoutube() {
  const pill = $("channelPill");
  try {
    const ch = await api("/api/youtube/channel");
    $("ytStatus").textContent = "BAĞLI";
    $("ytStatus").classList.remove("off");
    $("ytStatus").classList.add("ok");
    $("ytTitle").textContent = ch.title;
    $("ytText").textContent = "Kanal bağlı — videolar bu kanala yüklenebilir.";
    $("ytBtn").textContent = "Bağlantıyı kes";
    const av = $("ytAvatar");
    if (ch.thumbnail) { av.src = ch.thumbnail; av.style.display = "block"; }
    const link = $("ytChannelLink");
    if (ch.customUrl) { link.href = "https://youtube.com/" + ch.customUrl; link.style.display = "inline-block"; }
    else if (ch.id) { link.href = "https://youtube.com/channel/" + ch.id; link.style.display = "inline-block"; }
    $("subs").textContent = Number(ch.subscribers).toLocaleString("tr");
    $("views").textContent = Number(ch.views).toLocaleString("tr");
    $("vids").textContent = ch.videos;
    if (pill) {
      pill.classList.add("on");
      pill.innerHTML = (ch.thumbnail ? `<img class="pill-av" src="${ch.thumbnail}" alt="">` : '<span class="dot"></span>') + ` <span class="pill-name">${ch.title}</span>`;
    }
  } catch {
    $("ytStatus").textContent = "BAĞLI DEĞİL";
    $("ytStatus").classList.add("off");
    $("ytStatus").classList.remove("ok");
    $("ytTitle").textContent = "YouTube kanalını bağla";
    $("ytText").textContent = "Otomatik yükleme ve kanal istatistikleri için Google hesabınla bağlan.";
    $("ytBtn").textContent = "YouTube'a bağlan";
    const av = $("ytAvatar"); if (av) av.style.display = "none";
    const lk = $("ytChannelLink"); if (lk) lk.style.display = "none";
    if (pill) { pill.classList.remove("on"); pill.innerHTML = '<span class="dot"></span> YouTube bağlı değil'; }
  }
}

$("ytBtn")?.addEventListener("click", async () => {
  const st = await api("/api/state");
  if (st.youtube.connected) {
    if (confirm("YouTube bağlantısı kesilsin mi?")) {
      await api("/api/youtube/disconnect", "POST");
      refreshYoutube();
    }
    return;
  }
  if (!st.youtube.configured) {
    toast("YouTube bağlantısı henüz yönetici tarafından ayarlanmadı.", "err");
    return;
  }
  location.href = "/api/youtube/connect";
});

// OAuth geri dönüşü
if (location.hash === "#youtube-connected") {
  setTimeout(() => toast("YouTube kanalı bağlandı."), 400);
  history.replaceState(null, "", location.pathname);
} else if (location.hash === "#youtube-error") {
  setTimeout(() => toast("YouTube bağlantısı başarısız — tekrar dene.", "err"), 400);
  history.replaceState(null, "", location.pathname);
}

// ---------- Geçmiş ----------
let historyData = [];
let historyFilter = "all";

$("historyFilters")?.addEventListener("click", e => {
  const b = e.target.closest(".fchip");
  if (!b) return;
  document.querySelectorAll("#historyFilters .fchip").forEach(x => x.classList.remove("on"));
  b.classList.add("on");
  historyFilter = b.dataset.f;
  renderHistory(historyData);
});

function historyCardHtml(h) {
  const up = h.uploaded;
  return `<article class="history-card">
    <div class="vwrap">
      <video controls preload="metadata" src="/media/${encodeURIComponent(h.fileName)}"></video>
      <span class="vtag${up ? " ok" : ""}">${up ? "YOUTUBE'DA" : "YEREL"}</span>
      <span class="vdur">${Math.round(h.duration)} sn</span>
    </div>
    <div class="info">
      <h3>${h.title}</h3>
      <p>${new Date(h.date).toLocaleDateString("tr")}${h.episode ? " · Bölüm " + h.episode : ""}</p>
      <div class="actions">
        ${!up
          ? `<button class="btn-primary" style="padding:7px 13px;font-size:12px" onclick="uploadVideo('${h.fileName}')">YouTube'a yükle</button>`
          : h.youtubeId ? `<a class="btn-primary" style="padding:7px 13px;font-size:12px" href="https://youtube.com/shorts/${h.youtubeId}" target="_blank">YouTube'da aç</a>` : ""}
        <button class="btn-secondary btn-danger" style="padding:7px 13px;font-size:12px" onclick="deleteVideo('${h.fileName}',this)">Sil</button>
      </div>
    </div>
  </article>`;
}

function liveCardHtml() {
  return `<article class="history-card hcard-live">
    <div class="vwrap">
      <div class="live-ring"></div>
      <div class="live-info"><b id="prodLivePct">%0</b><span id="prodLiveStage">${prodStageText || "Hazırlanıyor"}</span></div>
    </div>
    <div class="info">
      <h3>${prodLive.title}</h3>
      <p>Şu an üretiliyor — bitince burada görünür</p>
    </div>
  </article>`;
}

function hgroupHtml(name, count, iconHtml, cardsHtml) {
  return `<div class="hgroup">
    <div class="hgroup-head">${iconHtml}<h2>${name}</h2><span class="hcount">${count} video</span><span class="hline"></span></div>
    <div class="history-grid">${cardsHtml}</div>
  </div>`;
}

const SINGLE_ICON = '<div class="gicon"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5l5 2.5-5 2.5z" fill="currentColor" stroke="none"/></svg></div>';

function renderHistory(history) {
  const box = $("historyGroups");
  if (!box) return;
  let items = history;
  if (historyFilter === "single") items = history.filter(h => h.series === "Tekli video");
  else if (historyFilter === "series") items = history.filter(h => h.series !== "Tekli video");
  else if (historyFilter === "uploaded") items = history.filter(h => h.uploaded);

  const singles = items.filter(h => h.series === "Tekli video");
  const storyMap = new Map();
  for (const h of items) {
    if (h.series === "Tekli video") continue;
    if (!storyMap.has(h.series)) storyMap.set(h.series, []);
    storyMap.get(h.series).push(h);
  }

  const liveOk = prodLive && historyFilter !== "uploaded" &&
    (historyFilter === "all" || (historyFilter === "single" ? prodLive.kind === "single" : prodLive.kind === "series"));
  const liveInStory = liveOk && prodLive.kind === "series" && storyMap.has(prodLive.series);
  const out = [];

  if (singles.length || (liveOk && prodLive.kind === "single")) {
    const cards = (liveOk && prodLive.kind === "single" ? [liveCardHtml()] : []).concat(singles.map(historyCardHtml));
    out.push(hgroupHtml("Tekli videolar", singles.length, SINGLE_ICON, cards.join("")));
  }
  for (const [name, arr] of storyMap) {
    const s = allSeries.find(x => x.name === name);
    const cards = (liveInStory && prodLive.series === name ? [liveCardHtml()] : []).concat(arr.map(historyCardHtml));
    out.push(hgroupHtml(name, arr.length, `<img src="${coverSrc(s)}" onerror="this.style.display='none'" alt="">`, cards.join("")));
  }
  if (liveOk && prodLive.kind === "series" && !storyMap.has(prodLive.series)) {
    const s = allSeries.find(x => x.name === prodLive.series);
    out.push(hgroupHtml(prodLive.series || "Hikâye", 0, `<img src="${coverSrc(s)}" onerror="this.style.display='none'" alt="">`, liveCardHtml()));
  }

  box.innerHTML = out.length
    ? out.join("")
    : '<p class="sub">Bu filtrede video yok. İçerik ve ses sayfasından ilk videonu üret.</p>';
}

window.uploadVideo = async fileName => {
  prodShow("YouTube'a yükleniyor");
  try {
    const { jobId } = await api("/api/episode/upload", "POST", { fileName });
    const r = await pollJob(jobId);
    topProgress(100);
    toast("Video yüklendi: " + (r.url || ""));
    loadState();
  } catch (e) {
    toast("Yükleme hatası: " + e.message, "err");
  }
  prodHide();
};

window.deleteVideo = async (fileName, btn) => {
  if (!confirm("Video dosyası da kalıcı olarak silinsin mi?")) return;
  await api("/api/history/delete", "POST", { fileName });
  btn.closest(".history-card").remove();
  toast("Video silindi.");
  loadState();
};

// ---------- Stüdyo: son video kartı ----------
function renderLastVideo(history) {
  const title = $("lastVideoTitle");
  const body = $("lastVideoBody");
  if (!title || !body) return;
  if (!history.length) {
    title.textContent = "Henüz video üretilmedi";
    body.innerHTML = '<p class="sub">İlk videon üretildiğinde burada görünür — izleyebilir, yükleyebilir veya silebilirsin.</p>';
    return;
  }
  const h = history[0];
  title.textContent = h.title;
  body.innerHTML = `
    <video class="video-inline" controls preload="metadata" src="/media/${encodeURIComponent(h.fileName)}"></video>
    <div class="actions">
      ${!h.uploaded
        ? `<button class="btn-primary" onclick="uploadVideo('${h.fileName}')">YouTube'a yükle</button>`
        : h.youtubeId ? `<a class="btn-primary" href="https://youtube.com/shorts/${h.youtubeId}" target="_blank">YouTube'da aç</a>` : ""}
      <button class="btn-secondary" onclick="showPage('historyPage')">Geçmişte gör</button>
      <button class="btn-secondary btn-danger" onclick="deleteVideo('${h.fileName}',this)">Sil</button>
    </div>`;
}

// ---------- Stüdyo: hikâye seçim kartları ----------
const GENRE_COVERS = { "Korku ve Gerilim": "mystery", "Gizem": "curious", "Bilim Kurgu": "space", "Karanlık Fantastik": "fairy" };

window.activateSeries = async id => {
  await api("/api/series/activate", "POST", { id });
  await refreshSeries();
  renderStudioSeries();
  const st = await api("/api/state");
  updateProduceHint(st.series);
};

function renderStudioSeries() {
  const box = $("studioSeriesList");
  if (!box) return;
  if (!allSeries.length) {
    box.innerHTML = '<p class="sub">Henüz hikâye yok — "Yeni hikâye" ile başla.</p>';
    return;
  }
  box.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:11px">` +
    allSeries.map(s => seriesRowHtml(s, s.active, `activateSeries('${s.id}')`)).join("") + `</div>`;
}

function updateProduceHint(series) {
  const hint = $("produceHint");
  if (!hint) return;
  if (!series) {
    hint.textContent = "Önce yukarıdan bir hikâye seç veya yeni hikâye oluştur.";
    return;
  }
  const nextEp = series.episodes.find(e => !e.file);
  hint.textContent = nextEp
    ? `Seçili: "${series.name}" — Bölüm ${nextEp.number}: ${nextEp.title || ""} üretilecek (4-10 dk).`
    : `"${series.name}" serisi tamamlandı — yeni hikâye oluşturabilirsin.`;
}

function renderActiveSeries() { renderStudioSeries(); }

function updateSingleSummary(settings) {
  const el = $("singleSummary");
  if (!el) return;
  const cat = settings?.category || selectedCardName("catStrip") || "İlginç Bilgiler";
  const tone = settings?.tone || "Otomatik";
  const dur = $("singleDurSel")?.selectedOptions?.[0]?.textContent || "45 saniye";
  el.textContent = `${cat} · ${tone} · ~${dur} — seçimler İçerik ve ses sayfasındaki ayarlardan alınır.`;
}

$("singleStudioBtn")?.addEventListener("click", async () => {
  const btn = $("singleStudioBtn");
  btn.disabled = true;
  await saveSettingsNow();
  await startSingleProduce("");
  btn.disabled = false;
});

// ---------- Genel durum ----------
async function loadState() {
  try {
    const st = await api("/api/state");
    historyData = st.history || [];
    renderHistory(historyData);
    renderLastVideo(historyData);
    refreshSeries();
    refreshYoutube();
    applySettings(st.settings);
    const today = historyData.filter(h => new Date(h.date).toDateString() === new Date().toDateString()).length;
    $("kpiToday").textContent = today;
    $("kpiTotal").textContent = historyData.length;
    $("todayCount").textContent = today;
    renderStudioSeries();
    updateProduceHint(st.series);
    updateSingleSummary(st.settings);
  } catch {}
}

// Sekme kapatılıp açılırsa devam eden üretimi geri yükle
async function resumeActiveJob() {
  try {
    const { job } = await api("/api/jobs/active");
    if (!job) return;
    prodLive = { kind: job.kind === "episode" ? "series" : job.kind, title: job.title, series: job.series };
    prodShow(job.title || "Üretim sürüyor");
    prodUpdate(job.pct || 0, job.stage);
    await pollJob(job.id);
    toast(`Üretim tamamlandı: ${job.title}`);
    loadState();
  } catch (e) {
    if (!e.cancelled) toast(e.message || "Üretim hatası", "err");
  } finally {
    prodLive = null;
    prodHide();
  }
}

// ---------- Depolama yönetimi ----------
function fmtBytes(b) {
  if (b == null) return "—";
  if (b >= 1073741824) return (b / 1073741824).toFixed(1) + " GB";
  if (b >= 1048576) return (b / 1048576).toFixed(0) + " MB";
  return (b / 1024).toFixed(0) + " KB";
}
async function loadStorage() {
  try {
    const s = await api("/api/storage");
    $("stFree").textContent = fmtBytes(s.diskFree);
    $("stData").textContent = fmtBytes(s.dataUsed);
    $("stModels").textContent = fmtBytes(s.modelsUsed);
    $("stTemp").textContent = fmtBytes(s.tempBytes);
    $("stPub").textContent = `${fmtBytes(s.publishedLocalBytes)} (${s.publishedLocalCount})`;
    $("stNotices").textContent = s.pendingNotices;
  } catch {}
}
$("stCleanBtn")?.addEventListener("click", async () => {
  try {
    const r = await api("/api/storage/clean", "POST");
    toast(r.count ? `Temizlendi: ${r.count} dosya, ${fmtBytes(r.freed)} boşaltıldı.` : "Temizlenecek dosya yok — her şey düzenli.");
    loadStorage();
  } catch (e) { toast(e.message || "Temizlik hatası", "err"); }
});

// Yayın sonrası temizlik bildirimleri (kalıcı — uygulama kapalıyken de durur)
async function checkNotices() {
  let list;
  try { list = await api("/api/notifications"); } catch { return; }
  for (const n of list || []) {
    const days = Math.floor((Date.now() - Date.parse(n.publishedAt)) / 86400000) || n.days;
    const ok = await confirmDialog(
      `"${n.title}" videosunun yayınlanmasının üzerinden ${days} gün geçti.\n` +
      `Projeye ait kalan ${n.fileCount} dosyayı (${fmtBytes(n.bytes)}) temizleyerek depolama alanı kazanalım mı?\n` +
      `Yayın tarihi: ${new Date(n.publishedAt).toLocaleDateString("tr-TR")} — YouTube'daki video etkilenmez.`,
      "Evet, kalan dosyaları sil");
    try {
      if (ok) {
        const r = await api("/api/notifications/confirm", "POST", { id: n.id });
        toast(`Temizlendi: ${r.count} dosya, ${fmtBytes(r.freed)} kazanıldı.`);
      } else {
        await api("/api/notifications/dismiss", "POST", { id: n.id });
      }
    } catch (e) { toast(e.message || "Temizlik hatası", "err"); }
  }
}

loadState();
loadSched();
resumeActiveJob();
setInterval(loadSched, 60000);
checkNotices();
