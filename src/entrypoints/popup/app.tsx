import { useAtom, useAtomValue } from "jotai"
import { i18n } from "#imports"
import { SegmentedControl } from "@/components/segmented-control"
import { useConfigReset } from "@/hooks/use-config-reset"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { featureProviderConfigAtom } from "@/utils/atoms/provider"
import { LanguageRow } from "./components/language-row"
import { PopupFooter } from "./components/popup-footer"
import { SetupPromptCard } from "./components/setup-prompt-card"
import { TranslateButton } from "./components/translate-button"
import { usePopupSync } from "./use-popup-sync"

/**
 * Display mode and translation scope, two choices side by side so the popup
 * stays short. Where a language's labels do not fit, the scope moves to its
 * own row instead of clipping them.
 */
function TranslateOptionsControls() {
  const [translateConfig, setTranslateConfig] = useAtom(configFieldsAtomMap.translate)

  return (
    <div className="flex flex-wrap gap-2">
      <SegmentedControl
        size="sm"
        className="min-w-fit flex-1 *:px-1"
        aria-label={i18n.t("popup.displayMode")}
        value={translateConfig.mode}
        options={[
          { value: "bilingual", label: i18n.t("popup.bilingual") },
          { value: "translationOnly", label: i18n.t("popup.translationOnly") },
        ]}
        onChange={mode => void setTranslateConfig({ mode })}
      />
      <SegmentedControl
        size="sm"
        className="min-w-fit flex-1 *:px-1"
        aria-label={i18n.t("popup.scope")}
        value={translateConfig.page.scope}
        options={[
          { value: "main", label: i18n.t("popup.scopeMain") },
          { value: "full", label: i18n.t("popup.scopeFull") },
        ]}
        onChange={scope => void setTranslateConfig({ page: { ...translateConfig.page, scope } })}
      />
    </div>
  )
}

/**
 * Popup layout reads top to bottom as one sentence: from this language, into
 * that language, shown this way, translate. When the chosen service has no
 * key yet, a card pointing to the settings page takes the action's place.
 */
export default function App() {
  usePopupSync()
  const providerConfig = useAtomValue(featureProviderConfigAtom("translate"))
  const needsApiKey = !!providerConfig && !providerConfig.apiKey?.trim()
  const configReset = useConfigReset()

  return (
    <div className="flex min-h-[300px] flex-col justify-between">
      <div className="flex flex-col gap-3.5 px-4 pt-4 pb-4">
        <LanguageRow muted={needsApiKey} />
        {needsApiKey
          ? <SetupPromptCard afterReset={configReset} />
          : (
              <>
                <TranslateOptionsControls />
                <TranslateButton />
              </>
            )}
      </div>
      <PopupFooter />
    </div>
  )
}
