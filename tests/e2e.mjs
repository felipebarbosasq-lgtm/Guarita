#!/usr/bin/env node
/* Testes de ponta a ponta (Chromium/Playwright) com o ambiente local de tests/local-supabase.
   Uso: tests/local-supabase/setup.sh && node tests/local-supabase/server.mjs &  node tests/e2e.mjs
   Gera capturas de tela em tests/screens/. */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = process.env.SITE || 'http://127.0.0.1:8888';
const SHOTS = path.join(ROOT, 'tests/screens'); fs.mkdirSync(SHOTS, { recursive: true });
const FIX = '/tmp/guarita-fixtures'; fs.mkdirSync(FIX, { recursive: true });
let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) { passes++; console.log('  ✓ ' + msg); } else { fails++; console.log('  ✗ FALHOU: ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* fotos de teste geradas na hora (só para o imóvel de teste, apagado ao final) */
execFileSync('python3', ['-c', `
from PIL import Image, ImageDraw
for i,(w,h,c) in enumerate([(3000,2000,(40,90,140)),(2400,1600,(150,110,60)),(1600,2400,(60,120,80)),(4032,3024,(120,60,90))],1):
    im=Image.new('RGB',(w,h),c); d=ImageDraw.Draw(im)
    for k in range(0,w,200): d.line([(k,0),(k,h)],fill=(255,255,255),width=6)
    d.ellipse([w*.3,h*.3,w*.7,h*.7],fill=(230,200,120)); im.save('${FIX}/foto%d.jpg'%i,quality=90)
Image.new('RGB',(500,400),(0,0,0)).save('${FIX}/pequena.jpg')
open('${FIX}/texto.jpg','w').write('isto não é uma imagem')
`]);

// em ambientes com proxy de saída (HTTPS_PROXY), o navegador de teste usa o mesmo proxy para acessar o DWV
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch(PROXY ? { proxy: { server: PROXY, bypass: '127.0.0.1,localhost' } } : {});
const errors = [];
async function page(ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...ctxOpts });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${p.url()} → ${e.message}`));
  p.on('console', m => { if (m.type() === 'error' && !/favicon|formsubmit|google|ERR_NAME|ERR_INTERNET|ERR_CONNECTION|ERR_TUNNEL|net::ERR/i.test(m.text()) && !(p.url().startsWith('file:') && /Access to font at 'file:/.test(m.text())) && !p.__expectHttpErrors) errors.push(`${p.url()} → console: ${m.text()}`); });
  await p.addInitScript(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
  return { ctx, p };
}
const noHScroll = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

/* ================= 1. visualização local (file://, sem servidor, modo demonstração) ================= */
console.log('\n1. index.html aberto direto do disco (modo demonstração)');
{
  const { ctx, p } = await page();
  // simula um config.js sem banco (modo demonstração), mesmo que o projeto já esteja ligado ao Supabase real
  await ctx.addInitScript(() => { let c; Object.defineProperty(window, 'GUARITA_CONFIG', { configurable: true, get: () => c, set: v => { c = { ...v, supabaseUrl: '', supabaseAnonKey: '' }; } }); });
  await p.goto('file://' + path.join(ROOT, 'public/index.html'));
  await p.waitForSelector('#car .prop:not(.skel)');
  ok(await p.locator('.hero .slide').count() === 1 && await p.locator('#dots').count() === 0, 'abertura com uma única foto de capa');
  await p.evaluate(() => document.fonts.ready);
  ok(await p.evaluate(() => ['Cormorant Garamond', 'Jost', 'Oswald'].every(n => [...document.fonts].some(f => f.family.replace(/"/g, '') === n && f.status === 'loaded'))), 'fontes originais carregadas mesmo abrindo do disco');
  ok((await p.locator('.hero h1').textContent()).replace(/\s+/g, ' ').trim() === 'Imobiliária Guarita', 'título "Imobiliária Guarita" na abertura');
  ok((await p.locator('.slogan').innerText()) === 'A imobiliária da sua família.', 'slogan mantido');
  ok(await p.locator('.hero .cta a', { hasText: 'Ver imóveis' }).count() === 1 && await p.locator('.hero .cta a', { hasText: 'Falar com um especialista' }).count() === 1, 'dois botões originais');
  const loaded = await p.evaluate(() => [...document.querySelectorAll('.hero .slide img')].map(i => i.currentSrc.split('/').pop()));
  ok(loaded.every(s => /\.webp$/.test(s)) && !loaded.some(s => /eleganza|^skyline-(m-)?\d/.test(s)), 'sem fotos internas no banner: ' + loaded.join(', '));
  ok(await p.locator('#car .prop').count() === 1 && await p.locator('#car').evaluate(e => e.classList.contains('static')), 'um imóvel cadastrado → cartão fixo (sem carrossel girando um único cartão)');
  ok(await p.locator('text=Procura algo diferente?').count() === 0 && await p.locator('text=Sob medida').count() === 0, 'quadro "Procura algo diferente?/Sob medida" removido');
  const card = await p.locator('#car .prop').innerText();
  ok(/CENTRO · BALNEÁRIO CAMBORIÚ/i.test(card) && card.includes('Eleganza Tower') && card.includes('Apartamento 4200 · Rua 1101, 140') && card.includes('4 dormitórios, 2 suítes') && card.includes('3 vagas') && card.includes('140 m² privativos') && card.includes('R$ 7.519.000,00') && card.includes('14 fotos'), 'cartão com todos os dados originais');
  ok(await p.locator('[role=tab]').allInnerTexts().then(t => t.join('|')) === 'Comprar|Alugar|Anunciar meu imóvel', 'abas: Comprar | Alugar | Anunciar meu imóvel');
  const tw = await p.locator('[role=tab]').evaluateAll(t => t.map(x => Math.round(x.getBoundingClientRect().width)));
  ok(Math.max(...tw) - Math.min(...tw) <= 1, 'abas com larguras iguais ' + tw.join('/'));
  ok(await p.locator('#p-comprar input[value="Tanto faz"]').count() === 0 && await p.locator('#p-comprar input[name="Imóvel"]').count() === 2, 'botão "Tanto faz" removido; restam Na planta | Pronto');
  ok(await p.locator('text=Jefferson').count() === 0 && await p.locator('text=Jeferson Monteiro').count() >= 1 && !(await p.content()).includes('Jefferson'), 'nome Jeferson (um F) em todo o site, inclusive textos ocultos');
  // formulário Comprar
  await p.locator('#atendimento').scrollIntoViewIfNeeded();
  await p.click('#p-comprar button[type=submit]');
  ok(await p.locator('#p-comprar .err:not(:empty)').count() >= 5, 'Comprar valida campos obrigatórios (inclui Imóvel)');
  await p.fill('#c-nome', 'Maria Teste'); await p.fill('#c-wa', '47999998888'); await p.selectOption('#c-reg', 'Itapema'); await p.selectOption('#c-val', 'R$ 4 a 6 milhões');
  await p.click('#p-comprar label.chip:has-text("Pronto")'); await p.check('#p-comprar [name=consent]');
  await p.click('#p-comprar button[type=submit]');
  const opened = await p.evaluate(() => window.__opened[0] || '');
  const txt = decodeURIComponent(opened.split('text=')[1] || '');
  ok(opened.startsWith('https://wa.me/554791127088?') && txt.includes('Interesse: Compra') && txt.includes('Imóvel: Pronto') && txt.includes('WhatsApp: (47) 99999-8888'), 'Comprar envia pelo WhatsApp da Guarita');
  for (const [tab, tipo, fill] of [['#tab-alugar', 'Locação', async () => { await p.fill('#a-nome', 'João'); await p.fill('#a-wa', '4733334444'); await p.selectOption('#a-reg', 'Porto Belo'); await p.selectOption('#a-tipo', 'Casa'); await p.check('#p-alugar [name=consent]'); }],
    ['#tab-anunciar', 'Administração de imóvel para locação', async () => { await p.fill('#n-nome', 'Ana'); await p.fill('#n-wa', '47988887777'); await p.selectOption('#n-cid', 'Itapema'); await p.selectOption('#n-tipo', 'Apartamento'); await p.check('#p-anunciar [name=consent]'); }]]) {
    await p.locator(tab).evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await p.waitForTimeout(150); await p.click(tab); await p.waitForSelector(tab.replace('#tab-', '#p-') + ':not([hidden])'); const pid = tab.replace('#tab-', '#p-');
    await p.click(`${pid} button[type=submit]`);
    ok(await p.locator(`${pid} .err:not(:empty)`).count() >= 4, `${tipo}: valida antes de enviar`);
    await fill(); await p.click(`${pid} button[type=submit]`);
    const u = await p.evaluate(() => window.__opened[window.__opened.length - 1]);
    ok(decodeURIComponent(u).includes('Interesse: ' + tipo), `${tipo}: envia pelo WhatsApp`);
  }
  ok(await p.locator('input[type=email]').count() === 0, 'nenhum campo de e-mail nos formulários');
  // página do imóvel local
  await p.locator('#car .prop a.btn').click();
  await p.waitForSelector('#im:not([hidden])');
  ok(p.url().includes('imovel/index.html?i=eleganza-tower-apartamento-4200'), '“Ver imóvel” abre a página do imóvel (local)');
  ok((await p.locator('#im-nome').innerText()) === 'Eleganza Tower' && (await p.locator('#im-preco').innerText()).endsWith('R$ 7.519.000,00') && await p.locator('#im-opo:not([hidden])').count() === 0, 'página do imóvel com nome e preço');
  const wa = decodeURIComponent((await p.locator('#im-wa').getAttribute('href')).split('text=')[1]);
  ok(wa === 'Olá, Guarita Imobiliária! Gostaria de receber mais informações sobre o imóvel Eleganza Tower, apartamento 4200, referência GUA-0001.', 'WhatsApp do imóvel com nome e código: ' + wa);
  await p.click('#gal .g0'); await p.waitForSelector('#lb.on');
  ok(await p.locator('#tb button').count() === 14, 'galeria completa com 14 fotos');
  await p.keyboard.press('ArrowRight'); ok((await p.locator('#ln').innerText()) === '2 / 14', 'galeria navega pelo teclado');
  await p.keyboard.press('Escape');
  await ctx.close();
}

/* ================= 2. site publicado (servidor com regras do Netlify + banco) ================= */
console.log('\n2. Site com banco de dados (rotas do Netlify)');
{
  const { ctx, p } = await page();
  await p.goto(SITE + '/');
  await p.waitForSelector('#car .prop:not(.skel)');
  ok(await p.locator('#car .prop:not([aria-hidden])').count() === 1, 'carrossel carregado do banco');
  await p.locator('#car .prop a.btn').first().click();
  await p.waitForSelector('#im:not([hidden])');
  ok(new URL(p.url()).pathname === '/imovel/eleganza-tower-apartamento-4200', 'URL amigável /imovel/eleganza-tower-apartamento-4200');
  ok((await p.title()).startsWith('Eleganza Tower 4200'), 'título da página do imóvel');
  p.__expectHttpErrors = true; await p.goto(SITE + '/imovel/nao-existe'); await p.waitForSelector('#im-404:not([hidden])'); p.__expectHttpErrors = false;
  ok(true, 'imóvel inexistente mostra aviso');
  const sm = await (await p.request.get(SITE + '/sitemap.xml')).text();
  ok(sm.includes('/imovel/eleganza-tower-apartamento-4200'), 'sitemap lista os imóveis publicados');
  await ctx.close();
}

/* ================= 3. painel administrativo ================= */
console.log('\n3. Painel administrativo');
let novoSlug = '';
{
  const { ctx, p } = await page();
  p.on('dialog', d => d.accept());
  await p.goto(SITE + '/admin');
  ok(new URL(p.url()).pathname === '/admin/', '/admin redireciona para /admin/');
  await p.waitForSelector('#v-login:not([hidden])');
  ok(true, 'painel exige login');
  ok(await p.evaluate(() => ['v-boot', 'v-nocfg', 'v-login', 'v-denied', 'v-app', 'f-reset'].filter(id => getComputedStyle(document.getElementById(id)).display !== 'none').join()) === 'v-login', 'só a tela de login fica visível');
  const html = await (await p.request.get(SITE + '/')).text();
  ok(!/href="[^"]*admin/.test(html), 'painel não aparece na navegação pública');
  p.__expectHttpErrors = true; // as próximas etapas provocam recusas de propósito
  await p.fill('#l-email', 'admin@teste.local'); await p.fill('#l-pass', 'senha-errada'); await p.click('#f-login button[type=submit]');
  await p.waitForSelector('#l-err:not(:empty)'); ok((await p.locator('#l-err').innerText()).includes('incorretos'), 'senha errada é recusada');
  await p.fill('#l-email', 'intruso@teste.local'); await p.fill('#l-pass', 'senha-intruso-123'); await p.click('#f-login button[type=submit]');
  await p.waitForSelector('#v-denied:not([hidden])'); ok(true, 'usuário sem autorização é barrado');
  // mesmo burlando a tela, o banco recusa gravações do não-admin
  const forged = await p.evaluate(async () => {
    const c = window.GUARITA_CONFIG, s = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.includes('auth-token'))));
    const r = await fetch(c.supabaseUrl + '/rest/v1/imoveis', { method: 'POST', headers: { apikey: c.supabaseAnonKey, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: 'invasao', nome: 'Invasão', cidade: 'X' }) });
    const r2 = await fetch(c.supabaseUrl + '/rest/v1/imoveis', { method: 'POST', headers: { apikey: c.supabaseAnonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ slug: 'invasao2', nome: 'Invasão', cidade: 'X' }) });
    return [r.status, r2.status];
  });
  ok(forged[0] === 403 && forged[1] === 401, 'API recusa cadastro de não-admin (403) e de visitante (401): ' + forged);
  p.__expectHttpErrors = false;
  await p.click('#v-denied [data-logout]'); await p.waitForSelector('#v-login:not([hidden])');
  await p.fill('#l-email', 'admin@teste.local'); await p.fill('#l-pass', 'senha-admin-123'); await p.click('#f-login button[type=submit]');
  await p.waitForSelector('#v-app:not([hidden])'); await p.waitForSelector('#list .row');
  ok(await p.locator('#list .row').count() === 1, 'admin vê a lista de imóveis');
  await p.screenshot({ path: path.join(SHOTS, 'admin-lista.png') });

  // cadastro completo com fotos
  await p.click('#b-new');
  await p.fill('#e-nome', 'Residencial Teste Mar'); await p.fill('#e-tipo', 'Cobertura'); await p.fill('#e-complemento', '1801');
  await p.fill('#e-endereco', 'Avenida Atlântica, 1000'); await p.fill('#e-bairro', 'Barra Sul'); await p.fill('#e-cidade', 'Balneário Camboriú');
  await p.fill('#e-valor', '12.500.000,00'); await p.fill('#e-valor_anterior', '11.000.000'); await p.fill('#e-area_privativa', '320,5'); await p.fill('#e-area_total', '480');
  await p.fill('#e-dormitorios', '5'); await p.fill('#e-suites', '6'); await p.fill('#e-banheiros', '7'); await p.fill('#e-vagas', '4');
  await p.fill('#e-descricao', 'Cobertura de teste.\n\nSegundo parágrafo.'); await p.fill('#e-origem_captacao', 'ORIGEM-INTERNA-Proprietario-Sr-Joao');
  await p.fill('#e-proprietario_nome', 'Donoficticio Silvaprivado'); await p.selectOption('#e-proprietario_tipo', 'proprietario'); await p.fill('#e-proprietario_telefone', '4791234-5678');
  ok(await p.inputValue('#e-proprietario_telefone') === '(47) 91234-5678' && (await p.locator('#b-prop-wa').getAttribute('href')) === 'https://wa.me/5547912345678', 'contato do dono: máscara do telefone e atalho para o WhatsApp'); await p.fill('#e-caracteristicas', 'Vista para o mar\nPiscina privativa');
  await p.$eval('#e-publicado', el => { if (!el.checked) el.click(); });
  await p.click('#b-save');
  ok((await p.locator('#e-suites ~ .err').innerText()).includes('maior'), 'validação: suítes > dormitórios');
  ok((await p.locator('#e-valor_anterior ~ .err').innerText()).includes('maior que o valor atual'), 'validação: preço "de" precisa ser maior que o "por"');
  ok((await p.locator('#e-err').innerText()).length > 0, 'validação: não publica sem foto');
  await p.fill('#e-valor_anterior', '14.000.000'); await p.check('#e-oportunidade', { force: true });
  await p.fill('#e-suites', '3');
  await p.setInputFiles('#e-files', [`${FIX}/foto1.jpg`, `${FIX}/foto2.jpg`, `${FIX}/foto3.jpg`, `${FIX}/foto4.jpg`, `${FIX}/pequena.jpg`, `${FIX}/texto.jpg`]);
  await p.waitForFunction(() => document.querySelectorAll('#photos .ph-i').length === 4 && !document.querySelector('#photos .prog'), null, { timeout: 60000 });
  ok(await p.locator('#photos .ph-i').count() === 4, 'várias fotos de uma vez: 4 aceitas');
  const perr = await p.locator('#ph-err').innerText();
  ok(/pequena\.jpg: resolução baixa/.test(perr) && /texto\.jpg/.test(perr), 'fotos pequenas ou inválidas recusadas com aviso: ' + perr);
  // capa: escolher a 3ª foto (vertical) como capa
  await p.locator('#photos .ph-i').nth(2).locator('[data-p=cover]').click();
  ok(await p.locator('#photos .ph-i').first().locator('.cap').count() === 1, 'foto escolhida virou capa');
  await p.locator('#pv .prop').waitFor();
  ok((await p.locator('#pv .prop').innerText()).includes('R$ 12.500.000,00'), 'pré-visualização do cartão com valor formatado');
  ok(await p.locator('#pv .prop .opo').count() === 1 && (await p.locator('#pv .price s').innerText()) === 'R$ 14.000.000,00', 'pré-visualização mostra selo Oportunidade e preço "de" riscado');
  await p.click('#b-save');
  await p.waitForSelector('#toast.on');
  const t = await p.locator('#toast').innerText();
  ok(/Imóvel cadastrado \(GUA-\d{4}\)/.test(t), 'imóvel salvo com código automático: ' + t);
  novoSlug = await p.inputValue('#e-slug');
  ok(novoSlug.startsWith('residencial-teste-mar-cobertura-') && !novoSlug.includes('1801'), 'apartamento oculto por padrão: o link da página não revela o número (' + novoSlug + ')');
  ok((await p.locator('#lbl-unid').innerText()).includes('oculto') && !(await p.locator('#pv .prop').innerText()).includes('1801'), 'botão mostra "oculto" e a prévia não exibe o número');
  const saved = await p.evaluate(async () => (await (await fetch(document.querySelector('#pv img').src)).blob()).type);
  ok(saved === 'image/webp', 'fotos otimizadas em WebP');
  const dims = await p.evaluate(() => { const i = document.querySelector('#pv img'); return [i.naturalWidth, i.naturalHeight]; });
  ok(dims[0] <= 960 && Math.abs(dims[0] / dims[1] - 1600 / 2400) < .01, 'proporção original preservada (sem distorção): ' + dims);
  await p.screenshot({ path: path.join(SHOTS, 'admin-editor.png'), fullPage: true });

  // site público: selo e preço de/por no cartão e na página do imóvel
  {
    const pub = await ctx.newPage();
    await pub.goto(SITE + '/'); await pub.waitForSelector('#car .prop:not(.skel)');
    const card = pub.locator('#car .prop:not([aria-hidden])', { hasText: 'Residencial Teste Mar' });
    const opo = card.locator('.opo');
    ok(await opo.count() === 1 && (await opo.innerText()).toUpperCase().includes('OPORTUNIDADE'), 'site: cartão com a faixa "Oportunidade"');
    const st = await opo.evaluate(e => { const c = getComputedStyle(e); return [c.color, c.animationName, getComputedStyle(e.querySelector('i'), '::after').animationName]; });
    ok(st[0] === 'rgb(31, 24, 16)' && st[1] === 'opo' && st[2] === 'opo-ping', 'site: texto escuro (café da marca) e pulso discreto ' + st.join(' / '));
    const price = (await card.locator('.price').innerText()).replace(/\s+/g, ' ');
    ok(/De R\$ 14\.000\.000,00 Por R\$ 12\.500\.000,00/i.test(price) && await card.locator('.price s').count() === 1, 'site: "De R$ 14.000.000,00" riscado e "Por R$ 12.500.000,00": ' + price);
    ok(!(await card.innerText()).includes('1801'), 'site: cartão sem o número do apartamento oculto');
    const api = await pub.evaluate(async () => { const c = window.GUARITA_CONFIG, h = { apikey: c.supabaseAnonKey, Authorization: 'Bearer ' + c.supabaseAnonKey };
      const t = await fetch(c.supabaseUrl + '/rest/v1/imoveis?select=complemento', { headers: h }); const v = await (await fetch(c.supabaseUrl + '/rest/v1/imoveis_site?select=nome,complemento,endereco', { headers: h })).json();
      return [t.status, v.find(x => x.nome === 'Residencial Teste Mar')]; });
    ok(api[0] === 401 && api[1].complemento === null && api[1].endereco === 'Avenida Atlântica, 1000', 'banco: visitante não lê a tabela completa; a vitrine entrega o apartamento vazio e a rua com número (' + api[0] + ')');
    await pub.goto(SITE + '/imovel/' + novoSlug); await pub.waitForSelector('#im:not([hidden])');
    const visivel = await pub.evaluate(() => document.body.innerText + ' ' + document.title + ' ' + [...document.querySelectorAll('meta,script[type="application/ld+json"]')].map(m => m.content || m.textContent).join(' '));
    ok(!visivel.includes('1801') && visivel.includes('Avenida Atlântica, 1000'), 'página do imóvel: número do apartamento ausente do texto, título, prévia e dados para o Google; rua e número do prédio aparecem');
    const html = await (await pub.request.get(SITE + '/imovel/' + novoSlug)).text();
    ok(!html.includes('1801'), 'página entregue pelo servidor (prévia do WhatsApp/Google) sem o número do apartamento');
    const origemVaza = await pub.evaluate(async () => { const c = window.GUARITA_CONFIG, h = { apikey: c.supabaseAnonKey, Authorization: 'Bearer ' + c.supabaseAnonKey };
      const v = await (await fetch(c.supabaseUrl + '/rest/v1/imoveis_site?select=*', { headers: h })).text(); const pg = document.documentElement.outerHTML;
      return ['ORIGEM-INTERNA', 'Donoficticio', 'Silvaprivado', '91234', '912345678'].filter(x => v.includes(x) || pg.includes(x)); });
    ok(!origemVaza.length && !/ORIGEM-INTERNA|Donoficticio|91234/.test(html), 'origem e contato do dono não chegam ao site nem aos dados públicos' + (origemVaza.length ? ' (vazou: ' + origemVaza + ')' : ''));
    const waTxt = decodeURIComponent((await pub.locator('#im-wa').getAttribute('href')).split('text=')[1]);
    ok(!waTxt.includes('1801') && /referência GUA-\d{4}/.test(waTxt), 'WhatsApp do imóvel usa o código de referência no lugar do apartamento: ' + waTxt);
    ok(await pub.locator('#im-opo:not([hidden])').count() === 1 && await pub.locator('#gal .g0 .opo').count() === 1 && (await pub.locator('#im-preco s').innerText()) === 'R$ 14.000.000,00', 'página do imóvel: selo e preço de/por');
    await pub.screenshot({ path: path.join(SHOTS, 'oportunidade-imovel.png') });
    await pub.goto(SITE + '/'); await pub.waitForSelector('#car .prop:not(.skel)');
    await pub.evaluate(() => document.querySelectorAll('.rv').forEach(e => e.classList.add('in'))); await pub.locator('#imoveis').scrollIntoViewIfNeeded();
    await pub.mouse.move(700, 600); await sleep(1500);
    await pub.screenshot({ path: path.join(SHOTS, 'oportunidade-cartao.png') });
    await pub.close();
  }
  // ligar o botão: o número do apartamento passa a aparecer no site
  await p.locator('#e-mostrar_unidade').check({ force: true });
  ok((await p.locator('#lbl-unid').innerText()).includes('visível') && (await p.locator('#pv .prop').innerText()).includes('1801'), 'botão ligado: prévia mostra o número do apartamento');
  await p.click('#b-save'); await p.waitForSelector('#toast.on');
  {
    const pub = await ctx.newPage(); await pub.goto(SITE + '/'); await pub.waitForSelector('#car .prop:not(.skel)');
    ok((await pub.locator('#car .prop:not([aria-hidden])', { hasText: 'Residencial Teste Mar' }).innerText()).includes('Cobertura 1801'), 'site: com o botão ligado, o cliente vê "Cobertura 1801"');
    await pub.close();
  }
  await p.locator('#e-mostrar_unidade').uncheck({ force: true }); await p.click('#b-save'); await p.waitForSelector('#toast.on');
  novoSlug = await p.inputValue('#e-slug');
  ok(!novoSlug.includes('1801'), 'desligado de novo: volta a ficar oculto (' + novoSlug + ')');
  await p.reload(); await p.waitForSelector('#list .row'); await p.locator('#list .row', { hasText: 'Residencial Teste Mar' }).locator('[data-act=edit]').click();
  ok(await p.inputValue('#e-proprietario_nome') === 'Donoficticio Silvaprivado' && await p.inputValue('#e-proprietario_telefone') === '(47) 91234-5678' && await p.inputValue('#e-proprietario_tipo') === 'proprietario' && (await p.inputValue('#e-origem_captacao')).startsWith('ORIGEM-INTERNA'), 'painel: origem e contato do dono ficam salvos');
  // mais imóveis para testar o carrossel
  for (const [nome, cidade, valor] of [['Teste Dois', 'Itapema', '3.200.000'], ['Teste Três', 'Porto Belo', '2.100.000'], ['Teste Quatro', 'Itajaí', '1.800.000']]) {
    await p.click('#b-back'); await p.click('#b-new');
    await p.fill('#e-nome', nome); await p.fill('#e-cidade', cidade); await p.fill('#e-valor', valor); await p.fill('#e-dormitorios', '3'); await p.fill('#e-vagas', '2');
    await p.setInputFiles('#e-files', [`${FIX}/foto${1 + Math.floor(Math.random() * 4)}.jpg`]);
    await p.waitForFunction(() => document.querySelectorAll('#photos .ph-i').length === 1 && !document.querySelector('#photos .prog'), null, { timeout: 30000 });
    await p.$eval('#e-publicado', el => { if (!el.checked) el.click(); }); await p.click('#b-save'); await p.waitForSelector('#b-del:not([hidden])');
  }
  await p.click('#b-back');
  ok(await p.locator('#list .row').count() === 5, 'lista com 5 imóveis');
  // pesquisa
  await p.fill('#q', 'itapema'); ok(await p.locator('#list .row').count() === 1, 'pesquisa por cidade (sem acento)');
  await p.fill('#q', 'gua-0001'); ok(await p.locator('#list .row').count() === 1, 'pesquisa por código');
  await p.fill('#q', '');
  // reordenar
  const before = await p.locator('#list .row .nm b').allInnerTexts();
  await p.locator('#list .row').nth(2).locator('[data-act=up]').click(); await p.waitForSelector('#toast.on');
  const after = await p.locator('#list .row .nm b').allInnerTexts();
  ok(after[1] === before[2] && after[2] === before[1], 'reorganiza a ordem');
  // despublicar / destaque
  const quatro = p.locator('#list .row', { hasText: 'Teste Quatro' });
  await quatro.locator('[data-act=pub]').click(); await p.waitForFunction(() => [...document.querySelectorAll('#list .row')].some(r => r.innerText.includes('Teste Quatro') && r.querySelector('[data-act=pub]').getAttribute('aria-pressed') === 'false'));
  ok(true, 'despublicar pela lista');
  await p.reload(); await p.waitForSelector('#list .row');
  const after2 = await p.locator('#list .row .nm b').allInnerTexts();
  ok(JSON.stringify(after2) === JSON.stringify(after), 'ordem e dados persistem após recarregar');
  await ctx.close();
}

/* ================= 3b. importar do DWV pelo link de compartilhamento ================= */
console.log('\n3b. Importar do DWV');
{
  const r0 = await fetch(SITE + '/api/dwv', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto: 'https://lp.dwvapp.com.br/fd7d188224ef41db8d34048b105b2903' }) });
  ok(r0.status === 401, 'importação recusada para quem não está logado (' + r0.status + ')');
  const { ctx, p } = await page();
  await p.goto(SITE + '/admin/'); await p.waitForSelector('#v-login:not([hidden])');
  await p.fill('#l-email', 'admin@teste.local'); await p.fill('#l-pass', 'senha-admin-123'); await p.click('#f-login button[type=submit]');
  await p.waitForSelector('#list .row'); await p.click('#b-new');
  await p.fill('#dwv-texto', 'qualquer coisa'); await p.click('#b-dwv');
  ok((await p.locator('#dwv-err').innerText()).includes('lp.dwvapp.com.br'), 'avisa quando o texto não tem link do DWV');
  const msg = `*Unidade: Torre de Lyon*\n*Valor*: R$ 3.150.000,00\n\nRua Miguel Matte 252, Centro Bal. Camboriú/SC\n\nAtenciosamente,\nFernanda\n\n https://lp.dwvapp.com.br/fd7d188224ef41db8d34048b105b2903`;
  await p.fill('#dwv-texto', msg);
  const t0 = Date.now();
  await p.click('#b-dwv');
  await p.waitForFunction(() => /Importado do DWV|não/i.test(document.querySelector('#dwv-status').textContent + document.querySelector('#dwv-err').textContent), null, { timeout: 300000 });
  const st = await p.locator('#dwv-status').innerText(), er = await p.locator('#dwv-err').innerText();
  ok(!er && st.startsWith('✓ Importado do DWV'), 'importação concluída em ' + Math.round((Date.now() - t0) / 1000) + ' s: ' + (er || st.slice(0, 60)));
  const v = k => p.inputValue('#e-' + k);
  ok(await v('nome') === 'Torre de Lyon' && await v('complemento') === '102' && await v('tipo') === 'Apartamento' && await v('bairro') === 'Centro' && await v('cidade') === 'Balneário Camboriú' && await v('endereco') === 'Rua Miguel Matte, 252', 'nome, unidade, tipo, endereço, bairro e cidade preenchidos');
  ok(await v('valor') === '3.150.000,00' && await v('area_privativa') === '216,69' && await v('dormitorios') === '3' && await v('suites') === '3' && await v('banheiros') === '4' && await v('vagas') === '3', 'valor, área, dormitórios, suítes, banheiros e vagas preenchidos');
  const car = await v('caracteristicas');
  ok(car.includes('Churrasqueira') && car.includes('Piscina com 3 raias') && car.includes('Mobiliado e equipado'), 'características da unidade e do empreendimento');
  ok((await v('descricao')).startsWith('Apartamento no Torre de Lyon, no bairro Centro') && !(await v('descricao')).includes('102') && (await v('info_complementar')).includes('Condomínio: R$ 2.072,59'), 'descrição (sem o nº do apartamento) e condomínio montados');
  ok(!(await p.locator('#e-mostrar_unidade').isChecked()) && !(await v('slug')).includes('102'), 'importado do DWV já vem com o apartamento oculto (link: ' + await v('slug') + ')');
  const nf = await p.locator('#photos .ph-i').count();
  ok(nf === 49, 'todas as fotos do DWV importadas e otimizadas: ' + nf);
  ok((await p.content()).includes('Fernanda') === false || !(await v('descricao')).includes('Fernanda'), 'dados da corretora não entram no cadastro');
  await p.click('#b-save'); await p.waitForSelector('#b-del:not([hidden])');
  ok((await p.locator('#toast').innerText()).includes('Imóvel cadastrado'), 'imóvel importado salvo (não publicado)');
  const src = await p.locator('#pv img').getAttribute('src');
  ok(src.includes('/storage/v1/object/public/imoveis/'), 'fotos guardadas no armazenamento do site, não no DWV');
  await p.screenshot({ path: path.join(SHOTS, 'admin-importar-dwv.png'), fullPage: true });
  ok((await v('origem_captacao')).startsWith('Importado do DWV em') && (await v('origem_captacao')).includes('Construtora: CK') && (await v('origem_captacao')).includes('lp.dwvapp.com.br'), 'importação preenche a Origem do imóvel (data, construtora e link)');
  await p.click('#b-del'); await p.waitForSelector('#modal:not([hidden])'); await p.click('#m-yes');
  await p.waitForFunction(() => !document.querySelector('#s-list').hidden);
  ok(true, 'imóvel de teste importado excluído');
  // navegador que não consegue baixar direto do DWV (como pode acontecer no iPad): fotos vêm pelo próprio site
  await p.route('https://dwvimages.s3.amazonaws.com/**', r => r.abort());
  await p.click('#b-new'); await p.fill('#dwv-texto', msg); await p.click('#b-dwv');
  await p.waitForFunction(() => /Importado do DWV/.test(document.querySelector('#dwv-status').textContent) || document.querySelector('#dwv-err').textContent, null, { timeout: 300000 });
  ok(await p.locator('#photos .ph-i').count() === 49 && !(await p.locator('#ph-err').innerText()), 'download direto bloqueado: as 49 fotos chegam pelo caminho alternativo do site');
  await p.unroute('https://dwvimages.s3.amazonaws.com/**');
  await p.fill('#dwv-texto', msg); await p.click('#b-dwv'); await p.waitForSelector('#modal:not([hidden])'); await p.click('#m-yes');
  await p.waitForFunction(() => /Importado do DWV/.test(document.querySelector('#dwv-status').textContent) && !/Importando/.test(document.querySelector('#b-dwv').textContent), null, { timeout: 120000 });
  ok(await p.locator('#photos .ph-i').count() === 49, 'importar de novo não duplica as fotos já trazidas');
  await p.click('#b-back'); await p.waitForSelector('#modal:not([hidden])'); await p.click('#m-yes'); await p.waitForFunction(() => !document.querySelector('#s-list').hidden);
  await ctx.close();
}

