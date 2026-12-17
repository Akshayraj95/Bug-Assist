import { registerAdapter } from './adapter';
import { anthropicAdapter } from './anthropic';
import { azureOpenAiAdapter, openAiAdapter } from './openai';

export function registerAllAdapters(): void {
  registerAdapter(openAiAdapter);
  registerAdapter(anthropicAdapter);
  registerAdapter(azureOpenAiAdapter);
}
