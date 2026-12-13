import type { LayoutConfig } from '../config/layoutConfig';
import { bindCreditBannerInteractions, renderCreditBannerHtml } from './creditBanner';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

export interface ViewerShellOptions {
  /** Whether to show the `← All 3D layouts` link back to the multi-layout hub (hidden in standalone Vercel builds). */
  showHubLink?: boolean;
}

/**
 * Inject the shared 3D viewer DOM shell into `document.body` so each layout's HTML file
 * stays a tiny ~20-line Vite MPA stub sharing one JS/CSS bundle.
 */
export function mountViewerShell(config: LayoutConfig, hubUrl: string, opts: ViewerShellOptions = {}): void {
  const isCampus = config.viewerMode === 'campus';
  const showHubLink = import.meta.env.VITE_STANDALONE !== 'true' && opts.showHubLink !== false;
  const exteriorBtn = config.exteriorViewLabel ?? (isCampus ? 'Full Campus' : 'Site');
  const exteriorTitle = config.exteriorViewGuiLabel ?? (isCampus ? 'Full Campus overview' : 'Site overview');
  const safeTitle = esc(config.title);
  const safeSub = esc(config.subtitle);
  const safeHub = esc(hubUrl);

  document.title = isCampus ? `${config.title} · 3D Campus & Sun Explorer` : `${config.title} · 3D walkthrough`;

  const hubLinkHtml = showHubLink ? `<a class="ins-back" href="${safeHub}">← All 3D layouts</a>` : `<span></span>`;
  const helpHubLinkHtml = showHubLink ? `<a class="hub-back" href="${safeHub}">← All 3D layouts</a>` : '';

  const modeDockHtml = isCampus
    ? `
      <div class="vc-mode-dock">
        <button id="vc-site-btn" class="vc-pill is-primary" type="button" title="${esc(exteriorTitle)}">${esc(exteriorBtn)}</button>
        <div class="vc-quick-row">
          <button id="vc-top-btn" class="vc-chip" type="button" title="Top-down master plan view">Top</button>
          <button id="vc-units-btn" class="vc-chip" type="button" title="Switch measurement units (Imperial / Metric)">ft·in</button>
        </div>
      </div>`
    : `
      <div class="vc-mode-dock">
        <div id="vc-level-switch" class="vc-level-seg hidden" role="group" aria-label="Floor level">
          <button type="button" data-level-btn="ground" class="is-active" aria-pressed="true" title="Ground Floor (G)">GF</button>
          <button type="button" data-level-btn="terrace" aria-pressed="false" title="Roof Terrace &amp; Mumty (T)">Terrace</button>
        </div>
        <button id="vc-step-btn" class="vc-pill is-primary" type="button" aria-pressed="false">Step inside</button>
        <div class="vc-quick-row">
          <button id="vc-top-btn" class="vc-chip" type="button" title="Top-down plan view">Top</button>
          <button id="vc-site-btn" class="vc-chip" type="button" title="${esc(exteriorTitle)}">${esc(exteriorBtn)}</button>
          <button id="vc-units-btn" class="vc-chip" type="button" title="Switch measurement units (Imperial / Metric)">ft·in</button>
        </div>
      </div>`;

  const insCtaRowHtml = isCampus
    ? `
        <div class="ins-cta-row">
          <button id="ins-site-btn" class="ins-btn is-primary" type="button" title="${esc(exteriorTitle)}">${esc(exteriorBtn)}</button>
          <button id="ins-top-btn" class="ins-btn" type="button" title="Top-down master plan view">Top plan</button>
        </div>`
    : `
        <div class="ins-cta-row">
          <button id="ins-step-btn" class="ins-btn is-primary" type="button" aria-pressed="false">Step inside</button>
          <button id="ins-top-btn" class="ins-btn" type="button" title="Top-down plan view">Top plan</button>
          <button id="ins-site-btn" class="ins-btn" type="button" title="${esc(exteriorTitle)}">${esc(exteriorBtn)}</button>
        </div>`;

  const tabsHtml = isCampus
    ? `
        <button class="ins-tab is-active" type="button" role="tab" data-ins-tab="explore" aria-selected="true">Explore</button>
        <button class="ins-tab" type="button" role="tab" data-ins-tab="sun" aria-selected="false">Sun</button>
        <button class="ins-tab" type="button" role="tab" data-ins-tab="layers" aria-selected="false">Layers</button>`
    : `
        <button class="ins-tab is-active" type="button" role="tab" data-ins-tab="explore" aria-selected="true">Explore</button>
        <button class="ins-tab" type="button" role="tab" data-ins-tab="sun" aria-selected="false">Sun</button>
        <button class="ins-tab" type="button" role="tab" data-ins-tab="interiors" aria-selected="false">Interiors</button>
        <button class="ins-tab" type="button" role="tab" data-ins-tab="layers" aria-selected="false">Layers</button>`;

  const exploreHeading = isCampus ? 'Zones &amp; 31 amenities' : 'Viewpoints &amp; rooms';

  const sunPanelHtml = isCampus
    ? `
        <section class="ins-panel hidden" role="tabpanel" data-ins-panel="sun">
          <div data-ins-slot="sun-summary"></div>
          <div data-ins-slot="sun-toggles" class="ins-stack"></div>
          <div data-ins-slot="sun-actions" class="ins-btn-grid"></div>
          <details class="ins-details">
            <summary>Playback settings</summary>
            <div data-ins-slot="sun-advanced" class="ins-details-body"></div>
          </details>
        </section>`
    : `
        <section class="ins-panel hidden" role="tabpanel" data-ins-panel="sun">
          <div data-ins-slot="sun-summary"></div>
          <div data-ins-slot="sun-toggles" class="ins-stack"></div>
          <div>
            <h2 class="ins-section-title">Shade &amp; sun windows</h2>
            <div data-ins-slot="sun-shade" class="shade-list"></div>
          </div>
          <div data-ins-slot="sun-actions" class="ins-btn-grid"></div>
          <div data-ins-slot="sun-results"></div>
          <details class="ins-details">
            <summary>Advanced sun &amp; heatmap settings</summary>
            <div data-ins-slot="sun-advanced" class="ins-details-body"></div>
          </details>
        </section>`;

  const interiorsPanelHtml = isCampus
    ? ''
    : `
        <section class="ins-panel hidden" role="tabpanel" data-ins-panel="interiors">
          <div data-ins-slot="interiors-design" class="ins-stack"></div>
          <div data-ins-slot="interiors-lighting" class="ins-stack"></div>
          <div data-ins-slot="interiors-editor" class="ins-stack">
            <div id="interior-panel" class="hidden is-embedded" role="region" aria-label="Interior customiser"></div>
          </div>
        </section>`;

  const helpDesktopHtml = isCampus
    ? `
        <ul>
          <li><b>Orbit &amp; pan:</b> drag to rotate · scroll to zoom · right-drag to pan across the 14.9-acre campus</li>
          <li><b>3D picking:</b> click any numbered 3D pin (#1–#31) or tower (A–H) on the canvas to fly to it &amp; inspect</li>
          <li><b>Sun study:</b> click the sun icon for date, time-of-day playback &amp; solstice/equinox shadows</li>
          <li><kbd>P</kbd> clean PNG screenshot · <kbd>H</kbd> hide UI · <kbd>?</kbd> help</li>
        </ul>`
    : `
        <ul>
          <li><b>3D cutaway:</b> drag to orbit · scroll to zoom · right-drag to pan · <b>double-click any room</b> or <b>Step inside</b> to walk</li>
          <li><b>Walk mode:</b> click floor ring to glide · drag to glance (or click wall for mouse-look) · <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / arrows · <kbd>F</kbd> open/close door · <kbd>Esc</kbd> free cursor</li>
          <li><kbd>V</kbd> walk ↔ 3D · <kbd>E</kbd> edit interiors · <kbd>M</kbd> tape measure · <kbd>N</kbd> minimap · <kbd>P</kbd> screenshot · <kbd>H</kbd> hide UI · <kbd>?</kbd> help</li>
        </ul>`;

  const helpTouchHtml = isCampus
    ? `
        <ul>
          <li><b>Orbit &amp; pan:</b> one-finger drag to rotate · two-finger pinch to zoom &amp; pan</li>
          <li><b>3D picking:</b> tap any numbered 3D pin (#1–#31) or tower (A–H) on the map to frame &amp; inspect it</li>
          <li><b>Explore:</b> tap or swipe bottom bar to filter campus categories, sun timeline &amp; layers</li>
        </ul>`
    : `
        <ul>
          <li><b>3D cutaway:</b> one-finger rotate · two-finger pinch to zoom &amp; pan · <b>double-tap any room</b> to enter</li>
          <li><b>Step inside:</b> tap floor to glide (or use left joystick) · drag screen to look · tap doors to open/close</li>
          <li><b>Bottom sheet:</b> tap or swipe bar to explore rooms, sun shade, interiors &amp; layers</li>
        </ul>`;

  const unitOverlaysHtml = isCampus
    ? `
    <div id="campus-hover-tip" class="campus-hover-tip hidden" aria-hidden="true"></div>
    <div id="campus-info-card" class="campus-info-card hidden" role="region" aria-label="Selected campus feature"></div>`
    : `
    <div id="crosshair"></div>
    <div id="touch-joystick" class="hidden" aria-label="Walk joystick">
      <span class="joy-dir joy-up" aria-hidden="true">▲</span>
      <span class="joy-dir joy-down" aria-hidden="true">▼</span>
      <span class="joy-dir joy-left" aria-hidden="true">◀</span>
      <span class="joy-dir joy-right" aria-hidden="true">▶</span>
      <div id="touch-joystick-knob"></div>
    </div>
    <div id="measure-readout" class="hidden"></div>
    <div id="sun-heatmap-legend" class="sun-legend hidden" role="region" aria-label="Floor direct sun heatmap legend">
      <div class="sun-legend-head">
        <span id="sun-legend-title" class="sun-legend-title">Direct sun heatmap</span>
        <button id="sun-legend-close" type="button" title="Hide floor heatmap" aria-label="Hide floor heatmap">✕</button>
      </div>
      <div id="sun-legend-bar" class="sun-legend-bar" aria-hidden="true"></div>
      <div id="sun-legend-ticks" class="sun-legend-ticks" aria-hidden="true">
        <span>0 h</span><span>2 h</span><span>4+ h</span>
      </div>
      <div id="sun-legend-probe" class="sun-legend-probe">Hover or tap floor to inspect sun hours</div>
    </div>
    <div id="minimap" class="hidden" aria-label="2D floor plan minimap">
      <div class="minimap-head">
        <span>Map · tap to go</span>
        <button id="minimap-close" type="button" title="Hide minimap (N)">✕</button>
      </div>
      <canvas id="minimap-canvas"></canvas>
    </div>
    <div id="interior-item-bar" class="int-float-bar hidden" role="toolbar" aria-label="Selected furniture quick actions"></div>`;

  const grabLabel = isCampus ? 'Explore · Sun · Layers' : 'Explore · Sun · Interiors · Layers';

  document.body.innerHTML = `
    <div id="app"></div>
    <div id="loading">Loading ${safeTitle}…</div>
    ${renderCreditBannerHtml()}

    <nav id="view-controls" class="vc" role="toolbar" aria-label="View controls">
      <div id="vc-caption" class="vc-caption">${isCampus ? 'Campus view' : '3D cutaway'}</div>
      <div class="vc-rail">
        <button id="vc-sun" class="vc-btn vc-sun-btn" type="button" title="Sun date &amp; time" aria-expanded="false">
          <svg class="vc-ico" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="1.9"/>
            <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
          </svg>
          <span id="vc-sun-time" class="vc-sub">09:00</span>
        </button>
        <button id="vc-compass" class="vc-btn" type="button" title="Click to snap North / Plan-Up" aria-label="Compass">
          <span id="compass"><span id="compass-needle">N</span></span>
        </button>
        <button id="vc-zoom-in" class="vc-btn" type="button" title="Zoom in" aria-label="Zoom in">
          <svg class="vc-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <button id="vc-zoom-out" class="vc-btn" type="button" title="Zoom out" aria-label="Zoom out">
          <svg class="vc-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <button id="vc-reset" class="vc-btn" type="button" title="Reset view" aria-label="Reset view">
          <svg class="vc-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7M4 4v4.7h4.7" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button id="vc-help" class="vc-btn" type="button" title="Controls &amp; shortcuts (?)" aria-label="Controls help" aria-expanded="false">?</button>
      </div>
      ${modeDockHtml}
    </nav>

    <button id="inspector-open-btn" class="hidden" type="button" aria-label="Open layout inspector">
      <span>${isCampus ? 'Campus' : 'Inspector'}</span>
    </button>

    <aside id="inspector" class="inspector" aria-label="${isCampus ? 'Campus inspector' : 'Layout inspector'}">
      <button id="ins-sheet-handle" class="ins-grab" type="button" aria-expanded="false">
        <span class="ins-grab-pill" aria-hidden="true"></span>
        <span class="ins-grab-label">${grabLabel}</span>
      </button>

      <header class="ins-head">
        <div class="ins-head-top">
          ${hubLinkHtml}
          <div class="ins-head-actions">
            <div id="ins-unit-toggle" class="ins-unit-seg" role="group" aria-label="Measurement units">
              <button type="button" data-unit-btn="imperial" class="is-active" aria-pressed="true" title="Imperial (feet, inches &amp; sq ft)">ft·in</button>
              <button type="button" data-unit-btn="metric" aria-pressed="false" title="Metric (metres, mm &amp; m²)">m</button>
            </div>
            <button id="ins-close" type="button" title="Collapse inspector" aria-label="Collapse inspector">✕</button>
          </div>
        </div>
        <div>
          <h1 class="ins-title">${safeTitle}</h1>
          <p class="ins-sub">${safeSub}</p>
        </div>
        ${insCtaRowHtml}
      </header>

      <div class="ins-tabs" role="tablist" aria-label="Inspector sections">
        ${tabsHtml}
      </div>

      <div class="ins-body">
        <section class="ins-panel" role="tabpanel" data-ins-panel="explore">
          <div data-ins-slot="explore-specs"></div>
          <div>
            <h2 class="ins-section-title">${exploreHeading}</h2>
            <div data-ins-slot="explore-viewpoints" class="vp-list"></div>
          </div>
          <div data-ins-slot="explore-extra" class="ins-stack"></div>
        </section>

        ${sunPanelHtml}

        ${interiorsPanelHtml}

        <section class="ins-panel hidden" role="tabpanel" data-ins-panel="layers">
          <div>
            <h2 class="ins-section-title">Visibility</h2>
            <div data-ins-slot="layers-toggles" class="ins-stack"></div>
          </div>
          <div>
            <h2 class="ins-section-title">Tools</h2>
            <div data-ins-slot="layers-tools" class="ins-stack"></div>
          </div>
          <div data-ins-slot="layers-accuracy"></div>
        </section>
      </div>
    </aside>

    <div id="help-popover" class="hidden" role="dialog" aria-label="Navigation controls">
      <div class="help-head">
        <div>
          ${helpHubLinkHtml}
          <h2>${safeTitle}</h2>
          <p class="sub">${safeSub}</p>
        </div>
        <button id="help-close" type="button" title="Close help (Esc)">✕</button>
      </div>
      <div class="desktop-only">${helpDesktopHtml}</div>
      <div class="touch-only">${helpTouchHtml}</div>
    </div>

    <button id="hud-restore" class="hidden" type="button" title="Show interface (H)">Show UI (H)</button>
    ${unitOverlaysHtml}
    <div id="shared-banner" class="hidden" role="status"></div>
    <div id="walk-hint" class="hidden" aria-live="polite"></div>
    <div id="toast" class="hidden" role="status" aria-live="polite"></div>

    <div id="sunbar" class="hidden" role="region" aria-label="Sun date and time controls">
      <input id="sun-date" class="sun-secondary" type="date" aria-label="Date" />
      <button id="sun-play" type="button" title="Play / pause the day">▶</button>
      <input id="sun-time" type="range" min="0" max="1439" step="1" aria-label="Time of day" />
      <span id="sun-time-label"></span>
      <button id="sun-more" type="button" title="Date, solstice presets &amp; sun info" aria-expanded="false">Date ▴</button>
      <span class="presets sun-secondary">
        <button data-sun-preset="mar" type="button" title="March equinox">Mar 20</button>
        <button data-sun-preset="jun" type="button" title="June solstice">Jun 21</button>
        <button data-sun-preset="sep" type="button" title="September equinox">Sep 23</button>
        <button data-sun-preset="dec" type="button" title="December solstice">Dec 21</button>
        <button data-sun-preset="now" type="button" title="Current date and time">Now</button>
      </span>
      <button id="sun-close" type="button" title="Hide sun bar" aria-label="Hide sun bar">✕</button>
      <div id="sun-readout" class="sun-secondary"></div>
    </div>
  `;
  bindCreditBannerInteractions(document);
}
