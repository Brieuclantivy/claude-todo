// Clic sur l'icône de l'extension : ouvre la barre latérale (side panel Chrome, sidebar Firefox).
const api = globalThis.browser ?? chrome;

if (api.sidePanel) {
  api.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
} else {
  api.action.onClicked.addListener(() => api.sidebarAction.toggle());
}
