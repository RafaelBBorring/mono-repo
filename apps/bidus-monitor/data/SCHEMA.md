# Schema de dados — Monitor Lorcana + Union Arena (Bidus House)

Contrato entre (1) a página (`index.html` / `app.js`), (2) a pesquisa inicial e (3) a rotina que atualiza preços.
Ninguém renomeia nem remove campos daqui. Campos opcionais podem ser `null` ou ausentes: **a página nunca pode quebrar** com valor faltando (mostrar "—").

## Arquivos

Todos ficam em `monitor/data/`. São JavaScript puro carregado com `<script src>` — funciona abrindo `index.html` direto do disco (file://), sem servidor e sem `fetch()`. Cada arquivo tem a forma:

```js
window.__BIDUS__ = window.__BIDUS__ || {};
window.__BIDUS__.products = { ...JSON puro aqui... };
```

UTF-8 sem BOM, indentação de 2 espaços. O que vem depois do `=` é JSON válido.

| Arquivo                  | Global                        | Conteúdo                                              |
| ------------------------ | ----------------------------- | ----------------------------------------------------- |
| `data/products.js`       | `window.__BIDUS__.products`   | Produtos selados: boxes, decks, pacotes, acessórios   |
| `data/singles.js`        | `window.__BIDUS__.singles`    | Cartas avulsas (staples competitivos + raras)          |
| `data/hype.js`           | `window.__BIDUS__.hype`       | Hype hoje, previsões e calendário                     |
| `data/highlights.js`     | `window.__BIDUS__.highlights` | Destaques curados (mais cobiçados), com limite por grupo |
| `images/manifest.json`   | (lido pela rotina, não pela página) | Lista de imagens: baixada, pendente ou falhou  |

---

## Tipos base

### Source (uma oferta em uma loja)

```json
{
  "store": "TCGplayer",
  "country": "US",
  "currency": "USD",
  "url": "https://www.tcgplayer.com/product/...",
  "price": 54.99,
  "inStock": true,
  "checkedAt": "2026-12-16T12:00:00-03:00",
  "note": "market price"
}
```

- `store`: nome da loja como se fala ("TCGplayer", "Amazon US", "Liga Yu-Gi-Oh", "Mercado Livre").
- `country`: `"US" | "BR" | "JP" | "EU" | "UK"`.
- `currency`: `"USD" | "BRL" | "JPY" | "EUR" | "GBP"`.
- `price`: número na moeda da loja, **sem frete**; `null` quando não foi possível confirmar.
- `inStock`: `true | false | null` (null = não verificado).
- `checkedAt`: ISO-8601 com offset; `null` = nunca verificado.
- `note`: texto curto livre (`"market price"`, `"frete não incluso"`, `"3ª parte via Amazon"`, `"página bloqueada"`).

### Link (fonte de informação, não de compra)

```json
{ "label": "r/UnionArenaTCG — thread XYZ", "url": "https://..." }
```

### History (ponto de série histórica)

```json
{ "date": "2026-12-16", "bestUS": 54.99, "bestBR": 489.9 }
```

- No máximo **1 entrada por dia** (a rotina substitui a de hoje), no máximo 90 entradas.
- `bestUS` = menor `price` entre as sources com `country == "US"`, `currency == "USD"`, `inStock == true`; `null` se nenhuma.
- `bestBR` = idem para `country == "BR"` e `currency == "BRL"`.

---

## products.js

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-16T12:00:00-03:00",
  "fx": { "usdBrl": 5.85, "updatedAt": "2026-12-16T12:00:00-03:00" },
  "items": [ Product ]
}
```

### Product

| Campo           | Tipo      | Obrigatório | Descrição                                                                                     |
| --------------- | --------- | ----------- | --------------------------------------------------------------------------------------------- |
| `id`            | string    | sim         | Estável, kebab-case. **Nunca mudar.** UA: `ua-<código minúsculo>` (`ua-ue01bt`). Lorcana: `lor-<set>-<tipo>` (`lor-azurite-sea-bb`, `lor-fabled-sd-anna`). JP: `ua-jp-ua18bt`. |
| `game`          | string    | sim         | `"union-arena" \| "lorcana"`                                                                  |
| `franchise`     | string    | sim         | Obra (UA: "Chainsaw Man") ou "Disney" (Lorcana)                                               |
| `type`          | string    | sim         | `"booster-box" \| "booster-pack" \| "starter-deck" \| "bundle" \| "special-booster" \| "gift-set" \| "accessory" \| "other"` |
| `name`          | string    | sim         | Nome oficial do produto                                                                       |
| `code`          | string    | não         | Código oficial (UE01BT, UEX07BT, código Ravensburger)                                         |
| `edition`       | string    | sim         | `"EN" \| "JP" \| "PT-BR"`                                                                     |
| `releaseDate`   | string    | não         | `"YYYY-MM-DD"`                                                                                |
| `officialPrice` | objeto    | não         | `{ "value": 49.99, "currency": "USD", "label": "MSRP Bandai", "url": "https://..." }`         |
| `image`         | string    | não         | Caminho local relativo a `monitor/` (`images/products/ua-ue01bt.jpg`)                         |
| `imageUrl`      | string    | não         | URL da imagem original (fallback remoto)                                                     |
| `hype`          | número    | sim         | 1–5. 1 = frio, 5 = muito procurado                                                           |
| `hypeNote`      | string    | não         | Por quê (1 linha)                                                                             |
| `sources`       | Source[]  | sim         | Ofertas nas lojas (pode ser vazio)                                                            |
| `history`       | History[] | sim         | Série histórica (pode ser vazio)                                                              |
| `notes`         | string    | não         | Observações livres para o dono                                                                |

Exemplo completo:

```json
{
  "id": "ua-ue01bt",
  "game": "union-arena",
  "franchise": "Bleach",
  "type": "booster-box",
  "name": "Union Arena Bleach Booster Box (UE01BT)",
  "code": "UE01BT",
  "edition": "EN",
  "releaseDate": "2024-11-15",
  "officialPrice": { "value": 49.99, "currency": "USD", "label": "MSRP Bandai", "url": "https://example.com/produto" },
  "image": null,
  "imageUrl": "https://example.com/bleach-box.jpg",
  "hype": 3,
  "hypeNote": "exemplo",
  "sources": [
    { "store": "TCGplayer", "country": "US", "currency": "USD", "url": "https://example.com/a", "price": 54.99, "inStock": true, "checkedAt": "2026-12-16T12:00:00-03:00", "note": "market price" }
  ],
  "history": [ { "date": "2026-12-16", "bestUS": 54.99, "bestBR": null } ],
  "notes": null
}
```

---

## singles.js

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-16T12:00:00-03:00",
  "items": [ Single ]
}
```

