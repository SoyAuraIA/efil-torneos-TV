// Endpoint para encargados de cargar resultados.
// Cada encargado tiene una clave propia y un solo torneo asignado.
// Variable de entorno en Vercel: EDITOR_KEYS
// Formato: clave|Nombre del torneo|Nombre de la persona   (separados por coma)
// Con * en lugar del torneo, la persona puede cargar CUALQUIER torneo (comodín).
// Ejemplo: k7f3a9x2|Lobito Junior|Juan,m4p8q1z6|*|Maria
import { put, list } from "@vercel/blob";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

function editors() {
  return (process.env.EDITOR_KEYS || "")
    .split(",").map((s) => s.trim()).filter(Boolean)
    .map((s) => { const [key, tour, name] = s.split("|").map((x) => (x || "").trim()); return { key, tour, name: name || "Encargado" }; })
    .filter((e) => e.key && e.tour);
}

// list() cuenta como operación avanzada (límite de 2.000/mes en el plan gratis).
// El archivo se sobrescribe siempre en la misma ruta, así que alcanza con buscarlo una vez por instancia.
let known = null; // { pathname, url }
async function loadData() {
  if (!known) {
    const { blobs } = await list();
    const b = blobs.filter((x) => /\.json$/i.test(x.pathname))
      .sort((a, c) => new Date(c.uploadedAt) - new Date(a.uploadedAt))[0];
    if (!b) throw new Error("sin datos");
    known = { pathname: b.pathname, url: b.url };
  }
  const r = await fetch(known.url + (known.url.includes("?") ? "&" : "?") + "t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) { known = null; throw new Error("lectura"); }
  return { pathname: known.pathname, data: await r.json() };
}

function findTournament(data, ref) {
  const low = String(ref).toLowerCase();
  return (data.tournaments || []).find((t) => t.id === ref || String(t.name).trim().toLowerCase() === low);
}

function goal(v) {
  if (v === null || v === "" || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 99 ? n : undefined;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const key = String(req.headers["x-editor-key"] || "");
  const ed = key && editors().find((e) => e.key === key);
  if (!ed) return res.status(401).json({ error: "clave inválida" });
  try {
    const { pathname, data } = await loadData();
    const all = ed.tour === "*";
    if (req.method === "GET") {
      if (all) return res.status(200).json({ ok: true, name: ed.name, all: true, tid: ((data.tournaments || [])[0] || {}).id || "" });
      const t0 = findTournament(data, ed.tour);
      if (!t0) return res.status(404).json({ error: "torneo no encontrado" });
      return res.status(200).json({ ok: true, name: ed.name, tid: t0.id, tournament: t0.name });
    }
    if (req.method !== "PUT" && req.method !== "POST") return res.status(405).json({ error: "método no permitido" });

    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = null; } }
    if (!body || !Array.isArray(body.matches) || body.matches.length > 500) return res.status(400).json({ error: "datos inválidos" });
    const t = all ? (data.tournaments || []).find((x) => x.id === body.tid) : findTournament(data, ed.tour);
    if (!t) return res.status(404).json({ error: "torneo no encontrado" });

    const byId = new Map(t.matches.map((m) => [m.id, m]));
    let applied = 0;
    for (const inc of body.matches) {
      const m = byId.get(inc && inc.id);
      if (!m) continue; // solo partidos que ya existen en su torneo
      const hg = goal(inc.hg), ag = goal(inc.ag);
      if (hg === undefined || ag === undefined || (hg === null) !== (ag === null)) continue;
      let ph = goal(inc.ph), pa = goal(inc.pa);
      if (ph === undefined || pa === undefined || (ph === null) !== (pa === null)) continue;
      if (hg === null || hg !== ag || ph === pa) { ph = null; pa = null; } // penales solo si hubo empate y hay ganador
      const date = inc.date || "", time = inc.time || "", field = String(inc.field || "").slice(0, 30);
      const shirts = (arr, max) => {
        if (arr === undefined) return undefined;
        if (!Array.isArray(arr) || arr.length > max || arr.length > 30) return null;
        const out = [];
        for (const x of arr) {
          if (x === "EC") out.push("EC");
          else if (Number.isInteger(x) && x >= 0 && x <= 99) out.push(x);
          else return null;
        }
        return out;
      };
      const hs = shirts(inc.hs, hg === null ? 0 : hg), as = shirts(inc.as, ag === null ? 0 : ag);
      if (hs === null || as === null) continue;
      if ((date && !DATE_RE.test(date)) || (time && !TIME_RE.test(time))) continue;
      const nhs = hs === undefined ? (m.hs || []) : hs, nas = as === undefined ? (m.as || []) : as;
      if (m.hg !== hg || m.ag !== ag || (m.ph ?? null) !== ph || (m.pa ?? null) !== pa || m.date !== date || m.time !== time || m.field !== field || JSON.stringify(m.hs || []) !== JSON.stringify(nhs) || JSON.stringify(m.as || []) !== JSON.stringify(nas)) {
        m.hg = hg; m.ag = ag; m.ph = ph; m.pa = pa; m.date = date; m.time = time; m.field = field; m.hs = nhs; m.as = nas; m.by = ed.name; applied++;
      }
    }
    if (applied) {
      data.updatedAt = Date.now();
      await put(pathname, JSON.stringify(data), { access: "public", contentType: "application/json", allowOverwrite: true, addRandomSuffix: false, cacheControlMaxAge: 60 });
    }
    return res.status(200).json({ ok: true, applied });
  } catch (e) {
    return res.status(500).json({ error: "error del servidor" });
  }
}
