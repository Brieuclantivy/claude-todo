#!/usr/bin/env python3
"""Hôte de messagerie native de l'extension « Points de réunion ».

Le navigateur le lance à chaque demande. Il lit ~/todo (reunions.md, TODO.md) et répond par la
prochaine séance de chaque réunion, avec ses points ouverts (et leur document docs/<id>.md s'il y en a un)
et les notes prises dans la barre latérale.
Seules écritures : ces notes, dans ~/todo/reunions/<slug>/<date>.notes.md (rangées ensuite par le skill todo),
et les captures d'écran collées dans les notes, dans ~/todo/reunions/<slug>/images/<date>/capture-HHMMSS.<ext>.
Il démarre et arrête aussi l'enregistrement audio d'une séance (deux pistes pw-record : micro et sortie audio,
dans ~/.cache/claude-todo/) ; à l'arrêt, transcrire.py écrit ~/todo/reunions/<slug>/transcriptions-brutes/<date>.md.
"""
import base64
import json
import os
import re
import signal
import struct
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

TODO = Path(os.environ.get("TODO_DIR", Path.home() / "todo"))
REUNIONS_SH = Path(__file__).resolve().parents[2] / "skill" / "reunions.sh"
SAUVEGARDE_SH = REUNIONS_SH.with_name("sauvegarde.sh")
TRANSCRIRE = Path(__file__).resolve().with_name("transcrire.py")
CACHE = Path.home() / ".cache" / "claude-todo"
ENREGISTREMENT = CACHE / "enregistrement"   # enregistrement en cours : etat.json, moi.wav, autres.wav
TRANSCRIPTIONS = CACHE / "transcriptions"   # un dossier par enregistrement arrêté, supprimé une fois transcrit
# 16 kHz mono : le format attendu par whisper
PW_RECORD = ["pw-record", "--rate", "16000", "--channels", "1", "--format", "s16"]

ENTREE = re.compile(r"^- \[ \] #(\d+) (.*)$")
TAG_REUNION = re.compile(r"\[réunion ([^\]\s]+)\]")
TAG = re.compile(r"\s*\[[^\]]*\]")
AJOUTE = re.compile(r"\s*\(ajouté \d{4}-\d{2}-\d{2}\)")
DOC = re.compile(r"^\s+- doc *: *(docs/[\w.-]+\.md)")


def lire_message():
    taille = sys.stdin.buffer.read(4)
    if len(taille) < 4:
        return None
    return json.loads(sys.stdin.buffer.read(struct.unpack("@I", taille)[0]))


def envoyer(message):
    donnees = json.dumps(message, ensure_ascii=False).encode()
    sys.stdout.buffer.write(struct.pack("@I", len(donnees)) + donnees)
    sys.stdout.buffer.flush()


def champs_reunions():
    """slug -> {champ: valeur} pour chaque section ## de reunions.md."""
    champs = {}
    slug = None
    for ligne in (TODO / "reunions.md").read_text().splitlines():
        if ligne.startswith("## "):
            slug = ligne[3:].strip()
            champs[slug] = {}
        elif slug and (m := re.match(r"^- ([^:]+?) *: *(.*)$", ligne)):
            champs[slug][m[1]] = m[2]
    return champs


def points_ouverts():
    """slug -> points ouverts [réunion slug] de TODO.md, tous projets."""
    points = {}
    projet = None
    dernier = None
    for ligne in (TODO / "TODO.md").read_text().splitlines():
        if ligne.startswith("## "):
            projet = ligne[3:].strip()
            dernier = None
        elif m := ENTREE.match(ligne):
            dernier = None
            tag = TAG_REUNION.search(m[2])
            if tag:
                dernier = {
                    "id": int(m[1]),
                    "texte": TAG.sub("", AJOUTE.sub("", m[2])).strip(),
                    "projet": projet,
                    "prio": "[prio]" in m[2],
                    "doc": None,
                }
                points.setdefault(tag[1], []).append(dernier)
        elif dernier and (d := DOC.match(ligne)):
            fichier = TODO / d[1]
            if dernier["doc"] is None and fichier.exists():
                dernier["doc"] = {"chemin": d[1], "texte": fichier.read_text()}
        elif not ligne.startswith(" "):
            dernier = None
    return points


def fichier_notes(slug, date):
    if not re.fullmatch(r"[\w-]+", slug) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        raise ValueError(f"réunion ou date invalide : {slug} {date}")
    return TODO / "reunions" / slug / f"{date}.notes.md"


def ecrire_notes(slug, date, texte):
    """Texte vide : le brouillon est supprimé (les captures restent)."""
    fichier = fichier_notes(slug, date)
    if texte.strip():
        fichier.parent.mkdir(parents=True, exist_ok=True)
        fichier.write_text(texte if texte.endswith("\n") else texte + "\n")
    else:
        fichier.unlink(missing_ok=True)
    sauvegarder()


