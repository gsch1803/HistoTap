/**
 * Display emoji for an event. Cross (✝️) is reserved for Christianity-related
 * prompts; other religions get a fitting mark (or a neutral place-of-worship).
 */

const CROSS = "✝️";
const PLACE_OF_WORSHIP = "🛐";

/**
 * @param {object} item
 * @returns {string}
 */
function haystack(item) {
  return [
    item?.id,
    item?.event,
    item?.hint,
    item?.subprompt,
    item?.story,
    item?.fromCandidate,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/**
 * @param {object} item
 * @returns {boolean}
 */
export function isChristianityPrompt(item) {
  const t = haystack(item);
  return /christian|christianity|jesus|christ\b|gospel|crucifix|luther|protestant|reformation|catholic|vatican|orthodox church|edict of milan|constantine/.test(
    t
  );
}

/**
 * Best-fit emoji when type is religion (or when a cross was mis-assigned).
 * @param {object} item
 * @returns {string}
 */
export function religionEmojiForItem(item) {
  const t = haystack(item);
  if (isChristianityPrompt(item)) return CROSS;
  if (/islam|muslim|hijra|muhammad|mecca|medina|quran|mosque|caliph/.test(t)) {
    return "🕌";
  }
  if (/buddh|buddha|bodhi|dharma|ashoka/.test(t)) return "🪷";
  if (/hindu|vedic|vedas|brahman|upanishad/.test(t)) return "🕉️";
  if (/juda|jewish|torah|hebrew|israelite|synagogue/.test(t)) return "✡️";
  if (/confuc|kongzi|kong fuzi/.test(t)) return "☯️";
  if (/daoism|taoism|dao\b|tao\b|laozi|lao tzu/.test(t)) return "☯️";
  if (/sikh/.test(t)) return "🪯";
  if (/shinto/.test(t)) return "⛩️";
  return PLACE_OF_WORSHIP;
}

/**
 * Emoji shown in results / share lines.
 * @param {object} item
 * @returns {string}
 */
export function displayEmoji(item) {
  const raw = String(item?.emoji || "").trim();
  const type = String(item?.type || "");

  if (type === "religion" || raw === CROSS) {
    // Never show a cross on non-Christian religion prompts.
    if (raw === CROSS && !isChristianityPrompt(item)) {
      return religionEmojiForItem(item);
    }
    if (type === "religion") {
      // Prefer a religion-aware mark; keep a non-cross author emoji when set.
      if (!raw || raw === CROSS) return religionEmojiForItem(item);
      if (isChristianityPrompt(item)) return CROSS;
      return raw;
    }
  }

  return raw;
}
