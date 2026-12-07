import { expect, test } from 'claude-code/testing'

const AVANT = `# TODO

## boutique

### Tâches
- [ ] #1 Ajouter le paiement en 3 fois (ajouté 2026-11-20)
- [ ] #2 Doc API (ajouté 2026-11-20)

### Questions client
- [ ] #3 Port offert dès 50 € ? (ajouté 2026-11-20) [prio] [échéance 2026-12-01]
`

const APRES = `# TODO

## boutique

### Tâches
- [ ] #1 Ajouter le paiement en 3 fois (ajouté 2026-11-20)
- [x] #2 Doc API (ajouté 2026-11-20) ✅ 2026-11-23

### Questions client
- [ ] #3 Port offert dès 50 € ? (ajouté 2026-11-20) [prio] [échéance 2026-12-01]
- [ ] #4 Retour après 30 jours ? (ajouté 2026-11-23)
  - ctx : commandes d'octobre
`

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

test('carte sous Skill(todo) et bandeau, sur chaque surface', async ($, on) => {
  let contenu = AVANT

  on('env.get', () => ({ value: '/h' }))
  on('fs.read', () => ({ value: contenu }))
  on('session.cwd', () => ({ value: '/p/boutique' }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: '/p/boutique\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('prompt.submit', (_, e) => e as never)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.register', () => ({ value: { tool: 'mcp__todo-affichage__afficher' } }))

  await $.session.start({ cwd: '/p/boutique', surface: 'vscode', isInteractive: true })

  // Le bandeau compte les entrées ouvertes du projet au démarrage
  for (const surface of SURFACES) {
    const band = await $.ui.mount({
      plugin: 'todo-affichage',
      surface,
      component: 'AbovePrompt',
      requestId: 'band',
      props: { hasSurvey: false, bodyColumns: 80 },
    } as never)
    expect(await band.find({ type: 'Text', text: /2 tâches · 1 point de réunion/ })).toBeDefined()
    await band.unmount()
  }

  await $.prompt.submit({ text: 'ajoute une question et coche la 2' } as never)
  const appel = await $.tool.call({ tool: 'Skill', skill: 'todo', tool_use_id: 'skill-1' } as never)
  void appel
  contenu = APRES
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      plugin: 'todo-affichage',
      surface,
      component: 'ToolUse',
      requestId: 'skill-1',
      props: {
        tool_use_id: 'skill-1',
        tool: 'Skill',
        input: { skill: 'todo' },
        isRunning: false,
        isErrored: false,
        isInterrupted: false,
      },
    } as never)

    expect(await ui.find({ type: 'Text', text: /📋 boutique/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /#4 Retour après 30 jours \?.*← ajoutée/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /#2 Doc API.*← faite/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /#3 Port offert dès 50 € \? PRIO 📅 2026-12-01/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /TÂCHES \(1\)/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /RÉUNION \(2\)/ })).toBeDefined()
    await ui.unmount()

    const band = await $.ui.mount({
      plugin: 'todo-affichage',
      surface,
      component: 'AbovePrompt',
      requestId: 'band',
      props: { hasSurvey: false, bodyColumns: 80 },
    } as never)
    expect(await band.find({ type: 'Text', text: /1 tâche · 2 points de réunion/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /#4/ })).toBeUndefined()

    // Un clic déplie la liste des entrées ouvertes, un second la replie
    await band.press({ key: 'basculer' })
    expect(await band.find({ type: 'Text', text: /▾ 📋 boutique/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /#1 Ajouter le paiement en 3 fois/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /#4 Retour après 30 jours \?/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /#3 Port offert dès 50 € \? PRIO 📅 2026-12-01/ })).toBeDefined()
    expect(await band.find({ type: 'Text', text: /#2 Doc API/ })).toBeUndefined()

    await band.press({ key: 'basculer' })
    expect(await band.find({ type: 'Text', text: /#4/ })).toBeUndefined()
    await band.unmount()
  }
})

const TOUS_PROJETS = `${APRES}
## appli-mobile

### Tâches
- [ ] #5 Mode hors ligne (ajouté 2026-11-23)
`

function ligneOutil(id: string, input: Record<string, unknown>) {
  return {
    plugin: 'todo-affichage',
    component: 'ToolUse',
    requestId: id,
    props: { tool_use_id: id, tool: 'mcp__todo-affichage__afficher', input, isRunning: false, isErrored: false, isInterrupted: false },
  }
}

test("l'outil afficher : liste de tous les projets et ordre du jour de réunion", async ($, on) => {
  on('env.get', () => ({ value: '/h' }))
  on('fs.read', () => ({ value: TOUS_PROJETS }))
  on('session.cwd', () => ({ value: '/p/boutique' }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: '/p/boutique\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: { tool: 'mcp__todo-affichage__afficher' } }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/p/boutique', surface: 'vscode', isInteractive: true })

  const todo = { vue: 'todo' }
  const liste = await $.tool.call({ tool: 'mcp__todo-affichage__afficher', tool_use_id: 'aff-1', ...todo } as never)
  expect(String((liste as { result?: unknown }).result)).toContain('appli-mobile #5 Mode hors ligne')

  const reunion = {
    vue: 'reunion',
    projet: 'BOUTIQUE',
    themes: [
      { titre: 'Livraison', points: [{ id: 3, texte: 'Faut-il offrir le port dès 50 € ?' }] },
      { titre: 'Retours', points: [{ id: 4, texte: 'Accepte-t-on un retour après 30 jours ?' }] },
    ],
  }
  await $.tool.call({ tool: 'mcp__todo-affichage__afficher', tool_use_id: 'aff-2', ...reunion } as never)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...ligneOutil('aff-1', todo), surface } as never)
    expect(await ui.find({ type: 'Text', text: /✅ TODO · 2 tâches · 2 points de réunion/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /📋 boutique/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /📋 appli-mobile/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /#2 Doc API/ })).toBeUndefined()
    await ui.unmount()

    const r = await $.ui.mount({ ...ligneOutil('aff-2', reunion), surface } as never)
    expect(await r.find({ type: 'Text', text: /🗓 Réunion — boutique · 2 points/ })).toBeDefined()
    expect(await r.find({ type: 'Text', text: /▌ Livraison/ })).toBeDefined()
    expect(await r.find({ type: 'Text', text: /PRIO Faut-il offrir le port dès 50 € \? 📅 2026-12-01 #3/ })).toBeDefined()
    expect(await r.find({ type: 'Text', text: /Accepte-t-on un retour après 30 jours \? #4/ })).toBeDefined()
    await r.unmount()
  }
})

const AVEC_REUNIONS = `# TODO

## boutique

### Tâches
- [ ] #1 Ajouter le paiement en 3 fois (ajouté 2026-11-20)

### Réunion
- [ ] #2 Entrepôt fermé fin décembre (ajouté 2026-11-23) [réunion pierre] [prio]
  - doc : docs/2.md
- [ ] #3 Point pour le daily (ajouté 2026-11-23) [réunion daily]
- [x] #4 Déjà traité (ajouté 2026-11-23) [réunion pierre] ✅ 2026-11-24

## appli-mobile

### Réunion
- [ ] #5 Valider les maquettes (ajouté 2026-11-24) [réunion pierre]
`

test('vue reunion par slug : points taggés de tous les projets, 📎, date', async ($, on) => {
  on('env.get', () => ({ value: '/h' }))
  on('fs.read', () => ({ value: AVEC_REUNIONS }))
  on('session.cwd', () => ({ value: '/p/boutique' }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: '/p/boutique\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: { tool: 'mcp__todo-affichage__afficher' } }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/p/boutique', surface: 'vscode', isInteractive: true })

  const reunion = { vue: 'reunion', reunion: 'pierre', nom: 'Point avec Pierre', date: '2026-11-26 14h' }
  const r1 = await $.tool.call({ tool: 'mcp__todo-affichage__afficher', tool_use_id: 'aff-r', ...reunion } as never)
  expect(String((r1 as { result?: unknown }).result)).toContain('Point avec Pierre, 2 point(s)')
  const todo = { vue: 'todo', projet: 'boutique' }
  await $.tool.call({ tool: 'mcp__todo-affichage__afficher', tool_use_id: 'aff-t', ...todo } as never)

  for (const surface of SURFACES) {
    const r = await $.ui.mount({ ...ligneOutil('aff-r', reunion), surface } as never)
    expect(await r.find({ type: 'Text', text: /🗓 Point avec Pierre · 2026-11-26 14h · 2 points/ })).toBeDefined()
    expect(await r.find({ type: 'Text', text: /PRIO Entrepôt fermé fin décembre 📎 #2/ })).toBeDefined()
    expect(await r.find({ type: 'Text', text: /Valider les maquettes #5/ })).toBeDefined()
    expect(await r.find({ type: 'Text', text: /#3/ })).toBeUndefined()
    expect(await r.find({ type: 'Text', text: /#4/ })).toBeUndefined()
    await r.unmount()

    const t = await $.ui.mount({ ...ligneOutil('aff-t', todo), surface } as never)
    expect(await t.find({ type: 'Text', text: /#2 Entrepôt fermé fin décembre 📎 PRIO 🗓 pierre/ })).toBeDefined()
    expect(await t.find({ type: 'Text', text: /RÉUNION \(2\)/ })).toBeDefined()
    await t.unmount()
  }
})
