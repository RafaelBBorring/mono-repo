// Baixa as imagens dos produtos e cartas listados nos arquivos de dados do monitor.
// Uso: node fetch-images.cjs [--root <pasta monitor>] [--limit N] [--force] [--only missing]
//   --root    pasta que contém data/ e images/ (padrão: a pasta pai deste script)
//   --limit   baixa no máximo N imagens nesta rodada
//   --force   baixa de novo mesmo quando já existe imagem local
//   --only missing  só itens sem imagem local
// Escreve images/manifest.json, images/PENDENTES.md e atualiza o campo "image" nos dados.
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : def;
};
const has = (name) => args.includes("--" + name);
const ROOT = path.resolve(opt("root", path.join(__dirname, "..")));
const LIMIT = Number(opt("limit", Infinity));
const FORCE = has("force");
const ONLY_MISSING = has("only") && args[args.indexOf("--only") + 1] === "missing";
const DATA = path.join(ROOT, "data");
const IMAGES = path.join(ROOT, "images");
const CONCURRENCY = 6;

const wrap = (name, obj) => `window.__BIDUS__ = window.__BIDUS__ || {};\nwindow.__BIDUS__.${name} = ${JSON.stringify(obj, null, 2)};\n`;
function loadData(name) {
  const file = path.join(DATA, name + ".js");
  if (!fs.existsSync(file)) return null;
  const src = fs.readFileSync(file, "utf8");
  const start = src.indexOf("= {") + 2;
  return JSON.parse(src.slice(start).trim().replace(/;$/, ""));
}
function saveData(name, obj) {
  fs.writeFileSync(path.join(DATA, name + ".js"), wrap(name, obj), "utf8");
}

const KIND = {
  products: { data: "products", folder: "products", label: "Produto" },
  singles: { data: "singles", folder: "singles", label: "Carta" },
};

const MAGIC = [
  [Buffer.from([0xff, 0xd8, 0xff]), "jpg", "image/jpeg"],
  [Buffer.from("89504e470d0a1a0a", "hex"), "png", "image/png"],
  [Buffer.from("47494638"), "gif", "image/gif"],
  [Buffer.from("424d"), "bmp", "image/bmp"],
];
function sniff(buf) {
  if (buf.length < 12) return null;
  for (const [m, ext] of MAGIC) if (buf.subarray(0, m.length).equals(m)) return ext;
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "webp";
  if (buf.subarray(4, 8).toString() === "ftyp") return "avif";
  return null;
}

async function download(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30000);
  // TCGplayer CDN aceita Referer do TCGplayer; sites oficiais (ex.: unionarena-tcg.com) bloqueiam hotlink e pedem o próprio Referer
  const referers = ["https://www.tcgplayer.com/", new URL(url).origin + "/", ""];
  try {
    for (const ref of referers) {
      const headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      };
      if (ref) headers.Referer = ref;
      const res = await fetch(url, { signal: ctrl.signal, redirect: "follow", headers });
      if (res.status === 403 && ref !== referers[referers.length - 1]) continue;
      if (!res.ok) return { error: `HTTP ${res.status}` };
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 2048) return { error: `muito pequeno (${buf.length} B)` };
      const ext = sniff(buf);
      if (!ext) return { error: `não é imagem (content-type ${res.headers.get("content-type")})` };
      return { buf, ext, type: res.headers.get("content-type") };
    }
    return { error: "HTTP 403" };
  } catch (e) {
    return { error: e.name === "AbortError" ? "timeout" : String(e.message || e).slice(0, 120) };
  } finally {
    clearTimeout(t);
  }
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

