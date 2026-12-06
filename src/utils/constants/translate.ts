/*
 * Request pacing adapts to each service instead of being a setting (see
 * utils/request/pace.ts). A service Jiandao has not used yet starts at
 * INITIAL_REQUEST_RATE; after that it starts from the pace it has learned.
 */
export const INITIAL_REQUEST_RATE = 4
export const MIN_REQUEST_RATE = 0.5
/** A numerical guard only; a service's own 429s and timeouts set its real limit. */
export const MAX_REQUEST_RATE = 256
/** Requests may burst up to this many seconds' worth at the current rate. */
export const REQUEST_BURST_SECONDS = 4

/** Batch limits a service starts with. A service that loses paragraphs in a batch gets smaller batches. */
export const DEFAULT_MAX_CHARACTER_PER_BATCH = 1000
export const DEFAULT_MAX_ITEMS_PER_BATCH = 4

export const DEFAULT_AUTO_TRANSLATE_SHORTCUT_KEY = "Alt+E"
/** Translates or restores the paragraph under the pointer. */
export const DEFAULT_HOVER_TRANSLATE_SHORTCUT_KEY = "Alt+Q"
export const DEFAULT_TRANSLATION_SCOPE = "main" as const

/**
 * Paragraphs this far outside the viewport count as near it. Kept small so
 * a page only pays for what is about to be read.
 */
export const PRELOAD_MARGIN_PX = 150
export const PRELOAD_THRESHOLD = 0
/**
 * A paragraph must stay near the viewport this long before it is queued, so
 * paragraphs a fast scroll passes over send no request.
 */
export const SCROLL_DWELL_MS = 180
/**
 * A translated paragraph whose text the site changes, such as after a "Show
 * more" click, is checked again this long after the last change, so that a
 * burst of DOM writes gives one new translation.
 */
export const PARAGRAPH_UPDATE_DELAY_MS = 300
/**
 * Each further update of the same paragraph waits twice as long, up to this,
 * so that text the site keeps changing costs at most one request per wait.
 */
export const PARAGRAPH_UPDATE_MAX_DELAY_MS = 8000
