/* =============================================================================
   Bidus House — Monitor de Preços (Disney Lorcana + Union Arena)
   -----------------------------------------------------------------------------
   Página estática, sem dependências e sem fetch().
   Os dados chegam pelos globais gravados em data/products.js, data/singles.js
   e data/hype.js (contrato em data/SCHEMA.md):

     window.__BIDUS__.products  -> { updatedAt, fx: { usdBrl }, items: [Product] }
     window.__BIDUS__.singles   -> { updatedAt, items: [Single] }
     window.__BIDUS__.hype      -> { updatedAt, games, hot, upcoming, calendar }

   Sumário:
     1. Utilidades
     2. Dados e índices
     3. Formatação (moeda, datas, percentuais)
     4. Regras de negócio (melhor preço, tendência, vs. oficial, estoque)
     5. Cabeçalho
     6. Produtos (filtros, ordenação, cards)
     7. Cartas avulsas (filtros, ordenação, tabela)
     8. Hype & Previsões
     9. Detalhe (modal) e sparkline SVG
    10. Roteamento por hash, eventos e inicialização
   ============================================================================= */
(function () {
  'use strict';

  /* ===========================================================================
     1. UTILIDADES
     =========================================================================== */

  const BRL = 'BRL';
  const USD = 'USD';

  /** Atalho para querySelector. */
  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  /** Converte para número finito ou devolve null. Nunca devolve NaN. */
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  }

  /** Garante array (qualquer outra coisa vira []). */
  function arr(v) {
    return Array.isArray(v) ? v : [];
  }

  /** Escapa texto para uso seguro em HTML. */
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Texto exibido: escapa e troca vazio/null/undefined por "—". */
  function txt(v) {
    if (v === null || v === undefined || v === '') return '—';
    return esc(v);
  }

  /** Caractere de palavra (letra/número Unicode) usado nas regras de ênfase. */
  function mdIsWord(ch) {
    return !!ch && /[\p{L}\p{N}]/u.test(ch);
  }

  /**
   * Converte ênfase markdown inline (**negrito** e *itálico*) em HTML.
   * Recebe TEXTO JÁ ESCAPADO (nunca tags cruas) e devolve HTML seguro.
   * As bordas evitam confundir notação de raridade (SR*, SR**, SR***) com
   * delimitadores: só abre com ** ou * isolado, não colado em letra/número e
   * seguido de texto; só fecha num run do mesmo tamanho, precedido de texto.
   * `tags=false` devolve só o texto (para atributos como title).
   */
  function mdScan(escaped, tags) {
    let out = '';
    let i = 0;
    const n = escaped.length;
    while (i < n) {
      if (escaped.charAt(i) !== '*') { out += escaped.charAt(i); i++; continue; }
      const start = i;
      while (i < n && escaped.charAt(i) === '*') i++;
      const run = i - start;
      const prev = start > 0 ? escaped.charAt(start - 1) : '';
      const next = i < n ? escaped.charAt(i) : '';
      const canOpen = (run === 1 || run === 2) &&
        !mdIsWord(prev) && next !== '' && !/\s/.test(next);
      if (!canOpen) { out += escaped.slice(start, i); continue; }

      let j = i;
      let closeStart = -1;
      let closeEnd = -1;
      while (j < n) {
        if (escaped.charAt(j) !== '*') { j++; continue; }
        const cs = j;
        while (j < n && escaped.charAt(j) === '*') j++;
        const cRun = j - cs;
        const cprev = cs > 0 ? escaped.charAt(cs - 1) : '';
        const cnext = j < n ? escaped.charAt(j) : '';
        if (cRun === run && cprev !== '' && !/\s/.test(cprev) &&
            (cnext === '' || !mdIsWord(cnext))) {
          closeStart = cs; closeEnd = j; break;
        }
      }
      if (closeStart === -1) { out += escaped.slice(start, i); continue; }

      const inner = mdScan(escaped.slice(i, closeStart), tags);
      if (run === 2) out += tags ? '<strong>' + inner + '</strong>' : inner;
      else out += tags ? '<em>' + inner + '</em>' : inner;
      i = closeEnd;
    }
    return out;
  }

  /** Texto visível com ênfase markdown; escapa HTML ANTES de aplicar a substituição. */
  function md(v) {
    if (v === null || v === undefined || v === '') return '—';
    return mdScan(esc(String(v)), true);
  }

  /** Texto puro (sem tags) para atributos: remove apenas delimitadores de ênfase válidos. */
  function mdPlain(v) {
    if (v === null || v === undefined || v === '') return '';
    return mdScan(String(v), false);
  }

  /** Normaliza para busca: minúsculas e sem acentos. */
  function norm(v) {
    return String(v === null || v === undefined ? '' : v)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  /** Limita um número entre min e max. */
  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  /** Comparador de nome em pt-BR (A-Z, ignorando acentos). */
  function byName(a, b) {
    return String(a && a.name ? a.name : '').localeCompare(
      String(b && b.name ? b.name : ''),
      'pt-BR',
      { sensitivity: 'base' }
    );
  }

  /** Comparador numérico com null sempre no fim. */
  function cmpNullLast(a, b) {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  }

  /* ===========================================================================
     2. DADOS E ÍNDICES
     =========================================================================== */

  const DATA = (window.__BIDUS__ && typeof window.__BIDUS__ === 'object') ? window.__BIDUS__ : {};

  /** Lista de produtos (objetos com id). Tolera arquivo ausente ou vazio. */
  const PRODUCTS = arr(DATA.products && DATA.products.items).filter(function (p) {
    return p && typeof p === 'object' && p.id;
  });

  /** Lista de cartas avulsas. */
  const SINGLES = arr(DATA.singles && DATA.singles.items).filter(function (s) {
    return s && typeof s === 'object' && s.id;
  });

  /** Bloco de hype. */
  const HYPE = (DATA.hype && typeof DATA.hype === 'object') ? DATA.hype : {};

  /** Destaques curados (aba Destaques). Opcional: some se o arquivo não existir. */
  const HIGHLIGHTS = (DATA.highlights && typeof DATA.highlights === 'object') ? DATA.highlights : null;
  const HAS_HIGHLIGHTS = !!(HIGHLIGHTS && arr(HIGHLIGHTS.groups).length);

  /** Índice id -> { type: 'product' | 'single', item } para resolver refIds e chips. */
  const INDEX = Object.create(null);
  PRODUCTS.forEach(function (p) { INDEX[p.id] = { type: 'product', item: p }; });
  SINGLES.forEach(function (s) { INDEX[s.id] = { type: 'single', item: s }; });

  /** Rótulos em pt-BR para os enums do schema. */
  const TYPE_LABELS = {
    'booster-box': 'Booster Box',
    'booster-pack': 'Pacote',
    'starter-deck': 'Starter Deck',
    'bundle': 'Bundle',
    'special-booster': 'Special Booster',
    'gift-set': 'Gift Set',
    'accessory': 'Acessório',
    'other': 'Outro'
  };

  const ROLE_LABELS = { staple: 'Staple', collector: 'Colecionador', both: 'Ambos' };
  const IMPACT_LABELS = { high: 'Alta', medium: 'Média', low: 'Baixa' };
  const KIND_LABELS = { release: 'Lançamento', anime: 'Anime', movie: 'Filme', tournament: 'Torneio', other: 'Outro' };
  const KIND_ICONS = { release: '📦', anime: '📺', movie: '🎬', tournament: '🏆', other: '📌' };

  const GAMES = {
    'lorcana': { label: 'Lorcana', cls: 'g-lorcana' },
    'union-arena': { label: 'Union Arena', cls: 'g-ua' }
  };

  /** Rótulos dos tags de curadoria (highlights.js). */
  const HL_TAG_LABELS = {
    'colecionador': 'Raras de colecionador',
    'meta': 'Procurada p/ decks',
    'obra-em-alta': 'Anime em alta',
    'escassez': 'Escassa',
    'oportunidade': 'Preço bom agora',
    'entrada': 'Entrada p/ iniciantes'
  };

  function gameMeta(g) {
    return GAMES[g] || { label: g ? String(g) : '—', cls: 'g-other' };
  }

  /** Câmbio US$ -> R$ (fallback se faltar ou for inválido). */
  function fxRate() {
    const v = DATA.products && DATA.products.fx ? num(DATA.products.fx.usdBrl) : null;
    return v && v > 0 ? v : 5.85;
  }

  /** Data/hora de atualização mais recente entre os três arquivos. */
  function latestUpdate() {
    const stamps = [DATA.products, DATA.singles, DATA.hype]
      .map(function (d) { return d && d.updatedAt ? Date.parse(d.updatedAt) : NaN; })
      .filter(function (t) { return Number.isFinite(t); });
    if (!stamps.length) return null;
    return new Date(Math.max.apply(null, stamps));
  }

  /* ===========================================================================
     3. FORMATAÇÃO
     =========================================================================== */

  const moneyCache = Object.create(null);

  /**
   * Formata moeda conforme a currency da source usando Intl.NumberFormat pt-BR.
   * Ex.: money(489.9, 'BRL') -> "R$ 489,90"; money(54.99, 'USD') -> "US$ 54,99".
   * Valor ausente/inválido -> "—".
   */
  function money(value, currency) {
    const v = num(value);
    if (v === null) return '—';
    const cur = currency || BRL;
    try {
      let fmt = moneyCache[cur];
      if (!fmt) {
        fmt = new Intl.NumberFormat('pt-BR', {
          style: 'currency',
          currency: cur,
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
        moneyCache[cur] = fmt;
      }
      return fmt.format(v);
    } catch (e) {
      /* currency desconhecida: mostra código + número */
      return cur + ' ' + v.toFixed(2).replace('.', ',');
    }
  }

  const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const dateTimeFmt = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
  const shortDateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

  /** Converte "YYYY-MM-DD" em Date local sem sofrer deslocamento de fuso. */
  function parseDateOnly(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return isNaN(d.getTime()) ? null : d;
  }

  /** "2026-12-16" -> "16/12/2026" (ou "—"). */
  function fmtDate(s) {
    const d = parseDateOnly(s);
    return d ? dateFmt.format(d) : '—';
  }

  /** "2026-12-16" -> "16/12" (para eixos de gráfico). */
  function fmtShortDate(s) {
    const d = parseDateOnly(s);
    return d ? shortDateFmt.format(d) : '—';
  }

  /** ISO-8601 com hora -> "16/12/2026 09:12" (ou "—"). */
  function fmtDateTime(s) {
    if (!s) return '—';
    const d = new Date(s);
    return isNaN(d.getTime()) ? '—' : dateTimeFmt.format(d);
  }

  /** "16/12/2026 09:40" a partir de Date. */
  function fmtDateObj(d) {
    return d instanceof Date && !isNaN(d.getTime()) ? dateTimeFmt.format(d) : '—';
  }

  /** Percentual absoluto formatado: 12.34 -> "12%", 4.5 -> "4,5%". */
  function pctAbs(v) {
    const n = Math.abs(v);
    const s = n >= 10 ? n.toFixed(0) : n.toFixed(1);
    return s.replace('.', ',') + '%';
  }

  /** "1 item" / "N itens". */
  function plural(n) {
    return n + (n === 1 ? ' item' : ' itens');
  }

  /* ===========================================================================
     4. REGRAS DE NEGÓCIO
     =========================================================================== */

  /** Rótulos dos três estados de estoque (contrato: true / false / null). */
  const STOCK_LABELS = { in: 'Em estoque', out: 'Esgotado', unknown: 'Não verificado' };

  /**
   * SELO DE ESTOQUE de um conjunto de sources (item inteiro OU uma moeda).
   * Em estoque: alguma source com inStock true.
   * Não verificado: nenhuma em estoque e ao menos uma sem verificação (null).
   * Esgotado: todas as sources verificadas estão sem estoque (ou não há sources).
   */
  function stockKey(list) {
    const arrList = arr(list).filter(Boolean);
    if (!arrList.length) return 'unknown';
    if (arrList.some(function (s) { return s.inStock === true; })) return 'in';
    if (arrList.some(function (s) { return s.inStock === null || s.inStock === undefined; })) return 'unknown';
    return 'out';
  }

  /** Selo de estoque do ITEM INTEIRO (todas as moedas): { key, label }. */
  function stockStatus(sources) {
    const key = stockKey(sources);
    return { key: key, label: STOCK_LABELS[key] };
  }

  /** Status de estoque considerando só as sources de uma moeda (para o preço BR/US). */
  function currencyStockKey(sources, currency) {
    return stockKey(arr(sources).filter(function (s) { return s && s.currency === currency; }));
  }

  /**
   * MELHOR PREÇO de uma moeda/país.
   * Regra do contrato: menor `price` entre as sources EM ESTOQUE (inStock === true).
   * Se NENHUMA estiver em estoque, devolve o menor price conhecido (inStock false ou
   * null) e o `status` diz qual selo mostrar:
   *   - 'in'      -> alguma source da moeda está em estoque;
   *   - 'out'     -> todas as sources da moeda estão com inStock false ("Esgotado");
   *   - 'unknown' -> nenhuma em estoque, mas há source com inStock null ("Não verificado").
   * Sources sem price (null) nunca entram no cálculo do menor preço.
   *
   * @param {Array} sources
   * @param {string} currency 'BRL' | 'USD'
   * @returns {{source:Object, price:number, currency:string, inStock:boolean, status:string}|null}
   */
  function bestOffer(sources, currency) {
    const list = arr(sources).filter(function (s) {
      return s && num(s.price) !== null && s.currency === currency;
    });
    if (!list.length) return null;

    const inStock = list.filter(function (s) { return s.inStock === true; });
    const pool = inStock.length ? inStock : list;
    const best = pool.reduce(function (a, b) {
      return num(b.price) < num(a.price) ? b : a;
    });
    return {
      source: best,
      price: num(best.price),
      currency: currency,
      inStock: inStock.length > 0,
      status: currencyStockKey(sources, currency)
    };
  }

  /** History ordenada por data crescente (cópia). */
  function sortedHistory(item) {
    return arr(item && item.history)
      .filter(function (e) { return e && e.date; })
      .slice()
      .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  }

  /**
   * TENDÊNCIA: compara a entrada mais recente da history com a anterior.
   * Usa bestUS se as duas pontas tiverem valor; senão bestBR.
   * Retorno: { pct, key, from, to, date } ou null quando não há como comparar.
   */
  function trend(item) {
    const h = sortedHistory(item);
    if (h.length < 2) return null;
    const last = h[h.length - 1];
    const prev = h[h.length - 2];
    const pairs = [
      ['bestUS', num(last.bestUS), num(prev.bestUS)],
      ['bestBR', num(last.bestBR), num(prev.bestBR)]
    ];
    for (let i = 0; i < pairs.length; i++) {
      const key = pairs[i][0];
      const a = pairs[i][1];
      const b = pairs[i][2];
      if (a !== null && b !== null && b !== 0) {
        return { pct: ((a - b) / b) * 100, key: key, from: b, to: a, date: last.date };
      }
    }
    return null;
  }

  /** Seta + % da tendência. Verde = caiu, vermelho = subiu, cinza = sem dados. */
  function trendChip(tr, compact) {
    if (!tr) {
      return '<span class="trend flat" title="Sem histórico comparável">' +
        (compact ? '—' : '<span class="arrow">▬</span> sem dados') + '</span>';
    }
    let cls = 'flat';
    let arrow = '▬';
    if (tr.pct < -0.05) { cls = 'down'; arrow = '▼'; }
    else if (tr.pct > 0.05) { cls = 'up'; arrow = '▲'; }
    const dir = cls === 'down' ? 'caiu' : cls === 'up' ? 'subiu' : 'estável';
    const src = tr.key === 'bestBR' ? 'melhor preço BR' : 'melhor preço US';
    const title = 'Última variação (' + src + '): ' + dir + ' ' + pctAbs(tr.pct) +
      ' vs. ' + fmtDate(tr.date) + ' anterior';
    return '<span class="trend ' + cls + '" title="' + esc(title) + '">' +
      '<span class="arrow" aria-hidden="true">' + arrow + '</span> ' + pctAbs(tr.pct) + '</span>';
  }

  /**
   * VARIAÇÃO VS. PREÇO OFICIAL.
   * Compara o melhor preço (na mesma moeda do oficial; se não houver, converte
   * pela cotação do dia) com officialPrice.value.
   * Retorno: { pct, official, currency } ou null.
   */
  function officialDelta(item) {
    const off = item && item.officialPrice;
    if (!off || typeof off !== 'object' || num(off.value) === null) return null;
    const cur = off.currency || USD;
    const official = num(off.value);
    if (official <= 0) return null;

    let candidate = null;
    const same = bestOffer(item.sources, cur);
    if (same) candidate = same.price;
    if (candidate === null) {
      const rate = fxRate();
      if (cur === USD) {
        const br = bestOffer(item.sources, BRL);
        if (br) candidate = br.price / rate;
      } else if (cur === BRL) {
        const us = bestOffer(item.sources, USD);
        if (us) candidate = us.price * rate;
      }
    }
    if (candidate === null) return null;
    return { pct: ((candidate - official) / official) * 100, official: official, currency: cur };
  }

  /** Chip "12% abaixo do oficial" (verde) / "acima do oficial" (vermelho). */
  function officialChip(od) {
    if (!od) return '';
    let cls = 'flat';
    let text;
    if (od.pct < -0.05) { cls = 'good'; text = pctAbs(od.pct) + ' abaixo do oficial'; }
    else if (od.pct > 0.05) { cls = 'bad'; text = pctAbs(od.pct) + ' acima do oficial'; }
    else { text = 'no preço oficial'; }
    const title = 'Comparado ao preço oficial de ' + money(od.official, od.currency);
    return '<span class="delta ' + cls + '" title="' + esc(title) + '">' + text + '</span>';
  }

  /** Valor do preço oficial convertido para R$ (para ordenar). */
  function officialInBRL(item) {
    const off = item && item.officialPrice;
    const v = off ? num(off.value) : null;
    if (v === null) return null;
    const cur = off.currency || USD;
    if (cur === BRL) return v;
    if (cur === USD) return v * fxRate();
    return v;
  }

  /** 5 bolinhas de hype (● ● ● ○ ○) com tooltip do hypeNote. */
  function hypeDots(score, note) {
    const s = Math.round(clamp(num(score) || 0, 0, 5));
    const title = note ? mdPlain(note) : ('Hype ' + s + ' de 5');
    let out = '<span class="dots" role="img" aria-label="Hype ' + s + ' de 5" title="' + esc(title) + '">';
    for (let i = 1; i <= 5; i++) out += '<span class="dot' + (i <= s ? ' on' : '') + '"></span>';
    out += '</span>';
    return out;
  }

  /** Iniciais para o placeholder de imagem (até 2 letras). */
  function initials(name) {
    const parts = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/);
    const skip = /^(de|da|do|das|dos|e|the|of|a|an|and|—|-)$/i;
    const words = parts.filter(function (w) { return w && !skip.test(w); });
    const use = words.length ? words : parts;
    return use.slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join('') || '?';
  }

  /**
   * IMAGEM com fallback em cadeia: local -> remota -> placeholder com o nome.
   * A troca é feita pelo listener de `error` (ver seção 10).
   */
  function imageMarkup(item, cls, label) {
    const local = item && item.image ? String(item.image) : '';
    const remote = item && item.imageUrl ? String(item.imageUrl) : '';
    const src = local || remote;
    const name = label || (item && item.name) || '';
    if (!src) {
      return '<div class="' + cls + ' img-ph" aria-hidden="true">' +
        '<span class="ph-ini">' + esc(initials(name)) + '</span>' +
        '<span class="ph-name">' + esc(name) + '</span></div>';
    }
    return '<img class="' + cls + '" src="' + esc(src) + '" alt="' + esc(name) + '" loading="lazy" ' +
      'data-stage="' + (local ? 'local' : 'remote') + '" ' +
      'data-remote="' + esc(remote) + '" data-label="' + esc(name) + '">';
  }

  /* ===========================================================================
     5. CABEÇALHO
     =========================================================================== */

  function renderHeader() {
    const upd = latestUpdate();
    const elUpd = $('#meta-updated');
    const elFx = $('#meta-fx');
    if (elUpd) {
      elUpd.textContent = upd ? fmtDateObj(upd) : '—';
      if (upd) elUpd.title = upd.toISOString();
    }
    if (elFx) {
      elFx.textContent = 'US$ 1 ≈ ' + money(fxRate(), BRL);
    }
  }

  /* --- Tema escuro/claro (padrão escuro; escolha persiste em localStorage) --- */
  const THEME_KEY = 'bidus.monitor.theme';

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function updateThemeButton(theme) {
    const btn = $('#theme-toggle');
    if (!btn) return;
    const label = theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
  }

  function initTheme() {
    const theme = currentTheme();
    document.documentElement.setAttribute('data-theme', theme);
    updateThemeButton(theme);
    const btn = $('#theme-toggle');
    if (btn) {
      btn.addEventListener('click', function () {
        const next = currentTheme() === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* sem storage */ }
        updateThemeButton(next);
      });
    }
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  /* --- Acompanhando (watchlist em localStorage) --- */
  const WATCH_KEY = 'bidus.monitor.watchlist';

  function loadWatchlist() {
    try {
      const raw = localStorage.getItem(WATCH_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out = [];
      parsed.forEach(function (ref) {
        if (typeof ref === 'string' && /^[pc]\/.+/.test(ref) && out.indexOf(ref) === -1) out.push(ref);
      });
      return out;
    } catch (e) {
      return [];
    }
  }

  let watchlist = loadWatchlist();

  function saveWatchlist() {
    try { localStorage.setItem(WATCH_KEY, JSON.stringify(watchlist)); } catch (e) { /* sem storage */ }
  }

  /** "p/<id>" | "c/<id>" -> { ref, type, id, item } ou null. */
  function parseRefKey(ref) {
    if (typeof ref !== 'string') return null;
    const m = /^([pc])\/(.+)$/.exec(ref);
    if (!m) return null;
    const type = m[1] === 'p' ? 'product' : 'single';
    const id = m[2];
    const entry = INDEX[id];
    if (!entry || entry.type !== type) return null;
    return { ref: ref, type: type, id: id, item: entry.item };
  }

  function isWatched(ref) {
    return watchlist.indexOf(ref) !== -1;
  }

  function starSvg() {
    return '<svg class="star-svg" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M12 3.2l2.75 5.57 6.15.9-4.45 4.33 1.05 6.12L12 17.23 6.5 20.12l1.05-6.12L3.1 9.67l6.15-.9z"/></svg>';
  }

  /** Botão de acompanhar: ícone (cards/linhas) ou com texto (modal). */
  function watchButtonMarkup(ref, name, extraCls, withText) {
    const on = isWatched(ref);
    const label = (on ? 'Deixar de acompanhar' : 'Acompanhar') + (name ? ': ' + name : '');
    const cls = (withText ? 'btn watch-detail' : 'watch-btn') +
      (extraCls ? ' ' + extraCls : '') + (on ? ' is-on' : '');
    return '<button type="button" class="' + cls + '" data-action="watch" data-ref="' + esc(ref) + '"' +
      ' data-name="' + esc(name || '') + '" data-label-mode="' + (withText ? 'text' : 'icon') + '"' +
      ' aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc(label) + '" title="' + esc(label) + '">' +
      starSvg() +
      (withText ? '<span class="watch-text">' + (on ? 'Acompanhando' : 'Acompanhar') + '</span>' : '') +
      '</button>';
  }

  function updateWatchButtons(ref) {
    const on = isWatched(ref);
    const els = document.querySelectorAll('[data-action="watch"]');
    Array.prototype.forEach.call(els, function (el) {
      if (el.getAttribute('data-ref') !== ref) return;
      el.classList.toggle('is-on', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
      const name = el.getAttribute('data-name') || '';
      const label = (on ? 'Deixar de acompanhar' : 'Acompanhar') + (name ? ': ' + name : '');
      el.setAttribute('aria-label', label);
      el.setAttribute('title', label);
      if (el.getAttribute('data-label-mode') === 'text') {
        const span = $('.watch-text', el);
        if (span) span.textContent = on ? 'Acompanhando' : 'Acompanhar';
      }
    });
  }

  function toggleWatch(ref) {
    const parsed = parseRefKey(ref);
    if (!parsed) return;
    const idx = watchlist.indexOf(ref);
    const on = idx === -1;
    if (on) watchlist.push(ref);
    else watchlist.splice(idx, 1);
    saveWatchlist();
    updateWatchButtons(ref);
    renderWatchStrip();
    if (state.pf.onlyWatch) renderProducts();
    if (state.sf.onlyWatch) renderSingles();
    const name = parsed.item.name || parsed.id;
    showToast((on ? 'Acompanhando: ' : 'Removido de Acompanhando: ') + name);
  }

  /** Faixa "Acompanhando" no topo de Destaques (máx. 8, rolagem horizontal). */
  function renderWatchStrip() {
    const el = $('#watch-strip');
    if (!el) return;
    const items = [];
    for (let i = 0; i < watchlist.length && items.length < 8; i++) {
      const p = parseRefKey(watchlist[i]);
      if (p) items.push(p);
    }
    if (!items.length) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;
    const cards = items.map(function (p) {
      const item = p.item;
      const bestBR = bestOffer(item.sources, BRL);
      const bestUS = bestOffer(item.sources, USD);
      const price = bestBR ? money(bestBR.price, BRL) : (bestUS ? money(bestUS.price, USD) : '—');
      const game = gameMeta(item.game);
      return '<article class="watch-item" data-open="' + esc(p.ref) + '" tabindex="0" role="button" ' +
        'aria-label="Ver detalhes de ' + esc(item.name || p.id) + '">' +
          '<div class="watch-item-img">' + imageMarkup(item, 'watch-thumb', item.name) + '</div>' +
          '<div class="watch-item-info">' +
            '<span class="watch-item-name">' + txt(item.name) + '</span>' +
            '<span class="watch-item-meta">' +
              '<span class="badge game ' + game.cls + ' tiny">' + esc(game.label) + '</span>' +
              '<strong>' + price + '</strong>' +
            '</span>' +
          '</div>' +
          watchButtonMarkup(p.ref, item.name, 'mini-remove') +
        '</article>';
    }).join('');
    const total = watchlist.length;
    const countTxt = total > items.length
      ? items.length + ' de ' + total + ' itens salvos'
      : plural(items.length) + (items.length === 1 ? ' salvo' : ' salvos');
    el.innerHTML = '<div class="watch-strip">' +
      '<div class="watch-strip-head">' +
        '<h3>Acompanhando</h3>' +
        '<span class="watch-strip-sub">' + esc(countTxt) + ' neste navegador</span>' +
      '</div>' +
      '<div class="watch-scroll">' + cards + '</div>' +
      '</div>';
  }

  /** Aviso breve (toast) no canto da tela. */
  function showToast(message) {
    const wrap = $('#toast-wrap');
    if (!wrap) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.textContent = message;
    wrap.appendChild(el);
    while (wrap.children.length > 3) wrap.removeChild(wrap.firstChild);
    setTimeout(function () {
      el.classList.add('is-out');
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 240);
    }, 2100);
  }

  /* ===========================================================================
     6. PRODUTOS
     =========================================================================== */

  const state = {
    tab: HAS_HIGHLIGHTS ? 'destaques' : 'produtos',
    pf: { game: 'all', type: 'all', franchise: 'all', onlyStock: false, onlyWatch: false, q: '' },
    psort: 'relevance',
    sf: { game: 'all', role: 'all', rarity: 'all', onlyWatch: false, q: '' },
    ssort: 'priceUS',
    detailKey: null,
    modalBackTab: null
  };

  /** Aplica filtros e ordenação nos produtos. */
  function queryProducts() {
    const f = state.pf;
    const q = norm(f.q);
    let list = PRODUCTS.filter(function (p) {
      if (f.game !== 'all' && p.game !== f.game) return false;
      if (f.type !== 'all' && p.type !== f.type) return false;
      if (f.franchise !== 'all' && p.franchise !== f.franchise) return false;
      if (f.onlyStock) {
        const hasStock = arr(p.sources).some(function (s) { return s && s.inStock === true; });
        if (!hasStock) return false;
      }
      if (f.onlyWatch && !isWatched('p/' + p.id)) return false;
      if (q) {
        const hay = norm([p.name, p.code, p.franchise, TYPE_LABELS[p.type] || p.type, p.id].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    list = list.slice();
    switch (state.psort) {
      case 'name':
        list.sort(byName);
        break;
      case 'priceBR':
        list.sort(function (a, b) {
          const oa = bestOffer(a.sources, BRL);
          const ob = bestOffer(b.sources, BRL);
          return cmpNullLast(oa ? oa.price : null, ob ? ob.price : null) || byName(a, b);
        });
        break;
      case 'priceUS':
        list.sort(function (a, b) {
          const oa = bestOffer(a.sources, USD);
          const ob = bestOffer(b.sources, USD);
          return cmpNullLast(oa ? oa.price : null, ob ? ob.price : null) || byName(a, b);
        });
        break;
      case 'drop':
        /* Maior queda primeiro: variação mais negativa na frente; sem dados no fim. */
        list.sort(function (a, b) {
          const ta = trend(a);
          const tb = trend(b);
          return cmpNullLast(ta ? ta.pct : null, tb ? tb.pct : null) || byName(a, b);
        });
        break;
      case 'official':
        list.sort(function (a, b) {
          return cmpNullLast(officialInBRL(a), officialInBRL(b)) || byName(a, b);
        });
        break;
      default: /* relevance: hype desc */
        list.sort(function (a, b) {
          return (num(b.hype) || 0) - (num(a.hype) || 0) || byName(a, b);
        });
    }
    return list;
  }

  /** Bloco do preço oficial em destaque no card. */
  function officialBlock(p) {
    const off = p.officialPrice;
    if (!off || typeof off !== 'object' || num(off.value) === null) {
      return '<div class="official empty"><span class="official-label">Preço oficial</span>' +
        '<strong>—</strong></div>';
    }
    const label = off.label ? String(off.label) : '';
    return '<div class="official">' +
      '<span class="official-label">Preço oficial' + (label ? ' · ' + esc(label) : '') + '</span>' +
      '<strong>' + money(off.value, off.currency || USD) + '</strong>' +
      '</div>';
  }

  /** Linha de melhor preço (BR ou US) usada no card. */
  function priceLine(label, offer, currency) {
    if (!offer) {
      return '<div class="price-line empty">' +
        '<span class="price-label">' + label + '</span>' +
        '<div class="price-main"><strong class="price-value">—</strong>' +
        '<span class="chip none">sem oferta</span></div>' +
        '</div>';
    }
    const s = offer.source;
    const conv = currency === USD
      ? '<span class="price-conv">≈ ' + money(offer.price * fxRate(), BRL) + '</span>'
      : '';
    /* Selo do preço: Em estoque / Esgotado / Não verificado (regra do fallback) */
    const stKey = offer.status || (offer.inStock ? 'in' : 'out');
    const stockChip = '<span class="chip ' + stKey + '">' + STOCK_LABELS[stKey] + '</span>';
    const store = s.url
      ? '<a class="store-link" href="' + esc(s.url) + '" target="_blank" rel="noopener">' + txt(s.store) + ' ↗︎</a>'
      : '<span class="store-link">' + txt(s.store) + '</span>';
    return '<div class="price-line' + (stKey === 'out' ? ' is-out' : '') + '">' +
      '<span class="price-label">' + label + '</span>' +
      '<div class="price-main"><strong class="price-value">' + money(offer.price, currency) + '</strong>' +
      stockChip + '</div>' +
      '<div class="price-meta">' + store + conv + '</div>' +
      '</div>';
  }

  /** Card completo de um produto selado. */
  function productCard(p, i) {
    const bestBR = bestOffer(p.sources, BRL);
    const bestUS = bestOffer(p.sources, USD);
    const st = stockStatus(p.sources);
    const tr = trend(p);
    const od = officialDelta(p);
    const game = gameMeta(p.game);
    const typeLabel = TYPE_LABELS[p.type] || (p.type ? String(p.type) : 'Outro');

    const meta = [p.code, p.franchise, p.edition]
      .filter(function (v) { return v !== null && v !== undefined && v !== ''; })
      .map(esc).join(' · ');

    return '<article class="card" style="--i:' + Math.min(i || 0, 12) + '" data-open="p/' + esc(p.id) + '" tabindex="0" role="button" ' +
      'aria-label="Ver detalhes de ' + esc(p.name || p.id) + '">' +
        '<div class="card-media">' + imageMarkup(p, 'card-img', p.name) +
          watchButtonMarkup('p/' + p.id, p.name, 'card-watch') +
        '</div>' +
        '<div class="card-body">' +
          '<div class="badges">' +
            '<span class="badge game ' + game.cls + '">' + esc(game.label) + '</span>' +
            '<span class="badge type">' + esc(typeLabel) + '</span>' +
            '<span class="badge stock ' + st.key + '">' + esc(st.label) + '</span>' +
          '</div>' +
          '<h3 class="card-name">' + txt(p.name) + '</h3>' +
          '<p class="card-sub">' + (meta || '—') + '</p>' +
          '<div class="hype-row">' + hypeDots(p.hype, p.hypeNote) +
            '<span class="hype-label">hype' + (p.hypeNote ? ' ⓘ' : '') + '</span></div>' +
          officialBlock(p) +
          '<div class="price-list">' +
            priceLine('Melhor preço BR', bestBR, BRL) +
            priceLine('Melhor preço US', bestUS, USD) +
          '</div>' +
          '<div class="card-foot">' +
            '<span class="foot-item" title="Tendência vs. histórico">' + trendChip(tr) + '</span>' +
            (od ? '<span class="foot-item">' + officialChip(od) + '</span>' : '') +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function emptyState(msg, action) {
    return '<div class="empty-state">' +
      '<strong>' + esc(msg) + '</strong>' +
      '<span>Tente ajustar os filtros ou limpar a busca.</span>' +
      (action ? '<button type="button" class="btn ghost" data-action="' + action + '">Limpar filtros</button>' : '') +
      '</div>';
  }

  /** Texto da opção selecionada em um <select>. */
  function optionText(selectId, value, fallback) {
    const sel = $(selectId);
    if (sel && sel.options) {
      for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value === value) return sel.options[i].textContent;
      }
    }
    return fallback || (value === null || value === undefined ? '' : value);
  }

  /** Indicador da ordenação ativa na barra da lista. */
  function updateSortInfo(selectId, outId) {
    const sel = $(selectId);
    const out = $(outId);
    if (!out) return;
    const label = sel && sel.options && sel.selectedIndex >= 0
      ? sel.options[sel.selectedIndex].textContent : '';
    if (!label) { out.textContent = ''; return; }
    out.innerHTML = '<span class="sort-ico" aria-hidden="true">↕</span>Ordenado por: <strong>' + esc(label) + '</strong>';
  }

  /** Chip de filtro ativo com "x" para remover. */
  function filterChip(scope, key, label) {
    return '<button type="button" class="filter-chip" data-action="remove-filter" ' +
      'data-scope="' + esc(scope) + '" data-filter="' + esc(key) + '" ' +
      'aria-label="Remover filtro ' + esc(label) + '">' +
      '<span class="filter-chip-label">' + esc(label) + '</span>' +
      '<span class="filter-chip-x" aria-hidden="true">×</span></button>';
  }

  function setActiveFilters(elId, chips) {
    const el = $(elId);
    if (!el) return;
    if (!chips.length) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;
    el.innerHTML = '<span class="active-filters-label">Filtros ativos:</span>' + chips.join('');
  }

  function renderProductActiveChips() {
    const f = state.pf;
    const chips = [];
    if (f.game !== 'all') chips.push(filterChip('products', 'game', 'Jogo: ' + optionText('#f-game', f.game, f.game)));
    if (f.type !== 'all') chips.push(filterChip('products', 'type', 'Tipo: ' + optionText('#f-type', f.type, TYPE_LABELS[f.type] || f.type)));
    if (f.franchise !== 'all') chips.push(filterChip('products', 'franchise', 'Franquia: ' + f.franchise));
    if (f.onlyStock) chips.push(filterChip('products', 'onlyStock', 'Só com estoque'));
    if (f.onlyWatch) chips.push(filterChip('products', 'onlyWatch', 'Acompanhando'));
    if (f.q && f.q.trim()) chips.push(filterChip('products', 'q', 'Busca: "' + f.q.trim() + '"'));
    setActiveFilters('#f-active', chips);
  }

  function renderProducts() {
    const list = queryProducts();
    const grid = $('#grid-produtos');
    const count = $('#f-count');
    if (count) count.textContent = plural(list.length);
    const wt = $('#f-watch');
    if (wt) wt.setAttribute('aria-pressed', state.pf.onlyWatch ? 'true' : 'false');
    updateSortInfo('#f-sort', '#f-sort-info');
    renderProductActiveChips();
    if (!grid) return;
    if (!list.length) {
      grid.innerHTML = !PRODUCTS.length
        ? emptyState('Nenhum produto cadastrado ainda', '')
        : state.pf.onlyWatch
          ? emptyState('Nenhum produto acompanhado ainda', 'clear-products')
          : emptyState('Nenhum item com esses filtros', 'clear-products');
      return;
    }
    grid.innerHTML = list.map(productCard).join('');
  }

  /* ===========================================================================
     7. CARTAS AVULSAS
     =========================================================================== */

  function querySingles() {
    const f = state.sf;
    const q = norm(f.q);
    let list = SINGLES.filter(function (s) {
      if (f.game !== 'all' && s.game !== f.game) return false;
      if (f.role !== 'all' && s.role !== f.role) return false;
      if (f.rarity !== 'all' && s.rarity !== f.rarity) return false;
      if (f.onlyWatch && !isWatched('c/' + s.id)) return false;
      if (q) {
        const hay = norm([s.name, s.setName, s.setCode, s.cardNumber, s.rarity,
          ROLE_LABELS[s.role] || s.role, s.id].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    list = list.slice();
    const priceUS = function (s) {
      const o = bestOffer(s.sources, USD);
      return o ? o.price : null;
    };
    if (state.ssort === 'name') list.sort(byName);
    else if (state.ssort === 'drop') {
      list.sort(function (a, b) {
        const ta = trend(a);
        const tb = trend(b);
        return cmpNullLast(ta ? ta.pct : null, tb ? tb.pct : null) || byName(a, b);
      });
    } else { /* priceUS */
      list.sort(function (a, b) {
        return cmpNullLast(priceUS(a), priceUS(b)) || byName(a, b);
      });
    }
    return list;
  }

  /** Célula de cotação (preço + loja com link + selo de estoque). */
  function quoteCell(offer, currency) {
    if (!offer) return '<span class="muted">—</span>';
    const s = offer.source;
    const store = s.url
      ? '<a class="store-link" href="' + esc(s.url) + '" target="_blank" rel="noopener">' + txt(s.store) + ' ↗︎</a>'
      : '<span class="store-link">' + txt(s.store) + '</span>';
    const conv = currency === USD
      ? '<span class="price-conv">≈ ' + money(offer.price * fxRate(), BRL) + '</span>'
      : '';
    /* Em estoque: sem selo (o preço já é o melhor disponível). Sem estoque:
       "Esgotado" se todas as sources da moeda estão false; "Não verificado" se há null. */
    const stKey = offer.status || (offer.inStock ? 'in' : 'out');
    const chip = stKey === 'in' ? '' : '<span class="chip ' + stKey + '">' + STOCK_LABELS[stKey] + '</span>';
    return '<div class="quote">' +
      '<strong>' + money(offer.price, currency) + '</strong>' +
      chip +
      store + conv +
      '</div>';
  }

  /** Linha da tabela de cartas (vira card no celular via CSS). */
  function singleRow(s, i) {
    const us = bestOffer(s.sources, USD);
    const br = bestOffer(s.sources, BRL);
    const tr = trend(s);
    const game = gameMeta(s.game);
    const roleCls = (s.role === 'staple' || s.role === 'collector' || s.role === 'both') ? s.role : 'none';
    const meta = [s.setName, s.cardNumber]
      .filter(function (v) { return v !== null && v !== undefined && v !== ''; })
      .map(esc).join(' · ');

    return '<tr class="single-row" style="--i:' + Math.min(i || 0, 12) + '" data-open="c/' + esc(s.id) + '" tabindex="0">' +
      '<td class="cell-card" data-label="Carta">' +
        '<div class="mini">' +
          '<div class="mini-img">' + imageMarkup(s, 'thumb', s.name) + '</div>' +
          '<div class="mini-txt">' +
            '<span class="badge game ' + game.cls + ' tiny">' + esc(game.label) + '</span>' +
            '<span class="mini-name">' + txt(s.name) + '</span>' +
            '<span class="mini-meta">' + (meta || '—') + '</span>' +
          '</div>' +
        '</div>' +
      '</td>' +
      '<td data-label="Raridade">' + (s.rarity ? '<span class="badge rarity">' + esc(s.rarity) + '</span>' : '—') + '</td>' +
      '<td data-label="Papel"><span class="badge role ' + roleCls + '">' + esc(ROLE_LABELS[s.role] || '—') + '</span></td>' +
      '<td class="cell-why" data-label="Por que">' +
        '<div class="why-wrap">' +
          '<p class="why">' + md(s.why) + '</p>' +
          '<button type="button" class="link-btn" data-action="why" aria-expanded="false">mais</button>' +
        '</div>' +
      '</td>' +
      '<td data-label="Cotação US">' + quoteCell(us, USD) + '</td>' +
      '<td data-label="Melhor BR">' + quoteCell(br, BRL) + '</td>' +
      '<td data-label="Tendência">' + trendChip(tr, true) + '</td>' +
      '<td class="cell-act" data-label="Detalhes">' +
        '<div class="act-group">' +
          watchButtonMarkup('c/' + s.id, s.name, 'row-watch') +
          '<button type="button" class="btn tiny" data-open="c/' + esc(s.id) + '">Detalhes</button>' +
        '</div>' +
      '</td>' +
      '</tr>';
  }

  function renderSingleActiveChips() {
    const f = state.sf;
    const chips = [];
    if (f.game !== 'all') chips.push(filterChip('singles', 'game', 'Jogo: ' + optionText('#s-game', f.game, f.game)));
    if (f.role !== 'all') chips.push(filterChip('singles', 'role', 'Papel: ' + optionText('#s-role', f.role, ROLE_LABELS[f.role] || f.role)));
    if (f.rarity !== 'all') chips.push(filterChip('singles', 'rarity', 'Raridade: ' + f.rarity));
    if (f.onlyWatch) chips.push(filterChip('singles', 'onlyWatch', 'Acompanhando'));
    if (f.q && f.q.trim()) chips.push(filterChip('singles', 'q', 'Busca: "' + f.q.trim() + '"'));
    setActiveFilters('#s-active', chips);
  }

  function renderSingles() {
    const list = querySingles();
    const tbody = $('#tbody-cartas');
    const empty = $('#cartas-vazio');
    const count = $('#s-count');
    const table = $('#tabela-cartas');
    if (count) count.textContent = plural(list.length);
    const wt = $('#s-watch');
    if (wt) wt.setAttribute('aria-pressed', state.sf.onlyWatch ? 'true' : 'false');
    updateSortInfo('#s-sort', '#s-sort-info');
    renderSingleActiveChips();
    if (!tbody) return;
    if (!list.length) {
      tbody.innerHTML = '';
      if (table) table.hidden = true;
      if (empty) {
        empty.innerHTML = !SINGLES.length
          ? emptyState('Nenhuma carta avulsa cadastrada ainda', '')
          : state.sf.onlyWatch
            ? emptyState('Nenhuma carta acompanhada ainda', 'clear-singles')
            : emptyState('Nenhum item com esses filtros', 'clear-singles');
      }
      return;
    }
    if (table) table.hidden = false;
    if (empty) empty.innerHTML = '';
    tbody.innerHTML = list.map(singleRow).join('');
  }

  /* ===========================================================================
     7b. DESTAQUES (curadoria em highlights.js)
     =========================================================================== */

  function hlPrice(label, offer, currency) {
    if (!offer) {
      return '<div class="hl-price">' +
        '<span class="hl-price-label">' + label + '</span>' +
        '<strong class="hl-price-val empty">—</strong>' +
        '</div>';
    }
    const conv = currency === USD
      ? '<span class="hl-price-conv">≈ ' + money(offer.price * fxRate(), BRL) + '</span>'
      : '';
    return '<div class="hl-price">' +
      '<span class="hl-price-label">' + label + '</span>' +
      '<strong class="hl-price-val">' + money(offer.price, currency) + '</strong>' +
      conv +
      '</div>';
  }

  /** Card de destaque (mesmo modal de detalhe dos cards normais). */
  function highlightCard(entry, idx, groupId) {
    const item = entry.item;
    const hl = entry.hl;
    const isSingle = entry.type === 'single';
    const ref = entry.ref;
    const bestBR = bestOffer(item.sources, BRL);
    const bestUS = bestOffer(item.sources, USD);
    const st = stockStatus(item.sources);
    const tr = trend(item);
    const game = gameMeta(item.game);
    const typeLabel = TYPE_LABELS[item.type] || (item.type ? String(item.type) : 'Outro');

    const tags = arr(hl.tags).map(function (t) {
      if (!Object.prototype.hasOwnProperty.call(HL_TAG_LABELS, t)) return '';
      return '<span class="badge tag t-' + esc(t) + '">' + esc(HL_TAG_LABELS[t]) + '</span>';
    }).join('');

    const markets = arr(hl.markets).map(function (m) {
      const k = String(m === null || m === undefined ? '' : m).trim().toLowerCase();
      if (k === 'br') return '<span class="badge market br">BR</span>';
      if (k === 'internacional' || k === 'international') return '<span class="badge market intl">Internacional</span>';
      return '';
    }).join('');

    let whenHtml = '';
    if (groupId === 'em-breve') {
      const label = hl.whenLabel ? String(hl.whenLabel) : (hl.when ? fmtDate(hl.when) : '');
      const d = parseDateOnly(hl.when);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const past = d ? d < today : false;
      if (label || past) {
        whenHtml = '<div class="hl-when">' +
          (label ? '<span class="when-pill' + (past ? ' past' : '') + '">' + esc(label) + '</span>' : '') +
          (past ? '<span class="badge past-badge">já lançou</span>' : '') +
          '</div>';
      }
    }

    const mediaExtra = isSingle ? ' single' : '';
    return '<article class="card hl-card" style="--i:' + Math.min(idx || 0, 12) + '" data-open="' + esc(ref) + '" ' +
      'tabindex="0" role="button" aria-label="Ver detalhes de ' + esc(item.name || entry.id) + '">' +
        '<div class="card-media hl-media' + mediaExtra + '">' +
          imageMarkup(item, 'card-img', item.name) +
          watchButtonMarkup(ref, item.name, 'card-watch') +
        '</div>' +
        '<div class="card-body">' +
          '<div class="badges hl-badges">' +
            '<span class="badge game ' + game.cls + '">' + esc(game.label) + '</span>' +
            (isSingle
              ? (item.rarity ? '<span class="badge rarity">' + esc(item.rarity) + '</span>' : '')
              : '<span class="badge type">' + esc(typeLabel) + '</span>') +
            markets +
          '</div>' +
          '<h3 class="card-name">' + txt(item.name) + '</h3>' +
          '<p class="hl-reason" title="' + esc(mdPlain(hl.reason)) + '">' + md(hl.reason) + '</p>' +
          (tags ? '<div class="badges hl-tags">' + tags + '</div>' : '') +
          whenHtml +
          '<div class="hl-prices">' +
            hlPrice('BR', bestBR, BRL) +
            hlPrice('US', bestUS, USD) +
          '</div>' +
          '<div class="card-foot hl-foot">' +
            '<span class="badge stock ' + st.key + '">' + esc(st.label) + '</span>' +
            '<span class="foot-item" title="Tendência vs. histórico">' + trendChip(tr) + '</span>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function renderHighlights() {
    if (!HAS_HIGHLIGHTS) return;

    const cur = $('#hl-curation');
    if (cur) {
      const upd = HIGHLIGHTS.updatedAt;
      if (upd) {
        const raw = String(upd);
        const day = parseDateOnly(raw.slice(0, 10));
        cur.textContent = 'Curadoria de ' + (day ? fmtDate(raw.slice(0, 10)) : fmtDateTime(raw));
        cur.title = 'Atualizado em ' + fmtDateTime(raw);
        cur.hidden = false;
      } else {
        cur.hidden = true;
      }
    }

    const el = $('#highlights-content');
    if (!el) return;
    const groups = arr(HIGHLIGHTS.groups);
    const html = [];

    groups.forEach(function (g, gi) {
      if (!g || typeof g !== 'object') return;
      const all = arr(g.items);
      const lim = num(g.limit);
      const max = lim !== null && lim >= 0 ? Math.floor(lim) : all.length;
      const entries = [];
      all.slice(0, max).forEach(function (hl) {
        if (!hl || typeof hl !== 'object' || !hl.refId) return;
        const ref = INDEX[hl.refId];
        if (!ref) return; /* id desconhecido: ignora */
        if (hl.refType && hl.refType !== ref.type) return;
        entries.push({
          ref: (ref.type === 'product' ? 'p/' : 'c/') + hl.refId,
          type: ref.type,
          id: hl.refId,
          item: ref.item,
          hl: hl
        });
      });
      if (!entries.length) return;

      const gid = g.id ? String(g.id) : ('grupo-' + gi);
      const title = g.title ? String(g.title) : gid;
      let href = '#produtos';
      if (gid === 'cartas') href = '#cartas';
      else if (gid === 'em-breve') href = '#produtos';
      else if (entries[0].type === 'single') href = '#cartas';

      html.push('<section class="hl-group" data-group="' + esc(gid) + '" aria-labelledby="hl-title-' + gi + '">' +
        '<div class="hl-group-head">' +
          '<h3 id="hl-title-' + gi + '">' + esc(title) + '</h3>' +
          '<a class="hl-group-link" href="' + href + '">ver todos <span aria-hidden="true">→</span></a>' +
        '</div>' +
        '<div class="hl-grid">' +
          entries.map(function (e, i) { return highlightCard(e, i, gid); }).join('') +
        '</div>' +
      '</section>');
    });

    el.innerHTML = html.length
      ? html.join('')
      : '<div class="empty-state"><strong>Nenhum destaque disponível no momento</strong></div>';
    renderWatchStrip();
  }

  /* ===========================================================================
     8. HYPE & PREVISÕES
     =========================================================================== */

  /** Lista de links externos (sempre em nova aba). */
  function linksHtml(list, cls) {
    const items = arr(list).filter(function (l) { return l && l.url; });
    if (!items.length) return '';
    return '<div class="links ' + (cls || '') + '">' +
      items.map(function (l) {
        return '<a href="' + esc(l.url) + '" target="_blank" rel="noopener">' +
          txt(l.label || l.url) + ' ↗︎</a>';
      }).join('') +
      '</div>';
  }

  /**
   * Parágrafo de texto longo: ~5 linhas + gradiente de fade + botão
   * "Mostrar mais"/"Mostrar menos" por bloco. O botão só aparece quando o
   * texto realmente passa de 5 linhas (ver measureMdBlocks()).
   */
  function mdLongPara(title, value) {
    return '<div class="hg-para"><h4>' + esc(title) + '</h4>' +
      '<div class="md-long" data-md-long>' +
        '<div class="md-clip"><p class="md-text">' + md(value) + '</p></div>' +
        '<button type="button" class="link-btn md-toggle" data-action="toggle-md" aria-expanded="false" hidden>Mostrar mais</button>' +
      '</div></div>';
  }

  /** Bloco de um jogo: hypeScore grande + cena internacional + Brasil + fontes. */
  function gameHypeCard(key, g) {
    const game = gameMeta(key);
    const data = (g && typeof g === 'object') ? g : {};
    const score = num(data.hypeScore);
    const scoreTxt = score !== null ? (Math.round(score * 10) / 10).toString().replace('.', ',') + '/5' : '—';
    return '<article class="hype-game ' + game.cls + '">' +
      '<header class="hg-head">' +
        '<div>' +
          '<span class="badge game ' + game.cls + '">' + esc(game.label) + '</span>' +
          '<h3>Hype atual</h3>' +
        '</div>' +
        '<div class="hg-score">' +
          '<strong class="score-big">' + scoreTxt + '</strong>' +
          hypeDots(score, data.hypeScore ? 'Hype ' + score + ' de 5' : 'Hype não informado') +
        '</div>' +
      '</header>' +
      '<div class="hg-paragraphs">' +
        mdLongPara('Cena internacional', data.global) +
        mdLongPara('Brasil', data.brasil) +
      '</div>' +
      linksHtml(data.sources, 'hg-links') +
      '</article>';
  }

  /**
   * Botão "ver produto/carta" quando refType/refId existem nos dados.
   * refType "single" aponta para uma carta avulsa: o hash #c/<id> abre a aba
   * Cartas avulsas já com o detalhe aberto (ver route()).
   * Só aparece se o id existir no tipo certo (produto ou carta).
   */
  function refButton(refType, refId, label) {
    if (!refType || !refId) return '';
    const isSingle = refType === 'single';
    const ref = INDEX[refId];
    const known = !!ref && ref.type === (isSingle ? 'single' : 'product');
    if (!known) return '';
    const prefix = isSingle ? 'c/' : 'p/';
    return '<button type="button" class="btn tiny ref-btn" data-open="' + prefix + esc(refId) + '">' +
      esc(label || (isSingle ? 'Ver carta' : 'Ver produto')) + ' →</button>';
  }

  function blockHead(title, sub) {
    return '<div class="block-head"><h3>' + esc(title) + '</h3>' +
      (sub ? '<span class="block-sub">' + esc(sub) + '</span>' : '') + '</div>';
  }

  function hotBlock(hot) {
    const list = arr(hot).filter(Boolean).slice().sort(function (a, b) {
      return cmpNullLast(num(a.rank), num(b.rank));
    });
    let body;
    if (!list.length) {
      body = '<div class="empty-state small"><strong>Nenhum destaque cadastrado ainda</strong></div>';
    } else {
      body = '<ol class="hot-list">' + list.map(function (it) {
        const game = gameMeta(it.game);
        const refLabel = it.refType === 'single' ? 'Ver carta' : 'Ver produto';
        return '<li class="hot-item">' +
          '<div class="hot-top">' +
            '<span class="rank" aria-hidden="true">' + txt(it.rank) + '</span>' +
            '<div class="hot-main">' +
              '<div class="hot-title">' +
                '<span class="hot-subject">' + txt(it.subject) + '</span>' +
                '<span class="badge game ' + game.cls + ' tiny">' + esc(game.label) + '</span>' +
                (it.kind ? '<span class="badge kind">' + esc(it.kind) + '</span>' : '') +
                '<span class="hot-score">' + hypeDots(it.score, 'Score ' + txt(it.score) + ' de 5') + '</span>' +
              '</div>' +
              '<p class="hot-why">' + md(it.why) + '</p>' +
              '<div class="hot-links">' + linksHtml(it.sources) +
                refButton(it.refType, it.refId, refLabel) + '</div>' +
            '</div>' +
          '</div>' +
          '</li>';
      }).join('') + '</ol>';
    }
    return '<section class="block" aria-labelledby="b-hot">' +
      '<div class="block-head" id="b-hot"><h3>🔥 Mais procuradas hoje</h3>' +
      '<span class="block-sub">O que a comunidade está caçando agora</span></div>' + body + '</section>';
  }

  /** Chips clicáveis dos itens relacionados (abrem o detalhe). */
  function relatedChips(ids) {
    const list = arr(ids).filter(Boolean);
    if (!list.length) return '';
    const chips = list.map(function (id) {
      const ref = INDEX[id];
      if (!ref) return '<span class="chip-ref off" title="Item ainda não cadastrado">' + esc(id) + '</span>';
      const prefix = ref.type === 'single' ? 'c/' : 'p/';
      return '<button type="button" class="chip-ref" data-open="' + prefix + esc(id) + '">' +
        esc(ref.item.name || id) + '<span class="chip-ref-kind">' +
        (ref.type === 'single' ? 'carta' : 'produto') + '</span></button>';
    }).join('');
    return '<div class="chips"><span class="chips-label">Itens relacionados:</span>' + chips + '</div>';
  }

  function upcomingBlock(upcoming) {
    const list = arr(upcoming).filter(Boolean).slice().sort(function (a, b) {
      const da = a.date ? String(a.date) : null;
      const db = b.date ? String(b.date) : null;
      if (da && db) return da.localeCompare(db);
      if (da) return -1;
      if (db) return 1;
      return 0;
    });
    let body;
    if (!list.length) {
      body = '<div class="empty-state small"><strong>Nenhuma previsão cadastrada ainda</strong></div>';
    } else {
      body = '<div class="upcoming-grid">' + list.map(function (u) {
        const game = gameMeta(u.game);
        const impact = u.impact || 'low';
        const impactLabel = IMPACT_LABELS[impact] || 'Baixa';
        return '<article class="upcoming-card">' +
          '<div class="up-head">' +
            '<span class="date-label' + (u.date ? '' : ' undated') + '">' + esc(u.dateLabel || (u.date ? fmtDate(u.date) : 'sem data')) + '</span>' +
            '<span class="impact ' + esc(impact) + '">Impacto ' + impactLabel + '</span>' +
            '<span class="badge game ' + game.cls + ' tiny">' + esc(game.label) + '</span>' +
          '</div>' +
          '<h4 class="up-event">' + txt(u.event) + '</h4>' +
          (u.date ? '<p class="up-date">' + fmtDate(u.date) + '</p>' : '') +
          '<p class="up-why">' + md(u.why) + '</p>' +
          relatedChips(u.relatedIds) +
          linksHtml(u.sources, 'up-links') +
          '</article>';
      }).join('') + '</div>';
    }
    return '<section class="block" aria-labelledby="b-up">' +
      '<div class="block-head" id="b-up"><h3>🚀 Previstas para estourar</h3>' +
      '<span class="block-sub">Eventos e lançamentos que devem mexer com os preços</span></div>' + body + '</section>';
  }

  function calendarBlock(calendar) {
    const list = arr(calendar).filter(Boolean).slice().sort(function (a, b) {
      return String(a.date || '9999').localeCompare(String(b.date || '9999'));
    });
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let body;
    if (!list.length) {
      body = '<div class="empty-state small"><strong>Nenhuma data cadastrada ainda</strong></div>';
    } else {
      body = '<ol class="timeline">' + list.map(function (c) {
        const d = parseDateOnly(c.date);
        const past = d ? d < today : false;
        const game = gameMeta(c.game);
        const kind = c.kind || 'other';
        const url = c.url
          ? '<a class="tl-link" href="' + esc(c.url) + '" target="_blank" rel="noopener">Saber mais ↗︎</a>'
          : '';
        return '<li class="tl-item' + (past ? ' past' : '') + '">' +
          '<div class="tl-dot" aria-hidden="true"></div>' +
          '<div class="tl-body">' +
            '<div class="tl-meta">' +
              '<span class="tl-date">' + fmtDate(c.date) + '</span>' +
              '<span class="badge kind k-' + esc(kind) + '">' + (KIND_ICONS[kind] || '') + ' ' + esc(KIND_LABELS[kind] || kind) + '</span>' +
              '<span class="badge game ' + game.cls + ' tiny">' + esc(game.label) + '</span>' +
              (past ? '<span class="badge past-badge">já passou</span>' : '') +
            '</div>' +
            '<p class="tl-event">' + txt(c.event) + '</p>' +
            relatedChips(c.relatedIds) +
            (url ? '<div class="tl-links">' + url + '</div>' : '') +
          '</div>' +
          '</li>';
      }).join('') + '</ol>';
    }
    return '<section class="block" aria-labelledby="b-cal">' +
      '<div class="block-head" id="b-cal"><h3>🗓️ Calendário</h3>' +
      '<span class="block-sub">Datas confirmadas de lançamentos, estreias e torneios</span></div>' + body + '</section>';
  }

  function renderHype() {
    const el = $('#hype-content');
    if (!el) return;
    const games = (HYPE.games && typeof HYPE.games === 'object') ? HYPE.games : {};
    const order = ['lorcana', 'union-arena'];
    const keys = order.filter(function (k) { return games[k]; })
      .concat(Object.keys(games).filter(function (k) { return order.indexOf(k) === -1; }));

    let html = '';
    if (keys.length) {
      html += '<div class="hype-games">' + keys.map(function (k) { return gameHypeCard(k, games[k]); }).join('') + '</div>';
    } else {
      html += '<div class="empty-state small"><strong>Hype por jogo ainda não cadastrado</strong></div>';
    }
    html += hotBlock(HYPE.hot);
    html += upcomingBlock(HYPE.upcoming);
    html += calendarBlock(HYPE.calendar);
    html += researchBlock();
    el.innerHTML = html;
    measureMdBlocks();
  }

  /**
   * Mede os parágrafos longos VISÍVEIS e mostra o botão apenas quando o texto
   * passa de 5 linhas (na aba oculta não dá para medir; route() chama de novo).
   */
  function measureMdBlocks() {
    const blocks = document.querySelectorAll('[data-md-long]');
    Array.prototype.forEach.call(blocks, function (block) {
      if (!block.getClientRects().length) return;
      const p = block.querySelector('.md-text');
      const btn = block.querySelector('.md-toggle');
      if (!p || !btn) return;
      if (block.classList.contains('open')) {
        block.classList.remove('is-short');
        btn.hidden = false;
        return;
      }
      // Mede sempre no estado clampado (is-short desliga o clamp dos curtos).
      block.classList.remove('is-short');
      const long = p.scrollHeight > p.clientHeight + 2;
      block.classList.toggle('is-short', !long);
      btn.hidden = !long;
    });
  }

  /** Sufixo de estoque para o texto pequeno do detalhe (" · esgotado" / " · não verificado"). */
  function offerStockSuffix(offer) {
    if (!offer) return '';
    const stKey = offer.status || (offer.inStock ? 'in' : 'out');
    return stKey === 'in' ? '' : ' · ' + STOCK_LABELS[stKey].toLowerCase();
  }

  /**
   * Bloco final "Pesquisa completa": links relativos para os relatórios em
   * monitor/research/ (funcionam em file:// e em site estático). Os arquivos
   * podem ainda não existir; os links abrem em nova aba.
   */
  const RESEARCH_LINKS = [
    { label: 'Hype e comunidade (Brasil + internacional)', href: 'research/hype-comunidade.md' },
    { label: 'Catálogo e preços de produtos selados', href: 'research/produtos.md' },
    { label: 'Calendário de lançamentos e previsões', href: 'research/calendario.md' },
    { label: 'Cartas avulsas', href: 'research/cartas.md' }
  ];

  function researchBlock() {
    const cards = RESEARCH_LINKS.map(function (r) {
      return '<a class="research-link" href="' + esc(r.href) + '" target="_blank" rel="noopener">' +
        '<span class="research-icon" aria-hidden="true">📄</span>' +
        '<span class="research-text">' +
          '<span class="research-label">' + esc(r.label) + '</span>' +
          '<span class="research-file">' + esc(r.href) + '</span>' +
        '</span>' +
        '<span class="research-go" aria-hidden="true">↗︎</span>' +
        '</a>';
    }).join('');
    return '<section class="block" aria-labelledby="b-pesquisa">' +
      '<div class="block-head" id="b-pesquisa"><h3>📚 Pesquisa completa</h3>' +
      '<span class="block-sub">Relatórios que embasam este monitor (abrem em nova aba)</span></div>' +
      '<div class="research-grid">' + cards + '</div>' +
      '</section>';
  }

  /* ===========================================================================
     9. DETALHE (MODAL) E SPARKLINE
     =========================================================================== */

  /**
   * SPARKLINE em SVG inline (sem bibliotecas).
   * Cada chamada desenha UMA série (bestUS ou bestBR) com escala própria,
   * porque US$ e R$ não são comparáveis diretamente.
   * Retorno: string HTML com o gráfico + valor final + período.
   */
  function sparkline(entries, key, color, currency, label) {
    const pts = arr(entries)
      .filter(function (e) { return e && e.date && num(e[key]) !== null; })
      .slice()
      .sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });

    if (pts.length < 2) {
      return '<div class="spark spark-empty">' +
        '<div class="spark-head"><span class="spark-title">' + esc(label) + '</span></div>' +
        '<span class="spark-note">Sem histórico suficiente (mínimo 2 pontos)</span>' +
        '</div>';
    }

    const W = 260, H = 64, PAD_X = 8, PAD_Y = 8;
    const vals = pts.map(function (p) { return num(p[key]); });
    const min = Math.min.apply(null, vals);
    const max = Math.max.apply(null, vals);
    const span = (max - min) || 1;

    const x = function (i) { return PAD_X + (i * (W - PAD_X * 2)) / (pts.length - 1); };
    const y = function (v) { return PAD_Y + (H - PAD_Y * 2) * (1 - (v - min) / span); };

    const line = pts.map(function (p, i) {
      return (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(vals[i]).toFixed(1);
    }).join(' ');
    const area = line + ' L' + x(pts.length - 1).toFixed(1) + ',' + (H - 2).toFixed(1) +
      ' L' + x(0).toFixed(1) + ',' + (H - 2).toFixed(1) + ' Z';

    const dots = pts.map(function (p, i) {
      return '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(vals[i]).toFixed(1) + '" r="' +
        (i === pts.length - 1 ? 3.2 : 2) + '" fill="' + color + '"' +
        (i === pts.length - 1 ? '' : ' opacity="0.55"') + '>' +
        '<title>' + esc(fmtDate(p.date) + ': ' + money(vals[i], currency)) + '</title></circle>';
    }).join('');

    const last = vals[vals.length - 1];
    const first = vals[0];
    const diff = first !== 0 ? ((last - first) / first) * 100 : 0;
    const diffCls = diff < -0.05 ? 'down' : diff > 0.05 ? 'up' : 'flat';

    return '<div class="spark">' +
      '<div class="spark-head">' +
        '<span class="spark-title">' + esc(label) + '</span>' +
        '<span class="spark-last">' + money(last, currency) + '</span>' +
      '</div>' +
      '<svg class="spark-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" ' +
        'aria-label="' + esc(label + ': de ' + money(first, currency) + ' a ' + money(last, currency)) + '">' +
        '<path d="' + area + '" fill="' + color + '" opacity="0.10"></path>' +
        '<path d="' + line + '" fill="none" stroke="' + color + '" stroke-width="2" ' +
          'stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"></path>' +
        dots +
      '</svg>' +
      '<div class="spark-foot">' +
        '<span>' + fmtShortDate(pts[0].date) + '</span>' +
        '<span class="trend ' + diffCls + '">' + pctAbs(diff) + ' no período</span>' +
        '<span>' + fmtShortDate(pts[pts.length - 1].date) + '</span>' +
      '</div>' +
      '</div>';
  }

  /** Bloco com os dois sparklines (US e BR) + resumo do período. */
  function sparkGrid(item) {
    const h = arr(item.history);
    return '<div class="spark-grid">' +
      sparkline(h, 'bestUS', 'var(--spark-us)', USD, 'Melhor preço US') +
      sparkline(h, 'bestBR', 'var(--spark-br)', BRL, 'Melhor preço BR') +
      '</div>' +
      '<p class="spark-count">' + plural(sortedHistory(item).length) + ' no histórico.</p>';
  }

  /** Grade de campos (dl) do detalhe. */
  function facts(rows) {
    const items = rows.filter(function (r) { return r && r.length; });
    if (!items.length) return '';
    return '<dl class="facts">' + items.map(function (r) {
      return '<div class="fact"><dt>' + esc(r[0]) + '</dt><dd>' + r[1] + '</dd></div>';
    }).join('') + '</dl>';
  }

  /** Tabela de TODAS as sources, ordenadas por preço (sem preço no fim). */
  function sourcesTable(sources) {
    const list = arr(sources).filter(Boolean).slice().sort(function (a, b) {
      return cmpNullLast(num(a.price), num(b.price));
    });
    if (!list.length) {
      return '<div class="empty-state small"><strong>Nenhuma oferta cadastrada para este item</strong></div>';
    }
    const rows = list.map(function (s) {
      let stockCls = 'unknown', stockTxt = 'Não verificado';
      if (s.inStock === true) { stockCls = 'in'; stockTxt = 'Em estoque'; }
      else if (s.inStock === false) { stockCls = 'out'; stockTxt = 'Esgotado'; }
      const price = num(s.price) !== null
        ? '<strong>' + money(s.price, s.currency) + '</strong>'
        : '<span class="muted">—</span>';
      const link = s.url
        ? '<a class="btn tiny" href="' + esc(s.url) + '" target="_blank" rel="noopener">Abrir loja ↗︎</a>'
        : '<span class="muted">—</span>';
      return '<tr class="' + (s.inStock === false ? 'is-out' : '') + '">' +
        '<td data-label="Loja"><div class="src-cell"><span class="src-store">' + txt(s.store) + '</span>' +
          (s.note ? '<span class="src-note">' + esc(s.note) + '</span>' : '') + '</div></td>' +
        '<td data-label="País">' + txt(s.country) + '</td>' +
        '<td data-label="Preço">' + price + '</td>' +
        '<td data-label="Estoque"><span class="badge stock ' + stockCls + '">' + stockTxt + '</span></td>' +
        '<td data-label="Verificado em">' + fmtDateTime(s.checkedAt) + '</td>' +
        '<td data-label="Link">' + link + '</td>' +
        '</tr>';
    }).join('');

    return '<div class="table-wrap"><table class="src-table">' +
      '<thead><tr>' +
        '<th scope="col">Loja</th><th scope="col">País</th><th scope="col">Preço</th>' +
        '<th scope="col">Estoque</th><th scope="col">Verificado em</th><th scope="col">Link</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function notesHtml(item, extraTitle, extraText) {
    let out = '';
    if (item.notes) {
      out += '<div class="note-box"><h4>Observações</h4><p>' + md(item.notes) + '</p></div>';
    }
    if (extraText) {
      out += '<div class="note-box"><h4>' + esc(extraTitle || 'Nota') + '</h4><p>' + md(extraText) + '</p></div>';
    }
    return out;
  }

  /** HTML do detalhe de um PRODUTO. */
  function productDetailHtml(p) {
    const bestBR = bestOffer(p.sources, BRL);
    const bestUS = bestOffer(p.sources, USD);
    const st = stockStatus(p.sources);
    const tr = trend(p);
    const od = officialDelta(p);
    const game = gameMeta(p.game);
    const off = p.officialPrice && typeof p.officialPrice === 'object' ? p.officialPrice : null;

    const officialVal = off && num(off.value) !== null
      ? '<strong>' + money(off.value, off.currency || USD) + '</strong>' +
        (off.label ? ' <span class="muted">· ' + esc(off.label) + '</span>' : '') +
        (off.url ? ' <a class="inline-link" href="' + esc(off.url) + '" target="_blank" rel="noopener">referência ↗︎</a>' : '')
      : '—';

    const factsRows = [
      ['Jogo', esc(game.label)],
      ['Tipo', esc(TYPE_LABELS[p.type] || (p.type || '—'))],
      ['Franquia', txt(p.franchise)],
      ['Código', txt(p.code)],
      ['Edição', txt(p.edition)],
      ['Lançamento', p.releaseDate ? fmtDate(p.releaseDate) : '—'],
      ['Hype', hypeDots(p.hype, p.hypeNote) + ' <span class="muted">' + (num(p.hype) !== null ? num(p.hype) + '/5' : '—') + '</span>'],
      ['Preço oficial', officialVal]
    ];

    return '<div class="detail">' +
      '<div class="detail-head">' +
        '<div class="detail-media">' + imageMarkup(p, 'detail-img', p.name) + '</div>' +
        '<div class="detail-info">' +
          '<div class="badges">' +
            '<span class="badge game ' + game.cls + '">' + esc(game.label) + '</span>' +
            '<span class="badge type">' + esc(TYPE_LABELS[p.type] || 'Outro') + '</span>' +
            '<span class="badge stock ' + st.key + '">' + esc(st.label) + '</span>' +
          '</div>' +
          '<h2 id="modal-title">' + txt(p.name) + '</h2>' +
          '<p class="detail-sub">' + [p.code, p.franchise, p.edition].filter(Boolean).map(esc).join(' · ') + '</p>' +
          '<div class="detail-actions">' + watchButtonMarkup('p/' + p.id, p.name, 'detail-watch', true) + '</div>' +
          '<div class="detail-price-strip">' +
            '<div class="dps-item"><span>Melhor preço BR</span><strong>' + (bestBR ? money(bestBR.price, BRL) : '—') + '</strong>' +
              (bestBR ? '<small>' + txt(bestBR.source.store) + offerStockSuffix(bestBR) + '</small>' : '') + '</div>' +
            '<div class="dps-item"><span>Melhor preço US</span><strong>' + (bestUS ? money(bestUS.price, USD) : '—') + '</strong>' +
              (bestUS ? '<small>≈ ' + money(bestUS.price * fxRate(), BRL) + ' · ' + txt(bestUS.source.store) + '</small>' : '') + '</div>' +
            '<div class="dps-item"><span>Tendência</span><strong>' + trendChip(tr) + '</strong>' +
              '<small>' + (od ? officialChip(od) : 'sem preço oficial') + '</small></div>' +
          '</div>' +
          facts(factsRows) +
        '</div>' +
      '</div>' +
      '<h3 class="detail-h">Histórico de preços</h3>' +
      sparkGrid(p) +
      '<h3 class="detail-h">Lojas (' + arr(p.sources).length + ')</h3>' +
      sourcesTable(p.sources) +
      notesHtml(p, 'Hype', p.hypeNote) +
      '</div>';
  }

  /** HTML do detalhe de uma CARTA AVULSA. */
  function singleDetailHtml(s) {
    const bestBR = bestOffer(s.sources, BRL);
    const bestUS = bestOffer(s.sources, USD);
    const st = stockStatus(s.sources);
    const tr = trend(s);
    const game = gameMeta(s.game);
    const decks = arr(s.decks).filter(Boolean);

    const factsRows = [
      ['Jogo', esc(game.label)],
      ['Set', txt(s.setName) + (s.setCode ? ' <span class="muted">(' + esc(s.setCode) + ')</span>' : '')],
      ['Número', txt(s.cardNumber)],
      ['Raridade', s.rarity ? '<span class="badge rarity">' + esc(s.rarity) + '</span>' : '—'],
      ['Papel', '<span class="badge role ' + esc(s.role || 'none') + '">' + esc(ROLE_LABELS[s.role] || '—') + '</span>'],
      ['Decks', decks.length
        ? decks.map(function (d) { return '<span class="badge deck">' + esc(d) + '</span>'; }).join(' ')
        : '—']
    ];

    return '<div class="detail">' +
      '<div class="detail-head">' +
        '<div class="detail-media single">' + imageMarkup(s, 'detail-img', s.name) + '</div>' +
        '<div class="detail-info">' +
          '<div class="badges">' +
            '<span class="badge game ' + game.cls + '">' + esc(game.label) + '</span>' +
            (s.rarity ? '<span class="badge rarity">' + esc(s.rarity) + '</span>' : '') +
            '<span class="badge role ' + esc(s.role || 'none') + '">' + esc(ROLE_LABELS[s.role] || '—') + '</span>' +
            '<span class="badge stock ' + st.key + '">' + esc(st.label) + '</span>' +
          '</div>' +
          '<h2 id="modal-title">' + txt(s.name) + '</h2>' +
          '<p class="detail-sub">' + [s.setName, s.cardNumber].filter(Boolean).map(esc).join(' · ') + '</p>' +
          '<div class="detail-actions">' + watchButtonMarkup('c/' + s.id, s.name, 'detail-watch', true) + '</div>' +
          '<div class="detail-price-strip">' +
            '<div class="dps-item"><span>Cotação US</span><strong>' + (bestUS ? money(bestUS.price, USD) : '—') + '</strong>' +
              (bestUS ? '<small>≈ ' + money(bestUS.price * fxRate(), BRL) + ' · ' + txt(bestUS.source.store) + '</small>' : '') + '</div>' +
            '<div class="dps-item"><span>Melhor preço BR</span><strong>' + (bestBR ? money(bestBR.price, BRL) : '—') + '</strong>' +
              (bestBR ? '<small>' + txt(bestBR.source.store) + offerStockSuffix(bestBR) + '</small>' : '') + '</div>' +
            '<div class="dps-item"><span>Tendência</span><strong>' + trendChip(tr) + '</strong></div>' +
          '</div>' +
          '<div class="why-box"><h4>Por que é procurada</h4><p>' + md(s.why) + '</p></div>' +
          facts(factsRows) +
        '</div>' +
      '</div>' +
      '<h3 class="detail-h">Histórico de preços</h3>' +
      sparkGrid(s) +
      '<h3 class="detail-h">Lojas e cotações (' + arr(s.sources).length + ')</h3>' +
      sourcesTable(s.sources) +
      notesHtml(s, '', '') +
      '</div>';
  }

  function openDetail(type, id) {
    const key = type + ':' + id;
    const item = INDEX[id] && INDEX[id].type === type ? INDEX[id].item : null;
    const modal = $('#modal');
    const body = $('#modal-body');
    if (!modal || !body) return;

    if (!item) {
      closeDetail();
      return;
    }
    if (state.detailKey === key && modal.classList.contains('open')) return; /* já aberto */

    state.detailKey = key;
    body.innerHTML = type === 'product' ? productDetailHtml(item) : singleDetailHtml(item);
    body.scrollTop = 0;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    const x = $('.modal-x', modal);
    if (x && x.focus) x.focus();
  }

  function closeDetail() {
    const modal = $('#modal');
    const body = $('#modal-body');
    if (!modal) return;
    if (modal.classList.contains('open')) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('modal-open');
      if (body) body.innerHTML = '';
    }
    state.detailKey = null;
  }

  /* ===========================================================================
     10. ROTEAMENTO, EVENTOS E INICIALIZAÇÃO
     =========================================================================== */

  const TABS = (HAS_HIGHLIGHTS ? ['destaques'] : []).concat(['produtos', 'cartas', 'hype']);
  const DEFAULT_TAB = HAS_HIGHLIGHTS ? 'destaques' : 'produtos';
  let lastShownTab = null;

  /** Move o sublinhado da aba ativa (desliza com transição CSS). */
  function positionTabIndicator() {
    const nav = $('.tabs');
    const ind = $('#tab-indicator');
    if (!nav || !ind) return;
    const active = $('.tab[aria-selected="true"]', nav);
    if (!active || !active.offsetWidth) return;
    const navRect = nav.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    ind.style.width = rect.width + 'px';
    ind.style.transform = 'translateX(' + (rect.left - navRect.left + nav.scrollLeft) + 'px)';
    ind.classList.add('is-ready');
  }

  function showTab(tab) {
    if (TABS.indexOf(tab) === -1) tab = DEFAULT_TAB;
    const prev = lastShownTab;
    TABS.forEach(function (t) {
      const sec = $('#sec-' + t);
      if (sec) {
        const show = t === tab;
        sec.hidden = !show;
        if (show && prev !== null && prev !== t && !prefersReducedMotion()) {
          sec.classList.remove('panel-enter');
          void sec.offsetWidth;
          sec.classList.add('panel-enter');
        }
      }
      const link = $('.tab[data-tab="' + t + '"]');
      if (link) {
        const on = t === tab;
        link.setAttribute('aria-selected', on ? 'true' : 'false');
        link.setAttribute('tabindex', on ? '0' : '-1');
        if (on) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
    });
    lastShownTab = tab;
    positionTabIndicator();
  }

  /**
   * Lê o hash e aplica:
   *   #destaques | #produtos | #cartas | #hype -> aba (sem hash: Destaques, se existir)
   *   #p/<id>                                   -> aba Produtos + detalhe do produto
   *   #c/<id>                                   -> aba Cartas avulsas + detalhe da carta
   */
  function route() {
    let raw = (location.hash || '').replace(/^#/, '');
    try { raw = decodeURIComponent(raw); } catch (e) { /* mantém cru */ }

    let tab = DEFAULT_TAB;
    let detail = null;

    if (/^p\//.test(raw)) {
      tab = 'produtos';
      detail = { type: 'product', id: raw.slice(2) };
    } else if (/^c\//.test(raw)) {
      tab = 'cartas';
      detail = { type: 'single', id: raw.slice(2) };
    } else if (TABS.indexOf(raw) !== -1) {
      tab = raw;
    }

    state.tab = tab;
    showTab(tab);
    measureMdBlocks();

    if (detail) openDetail(detail.type, detail.id);
    else { closeDetail(); state.modalBackTab = null; }

    requestAnimationFrame(positionTabIndicator);
  }

  /** Navega para um detalhe pelo hash (usado por cards, linhas e chips). */
  function openByRef(ref) {
    if (!ref) return;
    /* Guarda a aba de origem para o fechar (Escape/×) voltar para onde estava. */
    if (!state.detailKey) {
      let raw = (location.hash || '').replace(/^#/, '');
      try { raw = decodeURIComponent(raw); } catch (e) { /* mantém cru */ }
      state.modalBackTab = TABS.indexOf(raw) !== -1 ? raw : state.tab;
    }
    const next = '#' + ref;
    if (location.hash === next) route();
    else location.hash = next;
  }

  /** Volta para a aba atual (fecha o detalhe). */
  function backToTab() {
    const target = '#' + (state.modalBackTab || state.tab);
    if (location.hash !== target) location.hash = target;
    else { closeDetail(); }
  }

  /** Popula selects dinâmicos a partir dos dados (tipo, franquia, raridade). */
  function buildFilterOptions() {
    /* Tipos de produto */
    const typeSel = $('#f-type');
    if (typeSel) {
      const seen = Object.create(null);
      PRODUCTS.forEach(function (p) {
        if (p.type && !seen[p.type]) {
          seen[p.type] = true;
          const opt = document.createElement('option');
          opt.value = p.type;
          opt.textContent = TYPE_LABELS[p.type] || p.type;
          typeSel.appendChild(opt);
        }
      });
    }

    /* Franquias */
    const franSel = $('#f-franchise');
    if (franSel) {
      const names = [];
      PRODUCTS.forEach(function (p) {
        if (p.franchise && names.indexOf(p.franchise) === -1) names.push(p.franchise);
      });
      names.sort(function (a, b) { return String(a).localeCompare(String(b), 'pt-BR', { sensitivity: 'base' }); });
      names.forEach(function (name) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        franSel.appendChild(opt);
      });
    }

    /* Raridades (cartas avulsas) */
    const rarSel = $('#s-rarity');
    if (rarSel) {
      const names = [];
      SINGLES.forEach(function (s) {
        if (s.rarity && names.indexOf(s.rarity) === -1) names.push(s.rarity);
      });
      names.sort(function (a, b) { return String(a).localeCompare(String(b), 'pt-BR', { sensitivity: 'base' }); });
      names.forEach(function (name) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        rarSel.appendChild(opt);
      });
    }
  }

  /** Reseta filtros de produtos (estado + controles). */
  function resetProductFilters() {
    state.pf = { game: 'all', type: 'all', franchise: 'all', onlyStock: false, onlyWatch: false, q: '' };
    state.psort = 'relevance';
    const map = { '#f-game': 'all', '#f-type': 'all', '#f-franchise': 'all', '#f-q': '', '#f-sort': 'relevance' };
    Object.keys(map).forEach(function (sel) { const el = $(sel); if (el) el.value = map[sel]; });
    const stock = $('#f-stock');
    if (stock) stock.checked = false;
    renderProducts();
  }

  function resetSingleFilters() {
    state.sf = { game: 'all', role: 'all', rarity: 'all', onlyWatch: false, q: '' };
    state.ssort = 'priceUS';
    const map = { '#s-game': 'all', '#s-role': 'all', '#s-rarity': 'all', '#s-q': '', '#s-sort': 'priceUS' };
    Object.keys(map).forEach(function (sel) { const el = $(sel); if (el) el.value = map[sel]; });
    renderSingles();
  }

  /** Remove um filtro ativo específico (chip com "x"). */
  function removeFilter(scope, key) {
    if (scope === 'products') {
      if (key === 'game') { state.pf.game = 'all'; const el = $('#f-game'); if (el) el.value = 'all'; }
      else if (key === 'type') { state.pf.type = 'all'; const el = $('#f-type'); if (el) el.value = 'all'; }
      else if (key === 'franchise') { state.pf.franchise = 'all'; const el = $('#f-franchise'); if (el) el.value = 'all'; }
      else if (key === 'onlyStock') { state.pf.onlyStock = false; const el = $('#f-stock'); if (el) el.checked = false; }
      else if (key === 'onlyWatch') { state.pf.onlyWatch = false; }
      else if (key === 'q') { state.pf.q = ''; const el = $('#f-q'); if (el) el.value = ''; }
      renderProducts();
    } else if (scope === 'singles') {
      if (key === 'game') { state.sf.game = 'all'; const el = $('#s-game'); if (el) el.value = 'all'; }
      else if (key === 'role') { state.sf.role = 'all'; const el = $('#s-role'); if (el) el.value = 'all'; }
      else if (key === 'rarity') { state.sf.rarity = 'all'; const el = $('#s-rarity'); if (el) el.value = 'all'; }
      else if (key === 'onlyWatch') { state.sf.onlyWatch = false; }
      else if (key === 'q') { state.sf.q = ''; const el = $('#s-q'); if (el) el.value = ''; }
      renderSingles();
    }
  }

  function debounce(fn, ms) {
    let timer = null;
    return function () {
      const args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(null, args); }, ms);
    };
  }

  function bindEvents() {
    /* --- Filtros de produtos --- */
    const fp = [
      ['#f-game', function (v) { state.pf.game = v; }],
      ['#f-type', function (v) { state.pf.type = v; }],
      ['#f-franchise', function (v) { state.pf.franchise = v; }]
    ];
    fp.forEach(function (pair) {
      const el = $(pair[0]);
      if (el) el.addEventListener('change', function () { pair[1](el.value); renderProducts(); });
    });
    const stock = $('#f-stock');
    if (stock) stock.addEventListener('change', function () { state.pf.onlyStock = stock.checked; renderProducts(); });
    const fq = $('#f-q');
    if (fq) fq.addEventListener('input', debounce(function () { state.pf.q = fq.value; renderProducts(); }, 150));
    const fsort = $('#f-sort');
    if (fsort) fsort.addEventListener('change', function () { state.psort = fsort.value; renderProducts(); });
    const fclear = $('#f-clear');
    if (fclear) fclear.addEventListener('click', resetProductFilters);

    /* --- Filtros de cartas avulsas --- */
    const fs = [
      ['#s-game', function (v) { state.sf.game = v; }],
      ['#s-role', function (v) { state.sf.role = v; }],
      ['#s-rarity', function (v) { state.sf.rarity = v; }]
    ];
    fs.forEach(function (pair) {
      const el = $(pair[0]);
      if (el) el.addEventListener('change', function () { pair[1](el.value); renderSingles(); });
    });
    const sq = $('#s-q');
    if (sq) sq.addEventListener('input', debounce(function () { state.sf.q = sq.value; renderSingles(); }, 150));
    const ssort = $('#s-sort');
    if (ssort) ssort.addEventListener('change', function () { state.ssort = ssort.value; renderSingles(); });
    const sclear = $('#s-clear');
    if (sclear) sclear.addEventListener('click', resetSingleFilters);

    /* --- Cliques globais (delegação) --- */
    document.addEventListener('click', function (e) {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;

      /* Ações explícitas primeiro */
      const act = target.closest('[data-action]');
      if (act) {
        const action = act.getAttribute('data-action');
        if (action === 'close-modal') {
          e.preventDefault();
          backToTab();
          return;
        }
        if (action === 'why') {
          e.preventDefault();
          e.stopPropagation();
          const wrap = act.closest('.why-wrap');
          if (wrap) {
            const open = wrap.classList.toggle('open');
            act.textContent = open ? 'menos' : 'mais';
            act.setAttribute('aria-expanded', open ? 'true' : 'false');
          }
          return;
        }
        if (action === 'toggle-md') {
          e.preventDefault();
          e.stopPropagation();
          const block = act.closest('[data-md-long]');
          if (block) {
            const open = !block.classList.contains('open');
            block.classList.toggle('open', open);
            act.textContent = open ? 'Mostrar menos' : 'Mostrar mais';
            act.setAttribute('aria-expanded', open ? 'true' : 'false');
          }
          return;
        }
        if (action === 'clear-products') { e.preventDefault(); resetProductFilters(); return; }
        if (action === 'clear-singles') { e.preventDefault(); resetSingleFilters(); return; }
        if (action === 'watch') {
          e.preventDefault();
          e.stopPropagation();
          toggleWatch(act.getAttribute('data-ref'));
          return;
        }
        if (action === 'toggle-watch-filter') {
          e.preventDefault();
          const scope = act.getAttribute('data-scope');
          if (scope === 'products') {
            state.pf.onlyWatch = !state.pf.onlyWatch;
            renderProducts();
          } else {
            state.sf.onlyWatch = !state.sf.onlyWatch;
            renderSingles();
          }
          return;
        }
        if (action === 'remove-filter') {
          e.preventDefault();
          removeFilter(act.getAttribute('data-scope'), act.getAttribute('data-filter'));
          return;
        }
      }

      /* Links externos não abrem o detalhe */
      if (target.closest('a')) return;

      /* Cards, linhas e chips com data-open */
      const opener = target.closest('[data-open]');
      if (opener) {
        e.preventDefault();
        openByRef(opener.getAttribute('data-open'));
      }
    });

    /* --- Teclado --- */
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        const modal = $('#modal');
        if (modal && modal.classList.contains('open')) {
          e.preventDefault();
          backToTab();
        }
        return;
      }

      /* Abas: setas esquerda/direita movem o foco; Enter/Espaço ativam. */
      const tabEl = e.target instanceof Element ? e.target.closest('.tab[role="tab"]') : null;
      if (tabEl && !tabEl.hidden) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
          const tabs = Array.prototype.slice.call(document.querySelectorAll('.tab[role="tab"]'))
            .filter(function (el) { return !el.hidden && el.offsetParent !== null; });
          const idx = tabs.indexOf(tabEl);
          if (idx !== -1 && tabs.length) {
            let next = idx;
            if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
            else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
            else if (e.key === 'Home') next = 0;
            else next = tabs.length - 1;
            e.preventDefault();
            tabs[next].focus();
          }
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const tabName = tabEl.getAttribute('data-tab');
          const targetHash = '#' + tabName;
          if (location.hash === targetHash) route();
          else location.hash = targetHash;
          return;
        }
      }

      if (e.key === 'Enter' || e.key === ' ') {
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
        /* Abre o detalhe quando o foco está em um card/linha com data-open */
        const opener = target.closest('[data-open]');
        if (opener && (opener.tagName === 'ARTICLE' || opener.tagName === 'TR') && !target.closest('a,button')) {
          e.preventDefault();
          openByRef(opener.getAttribute('data-open'));
        }
      }
    });

    /* --- Imagens: fallback local -> remota -> placeholder --- */
    document.addEventListener('error', function (e) {
      const el = e.target;
      if (!el || el.tagName !== 'IMG') return;
      const remote = el.getAttribute('data-remote');
      if (remote && el.getAttribute('data-stage') !== 'remote') {
        el.setAttribute('data-stage', 'remote');
        el.src = remote;
        return;
      }
      /* Desiste: troca por placeholder com o nome */
      const ph = document.createElement('div');
      ph.className = el.className + ' img-ph';
      ph.setAttribute('aria-hidden', 'true');
      const label = el.getAttribute('data-label') || '';
      const ini = document.createElement('span');
      ini.className = 'ph-ini';
      ini.textContent = initials(label);
      const nm = document.createElement('span');
      nm.className = 'ph-name';
      nm.textContent = label;
      ph.appendChild(ini);
      ph.appendChild(nm);
      if (el.parentNode) el.parentNode.replaceChild(ph, el);
    }, true);

    /* --- Voltar ao topo --- */
    const toTop = $('#to-top');
    if (toTop) {
      toTop.addEventListener('click', function () {
        window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      });
      window.addEventListener('scroll', updateToTop, { passive: true });
    }

    /* --- Navegação por hash --- */
    window.addEventListener('hashchange', route);

    /* --- Re-mede parágrafos longos e reposiciona o indicador --- */
    window.addEventListener('resize', debounce(function () {
      measureMdBlocks();
      positionTabIndicator();
    }, 120));
  }

  /** Mostra o botão "voltar ao topo" depois de rolar um pouco. */
  function updateToTop() {
    const btn = $('#to-top');
    if (!btn) return;
    const y = window.pageYOffset || document.documentElement.scrollTop || 0;
    const show = y > 360;
    if (show === !btn.hidden) return;
    btn.hidden = !show;
  }

  function init() {
    initTheme();
    if (!HAS_HIGHLIGHTS) {
      const tab = $('.tab[data-tab="destaques"]');
      if (tab) tab.hidden = true;
      const sec = $('#sec-destaques');
      if (sec) sec.hidden = true;
    }
    renderHeader();
    buildFilterOptions();
    renderHighlights();
    renderProducts();
    renderSingles();
    renderHype();
    bindEvents();
    route();
    updateToTop();
    requestAnimationFrame(positionTabIndicator);
    window.addEventListener('load', function () {
      route();
      positionTabIndicator();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
