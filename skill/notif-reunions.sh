#!/usr/bin/env bash
# Notification de bureau 1 minute avant chaque séance de ~/todo/reunions.md,
# avec un bouton « Rejoindre » si la réunion a un champ « lien : »,
# ouvert avec la commande du champ « navigateur : » s'il existe, sinon xdg-open.
# Lancé chaque minute par todo-notif.timer (systemd utilisateur). reunions.md est relu à chaque passage :
# une réunion ajoutée, déplacée ou annulée est prise en compte sans rien recalculer.
set -euo pipefail

FICHIER="${TODO_REUNIONS:-$HOME/todo/reunions.md}"
REUNIONS_SH="$(dirname "$(readlink -f "$0")")/reunions.sh"
[ -f "$FICHIER" ] || exit 0

cible=$(date -d '+1 min' '+%F %H:%M')
jour=${cible% *}

"$REUNIONS_SH" "$jour" | while IFS=$'\t' read -r slug date heure nom; do
  [ "$date" = "$jour" ] && [ -n "$heure" ] || continue
  h=${heure%%h*}
  m=${heure#*h}
  [ "$(printf '%s %02d:%02d' "$date" "$((10#$h))" "$((10#${m:-0}))")" = "$cible" ] || continue

  champ() {
    awk -v s="$slug" -v c="$1" '
      /^## / { t = substr($0, 4); gsub(/^ +| +$/, "", t); dans = (t == s); next }
      dans && $0 ~ "^- " c " *:" { sub("^- " c " *: *", ""); print; exit }
    ' "$FICHIER"
  }
  lien=$(champ lien)
  navigateur=$(champ navigateur)

  if [ -n "$lien" ]; then
    # notify-send attend le clic : en arrière-plan pour ne pas bloquer le passage suivant (KillMode=process)
    (
      choix=$(notify-send -a Réunions -u critical -i x-office-calendar -A rejoindre=Rejoindre \
        "$nom dans 1 minute" "À $heure" || true)
      if [ "$choix" = rejoindre ]; then
        ${navigateur:-xdg-open} "$lien"
      fi
    ) &
  else
    notify-send -a Réunions -u critical -i x-office-calendar "$nom dans 1 minute" "À $heure"
  fi
done
