// Barre latérale : points ouverts de la réunion en cours, fournis par l'hôte natif claude_todo (lecture de ~/todo).
// Réunion choisie d'office : celle dont le « lien : » correspond à l'onglet actif, sinon la séance du jour la plus
// proche de l'heure actuelle, sinon la prochaine séance. Le menu permet d'en choisir une autre.
// Un point qui a un document (docs/<id>.md) le montre dans un bloc dépliable.
// Zone de notes de la séance affichée, enregistrée par l'hôte au fil de la frappe (rangée ensuite par le skill todo).
// Une capture d'écran collée dans les notes est enregistrée à côté (reunions/<slug>/images/<date>/) et liée en Markdown.
// Bouton Enregistrer : l'hôte enregistre la réunion (micro + son du PC) et la transcrit en local à l'arrêt.
const api = globalThis.browser ?? chrome;
const HOTE = "claude_todo";

const menu = document.getElementById("reunion");
const seance = document.getElementById("seance");
const liste = document.getElementById("points");
const message = document.getElementById("message");
const blocNotes = document.getElementById("bloc-notes");
const notes = document.getElementById("notes");
const etat = document.getElementById("etat");
let reunions = [];
let seanceNotes = null; // { slug, date } de la séance dont les notes sont dans la zone de saisie
let minuterie = null;
let enregistrement = null; // { slug, nom, date, debut } de l'enregistrement en cours, tous onglets confondus
let chrono = null;
const boutonEnregistrer = document.getElementById("enregistrer");
const etatEnregistrement = document.getElementById("etat-enregistrement");

// Identifiants de réunion d'un lien : code Meet (abc-defg-hij), numéro Zoom ou Teams, jeton meetup-join…
// Les mots génériques (« meetup-join », « thread ») sont écartés : il faut un chiffre ou le format Meet.
function jetons(lien) {
  try {
    return decodeURIComponent(new URL(lien).pathname)
      .split(/[^A-Za-z0-9-]+/)
      .filter((j) => j.length >= 8 && (/\d/.test(j) || /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(j)));
  } catch {
    return [];
  }
}

// « 10h », « 11h45 » -> minutes depuis minuit
function minutes(heure) {
  const [h, m] = heure.split("h");
  return Number(h) * 60 + Number(m || 0);
}

function reunionParDefaut(url) {
  const parLien = reunions.find((r) => r.lien && jetons(r.lien).some((j) => url.includes(j)));
  if (parLien) {
    return parLien;
  }
  const maintenant = new Date();
  const aujourdhui = maintenant.toLocaleDateString("sv"); // AAAA-MM-JJ
  const minute = maintenant.getHours() * 60 + maintenant.getMinutes();
  const duJour = reunions.filter((r) => r.date === aujourdhui && r.heure);
  if (duJour.length) {
    return duJour.reduce((a, b) => (Math.abs(minutes(a.heure) - minute) <= Math.abs(minutes(b.heure) - minute) ? a : b));
  }
  return [...reunions].sort((a, b) => (a.date + a.heure.padStart(5, "0")).localeCompare(b.date + b.heure.padStart(5, "0")))[0];
}

// Notes : enregistrées par l'hôte dans ~/todo/reunions/<slug>/<date>.notes.md, 800 ms après la dernière frappe
async function enregistrerNotes() {
  clearTimeout(minuterie);
  minuterie = null;
  if (!seanceNotes) {
    return;
  }
  const texte = notes.value;
  const reponse = await api.runtime.sendNativeMessage(HOTE, { demande: "notes", ...seanceNotes, texte });
  if (reponse.erreur) {
    etat.textContent = `Non enregistré : ${reponse.erreur}`;
    return;
  }
  const r = reunions.find((x) => x.slug === seanceNotes.slug && x.date === seanceNotes.date);
  if (r) {
    r.notes = texte;
  }
  etat.textContent = `Enregistré à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
}

// À appeler avant de changer de séance ou de relire ~/todo, pour ne rien perdre
async function enregistrerSiBesoin() {
  if (minuterie) {
    await enregistrerNotes();
  }
}

function afficherNotes(r) {
  const memeSeance = seanceNotes?.slug === r.slug && seanceNotes?.date === r.date;
  // Pendant la frappe, ne pas écraser la zone (Teams change souvent l'URL de l'onglet, ce qui relit ~/todo)
  if (!memeSeance || document.activeElement !== notes) {
    notes.value = r.notes;
    etat.textContent = "";
  }
  seanceNotes = { slug: r.slug, date: r.date };
  blocNotes.hidden = false;
}

// Bouton et durée de l'enregistrement en cours ; sinon, transcription en cours pour la séance affichée
function afficherEnregistrement() {
  clearInterval(chrono);
  const r = reunions.find((x) => x.slug === menu.value);
  boutonEnregistrer.classList.toggle("actif", Boolean(enregistrement));
  if (!enregistrement) {
    boutonEnregistrer.textContent = "● Enregistrer";
    etatEnregistrement.textContent = r?.transcription ? "Transcription en cours…" : "";
    return;
  }
  const ailleurs = enregistrement.slug !== r?.slug;
  const majChrono = () => {
    const s = Math.floor((Date.now() - new Date(enregistrement.debut)) / 1000);
    const duree = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    boutonEnregistrer.textContent = `■ Arrêter · ${duree}`;
    etatEnregistrement.textContent = ailleurs ? `(${enregistrement.nom})` : "";
  };
  majChrono();
  chrono = setInterval(majChrono, 1000);
}

function afficher() {
  const r = reunions.find((x) => x.slug === menu.value);
  liste.replaceChildren();
  message.textContent = "";
  if (!r) {
    seance.textContent = "";
    blocNotes.hidden = true;
    seanceNotes = null;
    return;
  }
  afficherNotes(r);
  afficherEnregistrement();
  const date = new Date(`${r.date}T12:00`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  seance.textContent = `Prochaine séance : ${date}${r.heure ? ` à ${r.heure}` : ""}`;
  if (!r.points.length) {
    message.textContent = "Aucun point ouvert pour cette réunion.";
    return;
  }
  const plusieursProjets = new Set(r.points.map((p) => p.projet)).size > 1;
  for (const p of r.points) {
    const li = document.createElement("li");
    const id = document.createElement("span");
    id.className = "id";
    id.textContent = `#${p.id}`;
    const texte = document.createElement("span");
    texte.textContent = `${p.prio ? "★ " : ""}${p.texte}${p.doc ? " 📎" : ""}`;
    if (p.prio) {
      texte.className = "prio";
    }
    li.append(id, texte);
    if (plusieursProjets) {
      const projet = document.createElement("span");
      projet.className = "projet";
      projet.textContent = p.projet;
      li.append(projet);
    }
    if (p.doc) {
      // Document préparé pour le point (~/todo/docs/<id>.md), replié par défaut
      const details = document.createElement("details");
      const resume = document.createElement("summary");
      resume.textContent = p.doc.chemin;
      const contenu = document.createElement("pre");
      contenu.textContent = p.doc.texte;
      details.append(resume, contenu);
      li.append(details);
    }
    liste.append(li);
  }
}