/* ================= 4b. busca (lupa), regiões em carrossel e botão do WhatsApp ================= */
console.log('\n4b. Busca, regiões e WhatsApp');
for (const [label, opts] of [['computador', { viewport: { width: 1440, height: 900 } }], ['celular', { ...devices['iPhone 13'] }]]) {
  const { ctx, p } = await page(opts);
  await p.goto(SITE + '/'); await p.waitForSelector('#car .prop:not(.skel)');
  ok(await p.locator('#tb-q').isVisible(), `${label}: barra de busca visível no topo`);
  await p.fill('#tb-q', 'teste dois'); await p.press('#tb-q', 'Enter'); await sleep(900);
  ok((await p.locator('#car .prop:not([aria-hidden]) h3').allInnerTexts()).join('|') === 'Teste Dois' && (await p.locator('#busca-res').innerText()).includes('“teste dois”'), `${label}: busca por texto no topo filtra os imóveis`);
  await p.click('#busca-res [data-limpar]'); await sleep(300);
  ok(await p.inputValue('#tb-q') === '' && await p.locator('#car .prop:not([aria-hidden])').count() >= 4, `${label}: "Ver todos" limpa a busca por texto`);
  await p.selectOption('#busca-reg', 'itapema'); await sleep(300);
  const nomes = await p.locator('#car .prop:not([aria-hidden]) h3').allInnerTexts();
  ok(nomes.length === 1 && nomes[0] === 'Teste Dois' && (await p.locator('#busca-res').innerText()).replace(/\s+/g, ' ').includes('1 imóvel encontrado em Itapema'), `${label}: filtro Itapema mostra só os imóveis de Itapema`);
  await p.selectOption('#busca-reg', 'florida'); await sleep(300);
  const r = await p.locator('#busca-res').innerText();
  ok(await p.locator('#car').isHidden() && /Flórida/.test(r) && decodeURIComponent(await p.locator('#busca-res a.btn').getAttribute('href')).includes('procuro um imóvel em Flórida (EUA)'), `${label}: sem imóveis na Flórida, oferece falar com um especialista`);
  await p.click('#busca-res [data-limpar]'); await p.click('.busca-fin [data-fin=locacao]'); await sleep(300);
  ok(await p.locator('#car').isHidden() && (await p.locator('#busca-res').innerText()).includes('para alugar'), `${label}: filtro Alugar`);
  await p.click('.busca-fin [data-fin=venda]'); await sleep(300);
  ok(await p.locator('#car .prop:not([aria-hidden])').count() === 4, `${label}: filtro Comprar mostra os imóveis à venda`);
  await p.click('#busca-res [data-limpar]');
  // regiões
  const regs = await p.locator('#car-regs .reg-i:not([aria-hidden]) h3').allInnerTexts();
  ok(regs.length === 5 && regs.includes('Flórida'), `${label}: 5 regiões, incluindo a Flórida (ordem: ${regs.join(', ')})`);
  await p.locator('#car-regs').scrollIntoViewIfNeeded(); await p.mouse.move(2, 2); await sleep(1200); // mouse fora: o carrossel pausa com o mouse em cima
  const tx = () => p.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('#car-regs .car-track')).transform).m41);
  const a0 = await tx(); await sleep(1500); const a1 = await tx();
  ok(a1 > a0 + 10, `${label}: regiões rolam sozinhas da esquerda para a direita (${a0.toFixed(0)} → ${a1.toFixed(0)})`);
  const box = await p.locator('#car-regs .car-vp').boundingBox();
  if (opts.hasTouch) {
    const cdp = await ctx.newCDPSession(p); const y = box.y + box.height / 3, x0 = box.x + box.width * .8;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let k = 1; k <= 10; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 - k * 22, y }] }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await p.mouse.move(box.x + box.width * .7, box.y + box.height / 3); await p.mouse.down();
    for (let k = 1; k <= 10; k++) { await p.mouse.move(box.x + box.width * .7 - k * 25, box.y + box.height / 3); await sleep(16); }
    await p.mouse.up(); await p.mouse.move(5, 5);
  }
  await sleep(150); const a2 = await tx();
  ok(a2 < a1 - 80, `${label}: regiões também deslizam com ${opts.hasTouch ? 'o dedo' : 'o mouse'}`);
  // clicar na Flórida abre o atendimento com a região
  await p.evaluate(() => { const a = [...document.querySelectorAll('#car-regs [data-regiao="Flórida (EUA)"]')].find(x => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }) || document.querySelector('#car-regs .reg-i:not([aria-hidden]) [data-regiao="Flórida (EUA)"]'); a.click(); });
  await sleep(900);
  ok(await p.inputValue('#c-reg') === 'Flórida (EUA)', `${label}: cartão da Flórida abre o atendimento com "Flórida (EUA)"`);
  // botão verde 2 cm mais alto
  await p.evaluate(() => scrollTo(0, innerHeight * 2)); await sleep(500);
  const wb = await p.evaluate(() => innerHeight - document.querySelector('.wa').getBoundingClientRect().bottom);
  ok(wb >= 90 && wb <= 100, `${label}: botão do WhatsApp 2 cm mais alto (${wb.toFixed(0)} px da borda; antes 18 px)`);
  ok(await noHScroll(p), `${label}: sem rolagem horizontal`);
  await p.screenshot({ path: path.join(SHOTS, `busca-${label}.png`) });
  await p.goto(SITE + '/?regiao=itapema'); await p.waitForSelector('#car .prop:not(.skel)'); await sleep(400);
  ok((await p.locator('#car .prop:not([aria-hidden]) h3').allInnerTexts()).join() === 'Teste Dois', `${label}: link com ?regiao=itapema já abre filtrado`);
  await ctx.close();
}

