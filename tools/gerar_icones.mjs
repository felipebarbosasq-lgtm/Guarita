// Gera o ícone do site/aplicativo (modelo "Café e ouro") em todos os tamanhos.
// Uso: node tools/gerar_icones.mjs   (requer Playwright com Chromium e python3 com Pillow)
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const OUT = path.join(ROOT, 'public/assets/img/icones');
const F = path.join(ROOT, 'public/assets/fonts/');
const d64 = (f, t) => `data:${t};base64,` + fs.readFileSync(f).toString('base64');
const OURO = 'linear-gradient(140deg,#d4ad55 0%,#b8892b 45%,#93691b 100%)';
const GRAD = '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e2bf6c"/><stop offset=".5" stop-color="#c49537"/><stop offset="1" stop-color="#9c721f"/></linearGradient></defs>';
// o prédio da logo, redesenhado em vetor
const MARK = w => `<svg viewBox="-8 -8 500 460" xmlns="http://www.w3.org/2000/svg">${GRAD}<path d="M0 310H72V205H320V410H262V50L390 140V355H484" fill="none" stroke="url(#g)" stroke-width="${w}" stroke-linejoin="miter"/></svg>`;
const fonts = `@font-face{font-family:Oswald;font-weight:300;src:url(${d64(F + 'oswald-latin-300-normal.woff2', 'font/woff2')})}`;
const base = `${fonts}*{margin:0;box-sizing:border-box}html,body{width:1024px;height:1024px;overflow:hidden}body{display:grid;place-items:center;position:relative;background:radial-gradient(circle at 50% 30%,#3a2d1d 0%,#1f1810 70%)}.m svg{width:100%;display:block}`;
const telas = {
  // ícone principal: prédio dourado, GUARITA e filete dourado
  app: `<style>${base}.w{display:flex;flex-direction:column;align-items:center;gap:56px;margin-top:20px}.m{width:520px}
    .t{font:300 104px Oswald;letter-spacing:.32em;margin-right:-.32em;background:${OURO};-webkit-background-clip:text;color:transparent}
    .b{position:absolute;inset:44px;border:3px solid rgba(212,173,85,.45);border-radius:180px}</style>
    <div class="b"></div><div class="w"><div class="m">${MARK(18)}</div><div class="t">GUARITA</div></div>`,
  // Android "maskable": mesmo desenho, menor e sem filete (o sistema recorta em círculo ou gota)
  maskable: `<style>${base}.w{display:flex;flex-direction:column;align-items:center;gap:40px;margin-top:16px}.m{width:390px}
    .t{font:300 78px Oswald;letter-spacing:.32em;margin-right:-.32em;background:${OURO};-webkit-background-clip:text;color:transparent}</style>
    <div class="w"><div class="m">${MARK(18)}</div><div class="t">GUARITA</div></div>`,
  // aba do navegador (16–48 px): só o prédio, mais grosso, para ficar nítido
  favicon: `<style>${base}body{border-radius:200px}.m{width:800px;margin-top:40px}</style><div class="m">${MARK(34)}</div>`
};
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(OUT, '.tmp-'));
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
for (const [n, html] of Object.entries(telas)) {
  await p.setContent(`<!doctype html><meta charset="utf-8">${html}`); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(150);
  await p.screenshot({ path: path.join(tmp, n + '.png'), omitBackground: n === 'favicon' });
}
await b.close();
// redimensiona com Pillow (LANCZOS)
execFileSync('python3', ['-c', `
import sys
from PIL import Image
t, o = sys.argv[1], sys.argv[2]
app = Image.open(t + '/app.png').convert('RGB'); mk = Image.open(t + '/maskable.png').convert('RGB'); fv = Image.open(t + '/favicon.png').convert('RGBA')
for s in (180, 192, 512): app.resize((s, s), Image.LANCZOS).save(f'{o}/icone-{s}.png', optimize=True)
mk.resize((512, 512), Image.LANCZOS).save(f'{o}/icone-maskable-512.png', optimize=True)
for s in (32, 48): fv.resize((s, s), Image.LANCZOS).save(f'{o}/favicon-{s}.png', optimize=True)
fv.resize((256, 256), Image.LANCZOS).save(f'{o}/favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
`, tmp, OUT]);
fs.rmSync(tmp, { recursive: true });
console.log('ícones gerados em', OUT, fs.readdirSync(OUT));
