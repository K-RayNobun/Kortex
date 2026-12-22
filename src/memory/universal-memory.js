// Mémoire universelle : un contexte total immense, découpé en domaines et sections,
// dont seule la part utile est rappelée à chaque requête (jamais tout à la fois).

import fs from 'node:fs';
import path from 'node:path';

const STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'l', 'et', 'en', 'au', 'aux', 'a', 'est', 'que', 'qui',
  'je', 'tu', 'il', 'elle', 'on', 'nous', 'vous', 'ce', 'c', 'cette', 'ces', 'mon', 'ma', 'mes', 'ton', 'ta', 'ne',
  'pas', 'pour', 'avec', 'sur', 'dans', 'par', 'plus', 'que', 'quoi', 'comment', 'the', 'and', 'of', 'to', 'is',
  'in', 'it', 'for', 'you', 'me', 'my', 'i', 'a', 'an', 'this', 'that', 'what', 'how', 'much',
]);

/** Découpe un texte en termes significatifs, sans accents ni majuscules. */
export function tokenize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token));
}

export function normalizeTokens(text) {
  return tokenize(text).map((t) => t.slice(0, 8)); // racinisation fruste : "téléphones" ~ "téléphon"
}

/** Front matter simple (clé: valeur, listes "- item") en tête d'un fichier markdown. */
export function parseMarkdown(text) {
  const match = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: text.trim() };
  const meta = {};
  let current = null;
  for (const line of match[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) {
      current = kv[1];
      meta[current] = kv[2].trim() ? kv[2].trim() : [];
    } else {
      const item = line.match(/^\s+-\s+(.*)$/);
      if (item && Array.isArray(meta[current])) meta[current].push(item[1].trim());
    }
  }
  for (const [key, value] of Object.entries(meta)) {
    if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value)) meta[key] = Number(value);
  }
  return { meta, body: match[2].trim() };
}

const meanLength = (tokens) => (tokens.length ? tokens.join(' ').length / tokens.length : 0);

export class UniversalMemory {
  constructor({ id = 'univers' } = {}) {
    this.id = id;
    this.sections = new Map();
    this.domains = new Map(); // domaine -> Set d'identifiants
    this.termFrequency = new Map(); // terme -> nb de sections qui le contiennent
  }

  get domainNames() {
    return [...this.domains.keys()];
  }

  section(id) {
    return this.sections.get(id);
  }

  add(section) {
    if (!section.id || !section.content) throw new Error('section de mémoire : id et content requis');
    const full = {
      domain: 'general',
      title: section.id,
      keywords: [],
      tags: [],
      priority: 5,
      source: null,
      ...section,
    };
    full.keywords = (full.keywords ?? []).map(String);
    full.tags = (full.tags ?? []).map(String);
    full.tokens = Math.ceil(full.content.length / 3.5) + 1;
    full._titleTerms = new Set(normalizeTokens(full.title));
    full._keywordTerms = new Set(full.keywords.flatMap((k) => normalizeTokens(k)));
    full._contentTerms = new Set(normalizeTokens(full.content));
    for (const term of new Set([...full._titleTerms, ...full._keywordTerms, ...full._contentTerms])) {
      this.termFrequency.set(term, (this.termFrequency.get(term) ?? 0) + 1);
    }
    if (!this.domains.has(full.domain)) this.domains.set(full.domain, new Set());
    this.domains.get(full.domain).add(full.id);
    this.sections.set(full.id, full);
    return full;
  }

