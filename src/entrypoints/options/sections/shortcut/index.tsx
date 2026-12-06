import { useAtom } from "jotai"
import { useId, useState } from "react"
import { i18n } from "#imports"
import { ShortcutKeyRecorder } from "@/components/shortcut-key-recorder"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFAULT_AUTO_TRANSLATE_SHORTCUT_KEY } from "@/utils/constants/translate"
import { normalizePageTranslationShortcut } from "@/utils/page-translation-shortcut"
import { SettingsGroup, SettingsRow, SettingsSection } from "../../components/settings-section"

/** Both rows would fire on the same keys; the config rejects that, so the section never writes it. */
function sameShortcut(a: string, b: string) {
  return !!a && !!b && normalizePageTranslationShortcut(a) === normalizePageTranslationShortcut(b)
}

/** Keyboard shortcuts, each named after the action it runs, as the popup names that action. */
export function ShortcutSection() {
  const [translateConfig, setTranslateConfig] = useAtom(configFieldsAtomMap.translate)
  const togglePageId = useId()
  const hoverId = useId()
  // Remounting a recorder drops the rejected shortcut it would otherwise keep showing.
  const [rejections, setRejections] = useState({ page: 0, hover: 0 })
  const pageShortcut = translateConfig.page.shortcut ?? DEFAULT_AUTO_TRANSLATE_SHORTCUT_KEY

  return (
    <SettingsSection id="shortcut" title={i18n.t("options.shortcut.title")}>
      <SettingsGroup>
        <SettingsRow
          label={i18n.t("options.shortcut.togglePage")}
          htmlFor={togglePageId}
          control={(
            <ShortcutKeyRecorder
              key={rejections.page}
              id={togglePageId}
              className="w-28 text-center"
              shortcutKey={pageShortcut}
              onChange={(shortcut) => {
                if (sameShortcut(shortcut, translateConfig.hover.shortcut))
                  return setRejections(count => ({ ...count, page: count.page + 1 }))
                void setTranslateConfig({ ...translateConfig, page: { ...translateConfig.page, shortcut } })
              }}
            />
          )}
        />
        <SettingsRow
          label={i18n.t("options.shortcut.hoverParagraph")}
          description={i18n.t("options.shortcut.hoverParagraphDescription")}
          htmlFor={hoverId}
          control={(
            <ShortcutKeyRecorder
              key={rejections.hover}
              id={hoverId}
              className="w-28 text-center"
              shortcutKey={translateConfig.hover.shortcut}
              onChange={(shortcut) => {
                if (sameShortcut(shortcut, pageShortcut))
                  return setRejections(count => ({ ...count, hover: count.hover + 1 }))
                void setTranslateConfig({ ...translateConfig, hover: { shortcut } })
              }}
            />
          )}
        />
      </SettingsGroup>
    </SettingsSection>
  )
}
