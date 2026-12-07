# claude-todo

TODO, points de réunion et réunions récurrentes par projet, gérés par Claude Code dans tous les projets.

- **Skill `todo`** : ajouter, lister, cocher, noter la réponse du client ; créer, annuler, déplacer des réunions ; préparer une réunion ; ranger ses notes de réunion et les retrouver plus tard. Il se déclenche avec des phrases comme « ajoute ça à ma todo », « note ça pour la réunion avec Pierre », « crée une réunion tous les mardis avec X », « qu'est-ce que je dois préparer pour jeudi ? », « voici mes notes de la réunion », « qu'avait-on dit le 25 novembre ? », « la 12 est faite ».
- **Hook `SessionStart`**, une seule fois par jour :
  - « 📋 projet : N tâches et M points de réunion ouverts » (une fois par projet) ;
  - « 📅 Aujourd'hui : Point avec Pierre 14h · 3 points · 1 📎 » les jours de réunion.
- **Notification 1 minute avant chaque séance** ([skill/notif-reunions.sh](skill/notif-reunions.sh), [systemd/](systemd/)), sans passer par Claude. Elle a un bouton « Rejoindre » si la réunion a un champ `lien :` (URL de la visio). Un timer systemd utilisateur relit `reunions.md` chaque minute : une réunion créée, déplacée ou annulée est prise en compte d'elle-même. Linux uniquement (systemd + `notify-send`), activé par `install.sh`. État : `systemctl --user list-timers todo-notif.timer`. Désactiver : `systemctl --user disable --now todo-notif.timer`.
- **Extension Firefox/Chrome « Points de réunion »** ([extension/](extension/)) : barre latérale qui affiche les points ouverts de la réunion en cours pendant la visio (Meet, Teams, Zoom dans le navigateur), `PRIO` en tête. Elle choisit seule la réunion dont le `lien :` correspond à l'onglet actif, sinon la séance du jour la plus proche de l'heure actuelle ; un menu permet d'en prendre une autre. Un champ **Notes** enregistre au fil de la frappe les notes de la séance dans `~/todo/reunions/<slug>/<date>.notes.md` (seule écriture de l'extension) ; le hook les signale à chaque session jusqu'à ce que le skill les range (« range mes notes »), et « Copier pour Claude » les met dans le presse-papier. Ctrl+V y colle aussi une capture d'écran, enregistrée dans `~/todo/reunions/<slug>/images/<date>/`. Le bouton **● Enregistrer** enregistre la réunion en local, sans bot dans l'appel : deux pistes PipeWire, ton micro (« Moi ») et le son du PC (« Autres »). À l'arrêt, whisper.cpp la transcrit sur le PC (sans carte graphique) dans `transcriptions-brutes/<date>.md`, puis l'audio est supprimé ; « range mes notes » en tire une transcription nettoyée avec les intervenants nommés (`transcriptions/<date>.md`) et les notes de séance. Préviens les participants, et mets un casque : sinon le micro capte aussi le son du PC. Elle lit `~/todo` par la messagerie native du navigateur ([extension/hote/](extension/hote/), installé par `install.sh`), sans serveur. La barre latérale n'apparaît pas quand on partage l'onglet. Installation : voir plus bas.
- **Mod `todo-affichage`** ([mod/](mod/)) :
  - une carte stylisée sous l'appel du skill (ou sous le dernier outil qui a touché `TODO.md` pendant le tour), avec les entrées ouvertes du projet, celles ajoutées, cochées ou modifiées mises en évidence, les `PRIO` et les échéances ;
  - un bandeau permanent au-dessus du prompt : « 📋 projet · N tâches · M points de réunion ».
  - Tests : `claude plugin test mod`.
- **Données** : dans `~/todo/`, hors de ce dépôt car elles contiennent des informations client. Les fichiers modifiés partent sur Nextcloud à chaque écriture.

## Données

Tout est en Markdown, modifiable à la main. Rien n'est prédéfini : chacun crée ses réunions en le demandant à Claude.

```
~/todo/
  TODO.md                                             par projet : ### Tâches (pour soi) et ### Réunion (à dire ou demander)
  reunions.md                                         réunions récurrentes
  docs/<id>.md                                        document détaillé d'une entrée (📎), affiché seulement à la demande
  reunions/<slug>/AAAA-MM-JJ.md                       une séance : préparation, ordre du jour, notes, décisions, actions
  reunions/<slug>/AAAA-MM-JJ.notes.md                 brouillon de notes pris dans l'extension, à ranger
  reunions/<slug>/transcriptions-brutes/AAAA-MM-JJ.md transcription automatique (whisper), jamais modifiée
  reunions/<slug>/transcriptions/AAAA-MM-JJ.md        transcription nettoyée, intervenants nommés
  reunions/<slug>/images/AAAA-MM-JJ/                  captures d'écran collées dans les notes
```

