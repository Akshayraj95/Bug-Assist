// FR-24: create → attach → link orchestration with per-step status and idempotent retry.
// The created key is persisted before attachments so a retry (or SW restart) never creates the issue twice.
import { LIMITS } from '@/shared/constants';
import { JiraError } from '@/shared/errors';
import type { SubmitInput } from '@/shared/messages';
import type { AppProfile, Attachment, FieldMeta, SubmitResult, SubmitStepName } from '@/shared/types';
import { imageSize } from '@/shared/mediaSize';
import { base64ByteLength } from '@/shared/util';
import { fromB64 } from '../storage/crypto';
import type { JiraApi } from './api';
import { buildIssueFields, mapErrorsToForm, missingRequired } from './fields';
import { sectionKind } from './adf';
import { adfToWikiWithMedia, isMedia } from './wiki';

export interface SubmitDeps {
  api: Pick<JiraApi, 'createIssue' | 'addAttachment' | 'createLink'> &
    Partial<Pick<JiraApi, 'setDescriptionWiki'>>;
  meta: FieldMeta[];
  profile: AppProfile;
  siteUrl: string;
  onProgress?: (r: SubmitResult) => void;
  persist?: (submissionId: string, r: SubmitResult) => Promise<void>;
  /** Loads large attachments (screen recordings) stored in IndexedDB. */
  loadBlob?: (key: string) => Promise<Blob | undefined>;
  sleep?: (ms: number) => Promise<void>;
}

export interface ExtendedResult extends SubmitResult {
  uploaded: string[];
  linked: string[];
  /** Screenshots / recording are embedded under Actual Result in the description. */
  embedded?: boolean;
}

export function emptyResult(): ExtendedResult {
  return {
    steps: {
      validate: { status: 'pending' },
      create: { status: 'pending' },
      attach: { status: 'pending' },
      link: { status: 'pending' },
    },
    uploaded: [],
    linked: [],
  };
}

/** outward: the bug carries the link type's outward phrase (e.g. "blocks", "relates to") toward the story. */
export function linkKeys(direction: 'outward' | 'inward', bugKey: string, storyKey: string) {
  return direction === 'outward'
    ? { outwardKey: bugKey, inwardKey: storyKey }
    : { outwardKey: storyKey, inwardKey: bugKey };
}

