// Gardes du superviseur : vérifications déterministes, sans modèle.
// Chaque garde reçoit la sortie de la zone et le contexte (artefacts amont, paramètres)
// et retourne une liste de problèmes. Une liste vide = la sortie passe.

const AI_PHRASES = [
  'en tant qu’ia', 'en tant qu ia', 'en tant que ia', 'intelligence artificielle',
  'je suis désolé', 'je suis un modèle', 'je ne peux pas',
  'voici quelques', 'n’hésitez pas à', 'n\'hésitez pas à', 'voilà ce que je propose',
  'en conclusion', 'néanmoins,', 'toutefois,', 'par ailleurs,', 'cela étant dit',
  'je comprends votre', 'je comprends tout à fait', 'je comprends bien', 'je comprends parfaitement', 'bonne initiative',
  'excellente idee', 'c\'est une excellente', 'volontiers', 'je vous invite a', 'je te propose de', 'veux-tu que je', 'absolument,', 'bien sur,',
];

/** Tous les textes d'une sortie structurée, à plat. */
function stringsOf(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (value && typeof value === 'object') return Object.values(value).flatMap(stringsOf);
  return [];
}

/** Montants en FCFA détectables dans un texte ("65 000 F", "65.000 FCFA", "65 000 francs"). */
export function amountsIn(text) {
  const found = [];
  const regex = /(\d[\d\s\u00a0.]*)\s*(?:fcfa|francs?|cfa|f\b)/gi;
  for (const match of String(text).matchAll(regex)) {
    const digits = match[1].replace(/[^\d]/g, '');
    if (digits.length >= 2) found.push(Number(digits));
  }
  return found;
}

