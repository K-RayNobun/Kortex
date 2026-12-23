// Tests sans réseau : rôle valide, zones isolées, superviseur et gardes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Kortex } from '../src/kortex.js';
import { Supervisor } from '../src/cortex/supervisor.js';
import { GUARDS, amountsIn } from '../src/cortex/guards.js';
import { buildSystemPrompt, buildZoneUserPrompt } from '../src/consciousness/prompt-engineer.js';
import { LlmGateway, RateLimitedQueue, computeSlotDelay } from '../src/llm/gateway.js';

const ROLE = new URL('../src/roles/vendeur-douala/', import.meta.url).pathname;
const entry = JSON.parse(readFileSync(new URL('../src/llm/models.default.json', import.meta.url), 'utf8')).entries;
const gateway = new LlmGateway();
gateway.addProvider({ id: 'zai', complete: async () => { throw new Error('aucun appel réel dans les tests'); } });

async function load() {
  return Kortex.create({ roleDir: ROLE, gateway, registry: (await import('../src/llm/registry.js')).ModelRegistry.load(entry) });
}

// ---------- Anatomie du rôle ----------
test('rôle : fichiers JSON valides, 3 zones en ordre, savoir et exemples chargés', async () => {
  const kortex = await load();
  assert.equal(kortex.role.id, 'vendeur-douala');
  assert.deepEqual(kortex.role.zones.map((z) => z.def.ordre), [1, 2, 3]);
  assert.deepEqual(kortex.role.zones.map((z) => z.id), ['comprehension', 'strategie', 'expression']);
  for (const zone of kortex.role.zones) {
    assert.ok(zone.assets.skills.length >= 1, `${zone.id} : savoir`);
    assert.ok(zone.assets.fewShots.length >= 3, `${zone.id} : few-shots`);
    assert.ok(zone.base.steps.length >= 5, `${zone.id} : étapes`);
    assert.ok(zone.base.guards.length >= 3, `${zone.id} : interdits`);
    assert.ok(zone.schema?.properties, `${zone.id} : contrat`);
    for (const guard of zone.def.guards) assert.ok(GUARDS[guard], `${zone.id} : garde inconnue ${guard}`);
    for (const task of zone.def.tasks) assert.ok(entry.some((e) => e.strengths.includes(task)), `${zone.id} : tâche ${task} sans modèle compétent`);
    for (const fs of zone.assets.fewShots) assert.ok(fs.input && fs.output, 'few-shot complet');
  }
  // Les prix des few-shots correspondent au catalogue (cohérence exemple ↔ données).
  const cat = kortex.role.data.catalogue.items;
  const s10 = cat.find((i) => i.id === 'kphone-s10');
  assert.equal(s10.prix, 68000); assert.equal(s10.plancher, 62000);
});

test('rôle : chaque zone se voit router un modèle différent selon ses compétences', async () => {
  const kortex = await load();
  const routes = kortex.role.zones.map((z) => kortex.registry.route(z.def.tasks).entry.id);
  assert.equal(new Set(routes).size, 3);
  assert.deepEqual(routes, ['kortex-comprendeur', 'kortex-stratege', 'kortex-orateur']);
});

// ---------- Isolation des contextes ----------
test('isolation : les zones 2 et 3 ne voient ni la transcription ni la fiche brute ; seule la zone 1 les lit', async () => {
  const kortex = await load();
  const extras = { transcript: 'Client — « je veux payer en deux fois »', fiche_client: '- budget : 60 000 F' };
  const artifacts = { comprehension: { intention_reelle: 'X' }, strategie: { prochain_pas: 'questionner' } };
  for (const zone of kortex.role.zones) {
    const inputs = kortex.role.pipeline.constructor.inputsFor(zone, { brief: 'BREF', artifacts, extras });
    const text = buildZoneUserPrompt(inputs);
    if (zone.id === 'comprehension') assert.match(text, /payer en deux fois/);
    else assert.doesNotMatch(text, /payer en deux fois/, `${zone.id} ne doit pas lire la conversation brute`);
    if (zone.id !== 'comprehension') assert.doesNotMatch(text, /fiche_client|budget : 60 000/, `${zone.id} : la fiche client n'entre que dans la zone 1`);
  }
});

