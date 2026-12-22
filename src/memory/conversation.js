// Mémoire de la conversation (court terme) et fiche client (long terme) d'une session.

const clip = (text, maxChars) => (text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`);

export class ConversationMemory {
  constructor({ maxTurns = 30, maxCharsPerMessage = 4000 } = {}) {
    this.messages = [];
    this.maxTurns = maxTurns;
    this.maxCharsPerMessage = maxCharsPerMessage;
  }

  add(role, content) {
    this.messages.push({ role, content: clip(String(content), this.maxCharsPerMessage), at: Date.now() });
    if (this.messages.length > this.maxTurns * 2) this.messages.splice(0, this.messages.length - this.maxTurns * 2);
    return this;
  }

  get turns() {
    return Math.floor(this.messages.length / 2);
  }

  /** Transcription lisible : `maxTurns` derniers échanges, `skipLast` ignore les n derniers messages. */
  transcript({ maxTurns = 12, skipLast = 0, labels = { user: 'Client', assistant: 'Vendeur' } } = {}) {
    const slice = this.messages.slice(0, this.messages.length - skipLast).slice(-maxTurns * 2);
    return slice.map((m) => `${labels[m.role] ?? m.role} — « ${m.content} »`).join('\n');
  }

  clear() {
    this.messages = [];
  }
}

/** Fiche client cumulative : ce que Kortex sait déjà de la personne, d'un tour à l'autre. */
export class ProfileMemory {
  constructor(data = {}) {
    this.data = { ...data };
    this.history = [];
  }

  /** Fusionne les champs sûrs d'une nouvelle fiche de compréhension. */
  update(sheet) {
    const mergeable = ['profil', 'budget', 'langue', 'registre', 'besoin', 'nom', 'situation'];
    for (const key of mergeable) {
      const value = sheet?.[key];
      if (value !== undefined && value !== null && value !== '' && typeof value !== 'object') this.data[key] = value;
    }
    this.history.push({ at: new Date().toISOString(), profil: sheet?.profil, budget: sheet?.budget, budget_niveau: sheet?.budget_niveau });
    return this.data;
  }

  render() {
    const entries = Object.entries(this.data).filter(([, v]) => v !== undefined && v !== null && v !== '');
    if (!entries.length) return 'Aucune information connue sur ce client pour le moment.';
    return entries.map(([k, v]) => `- ${k} : ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n');
  }

  toJSON() {
    return { data: this.data, history: this.history.slice(-10) };
  }
}

export class Session {
  constructor({ id = `s-${Date.now().toString(36)}`, conversation, profile } = {}) {
    this.id = id;
    this.conversation = conversation ?? new ConversationMemory();
    this.profile = profile ?? new ProfileMemory();
  }

  static load(file) {
    const fs = require('node:fs');
    if (!fs.existsSync(file)) return new Session();
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const session = new Session({ id: saved.id, profile: new ProfileMemory(saved.profile?.data) });
    session.conversation.messages = saved.conversation?.messages ?? [];
    return session;
  }

  save(file) {
    const fs = require('node:fs');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ id: this.id, conversation: { messages: this.conversation.messages }, profile: this.profile.toJSON() }, null, 2));
  }

  reset() {
    this.conversation.clear();
    this.profile = new ProfileMemory();
  }
}