Exemple de `reunions.md` :

```markdown
# Réunions

## Pierre

- nom : Point boutique avec Pierre
- quand : hebdo jeudi 14h
- projets : boutique
- participants : Pierre
- exceptions :
  - 2026-12-24 annulée
  - 2026-12-31 → 2027-01-02 10h
```

Récurrences : `quotidien` (lundi à vendredi), `hebdo <jour>[,<jour>…]`, `2-semaines <jour> depuis <AAAA-MM-JJ>`, `mensuel <1er|2e|3e|4e|dernier> <jour>`, heure facultative. `projets : tous` couvre tous les projets. Le champ libre `préparation :` dit au skill quoi préparer pour chaque séance (ex. « synthèse de mon avancement depuis le weekly précédent »). Un point de réunion porte le tag `[réunion <slug>]` et revient à chaque séance tant qu'il n'est pas coché. `skill/reunions.sh [date]` donne la prochaine séance de chaque réunion.

Le calcul des dates utilise GNU `date`. Sur macOS : `brew install coreutils` (le script prend alors `gdate`).

## Installer (nouveau PC)

```bash
git clone <ce dépôt> ~/claude-todo
# Facultatif mais conseillé, avant install.sh, pour récupérer la TODO existante :
cp ~/claude-todo/skill/todo-nextcloud.env.exemple ~/.config/todo-nextcloud.env
chmod 600 ~/.config/todo-nextcloud.env   # puis le remplir
~/claude-todo/install.sh
```

Le script peut être relancé sans risque. Il crée des liens symboliques vers ce dépôt (un `git pull` suffit ensuite pour mettre à jour) et ajoute le hook dans `~/.claude/settings.json` après en avoir fait une copie `.bak`.

## Extension « Points de réunion »

`install.sh` installe l'hôte natif (Python 3) pour Firefox, Chrome, Chromium et Brave. Il reste à charger l'extension dans le navigateur :

- **Chrome / Brave** : `chrome://extensions` › Mode développeur › Charger l'extension non empaquetée › dossier `extension/`. L'identifiant est fixé par la clé `key` du manifeste (`pbnjjnalnkhkabmnfcbcmdllfldjkclo`) : ne pas la retirer, sinon l'hôte natif refuse l'extension.
- **Firefox** : `about:debugging#/runtime/this-firefox` › Charger un module temporaire › `extension/manifest.json`. Le module disparaît à la fermeture de Firefox : pour une installation durable, il faut le faire signer par Mozilla (distribution non listée, `web-ext sign`).

La transcription (étape 7 d'`install.sh`) compile whisper.cpp et télécharge ses modèles dans `~/.local/share/claude-todo/whisper/` (~650 Mo, requiert cmake, g++ et pw-record). Le calcul tourne en priorité basse et prend 1 à 2 fois la durée de parole sur un i7 portable 4 cœurs (mesuré : 4 min pour 2 min de parole sur un PC chargé), soit de l'ordre d'1 h 30 pour une réunion d'1 h ; une notification signale la fin, ou l'échec (l'audio est alors gardé dans `~/.cache/claude-todo/echecs/<dossier>/` ; pour réessayer : `python3 extension/hote/transcrire.py ~/.cache/claude-todo/echecs/<dossier>`).

Ouvrir la barre latérale : clic sur l'icône de l'extension. ↻ relit `~/todo`. La réunion est choisie à nouveau à chaque changement d'onglet.

## Sauvegarde Nextcloud

Elle passe par WebDAV avec `curl`, sans client Nextcloud. Il faut un mot de passe d'application : Nextcloud › Paramètres personnels › Sécurité. Nextcloud garde l'historique des versions du fichier.

Tout le dossier `~/todo/` est synchronisé, sous-dossiers compris. Les suppressions locales ne sont pas propagées.

- Envoi manuel : `skill/sauvegarde.sh` (fichiers modifiés depuis le dernier envoi), `skill/sauvegarde.sh --tout` (tout)
- Restauration : `skill/sauvegarde.sh --restaurer` (écrase les fichiers locaux), ou automatiquement par `install.sh` si `~/todo/TODO.md` n'existe pas