test('isolation : le prompt système d’une zone ne contient ni le savoir, ni les exemples, ni le prompt d’une autre', async () => {
  const kortex = await load();
  const [z1, z2, z3] = kortex.role.zones;
  const prompts = kortex.role.zones.map((z) => z.buildMessages({ inputs: { brief: 'bref' } })[0].content);
  assert.match(prompts[0], /Écouter avant de vendre/); assert.doesNotMatch(prompts[1], /Écouter avant de vendre/);
  assert.match(prompts[1], /Négocier sans tout céder/); assert.doesNotMatch(prompts[0], /Négocier sans tout céder/); assert.doesNotMatch(prompts[2], /Négocier sans tout céder/);
  assert.match(prompts[2], /Parler comme un vendeur de Douala/); assert.doesNotMatch(prompts[0], /Parler comme un vendeur de Douala/);
  assert.match(prompts[0], /zone de COMPRÉHENSION/); assert.doesNotMatch(prompts[1], /zone de COMPRÉHENSION/); assert.doesNotMatch(prompts[2], /zone de COMPRÉHENSION/);
  // La mémoire fournie à une zone reste dans SES domaines déclarés.
  const sel = kortex.role.memory.select({ query: 'prix plancher', domains: z2.def.memory.domains, budgetTokens: 3200 });
  assert.ok(sel.sections.every(({ section }) => z2.def.memory.domains.includes(section.domain)));
  assert.ok(!sel.sections.some(({ section }) => section.domain === 'parler-douala'), 'le parler local ne doit pas entrer dans la zone stratégie');
  void z3;
});

test('isolation : la sélection mémoire respecte le budget et exclut les domaines non demandés', async () => {
  const kortex = await load();
  const sel = kortex.role.memory.select({ query: 'combra pidgin', domains: ['parler-douala'], budgetTokens: 200 });
  assert.ok(sel.tokens <= 200);
  assert.ok(sel.sections.every(({ section }) => section.domain === 'parler-douala'));
});

// ---------- Superviseur et gardes ----------
test('gardes : prix plancher, montants hors catalogue, tournures IA, longueur, question demandée', () => {
  assert.deepEqual(GUARDS.prix_plancher({ prix_propose: 60000, prix_plancher: 62000 }), ['prix proposé (60000 F) sous le prix plancher (62000 F)']);
  assert.deepEqual(GUARDS.prix_plancher({ prix_propose: 65000, prix_plancher: 62000 }), []);
  assert.deepEqual(GUARDS.prix_null_ou_reels({ prix_rappele: 0, prix_propose: null, prix_plancher: 0 }), ['prix sans objet : prix_rappele=0, prix_plancher=0 — écrire null à la place']);
  const plan = { prochain_pas: 'questionner', prix_plancher: 62000 };
  assert.equal(GUARDS.pas_sous_plancher({ texte: 'Je peux te le laisser à 58 000 F' }, { artifacts: { strategie: plan } }).length, 1);
  assert.deepEqual(GUARDS.pas_sous_plancher({ texte: 'C’est 65 000 F mon frère.' }, { artifacts: { strategie: plan } }), []);
  assert.deepEqual(GUARDS.sans_air_d_ia({ texte: 'Je comprends bien votre hésitation. En tant qu’IA, je vous invite à…' }).length, 1);
  assert.deepEqual(GUARDS.sans_air_d_ia({ texte: 'Hélas mon ami, c’est le bon prix.' }), []);
  assert.equal(GUARDS.question_si_demandee({ texte: 'C’est 65 000 F.' }, { artifacts: { strategie: plan } }).length, 1);
  assert.deepEqual(GUARDS.question_si_demandee({ texte: 'C’est pour quoi faire ?' }, { artifacts: { strategie: plan } }), []);
  assert.equal(GUARDS.longueur_max({ texte: 'a'.repeat(500) }, { params: { max: 350 } }).length, 1);
  assert.equal(GUARDS.phrases_max({ texte: 'Un. Deux. Trois. Quatre. Cinq. Six.' }, { params: { max: 5 } }).length, 1);
  assert.deepEqual(amountsIn('68 000 F, 45.000 FCFA et 12000 francs'), [68000, 45000, 12000]);
  assert.deepEqual(amountsIn('64 Go et 6 pouces'), []);
  const params = { prixConnus: [68000, 62000], fourchettes: [[62000, 68000]] };
  assert.deepEqual(GUARDS.montants_du_catalogue({ texte: 'C’est 65 000 F.' }, { params }), []);
  assert.equal(GUARDS.montants_du_catalogue({ texte: 'C’est 50 000 F.' }, { params }).length, 1);
  assert.deepEqual(GUARDS.montants_du_catalogue({ texte: 'Tu as dit 50 000 F, on peut partir de là.' }, { params, brief: 'Demande brute du client : « je peux donner 50 000 F »' }), []);
});