### Single (carta avulsa)

| Campo        | Tipo      | Obrigatório | Descrição                                                                     |
| ------------ | --------- | ----------- | ----------------------------------------------------------------------------- |
| `id`         | string    | sim         | `lor-<set>-<número>` (`lor-fabled-077`), `ua-<código>-<número>` (`ua-ue18bt-071`) |
| `game`       | string    | sim         | `"union-arena" \| "lorcana"`                                                   |
| `name`       | string    | sim         | Nome oficial da carta                                                          |
| `setCode`    | string    | não         | Ex.: "UEX07BT", "DLR-FAB"                                                      |
| `setName`    | string    | sim         | Nome do set                                                                    |
| `cardNumber` | string    | não         | Ex.: "077/204", "UA18BT-071"                                                   |
| `rarity`     | string    | não         | Como impresso: "Enchanted", "SEC", "SR Alt Art", "P"                           |
| `role`       | string    | sim         | `"staple" \| "collector" \| "both"`                                            |
| `why`        | string    | sim         | Por que é procurada (o que faz, quais decks usam, por que é cara)              |
| `decks`      | string[]  | não         | Decks/arquetipos que a usam                                                    |
| `image`      | string    | não         | Caminho local relativo a `monitor/` (`images/singles/lor-fabled-077.jpg`)      |
| `imageUrl`   | string    | não         | URL da imagem original                                                         |
| `sources`    | Source[]  | sim         | Onde comprar / cotação (TCGplayer market, Cardmarket, loja BR, Mercado Livre)  |
| `history`    | History[] | sim         | Série histórica                                                                |
| `notes`      | string    | não         | Observações livres                                                             |

---

