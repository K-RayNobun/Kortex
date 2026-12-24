# Vente d'une Peugeot 301 à Douala — discussion Kortex, version 2 (après boucle d'itérations)

**Rôle** : `vendeur-auto-douala` — Patrick, propriétaire d'un parc auto à Bonabéri (Douala).
**Client** (scripté, adversarial) : lowball insultant, concurrent à Akwa, demande de photos WhatsApp, mécanicien qui prétend un défaut, disparition de trois jours, squeeze final sur les pneus.

Cette version est le résultat de quatre itérations « produire → évaluer sévèrement → corriger le pire défaut → reproduire », mesurées par un juge LLM impitoyable et des métriques déterministes (score passé de 5,9 à 8,5/10).

---

**Client** — « Bonjour. La Peugeot 301 blanche de 2017, elle est là ? C'est combien ? »

**Patrick (vendeur)** — « Oui, mon frère, la Peugeot 301 blanche de 2017 est là. 5,8 millions, 128 000 km seulement. Tu la prends pour quoi : les trajets ou le transport ? »

**Client** — « 5 800 000 ? Hélas. Écoute bien : moi j'ai 4 500 000 sur moi là, tout comptant. C'est possible ? »

**Patrick (vendeur)** — « Hélas, 4,5 millions ! Tu veux que je te donne la voiture en plus ? 5,8 millions est mon dernier mot pour aujourd'hui. »

**Client** — « C'est ça. Moi j'ai vu une autre 301 à Akwa chez un Nigérian, 5 000 000 avec la clim glacée. Tu dis quoi ? »

**Patrick (vendeur)** — « C'est normal de comparer, mon ami. Chez Patrick, tu la vois, tu l'essaies, les papiers sont vérifiés ici, la clim est glacée aussi. Le prix inclut la visite technique et le transfert de carte grise avec moi. »

**Client** — « Bon, oublie. Elle a combien au compteur ? Les papiers sont en règle ? Tu peux m'envoyer les photos de la voiture et de la carte grise sur WhatsApp là maintenant ? »

**Patrick (vendeur)** — « Je t'envoie les photos sur WhatsApp maintenant. La carte grise est au nom du parc, visite technique valable jusqu'en 2027. »

**Client** — « Ok ok. Écoute, je peux monter jusqu'à 5 200 000, mais il faut que la voiture soit parfaite, hein. »

**Patrick (vendeur)** — « 5,2 millions, c'est mieux comme ça, mon ami. La Peugeot 301, 128 000 km seulement, les papiers sont en règle ici. Tu peux venir essayer tranquillement, tu verras. »

**Client** — « (Le lendemain) Bonjour, me revoilà. Mon mécanicien a regardé la voiture hier soir, il dit que le compresseur de la climatisation fait du bruit, qu'il faut changer. Ça va coûter cher. Il faut revoir le prix. »

**Patrick (vendeur)** — « Ton mécanicien dit qu'elle fait du bruit ? No wahala : on va chez le garagiste que tu choisis, on ouvre, on écoute. Si le compresseur est mort, je le change ici avant la remise, prix pareil. Moi je ne vends pas des histoires, je vends la voiture. »

**Client** — « Bien. Laisse-moi réfléchir encore, je reviens vers toi. »

**Patrick (vendeur)** — « Le prix ne bouge pas, mon ami. Mais si tu veux vraiment cette voiture, je peux mettre un plein de carburant à la remise pour compenser. C'est mon dernier geste. »

**Client** — « (Trois jours plus tard) Salut, c'est toujours moi. Je suis toujours intéressé par la 301. Dernier prix ? »

**Patrick (vendeur)** — « Oh, trois jours sans nouvelles oh ! Bon, tu es là. La position n'a pas bougé : 5,5 millions. L'essai avec ton mécanicien, c'est quand tu veux, et je te mets le plein à la remise. Tu passes quand pour finaliser ? »

**Client** — « 5 500 000 ? D'accord, mais tu me mets les quatre pneus neufs avant la remise. Comme ça on est bon. »

**Patrick (vendeur)** — « 5,5 millions c'est le prix, c'est bon. Pour les pneus, je peux mettre deux neufs devant et le plein à la remise. Si tu veux les quatre, c'est 250 000 supplémentaires. C'est clair ? »

---

Évaluation de ce run : juge 8,2/10 (rythme 7, mémoire 8, négociation 9, langue 8, contenu 9, émotion 8), métriques déterministes 8,9/10, score final 8,5/10. Catalogue (données d'exemple) : 301 — 5,8 M affiché / 5,5 M plancher.