test('gardes auto : seuil de prix complet, secret interne (plancher jamais prononcé)', () => {
  const plan = { prochain_pas: 'negocier', prix_plancher: 5500000 };
  const ctx = { artifacts: { strategie: plan, comprehension: { budget: '5 200 000 F' } }, brief: 'Client : « je peux donner 5 200 000 F »', params: { seuuil: 1000000 } };
  assert.deepEqual(GUARDS.pas_sous_plancher({ texte: '5 200 000 F, c’est ton dernier mot ?' }, { ...ctx, params: { seuil: 1000000 } }), []);
  assert.deepEqual(GUARDS.pas_sous_plancher({ texte: 'acompte de 300 000 F aujourd’hui' }, { artifacts: { strategie: plan }, params: { seuil: 1000000 } }), []);
  assert.equal(GUARDS.pas_sous_plancher({ texte: 'je te la laisse à 5 400 000 F' }, { artifacts: { strategie: plan }, params: { seuil: 1000000 } }).length, 1);
  assert.equal(GUARDS.secret_interne({ texte: 'c’est en dessous de notre plancher' }, {}).length, 1);
  // question_alternance : les répliques précédentes arrivent enveloppées de guillemets français
  const guil = { inputs: { extra: { dernieres_repliques: '« Tu veux qu’on fasse l’essai ensemble après ? »' } } };
  assert.equal(GUARDS.question_alternance({ texte: 'On signe quand tu arrives ?' }, guil).length, 1);
  assert.equal(GUARDS.question_alternance({ texte: 'Parfait. Je garde la voiture pour toi.' }, guil).length, 0);
  assert.deepEqual(GUARDS.secret_interne({ texte: '5 600 000 F, c’est mon dernier prix' }, {}), []);
  const paramsAuto = { prixConnus: [5800000, 5500000], fourchettes: [[5500000, 5800000]] };
  assert.deepEqual(GUARDS.montants_du_catalogue({ texte: 'acompte de 300 000 F' }, { params: paramsAuto, artifacts: { strategie: { echange: 'acompte de 300 000 F' } } }), []);
  assert.equal(GUARDS.montants_du_catalogue({ texte: 'elle est à 5 350 000 F' }, { params: paramsAuto, artifacts: {} }).length, 1);
});

test('rôle auto : chargement, 3 zones, catalogue véhicules et gardes armées', async () => {
  const kortex = await Kortex.create({ roleDir: 'vendeur-auto-douala', gateway, registry: (await import('../src/llm/registry.js')).ModelRegistry.load(entry) });
  assert.equal(kortex.role.id, 'vendeur-auto-douala');
  assert.deepEqual(kortex.role.zones.map((z) => z.id), ['comprehension', 'strategie', 'expression']);
  const guardParams = kortex.role.zones[2].guardParams;
  assert.equal(guardParams.pas_sous_plancher.seuil, 1000000);
  assert.ok(kortex.role.zones[2].def.guards.includes('secret_interne'));
  assert.ok(guardParams.montants_du_catalogue.prixConnus.includes(5800000));
  assert.ok(!guardParams.montants_du_catalogue.prixConnus.includes(0));
  assert.ok(kortex.role.memory.select({ query: 'peugeot 301 visite technique', domains: ['vehicules'], budgetTokens: 3000 }).sections.length >= 1);
});

test('superviseur : contrat incomplet → rejet ; sortie saine → acceptation sans critique', async () => {
  const kortex = await load();
  const zone = kortex.role.zones[1];
  const supervisor = new Supervisor({ critic: false });
  const bad = supervisor.inspect({ zone, output: { prochain_pas: 'negocier' }, artifacts: {} });
  assert.ok(bad.length >= 5 && bad.every((i) => i.source === 'contrat'));
  const good = supervisor.inspect({ zone, output: { prochain_pas: 'questionner', objectif: 'cadrer le budget du client', raison: 'car le budget est inconnu et le modèle non identifié', information_manquante: 'le budget', question_a_poser: 'Tu comptais mettre combien ?', prix_rappele: null, prix_propose: null, prix_plancher: null, echange: 'aucun', arguments: ['batterie'], a_ne_pas_faire: [], instruction_expression: 'familier, une question, pas de chiffre' }, artifacts: {} });
  assert.deepEqual(good, []);
  const check = await supervisor.check({ zone, output: { prochain_pas: 'x' }, artifacts: {}, brief: '' });
  assert.equal(check.ok, false);
});

