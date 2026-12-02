// The input is 16 kHz mono. The cap applies per decoding window.
export function tokenLimit(frames) {
  const seconds = Math.min(20, frames / 16000);
  return Math.min(224, Math.ceil(seconds * 10) + 16);
}

export function hasUsableSpeech(text, frames) {
  if (typeof text !== 'string' || !text.trim()) return false;
  const normalized = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/^\s*[[（(]?\s*(?:musica|music|silencio|aplausos?|risos?)\s*[)）\]]?[.!…\s]*$/u.test(normalized)) return false;
  const words = normalized.match(/[\p{L}\p{N}]+/gu) || [];
  if (!words.length || words.length > 8 * frames / 16000 + 5) return false;
  // Four consecutive repetitions of a four-word phrase were observed in the synthetic trial.
  return !/(?:^| )((?:[^ ]+ ){3}[^ ]+)(?: \1){3}(?: |$)/u.test(words.join(' '));
}
