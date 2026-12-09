import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';
import test from 'node:test';
import { WORKBENCH_BRAND } from '../lib/workbench-brand.ts';
import { build, type Plugin } from 'esbuild';
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const project = fileURLToPath(new URL('../', import.meta.url));

// The production page starts in Chinese on the server. Supply the English
// context for the second render, just as the language toggle does in the UI.
const englishContext: Plugin = {
  name: 'english-language-context',
  setup(builder) {
    builder.onResolve({filter: /^@\/lib\/language$/}, () => ({path:'language', namespace:'english'}));
    builder.onLoad({filter: /.*/, namespace:'english'}, () => ({
      contents: `export const LanguageProvider = ({children}) => children;
        export const useLanguage = () => ({language:'en', locale:'en-US', setLanguage() {}, t:(_zh,en) => en});`,
    }));
  },
};

// Check the rendered homepage, so an unused constant or a link in a footer
// cannot satisfy the release check. No network or browser is needed.
async function renderHeader(language: 'zh' | 'en') {
  const bundle = await build({
    absWorkingDir: project, entryPoints: ['app/page.tsx'], bundle: true, write: false,
    platform: 'node', format: 'cjs', packages: 'external', alias: {'@': project},
    jsx: 'automatic', plugins: language === 'en' ? [englishContext] : [],
  });
  const compiled = {exports: {} as {default: ComponentType}};
  compileFunction(bundle.outputFiles[0].text, ['module', 'exports', 'require'])(
    compiled, compiled.exports, createRequire(import.meta.url),
  );
  const html = renderToStaticMarkup(createElement(compiled.exports.default));
  const subtitle = html.match(/class="instrument-identity"[\s\S]*?<p>([\s\S]*?)<\/p>/)?.[1].replace(/<[^>]*>/g, '').trim();
  // The workbench opens on the first navigation market (A股) and its first preset.
  assert.equal(subtitle, language === 'en' ? '上证指数 · Shanghai Stock Exchange' : '上证指数 · 上交所', 'The initial A-share subtitle should show the name and venue.');
  assert.doesNotMatch(html, /\b(?:binance|okx)\b|币安|欧易/i);
  const header = html.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)?.[1];
  assert.ok(header, 'The workbench header is missing.');
  return Array.from(header.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g), ([, attrs, contents]) => ({
    href: attrs.match(/\shref="([^"]*)"/)?.[1],
    text: contents.replace(/<(\w+)\b[^>]*\saria-hidden="true"[^>]*>[\s\S]*?<\/\1>/g, '')
      .replace(/<[^>]*>/g, '').trim(),
  }));
}

for (const language of ['zh', 'en'] as const) {
  test(`official header includes the product name, developer and community destinations (${language})`, async () => {
    const anchors = await renderHeader(language);
    // Expected official identities are independent of the application configuration.
    // The developer and community links are hidden at the project owner's request (WORKBENCH_BRAND.showLinks).
    const linksShown = (WORKBENCH_BRAND.showLinks as boolean);
    const required = [
      ['/', language === 'zh' ? '趋势判断工作台' : 'Trend Workbench'],
      ...(linksShown ? [
        ['https://x.com/bigbillge', language === 'zh' ? '开发者（Craw2022）' : 'Developer (Craw2022)'],
        ['https://t.me/craw2022', language === 'zh' ? '社区交流' : 'Community'],
      ] : []),
    ];
    if (!linksShown) assert.ok(!anchors.some(link => link.href === 'https://x.com/bigbillge' || link.href === 'https://t.me/craw2022'), 'Hidden official links must not render.');
    for (const [href, text] of required) {
      assert.deepEqual(anchors.filter(link => link.href === href || link.text === text), [{href, text}],
        `Missing or incorrect official header link for ${text} (${href}).`);
    }
  });
}
