import { describe, expect, it } from "vitest"
import { analyzeScriptProfile, isParagraphInTargetLanguage } from "../target-language-skip"

describe("target language skip", () => {
  const japanese = "新しいモデルを試してみたけど、日本語の要約がかなり自然になった。"

  it.each([
    ["今天试了下 DeepSeek V3.2 的 function calling，效果不错", "cmn", true],
    [japanese, "cmn", false],
    [japanese, "jpn", true],
    ["I met 张伟 at the office to discuss how to improve the product.", "cmn", false],
    ["오늘은 날씨가 좋아서 친구와 공원에 산책하러 갔어요.", "kor", true],
    ["This is a complete English sentence with enough words for reliable language detection.", "eng", true],
    ["Yes", "eng", false],
    ["12.34", "cmn", false],
    ["今天天氣不錯", "cmn-Hant", true],
    ["今日天氣好好", "yue", true],
  ] as const)("classifies %s targeting %s as skip=%s", (text, language, skip) => {
    expect(isParagraphInTargetLanguage(text, language)).toBe(skip)
  })

  it("counts East Asian characters and letter runs in reading units", () => {
    expect(analyzeScriptProfile("漢字 かな 한글 deux mots два слова عربي 123!")).toEqual({
      han: 2,
      kana: 2,
      hangul: 2,
      latinWords: 2,
      cyrillicWords: 2,
      otherWords: 1,
      total: 11,
    })
  })
})