(async () => {
  const manifest = [];
  let downloaded = 0;
  for (const [key, k] of Object.entries(KIND)) {
    const data = loadData(k.data);
    if (!data) continue;
    const dir = path.join(IMAGES, k.folder);
    fs.mkdirSync(dir, { recursive: true });
    const tasks = [];
    const entry = (it, status, note) => ({ kind: k.folder === "products" ? "product" : "single", refId: it.id, name: it.name, sourceUrl: it.imageUrl || null, localPath: it.image || null, status, note: note || null });
    const placeholderNote = "imagem genérica (logo/silhueta) do CDN — trocar pela foto oficial quando existir";
    let manualFixed = 0;
    data.items.forEach((it, idx) => {
      // arquivo colocado à mão (ex.: images/products/<id>.jpg) vira a imagem do item sem baixar nada
      const m = manualFile(k.folder, it.id);
      if (m && m !== it.image) {
        it.image = m;
        manualFixed++;
      }
      const broken = it.image && !fs.existsSync(path.join(ROOT, it.image));
      if (m || (it.image && !broken && !FORCE)) {
        const st = fileStatus(k.folder, it.image);
        manifest.push(entry(it, st, st === "placeholder" ? placeholderNote : null));
        if (m || (it.image && !broken)) return;
      }
      tasks.push({ it, idx });
    });
    if (manualFixed) saveData(k.data, data);
    const picked = ONLY_MISSING ? tasks.filter((t) => !t.it.image || !fs.existsSync(path.join(ROOT, t.it.image))) : tasks;
    const run = picked.slice(0, LIMIT);
    // itens fora desta rodada continuam no manifesto com a situação do arquivo que já existe
    const skipped = new Set(tasks.filter((t) => !run.includes(t)));
    for (const t of skipped) {
      const st = fileStatus(k.folder, t.it.image);
      manifest.push(entry(t.it, st, st === "placeholder" ? placeholderNote : null));
    }
    console.log(`${k.label}s: ${tasks.length} sem imagem local; baixando ${run.length}...`);
    const results = await pool(run, CONCURRENCY, async ({ it, idx }) => {
      const rel = `images/${k.folder}/${it.id}`;
      let status = "missing";
      let note = null;
      let localPath = null;
      if (it.imageUrl) {
        const r = await download(it.imageUrl);
        if (r.buf) {
          localPath = `${rel}.${r.ext}`;
          fs.writeFileSync(path.join(ROOT, localPath), r.buf);
          // imagens muito pequenas de produto costumam ser silhueta/logo genérico do CDN (produto ainda sem foto oficial)
          const placeholder = k.folder === "products" && r.buf.length < 45 * 1024;
          status = placeholder ? "placeholder" : "ok";
          downloaded++;
          console.log(`  ${placeholder ? "ph   " : "ok   "}${it.id} (${(r.buf.length / 1024).toFixed(0)} KB, ${r.ext})`);
          if (placeholder) note = "imagem genérica (logo/silhueta) do CDN — trocar pela foto oficial quando existir";
        } else {
          status = "pending";
          note = r.error;
          console.log(`  fail ${it.id}: ${r.error}`);
        }
      } else {
        note = "sem URL de imagem na pesquisa";
      }
      return { idx, localPath, status, note };
    });
    let changed = false;
    for (const r of results) {
      const it = data.items[r.idx];
      if (r.localPath) {
        it.image = r.localPath;
        changed = true;
      }
      manifest.push({ kind: k.folder === "products" ? "product" : "single", refId: it.id, name: it.name, sourceUrl: it.imageUrl || null, localPath: it.image || null, status: r.status, note: r.note || null });
    }
    if (changed) saveData(k.data, data);
  }

  const order = { pending: 0, placeholder: 1, missing: 2, ok: 3 };
  manifest.sort((a, b) => order[a.status] - order[b.status] || a.refId.localeCompare(b.refId));
  fs.writeFileSync(path.join(IMAGES, "manifest.json"), JSON.stringify({ updatedAt: new Date().toISOString(), items: manifest }, null, 2), "utf8");

  const count = (s) => manifest.filter((m) => m.status === s).length;
  const pending = manifest.filter((m) => m.status !== "ok");
  const situation = (p) => (p.status === "placeholder" ? "placeholder" : p.status === "pending" ? "download falhou" : "sem fonte") + (p.note ? ` — ${p.note}` : "");
  const lines = [
    "# Imagens pendentes — Monitor Lorcana + Union Arena",
    "",
    `Gerado em ${new Date().toISOString()}. OK: ${count("ok")} · Placeholder (imagem genérica, trocar): ${count("placeholder")} · Download falhou: ${count("pending")} · Sem fonte: ${count("missing")}.`,
    "",
    "Para cada item abaixo, salvar a foto oficial da embalagem/carta em `images/<products|singles>/<refId>.jpg` (ou .png) e rodar `node tools/fetch-images.cjs --force --only missing` de novo, ou preencher `image` no arquivo de dados.",
    "",
    "| Item | Tipo | Nome | Fonte conhecida | Situação |",
    "| --- | --- | --- | --- | --- |",
    ...pending.map((p) => `| \`${p.refId}\` | ${p.kind === "product" ? "Produto" : "Carta"} | ${p.name.replace(/\|/g, "/")} | ${p.sourceUrl ? `[link](${p.sourceUrl})` : "—"} | ${situation(p)} |`),
    "",
  ];
  fs.writeFileSync(path.join(IMAGES, "PENDENTES.md"), lines.join("\n"), "utf8");
  console.log(`\nConcluído: ${downloaded} baixadas nesta rodada; total OK ${count("ok")}, placeholder ${count("placeholder")}, falhou ${count("pending")}, sem fonte ${count("missing")}. Manifest: images/manifest.json · Lista: images/PENDENTES.md`);
})();

function fileStatus(folder, rel) {
  if (!rel) return "missing";
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return "missing";
  if (folder === "products" && fs.statSync(p).size < 45 * 1024) return "placeholder";
  return "ok";
}

// acha um arquivo colocado à mão para o item: images/<pasta>/<id>.<ext>
function manualFile(folder, id) {
  for (const ext of ["jpg", "jpeg", "png", "webp", "avif"]) {
    const rel = `images/${folder}/${id}.${ext}`;
    if (fs.existsSync(path.join(ROOT, rel))) return rel;
  }
  return null;
}
