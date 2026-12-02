import {cleanName, displayPhone, phoneDigits} from './cadastro.js';

// Interpretação local do ensaio. Cada valor vem de texto explícito e pode ser corrigido no cartão.
export const exampleOrder = 'Maya, cadastra o Zé Maria, 33 anos, WhatsApp (31) 90000-0033. Ele quer 4 sessões de limpeza de pele e já pagou R$ 680 no Pix em 15/10/2026.';
const numberWords = {uma:1,um:1,duas:2,dois:2,'três':3,tres:3,quatro:4,cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10};
const questions = {
  name:'Qual é o nome do cliente?', phone:'Qual é o WhatsApp com DDD?',
  procedure:'Qual é o procedimento?', sessions:'Quantas sessões foram combinadas?',
  cents:'Qual foi o total que o cliente já pagou?', method:'Como foi o pagamento?', paidOn:'Em que dia foi o pagamento? Pode escrever dia, mês e ano.',
};
export function isPackageOrder(text) {
  return /\b(?:pagou|pag[oa]s?|recebi|recebimento)\b/iu.test(text) && /\b(?:cadast\p{L}*|acrescente?|acrescenta|cliente|sess[õoãa]?[oe]s|sessão|pacote)\b/iu.test(text);
}
function money(value) {
  if (!value) return;
  const term = value.trim();
  if (!/^\d{1,9}(?:,\d{1,2})?$|^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(term)) return;
  const [whole,fraction=''] = term.replaceAll('.','').split(',');
  const cents = Number(whole)*100 + Number(fraction.padEnd(2,'0'));
  if (Number.isSafeInteger(cents) && cents > 0) return cents;
}
function dateOf(s) {
  const match = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u);
  if (!match) {
    if (/\bhoje\b/iu.test(s)) return new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(new Date());
    return;
  }
  const [d,m,y]=match.slice(1).map(Number);
  const date = new Date(Date.UTC(y,m-1,d));
  if (date.getUTCFullYear() === y && date.getUTCMonth() === m-1 && date.getUTCDate() === d) return date.toISOString().slice(0,10);
}
function service(raw) {
  if (!raw) return;
  const end=raw.split(/\s+(?:e\s+(?:ele\s+|ela\s+)?(?:j[áa]\s+)?pagou|(?:ele|ela)\b|por\s+R\$|pelo\s+Pix|para\s+\d+\s+sess|e\s+(?:o\s+)?whats)|[,.;!?]/iu)[0].trim();
  if (end.length >= 2 && end.length <= 120 && /^[\p{L}\p{M}][\p{L}\p{M} '-]*$/u.test(end) && !/^(?:e|de|x|qual|tal)$/iu.test(end)) return end;
}
export function readPackage(text, previous={}, field) {
  const d={...previous};
  const s=text.trim();
  const n=s.match(/\bnome\s+(?:(?:dele|dela)\s+)?[eé:]\s+(.+)/iu) || s.match(/\b(?:cadast(?:ra(?:r)?|re)|acrescent[ae]|inclu[ai])\s+(?:(?:pra|para)\s+mim\s+)?(?:(?:o|a|um|uma)\s+)?(?:cliente\s+)?(.+)/iu);
  if (n || field==='name') {
    const raw=(n?.[1]||s).split(/[,.;!?\d(]|\s+(?:e(?:le|la)\s+|tem\s+|com\s+|de\s+\d|whats|telefone|pagou|j[áa]\s+|quer\s+)/iu)[0].trim();
    const name=cleanName(raw);
    if (name && !/^(?:esse|essa|este|esta|o|a|cliente)(?:\s|$)/iu.test(name)) d.name=name;
  }
  const phone=s.match(/\b(?:whats(?:app)?|telefone|celular|zap)\s*[:=]?\s*((?:\+\s*55\s*)?\(?\d{2}\)?\s*\d{4,5}[ .-]?\d{4})(?!\d)/iu);
  const ph=phoneDigits(phone?.[1] || (field==='phone' ? s : ''));
  if(ph) d.phone=ph;
  const age=s.match(/\b(\d{1,3})\s+anos\b/iu);
  if(age && +age[1]<=120) d.age=+age[1];
  const sessions=s.match(/\b(\d{1,3}|um[a]?|duas|dois|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez)\s+sess(?:ão|ões|ao|oes)\b/iu);
  const quantity=(sessions?.[1] || (field==='sessions' ? s : '')).toLowerCase();
  const qty=numberWords[quantity] || (/^\d{1,3}$/.test(quantity) ? Number(quantity) : 0);
  if(qty>0&&qty<=999)d.sessions=qty;
  const proc=s.match(/\bsess(?:ão|ões|ao|oes)\s+de\s+(.+)/iu)||s.match(/\bprocedimento\s+(?:de\s+|[eé]\s+)?(.+)/iu);
  const what=service(proc?.[1] || (field==='procedure'?s:''));
  if(what)d.procedure=what;
  const paymentText=s.match(/\b(?:pagou|recebi|pago)\b(.*)/iu)?.[0] || s;
  const amount=paymentText.match(/(?:R\$\s*|\b(?:pagou(?:\s+j[áa])?|recebi|valor\s+(?:[eé]\s+)?|pago\s+(?:foi\s+)?)\s*(?:R\$\s*)?)(\d+(?:\.\d{3})*(?:,\d{1,2})?)(?![\d,])/iu);
  const cents=money(amount?.[1] || (field==='cents'?s:''));
  const uncertain = /\b(?:n[ãa]o\s+(?:(?:foi|tinha|havia)\s+)?(?:pagou|pago|recebi)|vai\s+pagar|por\s+sess[ãa]o|cada\s+sess[ãa]o)\b/iu.test(s);
  if (uncertain) delete d.cents;
  else if (cents) d.cents=cents;
  const method=s.match(/\b(pix|dinheiro|cartão(?:\s+de\s+(?:crédito|débito))?|transferência)\b/iu);
  if(method)d.method=method[1].toLocaleLowerCase('pt-BR');
  const dated=paymentText.match(/\b(?:em|no dia|dia|data do pagamento(?: é)?)\s+(\d{1,2}\/\d{1,2}\/\d{4})/iu);
  const dates=paymentText.match(/\d{1,2}\/\d{1,2}\/\d{4}/gu) || [];
  const date=dates.length>1 ? undefined : dateOf(dated?.[1] || paymentText);
  if(date)d.paidOn=date;
  return d;
}
export function missingField(d) { return Object.keys(questions).find(k=>!d[k]); }
export function questionFor(d) { return questions[missingField(d)]; }
export function real(value) {return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(value/100);}
export function brDate(day) { return day?.split('-').reverse().join('/') || ''; }
export function packageFields(d) {
  const entries=[['Nome',d.name],['WhatsApp',displayPhone(d.phone)]];
  if (d.age != null) entries.push(['Idade informada',d.age+' anos']);
  entries.push(['Pacote',d.sessions+' '+(d.sessions===1?'sessão':'sessões')+' de '+d.procedure],
    ['Recebimento',real(d.cents)+' · '+(d.method==='pix'?'Pix':d.method)+' · '+brDate(d.paidOn)]);
  return entries;
}
