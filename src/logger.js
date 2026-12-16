// Ortak hata/teşhis günlüğü — data/errors.log'a yazar
const fs = require("fs");
const path = require("path");

const ERR_LOG = path.join(__dirname, "..", "data", "errors.log");

function logErr(kind, e) {
  try { fs.appendFileSync(ERR_LOG, `[${new Date().toISOString()}] ${kind}: ${e?.stack || e}\n`); } catch {}
}

function logStage(msg) {
  const rss = Math.round(process.memoryUsage().rss / 1048576);
  try { fs.appendFileSync(ERR_LOG, `[${new Date().toISOString()}] stage: ${msg} | rss=${rss}MB\n`); } catch {}
}

module.exports = { logErr, logStage, ERR_LOG };
