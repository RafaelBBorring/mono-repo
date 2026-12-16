# Prompt para o Claude — completar as imagens do Monitor

Copie o texto abaixo para o Claude (na worktree `C:\Users\User\orca\workspaces\TCG - BIDUS HOUSE\monitor-precos`).

---

Tarefa: completar as imagens do monitor de preços da Bidus House (Lorcana + Union Arena).

Onde: pasta `C:\Users\User\orca\workspaces\TCG - BIDUS HOUSE\monitor-precos\monitor\images\`. A lista do que falta está em `PENDENTES.md` nessa pasta e em `manifest.json` (campo `status`): hoje são 15 itens "placeholder" (imagem genérica do CDN — logo ou silhueta — de produtos que ainda não tinham foto oficial, quase todos de 2027) e 3 itens "missing" (sem nenhuma imagem). Os demais 169 já têm foto.

Para cada item pendente:
1. Ache a foto oficial da embalagem em boa resolução: site oficial (unionarena-tcg.com para Union Arena, disneylorcana.com e Ravensburger para Lorcana), loja oficial Bandai, TCGplayer, distribuidores. Produto ainda não lançado: use a imagem de anúncio ou pré-venda oficial. Sem marca d'água, preferindo quadrada.
2. Salve como `products\<refId>.jpg` (ou `.png`), usando o `refId` da lista. Se já existir um arquivo com outro formato para o mesmo item (ex.: `ua-ue26bt.png`), apague-o.
3. Ao final, rode na raiz da worktree:
   `node monitor\tools\fetch-images.cjs --root "C:\Users\User\orca\workspaces\TCG - BIDUS HOUSE\monitor-precos\monitor" --only missing`
   O script valida os arquivos, aponta o campo `image` dos dados para o arquivo novo, e reescreve `manifest.json` e `PENDENTES.md`.
4. Confira com `node monitor\tools\data-io.cjs check` e commit: `git add monitor/images monitor/data` e `git commit -m "imagens: fotos oficiais dos itens pendentes"`.

Não faça push. Não altere `index.html`, `app.js`, `styles.css` nem `SCHEMA.md`. Ao final, diga quais itens ficaram sem imagem e por quê.