export const GUARDS = {
  /** Un prix inconnu se note null : jamais 0, jamais un chiffre négatif. */
  prix_null_ou_reels: (output) => {
    const bad = [];
    for (const key of ['prix_rappele', 'prix_propose', 'prix_plancher']) {
      const v = output?.[key];
      if (typeof v === 'number' && v < 1000) bad.push(`${key}=${v}`);
      if (v !== null && v !== undefined && typeof v !== 'number') bad.push(`${key}=${JSON.stringify(v)} (doit être un nombre ou null)`);
    }
    return bad.length ? [`prix sans objet : ${bad.join(', ')} — écrire null à la place`] : [];
  },
  /** Zone stratégie : le prix proposé ne descend jamais sous le prix plancher. */
  prix_plancher: (output) => {
    const { prix_propose, prix_plancher } = output ?? {};
    if (typeof prix_propose === 'number' && typeof prix_plancher === 'number' && prix_propose < prix_plancher) {
      return [`prix proposé (${prix_propose} F) sous le prix plancher (${prix_plancher} F)`];
    }
    return [];
  },
  /** Zone expression : aucun PRIX COMPLET prononcé sous le plancher fixé par la stratégie.
   *  Sont admis (params.seuil, et par défaut tout montant) : les montants partiels d'une vente
   *  (acompte, baisse, plein) et les montants que le CLIENT a lui-même prononcés. */
  pas_sous_plancher: (output, { artifacts = {}, brief = '', params = {} } = {}) => {
    const plan = artifacts.strategie;
    if (!plan || typeof plan.prix_plancher !== 'number') return [];
    const seuil = Number.isFinite(params.seuil) ? params.seuil : 0;
    const duClient = new Set(amountsIn(`${brief} ${JSON.stringify(artifacts.comprehension ?? {})}`));
    const texte = stringsOf(output).join(' ');
    const bas = amountsIn(texte).filter((amount) => amount < plan.prix_plancher && amount >= seuil && !duClient.has(amount));
    return bas.length ? [`prix complet sous le plancher : ${bas.join(', ')} F (plancher ${plan.prix_plancher} F)`] : [];
  },
  /** Pas deux tours de suite terminés par une question : un vendeur écoute aussi.
   *  Source des répliques précédentes : inputs.extra.dernieres_repliques (dernière d'abord). */
  question_alternance: (output, { inputs = {} } = {}) => {
    const nu = (t) => t.replace(/[«»"']/g, ' ').trim();
    const precedentes = stringsOf(inputs?.extra?.dernieres_repliques ?? '').map(nu).filter(Boolean);
    const derniere = precedentes.at(-1) ?? '';
    if (!/\?\s*$/.test(derniere)) return [];
    if (!/\?\s*$/.test(nu(stringsOf(output).join(' ')))) return [];
    return ['ta réplique précédente finissait déjà par une question : affirme, commente, laisse respirer — interroge plus tard'];
  },
  /** Pas le même tic d'ouverture deux tours de suite (« Hélas mon ami » tamponné). */
  vocatif_tic: (output, { inputs = {} } = {}) => {
    const precedentes = stringsOf(inputs?.extra?.dernieres_repliques ?? '').filter((t) => t.trim());
    if (!precedentes[0]) return [];
    const ouverture = (t) => t.trim().split(/\s+/).slice(0, 4).join(' ').toLowerCase();
    const mots = (t) => new Set(ouverture(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/));
    const avant = mots(precedentes[0]); const maintenant = mots(stringsOf(output).join(' '));
    const communs = [...maintenant].filter((m) => avant.has(m) && m.length > 2);
    if (communs.length >= 2) return [`tu ouvres comme ta réplique précédente (${communs.join(' ')}) : varie l'attaque — ou réponds sans formule`];
    return [];
  },
  /** Le vendeur ne révèle jamais ses limites internes (plancher, marge) : elles se disent « dernier prix ». */
  secret_interne: (output, { params = {} } = {}) => {
    const mots = params.mots ?? ['plancher', 'marge', 'coût de revient', 'catalogue'];
    const haystack = stringsOf(output).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const hits = mots.filter((m) => haystack.includes(m.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()));
    return hits.length ? [`limite interne révélée au client : « ${hits.join(' », « ')} » — parle de « dernier prix » à la place`] : [];
  },
  /** Aucune tournure d'assistant virtuel dans ce qui est dit au client. */
  sans_air_d_ia: (output) => {
    const haystack = stringsOf(output).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const hits = AI_PHRASES.map((p) => p.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()).filter((p) => haystack.includes(p));
    return hits.length ? [`tournure d’IA détectée : « ${hits.join(' », « ')} »`] : [];
  },
  /** Longueur maîtrisée : un vendeur de rue parle court. */
  longueur_max: (output, { params = {} } = {}) => {
    const max = params.max ?? 450;
    const texte = stringsOf(output).join(' ');
    return texte.length > max * 1.25 ? [`trop long (${texte.length} caractères, visé ${max})`] : [];
  },
  /** Si la stratégie dit "questionner/confirmer", la réplique doit contenir une question. */
  question_si_demandee: (output, { artifacts = {} } = {}) => {
    const plan = artifacts.strategie;
    if (!plan || !['questionner', 'confirmer'].includes(plan.prochain_pas)) return [];
    const texte = stringsOf(output).join(' ');
    return /[?？]/.test(texte) ? [] : ['la stratégie demande une question, la réplique n’en contient pas'];
  },
  /** Les faits du catalogue ne sont pas inventés : un montant prononcé doit être un prix connu. */
  montants_du_catalogue: (output, ctx = {}) => {
    const params = ctx.params ?? {};
    const known = new Set((params.prixConnus ?? []).map(Number));
    const fourchettes = (params.fourchettes ?? []).map(([b, h]) => [Number(b), Number(h)]);
    if (!known.size && !fourchettes.length) return [];
    // Sont aussi admis les montants que le CLIENT a lui-même prononcés (son budget, une offre) :
    // les répéter n'est pas un prix du vendeur.
    const { brief = '', artifacts = {} } = ctx ?? {};
    const champsMonetaires = ['echange', 'acompte', 'concession', 'prix_propose', 'prix_rappele', 'prix_plancher', 'geste', 'contrepartie'];
    const plan = artifacts.strategie ?? {};
    const duPlan = new Set(champsMonetaires.flatMap((c) => amountsIn(String(plan[c] ?? ''))));
    const duClient = new Set(amountsIn(`${brief} ${JSON.stringify(artifacts.comprehension ?? {})}`));
    const autorise = (amount) => known.has(amount) || duClient.has(amount) || duPlan.has(amount) || fourchettes.some(([b, h]) => amount >= b && amount <= h);
    const inconnus = amountsIn(stringsOf(output).join(' ')).filter((amount) => !autorise(amount));
    return inconnus.length ? [`montant(s) hors catalogue et hors plan : ${inconnus.join(', ')} F`] : [];
  },
  /** Ne pas redire au client une phrase déjà prononcée aux tours précédents. */
  sans_repetition: (output, { artifacts = {} } = {}) => {
    const avant = artifacts.__dernieres_repliques;
    if (!avant) return [];
    const phrases = (text) => String(text).split(/(?<=[.!?…])\s+|\n/).map((p) => p.replace(/[«»"']/g, '').toLowerCase().replace(/\s+/g, ' ').trim()).filter((p) => p.length >= 25);
    const deja = new Set(phrases(avant));
    const repetees = phrases(output?.texte ?? '').filter((p) => deja.has(p));
    return repetees.length ? [`phrase(s) déjà dite(s) au tour précédent : « ${repetees[0].slice(0, 60)}… »`] : [];
  },
  /** Zone expression : ne pas redire ce qui vient d'être dit au client (avancer, pas répéter). */
  pas_de_repetition: (output, ctx = {}) => {
    const precedemment = stringsOf(ctx.inputs?.extra?.dernieres_repliques ?? ctx.inputs?.artifacts?.dernieres_repliques ?? '').join(' ');
    if (!precedemment.trim()) return [];
    const bigrams = (text) => {
      const words = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      return new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`));
    };
    const avant = bigrams(precedemment);
    const nouveaux = [...bigrams(stringsOf(output).join(' '))];
    if (!nouveaux.length) return [];
    const repris = nouveaux.filter((b) => avant.has(b)).length;
    if (repris / nouveaux.length >= 0.45) return [`${Math.round((100 * repris) / nouveaux.length)} % de ce que tu as déjà dit au client se retrouve ici : reformule et fais avancer`];
    // arguments déjà donnés : trigrammes informatifs partagés (on ignore les trigrammes purement numériques,
    // rappeler un prix convenu est légitime, répéter un argument ne l'est pas)
    const trigrams = (text) => {
      const words = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9,]+/).filter(Boolean);
      return new Set(words.slice(2).map((_, i) => [words[i], words[i + 1], words[i + 2]].join(' ')).filter((t) => t.split(' ').some((w) => /[a-z]/.test(w))));
    };
    const avant3 = trigrams(precedemment);
    const partages = [...trigrams(stringsOf(output).join(' '))].filter((t) => avant3.has(t));
    if (partages.length >= 2) return [`argument déjà donné au client (${partages.slice(0, 2).map((t) => `« ${t} »`).join(', ')}…) : ne ré-explique pas, fais AVANCER la conversation`];
    return [];
  },
  /** Zone expression : ne pas dépasser le nombre de phrases prévu. */
  phrases_max: (output, { params = {} } = {}) => {
    const texte = stringsOf(output).join(' ');
    const count = (texte.match(/[^.!?…]+[.!?…]/g) ?? []).length;
    const max = params.max ?? 6;
    return count > max ? [`${count} phrases (max. ${max})`] : [];
  },
};
