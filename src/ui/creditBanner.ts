export const CREDIT_AUTHOR_NAME = 'Yash Sharma';
export const CREDIT_LINKEDIN_URL = 'https://www.linkedin.com/in/yashsharmays/';
export const CREDIT_AI_TOOL_NAME = 'Google Antigravity';
export const CREDIT_AI_MODEL_NAME = 'Gemini 4 Carbon';

/**
 * Renders the floating "Made by Yash Sharma · Built with Google Antigravity" attribution pill
 * along with an expandable "How this was built (0 hand-written lines)" proof card.
 * Shared by all 3D viewer layouts (and mirrored in `index.html`).
 */
export function renderCreditBannerHtml(): string {
  return `<div class="credit-banner" role="region" aria-label="Author and AI build credit">
      <span class="credit-prefix">Made by</span>
      <a
        class="credit-link"
        href="${CREDIT_LINKEDIN_URL}"
        target="_blank"
        rel="noopener noreferrer"
        title="${CREDIT_AUTHOR_NAME} on LinkedIn"
      >
        <span class="credit-name">${CREDIT_AUTHOR_NAME}</span>
        <svg class="credit-linkedin" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d="M19 3A2 2 0 0 1 21 5v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77Z"
          />
        </svg>
      </a>
      <span class="credit-sep" aria-hidden="true">·</span>
      <button
        type="button"
        class="credit-ai-btn"
        data-credit-ai-toggle
        aria-expanded="false"
        aria-controls="credit-ai-popover"
        title="See how this 3D app was built with ${CREDIT_AI_TOOL_NAME} and ${CREDIT_AI_MODEL_NAME}"
      >
        <svg class="credit-ai-spark" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="currentColor"
            d="M12 2.5 14.3 9.7 21.5 12 14.3 14.3 12 21.5 9.7 14.3 2.5 12 9.7 9.7 12 2.5Z"
          />
        </svg>
        <span class="credit-ai-text-full">Built with ${CREDIT_AI_TOOL_NAME}</span>
        <span class="credit-ai-text-short">${CREDIT_AI_TOOL_NAME}</span>
      </button>
    </div>
    <div id="credit-ai-popover" class="credit-ai-card hidden" role="dialog" aria-label="How this 3D app was built">
      <div class="credit-ai-head">
        <div>
          <div class="credit-ai-eyebrow">0 lines of hand-written code</div>
          <h3 class="credit-ai-title">Built in ${CREDIT_AI_TOOL_NAME}</h3>
          <p class="credit-ai-sub">Powered by ${CREDIT_AI_MODEL_NAME}</p>
        </div>
        <button type="button" class="credit-ai-close" data-credit-ai-close title="Close" aria-label="Close">✕</button>
      </div>
      <ul class="credit-ai-list">
        <li><b>2D → 3D Calibration:</b> Metre-scale coordinates derived from public architectural drawings.</li>
        <li><b>True-North Solar Math:</b> Real-time sun azimuth, elevation, and 3D shadows across seasons.</li>
        <li><b>Interactive WebGL:</b> Procedural Three.js + TypeScript engine for phone and desktop browsers.</li>
        <li><b>Agent-Driven Build:</b> Prompted end to end with automated tests, lint checks, and static deploy.</li>
      </ul>
    </div>`;
}

/**
 * Wires open/close behavior for the "Built with Google Antigravity" proof popover.
 * Safe to call in lightweight unit-test DOM stubs where `querySelector` is absent.
 */
export function bindCreditBannerInteractions(doc: Document | ParentNode = document): void {
  if (!doc || typeof (doc as ParentNode).querySelector !== 'function') return;
  const toggle = doc.querySelector<HTMLButtonElement>('[data-credit-ai-toggle]');
  const card = doc.querySelector<HTMLElement>('#credit-ai-popover');
  const closeBtn = doc.querySelector<HTMLButtonElement>('[data-credit-ai-close]');
  if (!toggle || !card) return;

  const setOpen = (open: boolean): void => {
    card.classList.toggle('hidden', !open);
    toggle.setAttribute('aria-expanded', String(open));
  };

  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = card.classList.contains('hidden');
    setOpen(isHidden);
  });

  closeBtn?.addEventListener('click', () => setOpen(false));

  if (typeof (doc as Document).addEventListener === 'function') {
    (doc as Document).addEventListener('click', (e) => {
      if (card.classList.contains('hidden')) return;
      const target = e.target as Node | null;
      if (target && !card.contains(target) && !toggle.contains(target)) {
        setOpen(false);
      }
    });
    (doc as Document).addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === 'Escape' && !card.classList.contains('hidden')) {
        setOpen(false);
      }
    });
  }
}
