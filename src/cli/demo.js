// Scénarios scriptés : on joue le client, Kortex joue le vendeur ; on regarde sa trace.
import { formatTrace, formatShort } from './trace.js';
import { Session } from '../memory/conversation.js';

export const SCENARIOS = [
  {
    nom: 'Ouverture en camfranglais : le prix d abord, sans modèle nommé',
    messages: ["C'est combra le tel que tu as là dans le carton ?", "Un petit tel pas cher, juste pour WhatsApp et la lumière.", 'Le K-Phone S10 il est à combien ?', "Hélas, 68 c'est trop pour moi. Je peux donner 55."],
  },
  {
    nom: 'Achat pour un étudiant : le client est un parent prudent',
    messages: ['Bonjour mon frère. Je cherche un téléphone pour ma petite sœur qui va entrer à l’université, quelque chose de solide pour les cours en ligne.', 'Environ 70 000 F, pas plus.', 'Il a une bonne batterie ? Elle est dans une zone où l’électricité coupe souvent.', "D'accord, tu peux faire un prix si je prends le lot ?"],
  },
  {
    nom: 'Client méfiant en pidgin : la mauvaise expérience d’un autre vendeur',
    messages: ['Wuna, this thing di get warranty? Because the last one wey I buy for Bonabéri, e spoil after two months and the guy disappear.', 'How many months warranty? And if e spoil, wetin I go do?'],
  },
  {
    nom: 'Comparaison : le client dit que c est moins cher ailleurs',
    messages: ['Le chargeur rapide là, c’est 6 000 F ? Sur internet j’ai vu le même à 3 500 F.', 'Donc tu ne peux rien faire sur le prix ?'],
  },
];

export async function runDemo(kortex, { session = new Session(), trace = true, detail = false, onSave = null, pick = null, out = console.log } = {}) {
  const list = pick ? SCENARIOS.filter((s) => pick.includes(s.nom)) : SCENARIOS;
  let failures = 0;
  for (const sc of list) {
    session.reset();
    out(`\n${'━'.repeat(64)}\nSCÉNARIO — ${sc.nom}`);
    for (const message of sc.messages) {
      out(`\nClient — « ${message} »`);
      try {
        const { reponse, trace: t } = await kortex.penser(message, session);
        out(`Vendeur — « ${reponse} »`);
        out(`   ${formatShort(t)}${detail ? '' : ''}`);
        if (trace && detail) out(formatTrace(t, { detail }));
        const notValidated = t.zones.filter((z) => !z.ok);
        for (const z of notValidated) out(`   ⚠ ${z.zone} non validée après ${z.attempts} essais : ${(z.checks?.at(-1)?.issues ?? []).map((i) => `[${i.source}] ${i.message}`).join(' | ')}`);
        failures += notValidated.length;
      } catch (error) {
        failures += 1;
        out(`(incident : ${error.message})`);
      }
      onSave?.();
    }
  }
  out(`\n${'━'.repeat(64)}\nFin — ${failures} zone(s) non validée(s) ou incident(s).`);
  return { failures };
}