/* ================= 4. carrossel com vários imóveis ================= */
console.log('\n4. Carrossel automático');
for (const [label, opts, per] of [['computador', { viewport: { width: 1440, height: 900 } }, 3], ['tablet', { viewport: { width: 820, height: 1180 }, hasTouch: true }, 2], ['celular', { ...devices['iPhone 13'] }, 1]]) {
  const { ctx, p } = await page(opts);
  await p.goto(SITE + '/#imoveis'); await p.waitForSelector('#car .prop:not(.skel)');
  await p.locator('#car').scrollIntoViewIfNeeded(); await sleep(400);
  const names = await p.locator('#car .prop:not([aria-hidden]) h3').allInnerTexts();
  ok(names.length === 4 && !names.includes('Teste Quatro'), `${label}: só imóveis publicados (${names.length})`);
  const vis = await p.evaluate(() => { const vp = document.querySelector('#car .car-vp').getBoundingClientRect(); return [...document.querySelectorAll('#car .prop')].filter(c => { const r = c.getBoundingClientRect(); return r.left >= vp.left - 2 && r.right <= vp.right + 2; }).length; });
  ok(Math.abs(vis - per) <= 1, `${label}: ${vis} cartão(ões) inteiros visíveis (esperado ~${per})`);
  const hs = await p.locator('#car .prop').evaluateAll(cs => [...new Set(cs.map(c => Math.round(c.getBoundingClientRect().height)))]);
  ok(hs.length === 1, `${label}: cartões padronizados com mesma altura ${hs}`);
  const tx = () => p.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('#car .car-track')).transform).m41);
  const a = await tx(); await sleep(1500); const b = await tx();
  ok(b > a + 10, `${label}: anda sozinho da esquerda para a direita (${a.toFixed(0)} → ${b.toFixed(0)})`);
  // gesto de arrastar
  const box = await p.locator('#car .car-vp').boundingBox();
  const c0 = await tx();
  if (opts.hasTouch) {
    const cdp = await ctx.newCDPSession(p);
    const y = box.y + box.height / 3, x0 = box.x + box.width * .8;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let k = 1; k <= 10; k++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 - k * 22, y }] }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await p.mouse.move(box.x + box.width * .7, box.y + box.height / 3); await p.mouse.down();
    for (let k = 1; k <= 10; k++) { await p.mouse.move(box.x + box.width * .7 - k * 25, box.y + box.height / 3); await sleep(16); }
    await p.mouse.up(); await p.mouse.move(5, 5);
  }
  await sleep(150);
  const c1 = await tx();
  ok(c1 < c0 - 60, `${label}: arrastar com ${opts.hasTouch ? 'o dedo' : 'o mouse'} move o carrossel (${c0.toFixed(0)} → ${c1.toFixed(0)})`);
  await sleep(700); const d0 = await tx(); await sleep(800); const d1 = await tx();
  ok(Math.abs(d1 - d0) < 3, `${label}: pausa depois da interação`);
  await sleep(4200); const e0 = await tx(); await sleep(1000); const e1 = await tx();
  ok(e1 > e0 + 5, `${label}: retoma o movimento sozinho`);
  if (label === 'computador') {
    const n0 = await tx(); await p.click('#car .car-next'); await sleep(900); const n1 = await tx();
    ok(n1 < n0 - 200, 'setas discretas navegam');
    const w0 = await tx(); await p.mouse.move(box.x + 200, box.y + 100); await p.mouse.wheel(300, 0); await sleep(100); const w1 = await tx();
    ok(w1 < w0 - 100, 'rolagem horizontal do touchpad navega');
    // loop sem saltos: o deslocamento fica sempre dentro da faixa e nunca há espaço vazio
    const gaps = await p.evaluate(async () => { const vp = document.querySelector('#car .car-vp').getBoundingClientRect(); let bad = 0; for (let k = 0; k < 40; k++) { await new Promise(r => setTimeout(r, 50)); const cs = [...document.querySelectorAll('#car .prop')].map(c => c.getBoundingClientRect()); if (!cs.some(r => r.left <= vp.left + 1) || !cs.some(r => r.right >= vp.right - 1)) bad++; } return bad; });
    ok(gaps === 0, 'loop infinito sem espaços vazios');
    const vb = await p.evaluate(() => { const vp = document.querySelector('#car .car-vp').getBoundingClientRect(); const a = [...document.querySelectorAll('#car .prop a.btn')].find(x => { const r = x.getBoundingClientRect(); return r.left > vp.left + 40 && r.right < vp.right - 40; }); a.dataset.alvo = '1'; return a.closest('.prop').hasAttribute('aria-hidden'); });
    await p.mouse.move(box.x + box.width / 2, box.y + 40); await sleep(1500); // mouse sobre o carrossel: ele desacelera e para
    await p.click('#car a[data-alvo]');
    await p.waitForURL(/\/imovel\//); ok(true, `clique em "Ver imóvel" no carrossel abre a página (cartão ${vb ? 'cópia do loop' : 'original'})`);
  }
  ok(await noHScroll(p), `${label}: sem rolagem horizontal`);
  await ctx.close();
}
// movimento reduzido
{
  const { ctx, p } = await page({ reducedMotion: 'reduce' });
  await p.goto(SITE + '/'); await p.waitForSelector('#car .prop:not(.skel)'); await p.locator('#car').scrollIntoViewIfNeeded();
  const t = () => p.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('#car .car-track')).transform).m41);
  const a = await t(); await sleep(1500); const b = await t();
  ok(Math.abs(a - b) < 1, 'movimento reduzido: carrossel não anda sozinho');
  const anim = await p.evaluate(() => getComputedStyle(document.querySelector('.slide.on img')).animationName);
  ok(anim === 'none', 'movimento reduzido: sem zoom no banner');
  const opoAnim = await p.evaluate(() => { const e = document.querySelector('#car .opo'); return e ? getComputedStyle(e).animationName : 'none'; });
  ok(opoAnim === 'none', 'movimento reduzido: selo Oportunidade sem pulsar');
  await ctx.close();
}

