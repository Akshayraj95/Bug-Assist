import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json';

// FR-1, SEC-3, SEC-4: Manifest V3 essentials from the PRD.
export default defineManifest((env) => ({
  manifest_version: 3,
  name: 'R.Bug Assist',
  short_name: 'R.Bug Assist',
  version: pkg.version,
  description: pkg.description,
  minimum_chrome_version: '116',
  icons: {
    '16': 'icons/icon16.png',
    '32': 'icons/icon32.png',
    '48': 'icons/icon48.png',
    '128': 'icons/icon128.png',
  },
  action: {
    default_title: 'R.Bug Assist — report a bug',
    default_icon: { '16': 'icons/icon16.png', '32': 'icons/icon32.png', '48': 'icons/icon48.png' },
  },
  // No side_panel.default_path: a default panel would show on every tab. The panel is enabled per tab when opened
  // (src/shared/panel.ts); its page is a build input in vite.config.ts.
  background: { service_worker: 'src/background/index.ts', type: 'module' },
  // desktopCapture: Chrome's tab/window/screen picker for screen recording.
  // identity: "Sign in with Atlassian" (Jira OAuth) opens Atlassian's consent page in a Chrome window.
  permissions: ['sidePanel', 'activeTab', 'storage', 'scripting', 'desktopCapture', 'identity'],
  // <all_urls> is only requested if the tester opts in after an activeTab capture failure.
  optional_host_permissions: ['https://*/*', '<all_urls>'],
  // E2E builds only (vite build --mode e2e): pre-grant hosts so tests need no permission prompts.
  ...(env.mode === 'e2e' ? { host_permissions: ['<all_urls>'] } : {}),
  commands: {
    _execute_action: { suggested_key: { default: 'Alt+Shift+B' }, description: 'Open R.Bug Assist' },
    'stop-recording': { suggested_key: { default: 'Alt+Shift+S' }, description: 'Stop the screen recording' },
  },
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'none'",
  },
  web_accessible_resources: [],
}));
