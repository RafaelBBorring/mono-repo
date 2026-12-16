# Bidus Monitor — Monitor de Preços (Lorcana + Union Arena)

Site estático da Bidus House que acompanha preços de produtos selados e cartas avulsas de **Disney Lorcana** e **Union Arena**: menor preço BR e US, preço oficial, estoque, tendência e hype da comunidade.

## Como abrir localmente

- **Duplo clique em `index.html`** — funciona direto do disco (`file://`), sem servidor, sem build e sem `fetch()`.
- Ou sirva a pasta por HTTP (necessário só para testar em subcaminho):

  ```sh
  cd apps
  python -m http.server 8000
  # http://localhost:8000/bidus-monitor/
  ```

## Dados e imagens

- `data/products.js`, `data/singles.js`, `data/hype.js`, `data/highlights.js` — dados carregados por `<script src>` (contrato em `data/SCHEMA.md`).
- `images/` — fotos locais dos itens, `manifest.json` (status de cada imagem) e listas de pendências.
- `research/` — pesquisa de base (produtos, cartas, hype e calendário), aberta pelos links da própria página.
- `tools/` — utilitários de manutenção: `data-io.cjs` grava os arquivos de dados e `fetch-images.cjs` baixa/organiza as imagens.

Os dados são atualizados **duas vezes por dia** por uma rotina do Orca, que commita as mudanças em `data/` e `images/`. O estado da rotina fica em `data/_routine.json`.

## Publicação

Não há build: o workflow `.github/workflows/deploy-olympo.yml` copia esta pasta para `bidus-monitor/` no artefato do GitHub Pages.

- Público: <https://rafaelbborring.github.io/mono-repo/bidus-monitor/>