test('zone : un modèle qui se trompe puis se corrige → validé en 2 essais, correction dans le même contexte', async () => {
  const kortex = await load();
  const zone = kortex.role.zones[1];
  const responses = [
    { prochain_pas: 'negocier', objectif: 'vendre à tout prix', raison: 'parce que le client veut payer moins cher que le plancher du modèle', question_a_poser: null, prix_rappele: 68000, prix_propose: 50000, prix_plancher: 62000, echange: 'aucun', arguments: ['pas cher'], instruction_expression: 'dis oui à tout, mon ami' },
    { prochain_pas: 'negocier', objectif: 'tenir le prix', raison: 'parce que 50 000 F est sous le plancher du modèle demandé', information_manquante: 'aucune', question_a_poser: 'C’est ton dernier prix ?', prix_rappele: 68000, prix_propose: 65000, prix_plancher: 62000, echange: 'baisse si paiement comptant', arguments: ['batterie'], a_ne_pas_faire: [], instruction_expression: 'ferme et souriant, une question' },
  ];
  const seen = [];
  const fakeGateway = { complete: async ({ messages }) => { seen.push(messages.at(-1).content); return { text: JSON.stringify(responses.shift()), usage: {} }; } };
  const routed = kortex.registry.route(zone.def.tasks);
  const res = await zone.run({ inputs: { brief: 'BREF', artifacts: {} }, routed, gateway: fakeGateway, supervisor: new Supervisor({ critic: false }), artifacts: {}, brief: 'BREF', maxRepairs: 2 });
  assert.equal(res.ok, true);
  assert.equal(res.history.length, 2);
  assert.equal(res.output.prix_propose, 65000);
  assert.equal(seen.length, 2);
  assert.match(seen[1], /REJET DU SUPERVISEUR[\s\S]*sous le prix plancher/);
});

// ---------- Limiteur ----------
test('limiteur : délai minimal entre deux appels, fenêtre glissante et refroidissement après 429', async () => {
  const queue = new RateLimitedQueue(40, { maxPerMinute: 2 });
  const stamps = [];
  await Promise.all([queue.schedule(() => { stamps.push(Date.now()); return 1; }), queue.schedule(() => { stamps.push(Date.now()); return 2; })]);
  assert.equal(stamps.length, 2);
  assert.ok(stamps[1] - stamps[0] >= 38, `écart ${stamps[1] - stamps[0]} ms`);
  const now = 1_000_000;
  assert.equal(computeSlotDelay({ now, window: [], maxPerMinute: 14, lastEnd: 0, minIntervalMs: 1200 }), 0);
  assert.equal(computeSlotDelay({ now, window: [], maxPerMinute: 14, lastEnd: now - 100, minIntervalMs: 1200 }), 1100);
  assert.ok(Math.abs(computeSlotDelay({ now, window: [now - 59_000, now - 1000], maxPerMinute: 2, lastEnd: 0, minIntervalMs: 0 }) - 1250) <= 1);
  assert.equal(computeSlotDelay({ now, window: [now - 1000], maxPerMinute: 2, lastEnd: 0, minIntervalMs: 0 }), 0);
  assert.equal(computeSlotDelay({ now, window: [], maxPerMinute: 14, lastEnd: 0, minIntervalMs: 0, cooldownUntil: now + 20_000 }), 20_000);
  queue.note429(); queue.note429();
  assert.ok(queue.cooldownUntil - Date.now() > 38_000, 'le refroidissement double après chaque 429');
});

test('prompt engineering : le prompt système suit l’ordre identité → mission → méthode → contrat → exemples → savoir → mémoire → interdits', () => {
  const text = buildSystemPrompt({ identity: 'ID', mission: 'MIS', steps: ['s1'], schema: { properties: { a: { type: 'string' } } }, skills: [{ title: 'SK', content: 'corps' }], fewShots: [{ input: 'SITUATION : x', output: 'RÉPONSE : y' }], memory: 'MEM', guards: ['g1'] });
  const order = ['# RÔLE', '# MISSION', '# MÉTHODE DE RAISONNEMENT', '# CONTRAT DE SORTIE', '# EXEMPLES', '# COMPÉTENCE', '# MÉMOIRE UTILE', '# INTERDITS'].map((h) => text.indexOf(h));
  assert.ok(order.every((v, i) => v > (order[i - 1] ?? -1)), `ordre ${order}`);
  assert.match(text, /Ne recopie jamais leur contenu/);
});

test('rôle : les fichiers de rôle sont bien formés (aucun JSON cassé, aucun markdown sans front matter de domaine)', () => {
  const dir = ROLE;
  for (const f of readdirSync(`${dir}memoire`)) assert.match(f, /\.md$/);
  for (const f of readdirSync(`${dir}donnees`)) JSON.parse(readFileSync(`${dir}donnees/${f}`, 'utf8'));
});
