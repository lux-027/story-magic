// YouTube OAuth + yükleme (YouTube Data API v3)
const fs = require("fs");
const path = require("path");
const DATA = path.join(__dirname, "..", "data");
const TOKEN_FILE = path.join(DATA, "youtube-token.json");
const CONFIG_FILE = path.join(DATA, "youtube-config.json");
const SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"].join(" ");

function config() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")); } catch {}
  if (process.env.YT_CLIENT_ID && process.env.YT_CLIENT_SECRET)
    return { clientId: process.env.YT_CLIENT_ID, clientSecret: process.env.YT_CLIENT_SECRET };
  return null;
}
function saveConfig(clientId, clientSecret) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ clientId, clientSecret }));
}
function tokens() {
  try { return JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8")); } catch { return null; }
}
function saveTokens(t) {
  fs.writeFileSync(TOKEN_FILE, JSON.stringify({ ...t, savedAt: Date.now() }));
}
function disconnect() {
  for (const f of [TOKEN_FILE]) try { fs.unlinkSync(f); } catch {}
}

function authUrl(redirectUri) {
  const c = config();
  if (!c) throw new Error("Önce YouTube OAuth istemci bilgilerini kaydet.");
  const params = new URLSearchParams({
    client_id: c.clientId, redirect_uri: redirectUri, response_type: "code",
    scope: SCOPES, access_type: "offline", prompt: "consent",
  });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + params;
}

async function exchangeCode(code, redirectUri) {
  const c = config();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: c.clientId, client_secret: c.clientSecret,
      redirect_uri: redirectUri, grant_type: "authorization_code",
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || "Token alınamadı");
  saveTokens(data);
  return data;
}

async function accessToken() {
  const t = tokens();
  if (!t) throw new Error("YouTube bağlı değil");
  const age = (Date.now() - (t.savedAt || 0)) / 1000;
  if (t.access_token && age < (t.expires_in || 3600) - 120) return t.access_token;
  if (!t.refresh_token) throw new Error("Yenileme jetonu yok, tekrar bağlan");
  const c = config();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: t.refresh_token, client_id: c.clientId,
      client_secret: c.clientSecret, grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok) { disconnect(); throw new Error("Oturum yenilenemedi, tekrar bağlan"); }
  saveTokens({ ...t, ...data });
  return data.access_token;
}

async function channelInfo() {
  const token = await accessToken();
  const res = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true", {
    headers: { Authorization: "Bearer " + token },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "Kanal bilgisi alınamadı");
  const ch = data.items?.[0];
  if (!ch) throw new Error("Kanal bulunamadı");
  return {
    id: ch.id, title: ch.snippet.title, customUrl: ch.snippet.customUrl || "",
    thumbnail: ch.snippet.thumbnails?.default?.url || "",
    subscribers: ch.statistics.subscriberCount, views: ch.statistics.viewCount, videos: ch.statistics.videoCount,
  };
}

async function uploadVideo({ file, title, description, tags, privacy, madeForKids }) {
  const token = await accessToken();
  const meta = {
    snippet: { title, description, tags: tags || [], categoryId: "24" },
    status: { privacyStatus: privacy || "private", madeForKids: !!madeForKids, selfDeclaredMadeForKids: !!madeForKids },
  };
  const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "X-Upload-Content-Type": "video/mp4" },
    body: JSON.stringify(meta),
  });
  if (!init.ok) throw new Error("Yükleme başlatılamadı: " + (await init.text()).slice(0, 200));
  const uploadUrl = init.headers.get("location");
  const size = fs.statSync(file).size;
  const up = await fetch(uploadUrl, {
    method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Length": String(size) },
    body: fs.createReadStream(file), duplex: "half",
  });
  const data = await up.json().catch(() => ({}));
  if (!up.ok) throw new Error("Yükleme başarısız: " + (data.error?.message || up.status));
  return data.id;
}

module.exports = { config, saveConfig, tokens, disconnect, authUrl, exchangeCode, channelInfo, uploadVideo };
