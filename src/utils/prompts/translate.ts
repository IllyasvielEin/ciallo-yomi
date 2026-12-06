import type { Config } from "@/types/config/config"
import type { WebPagePromptContext } from "@/types/content"
import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "../constants/config"
import {
  DEFAULT_BATCH_TRANSLATE_PROMPT,
  DEFAULT_TRANSLATE_PROMPT,
  DEFAULT_TRANSLATE_SYSTEM_PROMPT,
  getTokenCellText,
  INPUT,
  TARGET_LANGUAGE,
  WEB_CONTENT,
  WEB_DESCRIPTION,
  WEB_SUMMARY,
  WEB_TITLE,
} from "../constants/prompt"

export interface TranslatePromptOptions<TContext = unknown> {
  isBatch?: boolean
  context?: TContext
}

export interface TranslatePromptResult {
  systemPrompt: string
  prompt: string
}

export function resolvePromptReplacementValue(value: string | null | undefined, fallback: string): string {
  return typeof value === "string" && value.trim() !== "" ? value : fallback
}

const PAGE_TOKENS = [WEB_TITLE, WEB_DESCRIPTION, WEB_CONTENT, WEB_SUMMARY].map(getTokenCellText)
const MARKDOWN_HEADING_RE = /^ {0,3}#{1,6}[ \t]+\S/

/**
 * Places the batch rules in a system prompt. For provider prefix caches
 * (DeepSeek and others match the longest identical prefix), the parts that
 * are the same on every page come first: the translation rules, then the
 * batch rules, then the first section that uses a page token
 * ({{webTitle}}, {{webDescription}}, {{webContent}}, {{webSummary}}) and
 * everything after it. A prompt without page tokens gets the rules appended.
 */
export function composeTranslateSystemPrompt(systemPrompt: string, isBatch: boolean): string {
  if (!isBatch)
    return systemPrompt

  const lines = systemPrompt.split("\n")
  const firstPageLine = lines.findIndex(line => PAGE_TOKENS.some(token => line.includes(token)))
  if (firstPageLine !== -1) {
    const heading = lines.slice(0, firstPageLine + 1).findLastIndex(line => MARKDOWN_HEADING_RE.test(line))
    const paragraph = lines.slice(0, firstPageLine).findLastIndex(line => !line.trim()) + 1
    const section = heading >= 0 ? heading : paragraph
    const rules = lines.slice(0, section).join("\n").trimEnd()
    const metadata = lines.slice(section).join("\n")
    return [rules, DEFAULT_BATCH_TRANSLATE_PROMPT.trimEnd(), metadata].filter(Boolean).join("\n\n")
  }

  return `${systemPrompt}

${DEFAULT_BATCH_TRANSLATE_PROMPT}`
}

export function getTranslatePromptFromConfig(
  translateConfig: Pick<Config["translate"], "customPromptsConfig">,
  targetLang: string,
  input: string,
  options?: TranslatePromptOptions<WebPagePromptContext>,
): TranslatePromptResult {
  const customPromptsConfig = translateConfig.customPromptsConfig
  const { patterns = [], promptId } = customPromptsConfig

  // Resolve system prompt and user prompt
  let systemPrompt: string
  let prompt: string

  if (!promptId) {
    // Use default prompts from constants
    systemPrompt = DEFAULT_TRANSLATE_SYSTEM_PROMPT
    prompt = DEFAULT_TRANSLATE_PROMPT
  }
  else {
    // Find custom prompt, fallback to default
    const customPrompt = patterns.find(pattern => pattern.id === promptId)
    systemPrompt = customPrompt?.systemPrompt ?? DEFAULT_TRANSLATE_SYSTEM_PROMPT
    prompt = customPrompt?.prompt ?? DEFAULT_TRANSLATE_PROMPT
  }

  systemPrompt = composeTranslateSystemPrompt(systemPrompt, options?.isBatch === true)

  // Build title and summary replacement values
  const title = resolvePromptReplacementValue(options?.context?.webTitle, "No title available")
  const description = resolvePromptReplacementValue(options?.context?.webDescription, "No description available")
  const contentText = resolvePromptReplacementValue(options?.context?.webContent, "No content available")
  const summary = resolvePromptReplacementValue(options?.context?.webSummary, "No summary available")

  // Replace tokens in both prompts
  const replaceTokens = (text: string) =>
    text
      .replaceAll(getTokenCellText(TARGET_LANGUAGE), targetLang)
      .replaceAll(getTokenCellText(INPUT), input)
      .replaceAll(getTokenCellText(WEB_TITLE), title)
      .replaceAll(getTokenCellText(WEB_DESCRIPTION), description)
      .replaceAll(getTokenCellText(WEB_CONTENT), contentText)
      .replaceAll(getTokenCellText(WEB_SUMMARY), summary)

  return {
    systemPrompt: replaceTokens(systemPrompt),
    prompt: replaceTokens(prompt),
  }
}

export async function getTranslatePrompt(
  targetLang: string,
  input: string,
  options?: TranslatePromptOptions<WebPagePromptContext>,
): Promise<TranslatePromptResult> {
  const config = await getLocalConfig() ?? DEFAULT_CONFIG
  return getTranslatePromptFromConfig(config.translate, targetLang, input, options)
}
