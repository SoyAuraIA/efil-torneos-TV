// Guarda y entrega los datos de los torneos como un único archivo JSON.
// Leer es público (es lo que baja el Stick). Escribir requiere la clave ADMIN_KEY.
//
// Ahorro de operaciones del plan gratis de Vercel Blob:
//  - list() cuenta como operación "avanzada" (límite 2.000/mes): se hace UNA vez por instancia.
//  - leer el archivo cuenta como operación "simple" (límite 10.000/mes): se guarda una copia
//    en memoria durante 60 segundos, así muchos celulares y la tele cuentan casi como uno.
//  - si el almacén falla (por ejemplo, por límites) se entrega la última copia en memoria.
//  - con ?fresh=... (lo usa el admin) se salta la copia y lee lo último.
const { put, list } = require("@vercel/blob");

const FILE = "efil-data.json";
const TTL = 60 * 1000;
let blobUrl = null;   // dirección del archivo (no cambia al sobrescribir)
let mem = null;       // { text, at }

async function readBlob() {
  if (!blobUrl) {
    const { blobs } = await list({ prefix: FILE });
    if (!blobs.length) return null;
    blobUrl = blobs[0].url;
  }
  const r = await fetch(blobUrl + "?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) { blobUrl = null; throw new Error("lectura " + r.status); }
  return await r.text();
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, PUT, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type, x-admin-key");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") return res.status(204).end();

  try {
    if (req.method === "GET") {
      const fresh = !!(req.query && req.query.fresh);
      if (!fresh && mem && Date.now() - mem.at < TTL) {
        res.setHeader("Content-Type", "application/json");
        return res.status(200).send(mem.text);
      }
      let text;
      try {
        text = await readBlob();
      } catch (e) {
        if (mem) { // el almacén falló: mejor datos de hace un rato que ninguno
          res.setHeader("Content-Type", "application/json");
          return res.status(200).send(mem.text);
        }
        throw e;
      }
      if (text === null) return res.status(404).json({ error: "Todavía no hay datos" });
      mem = { text: text, at: Date.now() };
      res.setHeader("Content-Type", "application/json");
      return res.status(200).send(text);
    }

    if (req.method === "PUT") {
      const key = process.env.ADMIN_KEY;
      if (!key || req.headers["x-admin-key"] !== key) {
        return res.status(401).json({ error: "Clave incorrecta" });
      }
      const body = req.body;
      if (!body || !Array.isArray(body.tournaments)) {
        return res.status(400).json({ error: "Datos inválidos" });
      }
      const text = JSON.stringify(body);
      const out = await put(FILE, text, {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        contentType: "application/json"
      });
      if (out && out.url) blobUrl = out.url;
      mem = { text: text, at: Date.now() };
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: "Método no permitido" });
  } catch (e) {
    return res.status(500).json({ error: String(e && e.message || e) });
  }
};
