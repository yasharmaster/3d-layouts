import type { LayoutConfig } from '../config/layoutConfig';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/**
 * Inject the shared 3D viewer DOM shell into `document.body` so each layout's HTML file
 * stays a tiny ~20-line Vite MPA stub sharing one JS/CSS bundle.
 */
export function mountViewerShell(config: LayoutConfig, hubUrl: string): void {
  const exteriorBtn = config.exteriorViewLabel ?? 'Site';
  const exteriorTitle = config.exteriorViewGuiLabel ?? 'Site overview';
  const safeTitle = esc(config.title);
  const safeSub = esc(config.subtitle);
  const safeHub = esc(hubUrl);

  document.title = `${config.title} · 3D walkthrough`;
  document.body.innerHTML = `
    <div id="app"></div>
    <div id="loading">Loading ${safeTitle}…</div>

    <div id="crosshair"></div>
    <div id="info-floor" class="info"></div>

    <nav id="view-controls" class="vc" role="toolbar" aria-label="View controls">
      <div id="vc-caption" class="vc-caption">3D cutaway</div>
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
      <div class="vc-mode-dock">
        <button id="vc-step-btn" class="vc-pill is-primary" type="button" aria-pressed="false">Step inside</button>
        <div class="vc-quick-row">
          <button id="vc-top-btn" class="vc-chip" type="button" title="Top-down plan view">Top</button>
          <button id="vc-site-btn" class="vc-chip" type="button" title="${esc(exteriorTitle)}">${esc(exteriorBtn)}</button>
        </div>
      </div>
    </nav>

    <div id="help-popover" class="hidden" role="dialog" aria-label="Navigation controls">
      <div class="help-head">
        <div>
          <a class="hub-back" href="${safeHub}">← All 3D layouts</a>
          <h2>${safeTitle}</h2>
          <p class="sub">${safeSub}</p>
        </div>
        <button id="help-close" type="button" title="Close help (Esc)">✕</button>
      </div>
      <div class="desktop-only">
        <ul>
          <li><b>3D cutaway:</b> drag to orbit · scroll to zoom · right-drag to pan · <b>Step inside</b> to walk</li>
          <li><b>Walk mode:</b> click scene for mouse-look · <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / arrows · <kbd>Shift</kbd> faster · <kbd>Esc</kbd> free cursor</li>
          <li><kbd>V</kbd> walk ↔ 3D · <kbd>E</kbd> edit interiors · <kbd>M</kbd> tape measure · <kbd>N</kbd> minimap · <kbd>P</kbd> screenshot · <kbd>H</kbd> hide UI · <kbd>?</kbd> help</li>
        </ul>
      </div>
      <div class="touch-only">
        <ul>
          <li><b>3D cutaway:</b> one-finger rotate · two-finger pinch to zoom &amp; pan</li>
          <li><b>Step inside:</b> left joystick to walk (outer ring faster) · drag screen to look</li>
          <li><b>Sun button:</b> open date &amp; time scrubber · <b>Compass:</b> snap North / Plan-Up</li>
        </ul>
      </div>
    </div>

    <button id="hud-restore" class="hidden" type="button" title="Show interface (H)">Show UI (H)</button>

    <div id="mobile-bar" role="toolbar" aria-label="Quick room navigation">
      <select id="mobile-goto" aria-label="Go to room"></select>
    </div>

    <div id="touch-joystick" class="hidden" aria-label="Walk joystick">
      <span class="joy-dir joy-up" aria-hidden="true">▲</span>
      <span class="joy-dir joy-down" aria-hidden="true">▼</span>
      <span class="joy-dir joy-left" aria-hidden="true">◀</span>
      <span class="joy-dir joy-right" aria-hidden="true">▶</span>
      <div id="touch-joystick-knob"></div>
    </div>

    <div id="measure-readout" class="hidden"></div>
    <div id="shared-banner" class="hidden" role="status"></div>
    <div id="minimap" class="hidden" aria-label="2D floor plan minimap">
      <div class="minimap-head">
        <span>Map · tap to go</span>
        <button id="minimap-close" type="button" title="Hide minimap (N)">✕</button>
      </div>
      <canvas id="minimap-canvas"></canvas>
    </div>
    <div id="sunhours-panel" class="hidden"></div>
    <div id="interior-panel" class="hidden" role="region" aria-label="Interior customiser"></div>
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
}
