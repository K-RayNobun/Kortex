// Ligne de commande Kortex : discuter avec un cerveau à rôle unique.
//   node bin/kortex chat --role vendeur-douala [--trace] [--critic] [--session nom]
//   node bin/kortex demo  --role vendeur-douala            (scénarios scriptés, sans interaction)
//   node bin/kortex info  --role vendeur-douala            (anatomie du cerveau chargé)

import readline from 'node:readline/promises';
import { Kortex } from '../kortex.js';
import { Session } from '../memory/conversation.js';
import { formatTrace, formatShort } from './trace.js';

const HELP = `Commandes : /trace   afficher/masquer la trace à chaque réponse
            /detail  afficher aussi les sorties brutes des zones
            /reset   recommencer la conversation (client oublié)
            /memoire montrer l'anatomie et la mémoire chargées
            /aide    cette aide
            /quit    sortir`;

function parseArgs(argv) {
  const args = { _: [], trace: false, detail: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--trace') args.trace = true;
    else if (a === '--detail') args.detail = true;
    else if (a === '--critic') args.critic = true;
    else if (a === '--role') args.role = argv[++i];
    else if (a === '--session') args.session = argv[++i];
    else if (a === '--min-interval') args.minInterval = Number(argv[++i]);
    else args._.push(a);
  }
  return args;
}

async function openSession(name) {
  if (!name) return new Session();
  const { Session: S } = await import('../memory/conversation.js');
  return S.load(`sessions/${name}.json`);
}

async function info(kortex) {
  const d = kortex.role.describe();
  console.log(`Kortex — rôle « ${d.nom} » (${d.id})`);
  console.log(`Mémoire universelle : ${d.memoire.sections} sections, ${d.memoire.tokens} tokens estimés`);
  for (const [name, s] of Object.entries(d.memoire.byDomain)) console.log(`  · domaine ${name} : ${s.sections} sections, ${s.tokens} tokens`);
  console.log('Zones corticales (IA réceptrices) :');
  for (const z of d.zones) console.log(`  ${z.id} — ${z.nom} (${z.aire})\n     compétences : ${z.tasks.join(', ')} | savoir : ${z.skills.join(', ') || '—'} | few-shots : ${z.fewShots}`);
  console.log('Registre de modèles :');
  for (const m of kortex.registry.list()) console.log(`  · ${m.id} → ${m.provider}/${m.model} — ${m.strengths.join(', ')} (qualité ${m.quality}, rapidité ${m.speed})`);
}

export async function main(argv) {
  const args = parseArgs(argv);
  const command = args._[0] ?? 'chat';
  const roleName = args.role ?? 'vendeur-douala';
  if (command === 'help' || command === '--help' || args._.includes('--help')) {
    console.log('Usage : kortex [chat|demo|info] --role <rôle> [--trace] [--detail] [--critic] [--session nom]');
    return;
  }
  const kortex = await Kortex.create({ roleDir: roleName, critic: args.critic, minIntervalMs: args.minInterval });
  if (command === 'info') return info(kortex);

  const session = args.session ? Session.load(`sessions/${args.session}.json`) : new Session();
  const save = () => { if (args.session) session.save(`sessions/${args.session}.json`); };

  if (command === 'demo') {
    const { runDemo } = await import('./demo.js');
    return runDemo(kortex, { session, trace: args.trace, detail: args.detail, onSave: save });
  }

  console.log(`Kortex — ${kortex.role.manifest.nom}`);
  console.log(`Discute avec lui comme un client. ${HELP.split('\n')[0].trim()}`);
  console.log(line());
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  for (;;) {
    let text;
    try {
      text = await rl.question('Client > ');
    } catch {
      break;
    }
    const input = text.trim();
    if (!input) continue;
    if (input === '/quit' || input === '/exit') break;
    if (input === '/aide' || input === '/help') { console.log(HELP); continue; }
    if (input === '/trace') { args.trace = !args.trace; console.log(`trace : ${args.trace ? 'affichée' : 'masquée'}`); continue; }
    if (input === '/detail') { args.detail = !args.detail; continue; }
    if (input === '/reset') { session.reset(); console.log('Nouvelle conversation, client oublié.'); continue; }
    if (input === '/memoire') { await info(kortex); continue; }
    process.stdout.write('Junior réfléchit…\r');
    try {
      const { reponse, trace } = await kortex.penser(input, session);
      process.stdout.write('               \r');
      console.log(`\x1b[1mVendeur > ${reponse}\x1b[0m`);
      if (args.trace) console.log(args.detail ? formatTrace(trace) : formatShort(trace));
    } catch (error) {
      process.stdout.write('               \r');
      console.log(`(incident : ${error.message})`);
    }
    save();
  }
  rl.close();
}

function line(c = '─') { return c.repeat(64); }