/* ================= 5. banner ================= */
console.log('\n5. Banner de capa');
{
  const { ctx, p } = await page();
  await p.goto(SITE + '/');
  await p.waitForFunction(() => [...document.querySelectorAll('.hero .slide img')].every(i => i.complete && i.naturalWidth));
  const src0 = await p.evaluate(() => document.querySelector('.slide.on img').currentSrc); await sleep(7000);
  ok(await p.evaluate(() => document.querySelector('.slide.on img').currentSrc) === src0 && await p.locator('.slide').count() === 1, 'capa fixa (uma foto, sem troca)');
  ok(await p.evaluate(() => getComputedStyle(document.querySelector('.slide.on img')).animationName) === 'kb', 'zoom cinematográfico discreto ativo');
  ok(await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.hero')).borderTopLeftRadius) > 10), 'capa com cantos arredondados (estilo minimalista)');
  await ctx.close();
}

/* ================= 5b. idiomas ================= */
console.log('\n5b. Idiomas (Português, English, Español)');
{
  const { ctx, p } = await page({ viewport: { width: 1440, height: 900 } });
  await p.goto(SITE + '/'); await p.waitForSelector('#car .prop:not(.skel)');
  ok(await p.evaluate(() => document.documentElement.lang) === 'pt-BR' && (await p.locator('.lang-cur b').innerText()) === 'PT', 'português por padrão');
  await p.click('#lang summary'); await p.click('[data-lang=en]'); await p.waitForLoadState('load'); await p.waitForSelector('#car .prop:not(.skel)');
  ok(await p.evaluate(() => document.documentElement.lang) === 'en' && (await p.locator('.lang-cur b').innerText()) === 'EN', 'inglês escolhido e lembrado');
  ok((await p.locator('#nv a[href="#imoveis"]').innerText()) === 'Properties' && (await p.locator('.slogan').innerText()) === 'The real estate agency for your family.', 'menu e slogan em inglês');
  const c = await p.locator('#car .prop').first().innerText();
  ok(/View property/.test(c) && /bedrooms|parking|private area/.test(c), 'cartões em inglês (dados do cadastro preservados)');
  ok(await p.getAttribute('#tb-q', 'placeholder') === 'Beach, neighborhood, building…', 'busca do topo em inglês');
  await p.selectOption('#busca-reg', 'florida'); await sleep(300);
  ok(decodeURIComponent(await p.locator('#busca-res a.btn').getAttribute('href')).includes('procuro um imóvel em Flórida (EUA)'), 'mensagem do WhatsApp continua em português');
  ok(await p.locator('#c-reg option', { hasText: 'Florida (USA)' }).getAttribute('value') === 'Flórida (EUA)', 'opções do formulário enviam o valor em português');
  await p.click('#lang summary'); await p.click('[data-lang=es]'); await p.waitForLoadState('load');
  ok((await p.locator('#nv a[href="#imoveis"]').innerText()) === 'Inmuebles' && await p.evaluate(() => document.documentElement.lang) === 'es', 'espanhol');
  await p.goto(SITE + '/imovel/' + novoSlug); await p.waitForSelector('#im:not([hidden])');
  ok((await p.locator('#nv a[href$="#imoveis"]').innerText()) === 'Inmuebles' && await p.getAttribute('#im-specs', 'aria-label') === 'Ficha técnica' && (await p.locator('#im-wa').innerText()).includes('WhatsApp'), 'página do imóvel em espanhol');
  await p.click('#lang summary'); await p.click('[data-lang=pt]'); await p.waitForLoadState('load');
  ok(await p.evaluate(() => document.documentElement.lang) === 'pt-BR', 'volta ao português');
  ok(await noHScroll(p), 'sem rolagem horizontal');
  await ctx.close();
}

/* ================= 5c. ícone e aplicativo ================= */
console.log('\n5c. Ícone e tela de início');
{
  const { ctx, p } = await page();
  for (const [url, man, start] of [[SITE + '/', '/manifest.webmanifest', '/'], [SITE + '/admin/', '/admin/manifest.webmanifest', '/admin/']]) {
    await p.goto(url);
    const tags = await p.evaluate(() => ({ apple: document.querySelector('link[rel=apple-touch-icon]')?.href, man: document.querySelector('link[rel=manifest]')?.href, ico: document.querySelector('link[rel=icon]')?.href }));
    ok(tags.man && new URL(tags.man).pathname === man, `${start}: manifesto ligado (${man})`);
    const m = await (await p.request.get(tags.man)).json();
    ok(m.start_url === start && m.display === 'standalone' && m.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'), `${start}: abre como aplicativo, com ícones para Android`);
    for (const u of [tags.apple, tags.ico, ...m.icons.map(i => new URL(i.src, url).href)]) {
      const r = await p.request.get(u); ok(r.ok() && /image/.test(r.headers()['content-type'] || ''), `${start}: ícone disponível ${new URL(u).pathname}`);
    }
  }
  await ctx.close();
}

/* ================= 6. responsividade e capturas ================= */
console.log('\n6. Responsividade');
const VIEWS = [['desktop-1920', { viewport: { width: 1920, height: 1080 } }], ['desktop-4k', { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 }], ['notebook-1366', { viewport: { width: 1366, height: 768 } }],
  ['tablet-ipad', devices['iPad (gen 7)']], ['iphone-13', devices['iPhone 13']], ['android-pixel7', devices['Pixel 7']], ['android-pequeno-360', { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }]];
for (const [name, opts] of VIEWS) {
  const { ctx, p } = await page({ ...opts, reducedMotion: 'reduce' });
  await p.goto(SITE + '/'); await p.waitForSelector('#car .prop:not(.skel)');
  await p.waitForFunction(() => document.querySelector('.slide.on img').complete);
  const src = await p.evaluate(() => document.querySelector('.slide.on img').currentSrc.split('/').pop());
  const mobile = (opts.viewport.width / opts.viewport.height) <= .8;
  ok(mobile ? src.includes('-m-') : !src.includes('-m-'), `${name}: foto ${mobile ? 'vertical' : 'horizontal'} adequada (${src})`);
  ok(await noHScroll(p), `${name}: sem rolagem horizontal`);
  const overlap = await p.evaluate(() => { const h = document.querySelector('.hero h1').getBoundingClientRect(), b = document.querySelector('.hero .cta').getBoundingClientRect(), s = document.querySelector('.slogan').getBoundingClientRect(); return h.bottom <= s.top + 1 && s.bottom <= b.top + 1 && b.bottom <= innerHeight; });
  ok(overlap, `${name}: título, slogan e botões sem sobreposição e dentro da tela`);
  const small = await p.evaluate(() => [...document.querySelectorAll('a.btn, button.btn, .chip span, .tab, .burger')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 40).length);
  ok(small === 0, `${name}: botões com área de toque ≥ 40 px`);
  await p.screenshot({ path: path.join(SHOTS, `${name}-inicio.png`) });
  await p.evaluate(() => { document.querySelectorAll('.rv').forEach(e => e.classList.add('in')); });
  await p.locator('#imoveis').scrollIntoViewIfNeeded(); await sleep(200);
  await p.screenshot({ path: path.join(SHOTS, `${name}-imoveis.png`) });
  await p.locator('#atendimento').scrollIntoViewIfNeeded(); await sleep(200);
  await p.screenshot({ path: path.join(SHOTS, `${name}-atendimento.png`) });
  if (opts.isMobile) {
    await p.evaluate(() => scrollTo(0, 0)); await p.click('#bg'); await sleep(300);
    ok(await p.locator('#nv.open').isVisible(), `${name}: menu mobile abre`);
    await p.screenshot({ path: path.join(SHOTS, `${name}-menu.png`) });
    await p.click('#nv a[href="#atendimento"]'); await sleep(300);
    ok(!(await p.locator('#nv.open').count()), `${name}: menu fecha ao escolher`);
  }
  await p.goto(SITE + '/imovel/' + novoSlug); await p.waitForSelector('#im:not([hidden])');
  ok(await noHScroll(p), `${name}: página do imóvel sem rolagem horizontal`);
  await p.screenshot({ path: path.join(SHOTS, `${name}-imovel.png`), fullPage: !opts.isMobile });
  await ctx.close();
}

/* ================= 8. CRM: equipe, contatos do site, corretores, histórico, painel ================= */
console.log('\n8. CRM');
{
  const login = async (p, email, senha) => {
    await p.goto(SITE + '/admin/'); await p.waitForSelector('#v-login:not([hidden]), #v-app:not([hidden])');
    if (await p.locator('#v-login:not([hidden])').count()) { await p.fill('#l-email', email); await p.fill('#l-pass', senha); await p.click('#f-login button[type=submit]'); }
    await p.waitForSelector('#v-app:not([hidden])'); await p.waitForSelector('#list .row');
  };
  const g = await page(); const P = g.p; P.on('dialog', d => d.accept());
  await login(P, 'admin@teste.local', 'senha-admin-123');
  ok(await P.locator('[data-tab=equipe]').isVisible() && await P.locator('[data-tab=painel]').isVisible(), 'gestor vê as abas Equipe e Painel');
  await P.click('[data-tab=equipe]'); await P.waitForSelector('#s-equipe:not([hidden])');
  P.__expectHttpErrors = true; // a recusa a seguir é proposital
  await P.fill('#eq-email', 'naoexiste@teste.local'); await P.fill('#eq-nome', 'Fulano'); await P.click('#f-equipe button[type=submit]');
  await P.waitForSelector('#eq-err:not(:empty)'); P.__expectHttpErrors = false; ok((await P.locator('#eq-err').innerText()).includes('ainda não tem login'), 'equipe: sem senha e sem login, pede uma senha provisória para criar o acesso');
  for (const [e, n] of [['joao@teste.local', 'João Corretor'], ['maria@teste.local', 'Maria Corretora']]) {
    await P.click('#eq-limpar'); await P.fill('#eq-email', e); await P.fill('#eq-nome', n); await P.selectOption('#eq-papel', 'corretor');
    await P.click('#f-equipe button[type=submit]'); await P.waitForFunction(n => document.querySelector('#eq-list').innerText.includes(n), n);
  }
  ok(await P.locator('#eq-list .row').count() === 3, 'equipe com gestor + 2 corretores');
  // criar acesso direto pelo painel (sem ir ao Supabase)
  await P.click('#eq-limpar'); await P.fill('#eq-email', 'ana.nova@teste.local'); await P.fill('#eq-nome', 'Ana Nova'); await P.fill('#eq-tel', '(47) 98888-7777');
  await P.click('#eq-gerar'); const senhaAna = await P.inputValue('#eq-senha');
  ok(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/.test(senhaAna), 'equipe: "Gerar senha" cria uma senha forte (' + senhaAna + ')');
  await P.click('#f-equipe button[type=submit]'); await P.waitForSelector('#eq-ok:not([hidden])');
  const okTxt = await P.locator('#eq-ok').innerText();
  ok(okTxt.includes('Acesso criado para Ana Nova') && okTxt.includes('ana.nova@teste.local') && okTxt.includes(senhaAna), 'equipe: acesso criado pelo painel, com os dados para repassar');
  ok(decodeURIComponent(await P.locator('#eq-ok a[href*="wa.me"]').getAttribute('href')).includes('5547988887777?text=Olá, Ana Nova!'), 'equipe: botão para enviar o acesso pelo WhatsApp da pessoa');
  await P.waitForFunction(() => document.querySelector('#eq-list').innerText.includes('Ana Nova'));
  ok((await P.locator('#eq-list .row', { hasText: 'Ana Nova' }).innerText()).includes('CORRETOR'), 'equipe: Ana entrou como corretora');
  const an = await page(); const AN = an.p;
  await login(AN, 'ana.nova@teste.local', senhaAna);
  ok(!(await AN.locator('[data-tab=equipe]').isVisible()) && await AN.locator('[data-tab=clientes]').isVisible(), 'Ana entra no painel com a senha criada (como corretora)');
  AN.__expectHttpErrors = true; // as recusas a seguir são propositais
  const proibido = await AN.evaluate(async () => { const c = window.GUARITA_CONFIG; const s = JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.includes('auth-token'))));
    const r = await fetch('/api/equipe', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.access_token }, body: JSON.stringify({ acao: 'criar', email: 'x@x.com', nome: 'X', senha: '12345678' }) });
    const r2 = await fetch('/api/equipe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return [r.status, r2.status]; });
  AN.__expectHttpErrors = false;
  ok(proibido[0] === 403 && proibido[1] === 401, 'corretor (403) e visitante (401) não conseguem criar acessos: ' + proibido);
  await an.ctx.close();
  // trocar a senha pelo painel
  await P.locator('#eq-list .row', { hasText: 'Ana Nova' }).locator('[data-eq-edit]').click();
  ok((await P.locator('#eq-senha-l').innerText()).includes('Nova senha'), 'editar: campo vira "Nova senha"');
  await P.fill('#eq-senha', 'NovaSenha-2026'); await P.click('#f-equipe button[type=submit]'); await P.waitForSelector('#eq-ok:not([hidden])');
  ok((await P.locator('#eq-ok').innerText()).includes('NovaSenha-2026'), 'senha redefinida pelo painel');
  const an2 = await page(); const AN2 = an2.p;
  AN2.__expectHttpErrors = true;
  await AN2.goto(SITE + '/admin/'); await AN2.waitForSelector('#v-login:not([hidden])');
  await AN2.fill('#l-email', 'ana.nova@teste.local'); await AN2.fill('#l-pass', senhaAna); await AN2.click('#f-login button[type=submit]');
  await AN2.waitForSelector('#l-err:not(:empty)'); ok(true, 'senha antiga deixa de funcionar');
  AN2.__expectHttpErrors = false;
  await AN2.fill('#l-pass', 'NovaSenha-2026'); await AN2.click('#f-login button[type=submit]'); await AN2.waitForSelector('#v-app:not([hidden])');
  ok(true, 'senha nova funciona');
  await an2.ctx.close();
  await P.screenshot({ path: path.join(SHOTS, 'crm-equipe-acesso.png'), fullPage: true });
  await P.locator('#eq-list .row', { hasText: 'Ana Nova' }).locator('[data-rod]').uncheck({ force: true }); await P.waitForSelector('#toast.on');
  await P.click('.dist-o[data-rodizio=true]'); await P.waitForSelector('.dist-o[data-rodizio=true].on');
  ok(true, 'rodízio automático ligado');
  await P.screenshot({ path: path.join(SHOTS, 'crm-equipe.png'), fullPage: true });

  // contatos pelo site (visitante)
  const v = await page(); const V = v.p;
  const enviar = async (nome, fone) => {
    await V.goto(SITE + '/'); await V.locator('#atendimento').scrollIntoViewIfNeeded();
    await V.fill('#c-nome', nome); await V.fill('#c-wa', fone); await V.selectOption('#c-reg', 'Itapema'); await V.selectOption('#c-val', 'R$ 4 a 6 milhões');
    await V.click('#p-comprar label.chip:has-text("Pronto")'); await V.check('#p-comprar [name=consent]'); await V.click('#p-comprar button[type=submit]');
    await V.waitForSelector('#p-comprar .done:not([hidden])'); abriu += await V.evaluate(() => window.__opened.length); await sleep(600);
  };
  let abriu = 0;
  await enviar('Lead Site Um', '47911110001'); await enviar('Lead Site Dois', '47911110002');
  ok(abriu === 2, 'site: formulário continua abrindo o WhatsApp');
  await P.click('[data-tab=clientes]'); await P.waitForFunction(() => document.querySelectorAll('#cl-board .kb-card').length >= 2);
  const linhas = await P.locator('#cl-board .kb-card').allInnerTexts();
  ok(linhas.some(t => t.includes('Lead Site Um') && t.includes('João')) && linhas.some(t => t.includes('Lead Site Dois') && t.includes('Maria')), 'rodízio: 1º contato para João, 2º para Maria');
  ok(linhas.every(t => /SITE/i.test(t)), 'contatos do site marcados como "Site"');

  // corretor João
  const j = await page(); const J = j.p;
  await login(J, 'joao@teste.local', 'senha-joao-123');
  ok(!(await J.locator('[data-tab=equipe]').isVisible()) && !(await J.locator('[data-tab=painel]').isVisible()), 'corretor não vê Equipe nem Painel');
  ok(await J.locator('#list [data-act=edit]').count() >= 1 && await J.locator('#list [data-act=del]').count() === 0, 'corretor edita imóveis, mas não exclui');
  await J.click('[data-tab=clientes]'); await J.waitForFunction(() => document.querySelectorAll('#cl-board .kb-card').length >= 1);
  const jl = await J.locator('#cl-board .kb-card').allInnerTexts();
  ok(jl.length === 1 && jl[0].includes('Lead Site Um'), 'corretor vê só os próprios clientes');
  // quadro de etapas: arrastar o cliente de "Novo contato" para "Em atendimento"
  ok(await J.locator('#cl-board .kb-col').count() === 6 && (await J.locator('.kb-col[data-et=novo]').innerText()).includes('Lead Site Um'), 'quadro: 6 colunas, cliente em Novo contato');
  const de = await J.locator('.kb-card', { hasText: 'Lead Site Um' }).boundingBox(), para = await J.locator('.kb-col[data-et=atendimento]').boundingBox();
  await J.mouse.move(de.x + 30, de.y + 20); await J.mouse.down(); await J.mouse.move(de.x + 60, de.y + 30, { steps: 4 });
  await J.mouse.move(para.x + para.width / 2, para.y + 120, { steps: 12 });
  ok(await J.locator('.kb-col.alvo[data-et=atendimento]').count() === 1 && await J.locator('.kb-ghost').count() === 1, 'quadro: coluna de destino destacada durante o arraste');
  await J.screenshot({ path: path.join(SHOTS, 'crm-quadro-arrastando.png') });
  await J.mouse.up();
  await J.waitForFunction(() => document.querySelector('.kb-col[data-et=atendimento]').innerText.includes('Lead Site Um'));
  await sleep(600); await J.reload(); await J.waitForSelector('#v-app:not([hidden])'); await J.click('[data-tab=clientes]');
  await J.waitForFunction(() => document.querySelectorAll('#cl-board .kb-card').length >= 1);
  ok((await J.locator('.kb-col[data-et=atendimento]').innerText()).includes('Lead Site Um') && !(await J.locator('.kb-col[data-et=novo]').innerText()).includes('Lead Site Um'), 'quadro: arrastar para "Em atendimento" fica salvo no banco');
  await J.locator('.kb-card', { hasText: 'Lead Site Um' }).locator('[data-mover="1"]').click();
  await J.waitForFunction(() => document.querySelector('.kb-col[data-et=visita]').innerText.includes('Lead Site Um'));
  await sleep(500); await J.locator('.kb-card', { hasText: 'Lead Site Um' }).locator('[data-mover="-1"]').click();
  await J.waitForFunction(() => document.querySelector('.kb-col[data-et=atendimento]').innerText.includes('Lead Site Um')); await sleep(500);
  ok(true, 'quadro: botões ‹ › também mudam a etapa');
  await J.screenshot({ path: path.join(SHOTS, 'crm-quadro.png'), fullPage: true });
  await J.locator('.kb-card', { hasText: 'Lead Site Um' }).locator('.kb-nm').click(); await J.waitForSelector('#cl-hist-box:not([hidden])');
  await J.waitForFunction(() => document.querySelector('#cl-hist').innerText.includes('Em atendimento'));
  ok((await J.locator('#cl-hist').innerText()).includes('Novo contato → Em atendimento'), 'quadro: toque abre a ficha e o histórico registra a mudança de etapa');
  await J.click('#b-cl-voltar'); await J.click('[data-vista=lista]');
  ok(await J.locator('#cl-list .row').count() === 1 && await J.locator('#cl-board').isHidden(), 'modo lista continua disponível');
  await J.click('[data-vista=quadro]');
  await J.click('#b-novo-cliente'); await J.fill('#c-nome-c', 'Tentando Copiar'); await J.fill('#c-whatsapp', '(47) 91111-0002'); await J.click('#b-cl-salvar');
  await J.waitForSelector('#cl-dup:not([hidden])');
  const dup = await J.locator('#cl-dup').innerText();
  ok(/bloqueado/i.test(dup) && dup.includes('Maria Corretora'), 'cliente de outro corretor: cadastro bloqueado mostrando quem atende');
  await J.screenshot({ path: path.join(SHOTS, 'crm-bloqueio.png') });
  await J.fill('#c-nome-c', 'Cliente Novo do João'); await J.fill('#c-whatsapp', '47922223333'); await J.selectOption('#c-etapa', 'visita');
  await J.fill('#c-proximo', '2020-01-10'); await J.click('#b-cl-salvar'); await J.waitForSelector('#cl-hist-box:not([hidden])');
  ok((await J.locator('#cl-titulo').innerText()) === 'Cliente Novo do João' && await J.inputValue('#c-proximo') === '2020-01-10' && await J.inputValue('#c-etapa') === 'visita', 'corretor cadastra cliente (etapa e próximo contato salvos)');
  await J.selectOption('#h-tipo', 'ligacao'); await J.fill('#h-texto', 'Ligou, confirmou visita no sábado'); await J.click('#b-hist');
  await J.waitForFunction(() => document.querySelector('#cl-hist').innerText.includes('confirmou visita'));
  const hist = await J.locator('#cl-hist').innerText();
  ok(hist.includes('Ligação') && hist.includes('Cliente cadastrado por João Corretor'), 'histórico com registro manual e automático');
  ok((await J.locator('#c-corretor').isDisabled()), 'corretor não consegue transferir (campo bloqueado)');
  await J.screenshot({ path: path.join(SHOTS, 'crm-ficha.png'), fullPage: true });

  // gestor: manual, painel, distribuição, transferência
  await P.click('[data-tab=equipe]'); await P.click('.dist-o[data-rodizio=false]'); await P.waitForSelector('.dist-o[data-rodizio=false].on');
  await enviar('Lead Manual', '47911110009');
  await P.click('[data-tab=painel]'); await P.waitForFunction(() => document.querySelector('#pn-kpis').children.length > 0 && document.querySelector('#pn-sem').innerText.includes('Lead Manual'));
  ok((await P.locator('#pn-sem').innerText()).includes('Lead Manual'), 'modo manual: contato aguarda distribuição');
  ok((await P.locator('#pn-atr').innerText()).includes('Cliente Novo do João'), 'painel: retorno vencido aparece');
  ok((await P.locator('#pn-tbl').innerText()).includes('João Corretor'), 'painel: tabela por corretor');
  await P.screenshot({ path: path.join(SHOTS, 'crm-painel.png'), fullPage: true });
  await P.locator('#pn-sem .row', { hasText: 'Lead Manual' }).locator('[data-enviar]').selectOption({ label: 'João Corretor' });
  await P.waitForFunction(() => !document.querySelector('#pn-sem').innerText.includes('Lead Manual'));
  ok(true, 'gestor envia contato para um corretor');
  await P.click('[data-tab=clientes]'); await P.waitForFunction(() => document.querySelector('#cl-board').innerText.includes('Cliente Novo do João'));
  await P.locator('#cl-board .kb-card', { hasText: 'Cliente Novo do João' }).locator('[data-abrir]').click();
  await P.selectOption('#c-corretor', { label: 'Maria Corretora' }); await P.click('#b-cl-salvar');
  await P.waitForFunction(() => document.querySelector('#cl-hist').innerText.includes('Transferido'));
  ok((await P.locator('#cl-hist').innerText()).includes('Transferido de João Corretor para Maria Corretora'), 'transferência registrada no histórico');
  await J.click('[data-tab=imoveis]'); await J.click('[data-tab=clientes]'); await J.waitForFunction(() => document.querySelector('#cl-board').innerText.includes('Lead Manual'));
  const jl2 = await J.locator('#cl-board .kb-card').allInnerTexts();
  ok(jl2.some(t => t.includes('Lead Manual')) && !jl2.some(t => t.includes('Cliente Novo do João')), 'após transferência, João deixa de ver o cliente e recebe o enviado manualmente');
  for (const x of [g, v, j]) await x.ctx.close();
}

