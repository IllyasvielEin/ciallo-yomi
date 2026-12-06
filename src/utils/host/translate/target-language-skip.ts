import type { LangCodeISO6393 } from "@/definitions"

/**
 * Counts per script, in reading units: one Han, kana or Hangul character is
 * one unit, one run of Latin or Cyrillic letters (a word) is one unit, so a
 * Chinese sentence with a few English terms still counts as mostly Han.
 */
export interface ScriptProfile {
  han: number
  kana: number
  hangul: number
  latinWords: number
  cyrillicWords: number
  otherWords: number
  /** Sum of all the counts above. */
  total: number
}

/** TODO(track-a): implement. */
export function analyzeScriptProfile(_text: string): ScriptProfile {
  return { han: 0, kana: 0, hangul: 0, latinWords: 0, cyrillicWords: 0, otherWords: 0, total: 0 }
}

/**
 * Whether a paragraph is already in the target language, so translating it
 * would only cost a request. Decided locally, without the network:
 *
 * - Chinese targets (cmn, cmn-Hant, yue): Han is at least half of the units
 *   and the text has no kana, so Japanese is never skipped.
 * - jpn: kana present and Han + kana at least half of the units.
 * - kor: Hangul at least half of the units.
 * - Other targets: franc on texts long enough for it, skipping only when it
 *   returns exactly the target.
 *
 * TODO(track-a): implement. Until then nothing is skipped, as before.
 */
export function isParagraphInTargetLanguage(_text: string, _targetCode: LangCodeISO6393): boolean {
  return false
}
