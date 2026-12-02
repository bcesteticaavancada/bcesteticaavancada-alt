export function phoneDigits(value = '') {
  const s = String(value).trim();
  if (!/^[+\d()\s.\-]+$/.test(s)) return '';
  let digits = s.replace(/\D/g, '');
  if (/^55\d{10,11}$/.test(digits)) digits = digits.slice(2);
  return /^[1-9]{2}(?:9\d{8}|[2-5]\d{7})$/.test(digits) ? '55' + digits : '';
}

export function displayPhone(value) {
  const digits = phoneDigits(value).slice(2);
  if (!digits) return '';
  return '(' + digits.slice(0, 2) + ') ' + digits.slice(2, -4) + '-' + digits.slice(-4);
}

export function cleanName(value = '') {
  const name = String(value).normalize('NFC').trim().replace(/\s+/g, ' ');
  return name.length <= 120 && /^(?=.*\p{L}.*\p{L})[\p{L}\p{M}]+(?:[-'’ ][\p{L}\p{M}]+)*$/u.test(name) ? name : '';
}

export function nameKey(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim().replace(/\s+/g, ' ');
}

const registration = /^(?:(?:[oóô]i?|ei|olá|oi)\s*[,!]?\s+)?(?:ma[iy]a\b[\s,:!-]*)?(?:(?:eu\s+)?(?:preciso|quero|queria|gostaria)(?:\s+(?:que\s+voc[êe]|de))?\s+|(?:por favor|pode)\s*[, ]\s*)?(?:cadast(?:ra(?:r|rmos)?|re|ro)|registr(?:a(?:r)?|e)|inclu(?:a|ir|i)|adicione)\b\s*(?:(?:pra|para)\s+mim\s+)?(?:(?:a|o|uma?|um)\s+)?(?:cliente\s+)?/iu;
const phoneLabel = /\b(?:whats(?:app)?|zap|telefone|fone|celular|contato)\b[\s:.,-]*(?:[eé]\s+)?/iu;
const otherTask = /\b(?:pagamento|pagou|recebi|recebimento|despesa|parcela|reais|pix|retorno|procedimento|exclu[ai]|apague|agende|consulta|lance|lança|também|tambem)\b/iu;

export function interpret(message, pending) {
  const s = message.trim();
  const command = registration.exec(s);
  if (otherTask.test(s)) return {unsupported: true};
  const name = pending?.name || '';
  const phone = pending?.phone || '';
  if (!command && name && !phone) {
    const number = phoneDigits(s.replace(/^.*?\b(?:whats(?:app)?|zap|telefone|fone|celular|DDD)\s*[:. -]*/iu, ''));
    return {name, phone: number, invalid: !number};
  }
  if (!command && pending && !name) return {name: cleanName(s), phone};
  if (!command) return {unsupported: true};
  const body = s.slice(command[0].length).replace(/[.!?]+$/u, '').trim();
  const label = phoneLabel.exec(body);
  const firstDigit = body.search(/[+\d(]/);
  const split = label ? label.index : firstDigit;
  const rawName = (split < 0 ? body : body.slice(0, split)).replace(/[,;:\s]+$/u, '').replace(/\s+(?:com|no|e|pelo|com o)$/iu, '');
  const numericPart = label ? body.slice(label.index + label[0].length) : firstDigit < 0 ? '' : body.slice(firstDigit);
  const number = phoneDigits(numericPart);
  return {name: cleanName(rawName), phone: number, invalid: Boolean(numericPart && !number)};
}
