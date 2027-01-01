/* Compendium — Host entry (independent full-view AND right-hand side panel) */
(function () {
  'use strict';

  var openFullView = function () {
    if (typeof PluginAPI.showIndexHtmlAsView === 'function') {
      PluginAPI.showIndexHtmlAsView();
    }
  };

  // Super Productivity dispatches togglePluginPanel(pluginId) before calling onClick.
  // Leaving onClick as a no-op toggles ONLY the right-hand side panel without
  // navigating away from your task list or current view.
  if (typeof PluginAPI.registerSidePanelButton === 'function') {
    PluginAPI.registerSidePanelButton({
      label: 'Compendium',
      icon: 'article',
      onClick: function () {},
    });
  }

  // Left sidebar menu entry opens the full-page view automatically.
  // Optional keyboard shortcut also opens the full-page view.
  if (typeof PluginAPI.registerShortcut === 'function') {
    PluginAPI.registerShortcut({
      id: 'compendium-open',
      label: 'Open Compendium',
      onExec: openFullView,
    });
  }
})();
