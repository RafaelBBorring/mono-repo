// Lê e grava os arquivos de dados do monitor como JSON puro (sem o wrapper JavaScript).
//   node data-io.cjs get <products|singles|hype>   → imprime o JSON no stdout
//   node data-io.cjs set <products|singles|hype>   → lê JSON do stdin e grava data/<nome>.js
//   node data-io.cjs check                         → valida os três arquivos e imprime a contagem
// Opção: --root <pasta do monitor> (padrão: a pasta pai de tools/)
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const rootIdx = args.indexOf("--root");
const ROOT = path.resolve(rootIdx >= 0 ? args[rootIdx + 1] : path.join(__dirname, ".."));
const [cmd, name] = args.filter((a, i) => a !== "--root" && (rootIdx < 0 || i !== rootIdx + 1));
const NAMES = ["products", "singles", "hype", "highlights"];
const file = (n) => path.join(ROOT, "data", `${n}.js`);

function parse(src) {
  const lines = src.split(/\r?\n/);
  const start = lines.findIndex((l) => /^window\.__BIDUS__\.\w+\s*=\s*\{/.test(l));
  if (start < 0) throw new Error("linha 'window.__BIDUS__.<nome> = {' não encontrada");
  const json = lines.slice(start).join("\n").replace(/^[^=]*=\s*/, "").replace(/;\s*$/, "");
  return JSON.parse(json);
}
const wrap = (n, obj) => `window.__BIDUS__ = window.__BIDUS__ || {};\nwindow.__BIDUS__.${n} = ${JSON.stringify(obj, null, 2)};\n`;

if (cmd === "get") {
  if (!NAMES.includes(name)) throw new Error("nome inválido");
  process.stdout.write(JSON.stringify(parse(fs.readFileSync(file(name), "utf8"))));
} else if (cmd === "set") {
  if (!NAMES.includes(name)) throw new Error("nome inválido");
  const input = fs.readFileSync(0, "utf8");
  const obj = JSON.parse(input);
  if (!obj || typeof obj !== "object" || (!Array.isArray(obj.items) && !Array.isArray(obj.groups) && name !== "hype")) throw new Error("JSON de entrada inválido");
  fs.writeFileSync(file(name), wrap(name, obj), "utf8");
  console.log(`${name}.js gravado`);
} else if (cmd === "check") {
  let failed = false;
  for (const n of NAMES) {
    try {
      const obj = parse(fs.readFileSync(file(n), "utf8"));
      const items = obj.items ? obj.items.length : (obj.groups || []).reduce((s, g) => s + (g.items || []).length, 0) || Object.values(obj).filter(Array.isArray).reduce((s, a) => s + a.length, 0);
      console.log(`${n}.js: ok — ${items} itens — updatedAt ${obj.updatedAt}`);
    } catch (e) {
      failed = true;
      console.log(`${n}.js: ERRO ${e.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
} else {
  console.error("uso: node data-io.cjs <get|set|check> [nome] [--root <pasta>]");
  process.exit(1);
}