def sauvegarder():
    """Sauvegarde Nextcloud en arrière-plan."""
    subprocess.Popen([str(SAUVEGARDE_SH)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


def ecrire_capture(slug, date, type_mime, donnees):
    """Enregistre l'image à côté des notes ; renvoie son chemin relatif au fichier de notes."""
    extension = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}.get(type_mime)
    if extension is None:
        raise ValueError(f"type d'image non pris en charge : {type_mime}")
    dossier = fichier_notes(slug, date).parent / "images" / date  # reunions/<slug>/images/<date>
    dossier.mkdir(parents=True, exist_ok=True)
    nom = f"capture-{datetime.now():%H%M%S}"
    fichier = dossier / f"{nom}.{extension}"
    n = 2
    while fichier.exists():  # deux collages dans la même seconde
        fichier = dossier / f"{nom}-{n}.{extension}"
        n += 1
    fichier.write_bytes(base64.b64decode(donnees))
    sauvegarder()
    return f"images/{date}/{fichier.name}"


def vivant(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def enregistrement_en_cours():
    """{slug, nom, date, debut} de l'enregistrement en cours, ou None."""
    etat = ENREGISTREMENT / "etat.json"
    if not etat.exists():
        return None
    donnees = json.loads(etat.read_text())
    if not any(vivant(pid) for pid in donnees["pids"]):
        return None
    return {k: donnees[k] for k in ("slug", "nom", "date", "debut")}


def demarrer_enregistrement(slug, nom):
    """Toujours rattaché à la date du jour, quelle que soit la séance affichée dans la barre latérale."""
    date = datetime.now().date().isoformat()
    fichier_notes(slug, date)  # valide le slug
    if enregistrement_en_cours():
        raise RuntimeError("un enregistrement est déjà en cours")
    ENREGISTREMENT.mkdir(parents=True, exist_ok=True)
    for f in ENREGISTREMENT.iterdir():
        f.unlink()
    pistes = {
        "moi": PW_RECORD + [str(ENREGISTREMENT / "moi.wav")],  # micro par défaut
        "autres": PW_RECORD + ["-P", "{ stream.capture.sink=true }", str(ENREGISTREMENT / "autres.wav")],  # sortie audio
    }
    # Session à part : les enregistreurs survivent à la fin de l'hôte, que le navigateur relance à chaque demande
    pids = [subprocess.Popen(c, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True).pid
            for c in pistes.values()]
    debut = datetime.now().isoformat(timespec="seconds")
    (ENREGISTREMENT / "etat.json").write_text(json.dumps({"slug": slug, "nom": nom, "date": date, "debut": debut, "pids": pids}))
    return enregistrement_en_cours()


def arreter_enregistrement():
    """Arrête les deux pistes, puis lance la transcription en arrière-plan."""
    etat = ENREGISTREMENT / "etat.json"
    if not etat.exists():
        raise RuntimeError("aucun enregistrement en cours")
    donnees = json.loads(etat.read_text())
    for pid in donnees["pids"]:
        if vivant(pid):
            os.kill(pid, signal.SIGINT)  # pw-record finalise l'en-tête du WAV
    for _ in range(50):
        if not any(vivant(pid) for pid in donnees["pids"]):
            break
        time.sleep(0.1)
    travail = TRANSCRIPTIONS / f"{donnees['slug']}_{donnees['date']}_{donnees['debut'][11:].replace(':', '')}"
    travail.parent.mkdir(parents=True, exist_ok=True)
    ENREGISTREMENT.rename(travail)
    subprocess.Popen([sys.executable, str(TRANSCRIRE), str(travail)],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


def transcription_en_cours(slug):
    return TRANSCRIPTIONS.exists() and any(TRANSCRIPTIONS.glob(f"{slug}_*"))


def reunions():
    sortie = subprocess.run([str(REUNIONS_SH)], capture_output=True, text=True, check=True).stdout
    champs = champs_reunions()
    points = points_ouverts()
    resultat = []
    for ligne in sortie.splitlines():
        slug, date, heure, nom = ligne.split("\t")
        liste = sorted(points.get(slug, []), key=lambda p: not p["prio"])
        notes = fichier_notes(slug, date)
        resultat.append({
            "slug": slug,
            "nom": nom,
            "date": date,
            "heure": heure,
            "lien": champs.get(slug, {}).get("lien", ""),
            "points": liste,
            "notes": notes.read_text() if notes.exists() else "",
            "transcription": transcription_en_cours(slug),
        })
    return resultat


def main():
    message = lire_message()
    if message is None:
        return
    try:
        if message.get("demande") == "notes":
            ecrire_notes(message["slug"], message["date"], message["texte"])
            envoyer({"ok": True})
        elif message.get("demande") == "capture":
            chemin = ecrire_capture(message["slug"], message["date"], message["type"], message["donnees"])
            envoyer({"chemin": chemin})
        elif message.get("demande") == "enregistrer":
            envoyer({"enregistrement": demarrer_enregistrement(message["slug"], message["nom"])})
        elif message.get("demande") == "arreter":
            arreter_enregistrement()
            envoyer({"enregistrement": None})
        else:
            envoyer({"reunions": reunions(), "enregistrement": enregistrement_en_cours()})
    except Exception as e:  # renvoyé tel quel au panneau, qui l'affiche
        envoyer({"erreur": f"{type(e).__name__} : {e}"})


if __name__ == "__main__":
    main()
