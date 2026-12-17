// Plain-text <-> structured conversions for the profile editor. Pure — unit tested.
import type { AppProfile } from '@/shared/types';

const lines = (t: string) =>
  t
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export const toLines = (a: string[]) => a.join('\n');
export const fromLines = lines;

export const glossaryToText = (g: AppProfile['glossary']) =>
  g.map((x) => `${x.term}: ${x.meaning}`).join('\n');
export const textToGlossary = (t: string): AppProfile['glossary'] =>
  lines(t).map((l) => {
    const i = l.indexOf(':');
    return i < 0 ? { term: l, meaning: '' } : { term: l.slice(0, i).trim(), meaning: l.slice(i + 1).trim() };
  });

export const modulesToText = (m: AppProfile['modules']) =>
  m
    .map((x) => [x.name, x.jiraComponent ?? '', x.urlHint ?? ''].join(' | ').replace(/( \| )+$/, ''))
    .join('\n');
export const textToModules = (t: string): AppProfile['modules'] =>
  lines(t).map((l) => {
    const [name = '', jiraComponent, urlHint] = l.split('|').map((s) => s.trim());
    return { name, jiraComponent: jiraComponent || undefined, urlHint: urlHint || undefined };
  });

export const envsToText = (e: AppProfile['environments']) =>
  e.map((x) => `${x.name} | ${x.urlPattern}`).join('\n');
export const textToEnvs = (t: string): AppProfile['environments'] =>
  lines(t).map((l) => {
    const [name = '', urlPattern = ''] = l.split('|').map((s) => s.trim());
    return { name, urlPattern };
  });

export const mapToText = (m: Record<string, string>) =>
  Object.entries(m)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
export const textToMap = (t: string): Record<string, string> =>
  Object.fromEntries(
    lines(t)
      .map((l) => l.split('=').map((s) => s.trim()))
      .filter((p) => p[0] && p[1])
      .map((p) => [p[0]!, p[1]!]),
  );
