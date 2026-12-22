import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const htmlUrl = new URL('../../index.html', import.meta.url);
const cssUrl = new URL('../../styles.css', import.meta.url);
const heroCssUrl = new URL('../../home-team-hero.css', import.meta.url);
const scriptUrl = new URL('../../script.js', import.meta.url);
const homeAgendaUrl = new URL('../../agenda/js/main.js', import.meta.url);

async function homeHtml() {
  return readFile(htmlUrl, 'utf8');
}

function extractMeta(html, propertyOrName) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const tag = tags.find((item) => {
    const prop = item.match(/\bproperty=["']([^"']+)["']/i)?.[1];
    const name = item.match(/\bname=["']([^"']+)["']/i)?.[1];
    return prop === propertyOrName || name === propertyOrName;
  });
  return tag?.match(/\bcontent=["']([^"']*)["']/i)?.[1] || '';
}

function extractJsonLd(html) {
  const match = html.match(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(match, 'LocalBusiness JSON-LD must exist');
  return JSON.parse(match[1]);
}

test('home SEO head is explicit, local and share-ready', async () => {
  const html = await homeHtml();
  const title = html.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() || '';
  assert.equal(title, 'BC Estética Avançada | Beleza, Ciência e Cuidado em BH');
  assert.ok(title.length >= 30 && title.length <= 65);
  assert.match(html, /<link\s+rel=["']canonical["']\s+href=["']https:\/\/www\.bcesteticaavancada\.com\.br\/["']\s*\/?\s*>/i);
  assert.equal(extractMeta(html, 'og:title'), title);
  assert.ok(extractMeta(html, 'og:description').length >= 60);
  assert.equal(extractMeta(html, 'og:url'), 'https://www.bcesteticaavancada.com.br/');
  assert.equal(extractMeta(html, 'og:image'), 'https://www.bcesteticaavancada.com.br/assets/01-mel-perfil.jpg');
});

test('home follows the approved glamorous editorial structure without becoming content-heavy', async () => {
  const html = await homeHtml();
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] || '';
  assert.equal((html.match(/<h1\b/gi) || []).length, 1);
  assert.equal((main.match(/class=["'][^"']*home-(?:hero|signature|treatments|closing)["']/gi) || []).length, 4);
  assert.match(main, /id=["']inicio["']/i);
  assert.match(main, /id=["']diferenciais["']/i);
  assert.match(main, /id=["']tratamentos["']/i);
  assert.match(main, /id=["']cta-final["']/i);
  assert.match(main, /Atendimento personalizado/i);
  assert.match(main, /Resultados naturais/i);
  assert.match(main, /Tecnologia avançada/i);
  assert.match(main, /Segurança em primeiro lugar/i);
  assert.equal((main.match(/class=["'][^"']*home-treatment-card[^"']*["']/gi) || []).length, 3);
  assert.match(main, /Harmonização facial/i);
  assert.match(main, /Qualidade da pele/i);
  assert.match(main, /Tratamentos corporais/i);
  assert.match(main, /Sua melhor versão começa aqui/i);
  assert.doesNotMatch(main, /<video\b/i);
  assert.doesNotMatch(main, /data-video-src=/i);
});

test('treatment cards load illustrations lazily and target the right protocol', async () => {
  const [html, heroCss] = await Promise.all([homeHtml(), readFile(heroCssUrl, 'utf8')]);
  const images = html.match(/<img\b[^>]*class=["'][^"']*home-treatment-media[^"']*["'][^>]*>/gi) || [];
  assert.equal(images.length, 3, 'the three treatment cards must use real img elements');
  for (const image of images) {
    assert.match(image, /\bloading=["']lazy["']/i);
    assert.match(image, /\bdecoding=["']async["']/i);
    assert.match(image, /\balt=["']["']/i);
  }
  for (const [i, name] of ['flor', 'folha', 'ambar'].entries()) {
    assert.ok(images[i].includes('assets/essencia/' + name + '.webp'));
    assert.ok(images[i].includes('width="512" height="1024"'));
  }
  const protocols = await readFile(new URL('../../protocolos/index.html', import.meta.url), 'utf8');
  for (const id of ['harmonizacao-facial', 'hidratacao-qualidade', 'corpo']) {
    assert.ok(html.includes('href="protocolos/#' + id + '"'));
    assert.ok(protocols.includes('id="' + id + '"'));
  }
  assert.doesNotMatch(heroCss, /home-treatment-card--(?:facial|skin|body)\s*\{[^}]*background-image/is);
});

test('home LocalBusiness schema matches official clinic data', async () => {
  const html = await homeHtml();
  const schema = extractJsonLd(html);
  assert.equal(schema['@type'], 'LocalBusiness');
  assert.equal(schema.name, 'BC Estética Avançada');
  assert.equal(String(schema.telephone).replace(/\D/g, ''), '5531995184110');
  assert.match(schema.address?.streetAddress || '', /Rua Gávea, 358/);
  assert.equal(schema.address?.addressLocality, 'Belo Horizonte');
  assert.equal(schema.address?.addressRegion, 'MG');
  assert.ok(Array.isArray(schema.openingHoursSpecification));
  assert.deepEqual(schema.openingHoursSpecification.map(({ dayOfWeek, opens, closes }) => ({ dayOfWeek, opens, closes })), [
    { dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], opens: '09:00', closes: '12:00' },
    { dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], opens: '13:00', closes: '19:00' },
  ]);
});

test('home pairs the Essência signature and orchid with the BC team and booking links', async () => {
  const html = await homeHtml();
  assert.match(html, /assets\/logo-oficial\/bc-logo-estetica-avancada-flutuante\.webp/);
  assert.ok(html.includes('srcset="assets/essencia/assinatura.svg"'));
  assert.ok(html.includes('src="assets/essencia/essencia.webp"'));
  assert.match(html, /class="essencia-story"[\s\S]*?bc-estetica-equipe-hero-luxo-dourado\.webp" alt="Equipe da BC Estética Avançada"/);
  assert.match(html, /href=["']agenda\/["'][^>]*>Agende sua avaliação/i);
  assert.match(html, /href=["']agendamento\/#preAnamneseForm["'][^>]*>Faça sua pré-anamnese/i);
  assert.match(html, /href=["']procedimentos\/["']/i);
  assert.match(html, /home-team-hero\.css/i);
});

test('booking CTAs use agenda while explicit pre-anamnese links stay clinical', async () => {
  const html = await homeHtml();
  assert.match(html, /class=["']header-cta["'][^>]*href=["']agenda\/["'][^>]*>Agendar/i);
  assert.match(html, /href=["']agenda\/["'][^>]*><svg\b[^>]*aria-hidden="true"[\s\S]*?<\/svg>Agendar agora/i);
  assert.match(html, /href=["']agendamento\/#preAnamneseForm["'][^>]*>Faça sua pré-anamnese/i);
  assert.match(html, /<nav[\s\S]*?href=["']agendamento\/["'][^>]*>Agendamento<\/a>/i);
});

test('home exposes the full monthly calendar without private or occupied data', async () => {
  const html = await homeHtml();
  assert.match(html, /data-public-agenda/);
  for (const control of ['data-calendar', 'data-month-next', 'data-month-prev', 'data-procedure', 'data-professional', 'data-slots']) assert.ok(html.includes(control), control);
  assert.doesNotMatch(html, /data-home-agenda-start/);
  assert.doesNotMatch(html, /horário ocupado|cliente:|paciente:|nome da cliente/i);
  assert.doesNotMatch(html, /data-client|data-patient/i);
});

test('home reuses the public calendar controller and explicit booking confirmation', async () => {
  const [html, js] = await Promise.all([homeHtml(), readFile(homeAgendaUrl, 'utf8')]);
  assert.match(html, /src="agenda\/js\/main\.js\?v=/);
  assert.match(js, /createPublicAgendaApi/);
  assert.match(js, /getOverview\s*\(/);
  assert.match(js, /getProfessionals\s*\(/);
  assert.match(js, /getSlots\s*\(/);
  assert.match(js, /form\.addEventListener\(['"]submit['"]/);
  assert.doesNotMatch(js, /service_role|secret_key/i);
});

test('home preserves menu, WhatsApp, official address and GPS', async () => {
  const [html, css, heroCss, script] = await Promise.all([
    homeHtml(),
    readFile(cssUrl, 'utf8'),
    readFile(heroCssUrl, 'utf8'),
    readFile(scriptUrl, 'utf8'),
  ]);
  assert.match(html, /id=["']menuToggle["']/i);
  assert.match(html, /id=["']siteDrawer["']/i);
  assert.match(html, /href=["']https:\/\/wa\.me\/5531995184110["']/i);
  assert.match(html, /Rua Gávea, 358/i);
  assert.match(html, /Nova Suissa, Belo Horizonte/i);
  assert.match(html, /href=["']https:\/\/share\.google\/eh2hDmG6O5gNHK10i["']/i);
  assert.match(css, /overflow-x:\s*hidden/i);
  assert.match(heroCss, /\.essencia-arc img\s*\{[^}]*object-fit:cover/is);
  assert.match(heroCss, /@media\s*\(max-width:\s*760px\)/i);
  assert.match(heroCss, /\.site-header\s*\{[^}]*z-index:\s*220/is);
  assert.match(heroCss, /\.whatsapp-float\s*\{[^}]*z-index:\s*210/is);
  assert.match(html, /<script\s+src=["']script\.js\?v=20261222-essencia["']><\/script>/i);
  assert.match(html, /<script\s+type=["']module["']\s+src=["']agenda\/js\/main\.js\?v=[^"']+["']><\/script>/i);
  assert.ok(script.includes('window.BCMenuReady=true'));
});

test('home embeds the rich footer map while preserving the home footer guard', async () => {
  const [html, script] = await Promise.all([homeHtml(), readFile(scriptUrl, 'utf8')]);
  assert.match(html, /<footer\b[^>]*data-bc-footer=["']home["']/i);
  assert.match(html, /class=["'][^"']*bc-footer-map[^"']*["']/i);
  assert.match(html, /<iframe\b[^>]*src=["']https:\/\/www\.google\.com\/maps\?q=/i);
  assert.match(html, /Abrir no Google Maps/i);
  assert.match(script, /footer\[data-bc-footer=["']home["']\]/i);
});

test('mobile keeps the four differentiators readable in two columns', async () => {
  const [css, html] = await Promise.all([readFile(heroCssUrl, 'utf8'), homeHtml()]);
  assert.equal((html.match(/class="home-signature-item"/g) || []).length, 4);
  assert.match(css, /@media\(max-width:760px\)[\s\S]*?\.home-signature-grid\s*\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

test('the opening image has reserved space and the team photo loads below treatments', async () => {
  const html = await homeHtml();
  assert.match(html, /<img src="assets\/essencia\/essencia.webp"[^>]*width="1536" height="1024" fetchpriority="high"/);
  assert.ok(html.indexOf('id="tratamentos"') < html.indexOf('class="essencia-story"'));
  assert.match(html, /class="essencia-story"[\s\S]*?<img[^>]+loading="lazy"/);
});