/* ================= 7. limpeza: exclui os imóveis de teste pelo painel ================= */
console.log('\n7. Exclusão');
{
  const { ctx, p } = await page();
  await p.goto(SITE + '/admin/'); await p.waitForSelector('#v-login:not([hidden]), #v-app:not([hidden])');
  if (await p.locator('#v-login:not([hidden])').count()) { await p.fill('#l-email', 'admin@teste.local'); await p.fill('#l-pass', 'senha-admin-123'); await p.click('#f-login button[type=submit]'); }
  await p.waitForSelector('#list .row');
  const files0 = fs.readdirSync('/tmp/guarita-storage/imoveis', { recursive: true }).filter(f => f.endsWith('.webp')).length;
  while (await p.locator('#list .row', { hasText: 'Teste' }).count()) {
    await p.locator('#list .row', { hasText: 'Teste' }).first().locator('[data-act=del]').click();
    await p.waitForSelector('#modal:not([hidden])');
    ok((await p.locator('#m-t').innerText()).startsWith('Excluir'), 'pede confirmação antes de excluir');
    const n = await p.locator('#list .row').count();
    await p.click('#m-yes'); await p.waitForFunction(n => document.querySelectorAll('#list .row').length === n - 1, n);
  }
  const files1 = fs.readdirSync('/tmp/guarita-storage/imoveis', { recursive: true }).filter(f => f.endsWith('.webp')).length;
  ok(files0 > 0 && files1 === 0, `fotos apagadas do armazenamento junto com o imóvel (${files0} → ${files1})`);
  ok(await p.locator('#list .row').count() === 1, 'restou apenas o Eleganza Tower');
  await ctx.close();
}

await browser.close();
console.log(`\nErros de JavaScript no console: ${errors.length}`); errors.forEach(e => console.log('  ' + e));
if (errors.length) fails++;
console.log(`\n${passes} verificações OK, ${fails} falhas.`);
process.exit(fails ? 1 : 0);
