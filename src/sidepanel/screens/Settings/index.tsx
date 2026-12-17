import * as Tabs from '@radix-ui/react-tabs';
import General from './General';
import Profiles from './Profiles';
import { useStore } from '../../store';
import { ReflectionsLogo, REFLECTIONS_URL } from '../../components/PoweredBy';

const tab =
  'flex min-h-[32px] flex-1 items-center justify-center rounded-lg px-2 text-[13px] font-medium text-fg-muted transition-colors hover:text-fg data-[state=active]:bg-surface data-[state=active]:text-fg data-[state=active]:shadow-card';

export default function SettingsScreen() {
  const { settingsTab } = useStore();
  return (
    <Tabs.Root
      value={settingsTab}
      onValueChange={(v) => useStore.setState({ settingsTab: v as typeof settingsTab })}
      className="mx-auto max-w-4xl space-y-3"
    >
      <Tabs.List className="flex gap-0.5 rounded-xl bg-surface-2 p-1" aria-label="Settings sections">
        <Tabs.Trigger value="general" className={tab}>
          Connectors
        </Tabs.Trigger>
        <Tabs.Trigger value="preferences" className={tab}>
          General
        </Tabs.Trigger>
        <Tabs.Trigger value="profiles" className={tab}>
          Profiles
        </Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="general" className="focus-visible:outline-none">
        <General part="connectors" />
      </Tabs.Content>
      <Tabs.Content value="preferences" className="focus-visible:outline-none">
        <General part="general" />
      </Tabs.Content>
      <Tabs.Content value="profiles" className="focus-visible:outline-none">
        <Profiles />
      </Tabs.Content>
      <section
        aria-label="About"
        className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-1 pb-4 pt-3 text-xs text-fg-muted"
      >
        <span>R.Bug Assist {chrome.runtime.getManifest().version}</span>
        <span className="flex items-center gap-2">
          <span aria-hidden>Powered by</span>
          <a
            href={REFLECTIONS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-sm text-fg no-underline hover:opacity-80"
            aria-label="Powered by Reflections (opens reflectionsglobal.com in a new tab)"
            title="reflectionsglobal.com"
          >
            <ReflectionsLogo className="h-[18px] w-auto" />
          </a>
        </span>
      </section>
    </Tabs.Root>
  );
}
