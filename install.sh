#!/usr/bin/env bash
# Installe le skill « todo » et le hook de rappel dans ~/.claude. Peut être relancé sans risque.
# Prérequis : jq, curl, git.
set -euo pipefail

REPO=$(cd "$(dirname "$0")" && pwd)
CLAUDE="$HOME/.claude"
SETTINGS="$CLAUDE/settings.json"
HOOK_CMD='$HOME/.claude/hooks/todo-rappel.sh'

for c in jq curl git; do
  command -v "$c" >/dev/null || { echo "Manquant : $c" >&2; exit 1; }
done

# 1. Liens symboliques : un « git pull » dans le dépôt suffit ensuite pour mettre à jour
mkdir -p "$CLAUDE/skills" "$CLAUDE/hooks"
ln -sfn "$REPO/skill" "$CLAUDE/skills/todo"
ln -sf "$REPO/hooks/todo-rappel.sh" "$CLAUDE/hooks/todo-rappel.sh"

# 2. Hook SessionStart dans settings.json (fusion, sans doublon)
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
if jq -e --arg c "$HOOK_CMD" '[.hooks.SessionStart[]?.hooks[]?.command] | index($c)' "$SETTINGS" >/dev/null; then
  echo "Hook déjà présent dans $SETTINGS"
else
  cp "$SETTINGS" "$SETTINGS.bak"
  jq --arg c "$HOOK_CMD" '.hooks.SessionStart += [{hooks: [{type: "command", command: $c}]}]' "$SETTINGS.bak" > "$SETTINGS"
  echo "Hook ajouté dans $SETTINGS (ancienne version : $SETTINGS.bak)"
fi

# 3. Dossier ~/todo : récupéré en entier depuis Nextcloud si configuré, sinon TODO.md créé vide
mkdir -p "$HOME/todo"
if [ -f "$HOME/todo/TODO.md" ]; then
  echo "~/todo/TODO.md existe déjà : conservé"
elif [ -f "$HOME/.config/todo-nextcloud.env" ]; then
  "$REPO/skill/sauvegarde.sh" --restaurer
  echo "~/todo/ récupéré depuis Nextcloud"
else
  printf '# TODO\n' > "$HOME/todo/TODO.md"
  echo "~/todo/TODO.md créé (vide). Sauvegarde Nextcloud non configurée : voir README.md"
fi

# 4. Mod d'affichage (carte sous Skill(todo) + bandeau) : ce dépôt est son marketplace
if command -v claude >/dev/null; then
  if ! claude plugin marketplace list 2>/dev/null | grep -q 'claude-todo'; then
    claude plugin marketplace add "$REPO"
  else
    claude plugin marketplace update claude-todo
  fi

  if claude plugin list 2>/dev/null | grep -q 'todo-affichage@claude-todo'; then
    claude plugin update todo-affichage@claude-todo
  else
    claude plugin install todo-affichage@claude-todo
  fi
else
  echo "claude introuvable : mod d'affichage non installé (relancer install.sh plus tard)"
fi

# 5. Notification 1 minute avant chaque réunion (Linux avec systemd utilisateur et notify-send)
if command -v systemctl >/dev/null && command -v notify-send >/dev/null; then
  systemctl --user link "$REPO/systemd/todo-notif.service" >/dev/null
  systemctl --user enable --now "$REPO/systemd/todo-notif.timer"
  echo "Notifications de réunion activées (todo-notif.timer)"
else
  echo "systemctl ou notify-send introuvable : notifications de réunion non installées"
fi

# 6. Hôte natif de l'extension « Points de réunion » (extension/), pour chaque navigateur présent
HOTE="$REPO/extension/hote/claude_todo_hote.py"
CHROME_ID=pbnjjnalnkhkabmnfcbcmdllfldjkclo   # fixé par la clé « key » de extension/manifest.json
if command -v python3 >/dev/null; then
  if [ -d "$HOME/.mozilla" ]; then
    mkdir -p "$HOME/.mozilla/native-messaging-hosts"
    jq -n --arg p "$HOTE" '{name: "claude_todo", description: "claude-todo : réunions et points ouverts", path: $p, type: "stdio", allowed_extensions: ["claude-todo@local"]}' \
      > "$HOME/.mozilla/native-messaging-hosts/claude_todo.json"
    echo "Hôte natif installé pour Firefox"
  fi
  for d in google-chrome chromium BraveSoftware/Brave-Browser; do
    [ -d "$HOME/.config/$d" ] || continue
    mkdir -p "$HOME/.config/$d/NativeMessagingHosts"
    jq -n --arg p "$HOTE" --arg o "chrome-extension://$CHROME_ID/" '{name: "claude_todo", description: "claude-todo : réunions et points ouverts", path: $p, type: "stdio", allowed_origins: [$o]}' \
      > "$HOME/.config/$d/NativeMessagingHosts/claude_todo.json"
    echo "Hôte natif installé pour $d"
  done
else
  echo "python3 introuvable : hôte natif de l'extension non installé"
fi

# 7. Transcription des réunions enregistrées (extension/hote/enregistrement.sh) : whisper.cpp compilé
#    localement (CPU, sans sudo), modèle large-v3-turbo q5 (~550 Mo) et modèle de détection de voix (VAD)
WHISPER="$HOME/.local/share/claude-todo/whisper"
WHISPER_VERSION=v1.9.6
if command -v cmake >/dev/null && command -v g++ >/dev/null && command -v pw-record >/dev/null; then
  mkdir -p "$WHISPER"
  if [ ! -x "$WHISPER/whisper.cpp/build/bin/whisper-cli" ]; then
    rm -rf "$WHISPER/whisper.cpp"
    git clone -q --depth 1 --branch "$WHISPER_VERSION" https://github.com/ggml-org/whisper.cpp "$WHISPER/whisper.cpp"
    cmake -S "$WHISPER/whisper.cpp" -B "$WHISPER/whisper.cpp/build" -DCMAKE_BUILD_TYPE=Release \
      -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF >/dev/null
    cmake --build "$WHISPER/whisper.cpp/build" -j --target whisper-cli >/dev/null
  fi
  [ -f "$WHISPER/ggml-large-v3-turbo-q5_0.bin" ] ||
    curl -fL# -o "$WHISPER/ggml-large-v3-turbo-q5_0.bin" https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
  [ -f "$WHISPER/ggml-silero-v5.1.2.bin" ] ||
    curl -fL# -o "$WHISPER/ggml-silero-v5.1.2.bin" https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin
  echo "Transcription des réunions installée ($WHISPER)"
else
  echo "cmake, g++ ou pw-record introuvable : enregistrement des réunions non installé"
fi

echo "Installation terminée. Relance Claude Code pour charger le hook et le mod."