## hype.js

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-16T12:00:00-03:00",
  "games": {
    "lorcana":     { "hypeScore": 4, "global": "…", "brasil": "…", "sources": [Link] },
    "union-arena": { "hypeScore": 3, "global": "…", "brasil": "…", "sources": [Link] }
  },
  "hot": [
    {
      "rank": 1,
      "game": "union-arena",
      "subject": "Kagurabachi (UE16BT)",
      "kind": "set",
      "refType": "product",
      "refId": "ua-ue16bt",
      "why": "…",
      "score": 5,
      "sources": [Link]
    }
  ],
  "upcoming": [
    {
      "date": "2027-01-15",
      "dateLabel": "Jan/2027",
      "event": "Jujutsu Kaisen T3 estreia",
      "game": "union-arena",
      "relatedIds": ["ua-ue03bt"],
      "impact": "high",
      "why": "…",
      "sources": [Link]
    }
  ],
  "calendar": [
    { "date": "2027-03-12", "event": "Lorcana Set 11 lançamento", "game": "lorcana", "kind": "release", "relatedIds": ["lor-set11-bb"], "url": "https://…" }
  ]
}
```

- `games.<jogo>.global` / `.brasil`: parágrafo objetivo (5–9 linhas), com fatos e números, citando as fontes da lista.
- `hot`: o que a comunidade mais procura **hoje**. `kind` = `"set" | "product" | "card" | "franchise" | "game"`; `refType` = `"product" | "single" | null`; `refId` = id do item correspondente quando existir; `score` 1–5.
- `upcoming`: o que **deve estourar**. `date` = `"YYYY-MM-DD"` ou `null` (sem data confirmada); `dateLabel` = como mostrar ("Jan/2027", "sem data"); `impact` = `"high" | "medium" | "low"`; `relatedIds` = produtos/cartas que o evento deve puxar.
- `calendar`: tudo com data confirmada (lançamentos de produto, estreias de anime, filmes, campeonatos), ordenado por data. `kind` = `"release" | "anime" | "movie" | "tournament" | "other"`.

---

## highlights.js

Destaques da página inicial (aba **Destaques**). É uma curadoria feita a partir da pesquisa — **não** é calculada daí dos preços. Cada grupo tem limite: a página mostra no máximo `limit` itens por grupo (os primeiros da lista).

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-16T14:30:00-03:00",
  "groups": [
    {
      "id": "selados",
      "title": "Boosters, coleções e pacotes mais cobiçados",
      "limit": 6,
      "items": [
        {
          "refType": "product",
          "refId": "lor-fabled-bb",
          "reason": "Fora de impressão e dona das cartas mais caras do jogo.",
          "tags": ["colecionador", "escassez"],
          "markets": ["BR", "internacional"],
          "when": null,
          "whenLabel": null
        }
      ]
    }
  ]
}
```

| Campo        | Tipo   | Obrigatório | Descrição                                                                                    |
| ------------ | ------ | ----------- | -------------------------------------------------------------------------------------------- |
| `groups`     | array  | sim         | Três grupos fixos, nesta ordem: `selados` (limite 6), `cartas` (limite 6), `em-breve` (limite 4) |
| `groups[].id`| string | sim         | `"selados" \| "cartas" \| "em-breve"`                                                         |
| `groups[].title` | string | sim     | Título exibido                                                                                |
| `groups[].limit`  | número | sim     | Máximo de itens exibidos                                                                      |
| `items[].refType` | string | sim     | `"product" \| "single"`                                                                       |
| `items[].refId`   | string | sim     | id existente em products.js ou singles.js (a página ignora ids desconhecidos)                 |
| `items[].reason`  | string | sim     | O motivo, em 1 ou 2 linhas: por que é cobiçado (cartas raras, meta, anime em alta, escassez…) |
| `items[].tags`    | string[] | sim    | Um ou mais: `"colecionador"` (raras de colecionador) · `"meta"` (procurada para decks) · `"obra-em-alta"` (anime/filme em alta) · `"escassez"` (fora de impressão) · `"oportunidade"` (preço bom agora) · `"entrada"` (porta de entrada para iniciantes) |
| `items[].markets` | string[] | sim    | `"BR"` e/ou `"internacional"` — onde é procurado                                               |
| `items[].when`     | string | não    | `"YYYY-MM-DD"` da data prevista (grupo `em-breve`)                                             |
| `items[].whenLabel`| string | não    | Como mostrar a data ("12/fev/2027 · lançamento")                                               |

Preço, estoque e tendência **não** ficam aqui: a página busca pelo `refId` em products/singles.

---

## images/manifest.json

```json
{
  "updatedAt": "2026-12-16T12:00:00-03:00",
  "items": [
    {
      "kind": "product",
      "refId": "ua-ue01bt",
      "name": "Union Arena Bleach Booster Box",
      "sourceUrl": "https://example.com/bleach-box.jpg",
      "localPath": "images/products/ua-ue01bt.jpg",
      "status": "ok",
      "note": null
    }
  ]
}
```

- `status`: `"ok"` (baixada e válida) | `"pending"` (URL conhecida, download falhou) | `"missing"` (nenhuma URL achada).
- A página usa `image` local quando existir; senão tenta `imageUrl` remoto; senão mostra um placeholder com o nome.

---

## Regras para a rotina de atualização

1. Nunca inventar preço, estoque ou data. Source não confirmada: manter o `price` anterior, `inStock: null`, `checkedAt: null` e explicar em `note`.
2. Atualizar `price`, `inStock`, `checkedAt`, `note` de cada source; acrescentar lojas novas quando achar; nunca apagar history.
3. Recalcular `history` (entrada de hoje) e `fx.usdBrl` a cada rodada.
4. `officialPrice`, `hype.js` e `highlights.js`: revisar no máximo 1x por semana (ou quando um lançamento novo acontecer). Em `highlights.js`, respeitar sempre os limites (6 / 6 / 4) e manter um `reason` claro por item.
5. Escrever os arquivos de volta no mesmo formato (UTF-8 sem BOM, 2 espaços, JSON válido) e atualizar `updatedAt`.