async function urlActive() {
  const [onglet] = await api.tabs.query({ active: true, lastFocusedWindow: true });
  return onglet?.url ?? "";
}

// choisir : true pour reprendre la réunion par défaut (ouverture, changement d'onglet),
// false pour garder celle du menu (bouton ↻)
async function charger(choisir) {
  await enregistrerSiBesoin();
  let reponse;
  try {
    reponse = await api.runtime.sendNativeMessage(HOTE, { demande: "reunions" });
  } catch (e) {
    message.textContent = `Hôte natif injoignable (${e.message}). Lancer install.sh du dépôt claude-todo.`;
    return;
  }
  if (reponse.erreur) {
    message.textContent = reponse.erreur;
    return;
  }
  reunions = reponse.reunions;
  enregistrement = reponse.enregistrement;
  const avant = menu.value;
  menu.replaceChildren(...reunions.map((r) => new Option(r.nom, r.slug)));
  if (!reunions.length) {
    message.textContent = "Aucune réunion dans ~/todo/reunions.md.";
    return;
  }
  if (choisir || !reunions.some((r) => r.slug === avant)) {
    menu.value = reunionParDefaut(await urlActive()).slug;
  } else {
    menu.value = avant;
  }
  afficher();
}

menu.addEventListener("change", async () => {
  await enregistrerSiBesoin();
  afficher();
});
notes.addEventListener("input", () => {
  etat.textContent = "…";
  clearTimeout(minuterie);
  minuterie = setTimeout(enregistrerNotes, 800);
});
// Capture d'écran collée (Ctrl+V) : l'hôte l'enregistre dans reunions/<slug>/images/<date>/,
// et un lien Markdown vers l'image est inséré à la place du curseur
notes.addEventListener("paste", async (evenement) => {
  const image = [...evenement.clipboardData.files].find((f) => f.type.startsWith("image/"));
  if (!image || !seanceNotes) {
    return;
  }
  evenement.preventDefault();
  etat.textContent = "Enregistrement de la capture…";
  const url = await new Promise((resolve) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resolve(lecteur.result);
    lecteur.readAsDataURL(image);
  });
  const reponse = await api.runtime.sendNativeMessage(HOTE, {
    demande: "capture",
    ...seanceNotes,
    type: image.type,
    donnees: url.slice(url.indexOf(",") + 1),
  });
  if (reponse.erreur) {
    etat.textContent = `Capture non enregistrée : ${reponse.erreur}`;
    return;
  }
  const heure = new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  notes.setRangeText(`![capture ${heure}](${reponse.chemin})\n`, notes.selectionStart, notes.selectionEnd, "end");
  notes.dispatchEvent(new Event("input"));
});
boutonEnregistrer.addEventListener("click", async () => {
  const r = reunions.find((x) => x.slug === menu.value);
  if (!enregistrement && !r) {
    return;
  }
  boutonEnregistrer.disabled = true;
  const demande = enregistrement
    ? { demande: "arreter" }
    : { demande: "enregistrer", slug: r.slug, nom: r.nom }; // l'hôte le date du jour
  const reponse = await api.runtime.sendNativeMessage(HOTE, demande);
  boutonEnregistrer.disabled = false;
  if (reponse.erreur) {
    etatEnregistrement.textContent = reponse.erreur;
    return;
  }
  // Relire ~/todo : enregistrement en cours, ou transcription lancée
  await charger(false);
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    enregistrerSiBesoin();
  }
});
document.getElementById("copier").addEventListener("click", async () => {
  const r = reunions.find((x) => x.slug === menu.value);
  if (!r) {
    return;
  }
  await navigator.clipboard.writeText(`Voici mes notes de la réunion « ${r.nom} » du ${r.date} :\n\n${notes.value}`);
  etat.textContent = "Copié";
});
document.getElementById("actualiser").addEventListener("click", () => charger(false));
api.tabs.onActivated.addListener(() => charger(true));
api.tabs.onUpdated.addListener((_id, changement, onglet) => {
  if (changement.url && onglet.active) {
    charger(true);
  }
});
charger(true);
