/* Compendium — Host entry (full-page view + keyboard shortcut) */
(function () {
  'use strict';

  var openFullView = function () {
    if (typeof PluginAPI.showIndexHtmlAsView === 'function') {
      PluginAPI.showIndexHtmlAsView();
    }
  };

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