  /**
   * Ingest un markdown. Avec `split: true` dans le front matter, chaque titre `## `
   * devient une section autonome (le tri et l'organisation descendent au paragraphe).
   */
  ingestMarkdown(text, { source = null, domain } = {}) {
    const { meta, body } = parseMarkdown(text);
    const base = { domain: meta.domain ?? domain ?? 'general', priority: meta.priority ?? 5, source, tags: meta.tags ?? [] };
    const added = [];
    if (meta.split && /^##\s/m.test(body)) {
      const parts = body.split(/^##\s+/m).filter((p) => p.trim());
      for (const part of parts) {
        const [title, ...rest] = part.split('\n');
        const content = rest.join('\n').trim();
        if (!content) continue;
        added.push(this.add({
          ...base,
          id: `${meta.id ?? path.basename(source ?? 'doc', path.extname(source ?? ''))}:${title.trim().toLowerCase().replace(/\s+/g, '-')}`,
          title: title.trim(),
          keywords: [...(meta.keywords ?? []), ...title.trim().split(/\s+/)].map((k) => k.replace(/[,;:!?]/g, '')).filter(Boolean),
          content,
        }));
      }
    } else {
      added.push(this.add({
        ...base,
        id: meta.id ?? path.basename(source ?? '', path.extname(source ?? '')),
        title: meta.title ?? base.domain,
        keywords: meta.keywords ?? [],
        content: body,
      }));
    }
    return added;
  }

  /** Charge tous les .md d'un dossier (récursivement). Le domaine par défaut = nom du dossier. */
  ingestDirectory(dir, { domain } = {}) {
    const added = [];
    if (!fs.existsSync(dir)) return added;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) added.push(...this.ingestDirectory(full, { domain: domain ?? entry.name }));
      else if (entry.name.endsWith('.md')) {
        added.push(...this.ingestMarkdown(fs.readFileSync(full, 'utf8'), { source: full, domain: domain ?? path.basename(dir) }));
      }
    }
    return added;
  }

  /** Taille totale et par domaine, en tokens estimés — le nombre qui dépasse la fenêtre. */
  stats() {
    const byDomain = {};
    for (const [name, ids] of this.domains) {
      byDomain[name] = { sections: ids.size, tokens: [...ids].reduce((sum, id) => sum + this.sections.get(id).tokens, 0) };
    }
    const tokens = [...this.sections.values()].reduce((sum, s) => sum + s.tokens, 0);
    return { sections: this.sections.size, tokens, byDomain };
  }

  /**
   * Sélectionne les sections les plus utiles pour `query`, dans les domaines
   * voulus, en respectant un budget de tokens. Chaque choix est expliqué.
   */
  select({ query = '', domains = [], budgetTokens = 6000, maxSections = 12, exclude = [] } = {}) {
    const wanted = new Set(domains);
    const terms = normalizeTokens(query);
    if (!terms.length) {
      terms.push(...(wanted.size ? [...wanted] : ['general']).flatMap((d) => normalizeTokens(d)));
    }
    const n = Math.max(1, this.sections.size);
    const termWeight = (term) => Math.log(1 + n / (1 + (this.termFrequency.get(term) ?? 0)));
    const scored = [...this.sections.values()]
      .filter((s) => !exclude.includes(s.id))
      .filter((s) => !wanted.size || wanted.has(s.domain))
      .map((section) => {
        let score = 0;
        const hits = { title: [], keywords: [], content: [] };
        for (const term of terms) {
          const w = termWeight(term);
          if (section._keywordTerms.has(term)) { score += 4 * w; hits.keywords.push(term); }
          else if (section._titleTerms.has(term)) { score += 3 * w; hits.title.push(term); }
          else if (section._contentTerms.has(term)) { score += w; hits.content.push(term); }
        }
        if (!hits.title.length && !hits.keywords.length) score *= 0.6 * meanLength(terms); // contenu seul : signal faible
        score += 0.25 * (section.priority ?? 5);
        return { section, score: Number(score.toFixed(3)), hits };
      })
      .sort((a, b) => b.score - a.score);

    const picked = [];
    let used = 0;
    for (const candidate of scored) {
      if (picked.length >= maxSections) break;
      if (used + candidate.section.tokens > budgetTokens) continue;
      used += candidate.section.tokens;
      picked.push(candidate);
    }
    return {
      sections: picked,
      tokens: used,
      budgetTokens,
      candidates: scored.length,
      rationale: picked.map(({ section, score, hits }) => ({
        id: section.id, domain: section.domain, tokens: section.tokens, score,
        car: [hits.title.length && 'titre', hits.keywords.length && 'mots-clés', hits.content.length && 'contenu'].filter(Boolean).join('+'),
      })),
    };
  }

  /** Rendu d'une sélection en blocs délimités, prêt à entrer dans un prompt. */
  static render(selection, { heading = 'MÉMOIRE' } = {}) {
    if (!selection?.sections?.length) return '';
    const blocks = selection.sections.map(({ section }) => (
      `<<< mémoire | ${section.domain} | ${section.title} >>>\n${section.content.trim()}\n<<< fin mémoire >>>`
    ));
    return `## ${heading} (${selection.tokens} tokens)\n${blocks.join('\n\n')}`;
  }
}
