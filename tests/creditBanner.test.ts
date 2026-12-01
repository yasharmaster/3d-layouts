import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { resolve } from 'node:path';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { CREDIT_AUTHOR_NAME, CREDIT_LINKEDIN_URL, renderCreditBannerHtml } from '../src/ui/creditBanner';
import { mountViewerShell } from '../src/ui/viewerTemplate';

const root = resolve(import.meta.dirname, '..');

describe('Floating "Made by Yash Sharma" credit banner across all pages', () => {
  const prevDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('renders "Made by" prefix with "Yash Sharma" linked to LinkedIn in a new tab', () => {
    const html = renderCreditBannerHtml();
    expect(html).toContain('class="credit-banner"');
    expect(html).toContain('<span class="credit-prefix">Made by</span>');
    expect(html).toContain(`href="${CREDIT_LINKEDIN_URL}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(`<span class="credit-name">${CREDIT_AUTHOR_NAME}</span>`);
  });

  it('includes the floating credit banner on the Hub landing page (index.html)', () => {
    const hubHtml = fs.readFileSync(resolve(root, 'index.html'), 'utf8');
    expect(hubHtml).toContain('class="credit-banner"');
    expect(hubHtml).toContain('Made by');
    expect(hubHtml).toContain(`href="${CREDIT_LINKEDIN_URL}"`);
    expect(hubHtml).toContain(`<span class="credit-name">${CREDIT_AUTHOR_NAME}</span>`);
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
      }
    }
  });

  it('styles .credit-banner in both hub.css and main.css and hides it when HUD is hidden (H)', () => {
    const hubCss = fs.readFileSync(resolve(root, 'src/styles/hub.css'), 'utf8');
    const mainCss = fs.readFileSync(resolve(root, 'src/styles/main.css'), 'utf8');

    expect(hubCss).toContain('.credit-banner');
    expect(mainCss).toContain('.credit-banner');
    expect(mainCss).toContain('body.hud-hidden .credit-banner');
  });
});
