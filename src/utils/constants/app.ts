import { browser } from "#imports"

export const APP_NAME = "Ciallo Yomi"
const manifest = browser.runtime.getManifest()
export const EXTENSION_VERSION = manifest.version
