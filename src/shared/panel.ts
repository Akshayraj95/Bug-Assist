// The side panel is enabled per tab, so it only shows on the tab it was opened for (not on every tab of the window).
import { sidePanelPath } from './constants';

/**
 * Enable R.Bug Assist's side panel for one tab and open it. Chrome only opens a side panel during a user gesture
 * (a click or a shortcut), so call this synchronously from the handler — never after an await. Both calls start
 * right away and Chrome runs them in order, so the panel is enabled for the tab before it opens.
 */
export function openPanelForTab(tabId: number): Promise<void> {
  void chrome.sidePanel.setOptions({ tabId, path: sidePanelPath(tabId), enabled: true });
  return chrome.sidePanel.open({ tabId });
}
