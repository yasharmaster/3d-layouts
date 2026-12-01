export const CREDIT_AUTHOR_NAME = 'Yash Sharma';
export const CREDIT_LINKEDIN_URL = 'https://www.linkedin.com/in/yashsharmays/';

/**
 * Renders the floating "Made by Yash Sharma" attribution pill with the author's name
 * linked to LinkedIn. Shared by all 3D viewer layouts (and mirrored in `index.html`).
 */
export function renderCreditBannerHtml(): string {
  return `<div class="credit-banner" role="region" aria-label="Author credit">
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
    </div>`;
}
