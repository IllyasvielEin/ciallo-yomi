import type { LangCodeISO6393 } from "@/definitions"
import { franc } from "franc"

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

const SCRIPT_UNITS_RE = /(?<han>\p{Script=Han})|(?<kana>[\p{Script=Hiragana}\p{Script=Katakana}ー])|(?<hangul>\p{Script=Hangul})|(?<latinWords>\p{Script=Latin}[\p{Script=Latin}\p{M}]*)|(?<cyrillicWords>\p{Script=Cyrillic}[\p{Script=Cyrillic}\p{M}]*)|(?<otherWords>(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Hangul}\p{Script=Latin}\p{Script=Cyrillic}])\p{L})+)/gu

export function analyzeScriptProfile(text: string): ScriptProfile {
  const profile: ScriptProfile = { han: 0, kana: 0, hangul: 0, latinWords: 0, cyrillicWords: 0, otherWords: 0, total: 0 }
  for (const { groups } of text.matchAll(SCRIPT_UNITS_RE)) {
    for (const script of Object.keys(groups!) as Exclude<keyof ScriptProfile, "total">[]) {
      if (groups![script]) {
        profile[script]++
        profile.total++
        break
      }
    }
  }
  return profile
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
 */
export function isParagraphInTargetLanguage(text: string, targetCode: LangCodeISO6393): boolean {
  if (targetCode !== "cmn" && targetCode !== "cmn-Hant" && targetCode !== "yue" && targetCode !== "jpn" && targetCode !== "kor") {
    return franc(text.trim()) === targetCode
  }

  const { han, kana, hangul, total } = analyzeScriptProfile(text)
  if (total === 0)
    return false
  if (targetCode === "jpn")
    return kana > 0 && han + kana >= total / 2
  if (targetCode === "kor")
    return hangul >= total / 2
  return kana === 0 && han >= total / 2
}