export async function submitBug(input: SubmitInput, deps: SubmitDeps): Promise<ExtendedResult> {
  const prev = input.previous as ExtendedResult | undefined;
  const r: ExtendedResult = prev
    ? structuredClone({ ...emptyResult(), ...prev, uploaded: prev.uploaded ?? [], linked: prev.linked ?? [] })
    : emptyResult();
  delete r.fieldErrors;
  const emit = async () => {
    deps.onProgress?.(structuredClone(r));
    await deps.persist?.(input.submissionId, r);
  };
  const run = (s: SubmitStepName) => !input.onlyStep || input.onlyStep === s;
  const set = (
    s: SubmitStepName,
    status: SubmitResult['steps'][SubmitStepName]['status'],
    message?: string,
  ) => {
    r.steps[s] = { status, message };
  };
  const sleep = deps.sleep ?? ((ms: number) => new Promise((res) => setTimeout(res, ms)));

  // 1. Validate locally against createmeta.
  const attachmentNames = input.attachments.map((a) => a.fileName);
  const fields = buildIssueFields({
    projectKey: input.projectKey,
    issueTypeId: input.issueTypeId,
    draft: input.draft,
    profile: deps.profile,
    meta: deps.meta,
    assignee: input.assignee,
    customFields: input.customFields,
    adf: {
      sections: deps.profile.template.sections,
      attachmentNames,
      pageContext: input.pageContext,
      testerName: input.testerName,
    },
  });
  if (!r.issueKey) {
    set('validate', 'running');
    await emit();
    const missing = missingRequired(deps.meta, fields);
    if (Object.keys(missing).length) {
      set('validate', 'failed', 'Fill the required fields highlighted below.');
      r.fieldErrors = mapErrorsToForm(missing, deps.profile);
      await emit();
      return r;
    }
    set('validate', 'ok');
  }

  // 2. Create (never twice).
  if (!r.issueKey) {
    set('create', 'running');
    await emit();
    try {
      const created = await deps.api.createIssue(fields);
      r.issueKey = created.key;
      r.issueUrl = `${deps.siteUrl.replace(/\/+$/, '')}/browse/${created.key}`;
      set('create', 'ok');
      await emit(); // persisted before attachments
    } catch (e) {
      const je = e instanceof JiraError ? e : new JiraError(String(e));
      set('create', 'failed', je.message);
      if (je.fieldErrors) r.fieldErrors = mapErrorsToForm(je.fieldErrors, deps.profile);
      await emit();
      return r;
    }
  }
  const key = r.issueKey;

  // 3. Attachments (each retried up to 2 times).
  if (run('attach')) {
    const pending = input.attachments.filter((a) => !r.uploaded.includes(a.fileName));
    if (!pending.length) set('attach', input.attachments.length ? 'ok' : 'skipped');
    else {
      set('attach', 'running');
      await emit();
      const failures: string[] = [];
      for (const a of pending) {
        let data: Uint8Array<ArrayBuffer> | Blob;
        if (a.blobKey !== undefined) {
          // Recordings: no client-side cap (the Jira site's own attachment limit applies).
          const blob = await deps.loadBlob?.(a.blobKey);
          if (!blob) {
            failures.push(`${a.fileName} is no longer available — record again`);
            continue;
          }
          data = blob;
        } else {
          if (base64ByteLength(a.base64) > LIMITS.jiraAttachmentMaxBytes) {
            failures.push(`${a.fileName} is larger than 10 MB`);
            continue;
          }
          data = fromB64(a.base64);
        }
        let ok = false;
        let lastErr = '';
        for (let attempt = 0; attempt <= LIMITS.attachmentRetries && !ok; attempt++) {
          try {
            if (attempt) await sleep(500 * attempt);
            await deps.api.addAttachment(key, {
              fileName: a.fileName,
              mimeType: a.mimeType,
              bytes: data,
            });
            ok = true;
          } catch (e) {
            lastErr = e instanceof Error ? e.message : String(e);
          }
        }
        if (ok) r.uploaded.push(a.fileName);
        else failures.push(`${a.fileName}: ${lastErr}`);
        await emit();
      }
      set(
        'attach',
        failures.length ? 'failed' : 'ok',
        failures.length ? `Issue ${key} created; attachment failed. ${failures.join('; ')}` : undefined,
      );
    }
    // Screenshots and the recording go inline, right under Actual Result (best effort: they stay attached anyway).
    const media = input.attachments
      .filter((a) => isMedia(a.mimeType) && r.uploaded.includes(a.fileName))
      .map((a) => ({ name: a.fileName, ...mediaSizeOf(a) }));
    if (media.length && !r.embedded && deps.api.setDescriptionWiki && fields.description) {
      try {
        const wiki = adfToWikiWithMedia(fields.description as { content: unknown[] }, {
          afterHeading: (h) => sectionKind(h) === 'actual',
          media,
        });
        await deps.api.setDescriptionWiki(key, wiki);
        r.embedded = true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const prev = r.steps.attach.message;
        r.steps.attach.message = `${prev ? `${prev} ` : ''}Files are attached, but they couldn't be shown under Actual Result (${msg}).`;
      }
    }
    await emit();
  }

  // 4. Link to stories (each linked once; a retry only re-tries the ones that failed).
  if (run('link') && r.steps.link.status !== 'ok') {
    const stories = input.stories.filter((st) => st.key !== key);
    const pending = stories.filter((st) => !r.linked.includes(st.key));
    if (!stories.length) set('link', 'skipped');
    else if (!pending.length) set('link', 'ok');
    else {
      set('link', 'running');
      await emit();
      const failures: string[] = [];
      for (const st of pending) {
        try {
          const k = linkKeys(input.linkDirection, key, st.key);
          await deps.api.createLink(input.linkTypeName, k.inwardKey, k.outwardKey);
          r.linked.push(st.key);
        } catch (e) {
          failures.push(`${st.key}: ${e instanceof Error ? e.message : String(e)}`);
        }
        await emit();
      }
      set(
        'link',
        failures.length ? 'failed' : 'ok',
        failures.length
          ? `Issue ${key} created; ${failures.length === 1 ? 'a story link' : `${failures.length} story links`} failed. ${failures.join('; ')}`
          : undefined,
      );
    }
    await emit();
  }
  return r;
}

/** Pixel size of an attachment: read from the image bytes, or given by the panel (screen recording). */
function mediaSizeOf(a: Attachment): { width?: number; height?: number } {
  if (a.width && a.height) return { width: a.width, height: a.height };
  if (a.base64 && a.mimeType.startsWith('image/')) {
    try {
      return imageSize(fromB64(a.base64.slice(0, 256 * 1024))) ?? {}; // header only; a multiple of 4 chars
    } catch {
      return {};
    }
  }
  return {};
}
