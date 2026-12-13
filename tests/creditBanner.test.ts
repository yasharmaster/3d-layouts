import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { resolve } from 'node:path';
import type { LayoutConfig } from '../src/config/layoutConfig';
import {
  CREDIT_AI_MODEL_NAME,
  CREDIT_AI_TOOL_NAME,
  CREDIT_AUTHOR_NAME,
  CREDIT_LINKEDIN_URL,
  bindCreditBannerInteractions,
  renderCreditBannerHtml,
} from '../src/ui/creditBanner';
import { mountViewerShell } from '../src/ui/viewerTemplate';

const root = resolve(import.meta.dirname, '..');

describe('Floating "Made by Yash Sharma · Built with Google Antigravity" credit banner across all pages', () => {
  const prevDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('renders "Made by Yash Sharma" LinkedIn link plus "Built with Google Antigravity" and Gemini 4 Carbon card', () => {
    const html = renderCreditBannerHtml();
    expect(html).toContain('class="credit-banner"');
    expect(html).toContain('<span class="credit-prefix">Made by</span>');
    expect(html).toContain(`href="${CREDIT_LINKEDIN_URL}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(`<span class="credit-name">${CREDIT_AUTHOR_NAME}</span>`);
    expect(html).toContain(`Built with ${CREDIT_AI_TOOL_NAME}`);
    expect(html).toContain(`Powered by ${CREDIT_AI_MODEL_NAME}`);
    expect(html).toContain('0 lines of hand-written code');
    expect(html).toContain('id="credit-ai-popover"');
  });

  it('toggles and closes the "How this was built" popover via bindCreditBannerInteractions', () => {
    const toggleListeners: Record<string, (e: { stopPropagation: () => void }) => void> = {};
    const closeListeners: Record<string, () => void> = {};
    const docListeners: Record<string, (e: { key?: string; target?: unknown }) => void> = {};

    const classSet = new Set(['credit-ai-card', 'hidden']);
    let ariaExpanded = 'false';

    const toggleEl = {
      addEventListener: (evt: string, fn: (e: { stopPropagation: () => void }) => void) => {
        toggleListeners[evt] = fn;
      },
      setAttribute: (k: string, v: string) => {
        if (k === 'aria-expanded') ariaExpanded = v;
      },
      contains: (node: unknown) => node === toggleEl,
    };
    const closeEl = {
      addEventListener: (evt: string, fn: () => void) => {
        closeListeners[evt] = fn;
      },
    };
    const cardEl = {
      classList: {
        contains: (cls: string) => classSet.has(cls),
        toggle: (cls: string, force?: boolean) => {
          const shouldHave = force ?? !classSet.has(cls);
          if (shouldHave) classSet.add(cls);
          else classSet.delete(cls);
        },
      },
      contains: (node: unknown) => node === cardEl,
    };

    const fakeDoc = {
      querySelector: (sel: string) => {
        if (sel === '[data-credit-ai-toggle]') return toggleEl;
        if (sel === '#credit-ai-popover') return cardEl;
        if (sel === '[data-credit-ai-close]') return closeEl;
        return null;
      },
      addEventListener: (evt: string, fn: (e: { key?: string; target?: unknown }) => void) => {
        docListeners[evt] = fn;
      },
    };

    bindCreditBannerInteractions(fakeDoc as unknown as Document);

    toggleListeners.click({ stopPropagation: () => {} });
    expect(classSet.has('hidden')).toBe(false);
    expect(ariaExpanded).toBe('true');

    docListeners.keydown({ key: 'Escape' });
    expect(classSet.has('hidden')).toBe(true);
    expect(ariaExpanded).toBe('false');

    toggleListeners.click({ stopPropagation: () => {} });
    expect(classSet.has('hidden')).toBe(false);
    closeListeners.click();
    expect(classSet.has('hidden')).toBe(true);
  });

  it('includes the floating credit banner and Antigravity badge on the Hub landing page (index.html)', () => {
    const hubHtml = fs.readFileSync(resolve(root, 'index.html'), 'utf8');
    expect(hubHtml).toContain('class="credit-banner"');
    expect(hubHtml).toContain('Made by');
    expect(hubHtml).toContain(`href="${CREDIT_LINKEDIN_URL}"`);
    expect(hubHtml).toContain(`<span class="credit-name">${CREDIT_AUTHOR_NAME}</span>`);
    expect(hubHtml).toContain(`Built with ${CREDIT_AI_TOOL_NAME}`);
    expect(hubHtml).toContain(`Powered by ${CREDIT_AI_MODEL_NAME}`);
  });

  it('mounts the floating credit banner in every 3D layout shell (campus, unit, and standalone)', () => {
    const layoutIds = ['bgsan', 'bgsan-e-1625', 'jaipur-26x46-west-facing'] as const;

    for (const id of layoutIds) {
      const cfg = JSON.parse(fs.readFileSync(resolve(root, `public/layouts/${id}/config.json`), 'utf8')) as LayoutConfig;
      for (const showHubLink of [true, false]) {
        const fakeDoc = { title: '', body: { innerHTML: '' } };
        (globalThis as { document?: unknown }).document = fakeDoc;

        mountViewerShell(cfg, '../', { showHubLink });

        expect(fakeDoc.body.innerHTML, `${id} (showHubLink=${showHubLink})`).toContain('class="credit-banner"');
        expect(fakeDoc.body.innerHTML, `${id} (showHubLink=${showHubLink})`).toContain(
          `<span class="credit-prefix">Made by</span>`,
        );
        expect(fakeDoc.body.innerHTML, `${id} (showHubLink=${showHubLink})`).toContain(`href="${CREDIT_LINKEDIN_URL}"`);
        expect(fakeDoc.body.innerHTML, `${id} (showHubLink=${showHubLink})`).toContain(
          `<span class="credit-name">${CREDIT_AUTHOR_NAME}</span>`,
        );
        expect(fakeDoc.body.innerHTML, `${id} (showHubLink=${showHubLink})`).toContain(
          `Built with ${CREDIT_AI_TOOL_NAME}`,
        );
      }
    }
  });

  it('styles .credit-banner and .credit-ai-card in both hub.css and main.css and hides both when HUD is hidden (H)', () => {
    const hubCss = fs.readFileSync(resolve(root, 'src/styles/hub.css'), 'utf8');
    const mainCss = fs.readFileSync(resolve(root, 'src/styles/main.css'), 'utf8');

    expect(hubCss).toContain('.credit-banner');
    expect(hubCss).toContain('.credit-ai-card');
    expect(mainCss).toContain('.credit-banner');
    expect(mainCss).toContain('.credit-ai-card');
    expect(mainCss).toContain('body.hud-hidden .credit-banner');
    expect(mainCss).toContain('body.hud-hidden .credit-ai-card');
  });
});
