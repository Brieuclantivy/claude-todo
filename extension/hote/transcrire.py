#!/usr/bin/env python3
"""Transcrit un enregistrement de réunion arrêté par l'hôte (claude_todo_hote.py), en local avec whisper.cpp.

Usage : transcrire.py <dossier>   (dossier : etat.json, moi.wav, autres.wav)
Pour réessayer après un échec : transcrire.py ~/.cache/claude-todo/echecs/<dossier>

Chaque piste est transcrite à part : « Moi » = micro, « Autres » = sortie audio (participants non distingués).
Les segments sont fusionnés par heure dans ~/todo/reunions/<slug>/transcriptions-brutes/<date>.md (ajoutés à la
suite si la séance a déjà été enregistrée), puis le dossier, audio compris, est supprimé.
En cas d'échec, il est déplacé dans ~/.cache/claude-todo/echecs/ et une notification le signale.
"""
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

TODO = Path(os.environ.get("TODO_DIR", Path.home() / "todo"))
WHISPER = Path.home() / ".local" / "share" / "claude-todo" / "whisper"
WHISPER_CLI = WHISPER / "whisper.cpp" / "build" / "bin" / "whisper-cli"
MODELE = WHISPER / "ggml-large-v3-turbo-q5_0.bin"
MODELE_VAD = WHISPER / "ggml-silero-v5.1.2.bin"
SAUVEGARDE_SH = Path(__file__).resolve().parents[2] / "skill" / "sauvegarde.sh"
ECHECS = Path.home() / ".cache" / "claude-todo" / "echecs"
TRANSCRIPTIONS = ECHECS.with_name("transcriptions")  # la barre latérale y voit les transcriptions en cours
PISTES = {"moi": "Moi", "autres": "Autres"}


def notifier(titre, texte):
    subprocess.run(["notify-send", "-a", "claude-todo", titre, texte], check=False)


def participants(slug):
    """Champ « participants » de la réunion dans reunions.md, pour aider whisper à écrire les noms."""
    dans = False
    for ligne in (TODO / "reunions.md").read_text().splitlines():
        if ligne.startswith("## "):
            dans = ligne[3:].strip() == slug
        elif dans and (m := re.match(r"^- participants *: *(.*)$", ligne)):
            return m[1]
    return ""


def transcrire_piste(wav, invite):
    """[(début, fin en ms, texte)] d'une piste ; vide si la piste est absente ou muette."""
    if not wav.exists() or wav.stat().st_size <= 44:  # 44 octets = en-tête WAV seul
        return []
    sortie = wav.with_suffix("")
    # nice : priorité basse, le PC reste utilisable pendant le calcul
    subprocess.run([
        "nice", "-n", "19", str(WHISPER_CLI), "-m", str(MODELE), "-l", "fr", "-t", str(os.cpu_count() or 4), "-np",
        "--vad", "-vm", str(MODELE_VAD), "--prompt", invite, "-oj", "-of", str(sortie), "-f", str(wav),
    ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    segments = json.loads(sortie.with_suffix(".json").read_text())["transcription"]
    return [(s["offsets"]["from"], s["offsets"]["to"], s["text"].strip()) for s in segments if s["text"].strip()]


def main():
    travail = Path(sys.argv[1]).resolve()
    if travail.parent == ECHECS:  # nouvel essai
        TRANSCRIPTIONS.mkdir(parents=True, exist_ok=True)
        travail = Path(shutil.move(str(travail), TRANSCRIPTIONS / travail.name))
    etat = json.loads((travail / "etat.json").read_text())
    slug, date, nom = etat["slug"], etat["date"], etat["nom"]
    debut = datetime.fromisoformat(etat["debut"])
    try:
        invite = f"Réunion « {nom} »." + (f" Participants : {p}." if (p := participants(slug)) else "")
        segments = sorted(
            (ms, fin_ms, PISTES[piste], texte)
            for piste in PISTES
            for ms, fin_ms, texte in transcrire_piste(travail / f"{piste}.wav", invite)
        )
        # Segments consécutifs du même intervenant regroupés en un paragraphe, à l'heure du premier
        paragraphes = []
        for ms, _, qui, texte in segments:
            if paragraphes and paragraphes[-1][1] == qui:
                paragraphes[-1][2].append(texte)
            else:
                paragraphes.append((ms, qui, [texte]))
        fin = debut + timedelta(milliseconds=max((s[1] for s in segments), default=0))
        fichier = TODO / "reunions" / slug / "transcriptions-brutes" / f"{date}.md"
        fichier.parent.mkdir(parents=True, exist_ok=True)
        lignes = []
        if not fichier.exists():
            lignes += [
                f"# Transcription brute — {nom} — {date}",
                "",
                "Transcription automatique (whisper.cpp, en local), non relue. « Moi » = mon micro ; "
                "« Autres » = la sortie audio, tous les autres participants confondus.",
                "",
            ]
        lignes += [f"## Enregistrement de {debut:%H:%M} à {fin:%H:%M}", ""]
        if not paragraphes:
            lignes += ["(aucune parole détectée)", ""]
        for ms, qui, textes in paragraphes:
            heure = debut + timedelta(milliseconds=ms)
            lignes += [f"[{heure:%H:%M:%S}] **{qui}** : {' '.join(textes)}", ""]
        with fichier.open("a") as f:
            f.write("\n".join(lignes))
    except Exception as e:
        ECHECS.mkdir(parents=True, exist_ok=True)
        shutil.move(str(travail), ECHECS / travail.name)
        detail = e.stderr.decode(errors="replace")[-300:] if isinstance(e, subprocess.CalledProcessError) else str(e)
        notifier("Transcription échouée", f"{nom} du {date} : {detail}\nAudio gardé dans {ECHECS / travail.name}")
        raise
    shutil.rmtree(travail)
    subprocess.run([str(SAUVEGARDE_SH)], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    notifier("Transcription terminée", f"{nom} du {date} : dis « range mes notes » à Claude")


if __name__ == "__main__":
    main()
