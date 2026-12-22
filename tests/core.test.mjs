import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UniversalMemory } from '../src/memory/universal-memory.js';
import { ConversationMemory, ProfileMemory, Session } from '../src/memory/conversation.js';
import { estimateTokens, extractJson, validateShape } from '../src/llm/json.js';
import { callWithRetry } from '../src/llm/retry.js';
import { ModelRegistry } from '../src/llm/registry.js';
import { isRetryable, statusOf } from '../src/llm/gateway.js';

// ---------- Mémoire universelle ----------
function bigMemory(count = 4000) {
  const memory = new UniversalMemory();
  for (let i = 0; i < count; i += 1) {
    const domain = ['produits', 'marche-douala', 'negociation', 'general'][i % 4];
    memory.add({
      id: `s-${i}`,
      domain,
      title: `Section ${i} ${domain}`,
      keywords: i % 500 === 0 ? ['telephone', 'prix'] : [`mot${i}`],
      content: `Contenu numéro ${i} sur ${domain}. `.repeat(40), // ~ 40 * 30 = 1200 caractères
      priority: i % 10,
    });
  }
  return memory;
}

test('mémoire : le corpus dépasse largement la fenêtre, la sélection tient dans le budget', () => {
  const memory = bigMemory();
  const stats = memory.stats();
  assert.ok(stats.tokens > 1_000_000, `tokens attendus > 1M, obtenus ${stats.tokens}`);
  const picked = memory.select({ query: 'telephone prix', domains: ['produits', 'general'], budgetTokens: 5000 });
  assert.ok(picked.tokens <= 5000);
  assert.ok(picked.sections.every(({ section }) => ['produits', 'general'].includes(section.domain)));
  assert.ok(picked.sections.some(({ section }) => section.keywords.includes('telephone')));
  console.log('corpus', stats.tokens, 'tokens → sélection', picked.tokens, 'tokens /', picked.sections.length, 'sections');
});

test('mémoire : ingestion markdown avec front matter et découpe par titres', () => {
  const memory = new UniversalMemory();
  const doc = `---
id: negociation
domain: negociation
split: true
keywords:
  - objection
---
intro
## Le prix appelé
Le vendeur annonce un prix appelé élevé...
## L objection du cher
Quand le client dit que c est cher, il faut...
`;
  const added = memory.ingestMarkdown(doc, { source: 'x.md' });
  assert.equal(added.length, 2);
  const picked = memory.select({ query: 'objection cher', domains: ['negociation'], budgetTokens: 2000 });
  assert.equal(picked.sections[0].section.title, 'L objection du cher');
});

// ---------- Conversation / fiche client ----------
test('conversation : transcription, fenêtre de tours, fiche client cumulative', () => {
  const convo = new ConversationMemory({ maxTurns: 2 });
  convo.add('user', 'u1').add('assistant', 'a1').add('user', 'u2').add('assistant', 'a2').add('user', 'u3');
  assert.equal(convo.messages.length, 4);
  assert.match(convo.transcript({ maxTurns: 5 }), /Client — « u2 »/);
  const profile = new ProfileMemory();
  profile.update({ profil: 'étudiant', budget: 'serré', comprehension: 'x' });
  profile.update({ profil: '', budget: 'moyen' });
  assert.equal(profile.data.profil, 'étudiant');
  assert.equal(profile.data.budget, 'moyen');
  assert.equal(profile.data.comprehension, undefined);
});

test('session : sauvegarde et rechargement', () => {
  const file = '/tmp/kortex-test-session.json';
  const session = new Session({ id: 'abc' });
  session.conversation.add('user', 'bonjour');
  session.profile.update({ profil: 'commerçante' });
  session.save(file);
  const loaded = Session.load(file);
  assert.equal(loaded.id, 'abc');
  assert.equal(loaded.conversation.messages[0].content, 'bonjour');
  assert.equal(loaded.profile.data.profil, 'commerçante');
});

// ---------- JSON / retry / routeur ----------
test('extractJson : JSON brut, clôture markdown, texte autour, virgule finale', () => {
  assert.deepEqual(extractJson('{"a":1}').data, { a: 1 });
  assert.deepEqual(extractJson('```json\n{"a":[1,2]}\n```').data, { a: [1, 2] });
  assert.deepEqual(extractJson('Voici : {"a":1} fin').data, { a: 1 });
  assert.equal(extractJson('{"a":1,}').repaired, true);
  assert.equal(extractJson('rien').ok, false);
  assert.ok(estimateTokens('bonjour') >= 2);
});

test('validateShape : champs requis, enum, types', () => {
  const schema = { properties: { intention: { type: 'string', minLength: 2 }, niveau: { enum: ['bas', 'haut'] }, notes: { type: 'array', minItems: 1 } } };
  assert.deepEqual(validateShape({ intention: 'acheter', niveau: 'bas', notes: ['x'] }, schema), []);
  assert.equal(validateShape({ intention: '', niveau: 'moyen' }, schema).length, 3);
});

test('callWithRetry : réessaie sur erreur retryable puis réussit', async () => {
  let calls = 0;
  const result = await callWithRetry(async () => { calls += 1; if (calls < 3) throw Object.assign(new Error('429'), { status: 429 }); return 'ok'; }, { retries: 3, isRetryable: (e) => e.status === 429, sleepFn: async () => {} });
  assert.equal(result, 'ok');
  await assert.rejects(() => callWithRetry(async () => { throw new Error('400'); }, { retries: 2, isRetryable: (e) => statusOf(e) === 400, sleepFn: async () => {} }), /400/);
  assert.equal(isRetryable(new Error('API request failed with status 429: Too many requests')), true);
});

test('routeur : oriente chaque zone vers le modèle compétent, avec préférence rapidité', () => {
  const registry = ModelRegistry.load(JSON.parse(readFileSync(new URL('../src/llm/models.default.json', import.meta.url), 'utf8')).entries);
  assert.equal(registry.route(['comprehension']).entry.id, 'kortex-comprendeur');
  assert.equal(registry.route(['strategie', 'negociation']).entry.id, 'kortex-stratege');
  assert.equal(registry.route(['expression', 'style']).entry.id, 'kortex-orateur');
  assert.equal(registry.route(['lecture'], { preferSpeed: true }).entry.id, 'kortex-aiguilleur');
  assert.equal(registry.route(['critique']).entry.id, 'kortex-critique');
  const none = registry.route(['code']);
  assert.equal(none.entry.id, 'kortex-comprendeur'); // repli sur la qualité
});
