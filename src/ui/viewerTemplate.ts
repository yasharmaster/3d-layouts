import type { LayoutConfig } from '../config/layoutConfig';

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/**
 * Inject the shared 3D viewer DOM shell into `document.body` so each layout's HTML file
 * stays a tiny ~15-line Vite MPA stub sharing one JS/CSS bundle.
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

    <div id="start-overlay">
      <div class="card">
        <a class="hub-back" href="${safeHub}">← All 3D layouts</a>
        <h1>${safeTitle}</h1>
        <p class="sub">${safeSub}</p>
        <div class="desktop-only">
          <p><b>Click to walk.</b></p>
          <ul>
            <li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / arrows: walk · mouse: look · <kbd>Shift</kbd>: faster</li>
            <li><kbd>Esc</kbd>: free cursor for controls · <b>click scene</b>: resume mouse-look · <b>drag</b>: glance</li>
            <li><kbd>V</kbd>: walk ↔ orbit · <kbd>E</kbd>: edit interiors · <kbd>M</kbd>: tape measure · <kbd>N</kbd>: minimap · <kbd>P</kbd>: screenshot · <kbd>?</kbd>: help</li>
            <li>Use the panel (top-right) to jump to rooms, change interior layouts, show the drawing overlay, or compute sun-hours.</li>
            <li>Use the bar at the bottom to set the date and time of day.</li>
          </ul>
        </div>
        <div class="touch-only">
          <p><b>Tap anywhere to start walking.</b></p>
          <ul>
            <li><b>Left joystick:</b> walk (push to edge to move faster) · <b>Drag screen:</b> look around</li>
            <li><b>Top bar:</b> switch Walk ⇄ Orbit, jump to rooms, Plan, or ${esc(exteriorBtn)} view</li>
            <li><b>Orbit mode:</b> one-finger rotate · two-finger pinch to zoom &amp; pan</li>
            <li><b>Bottom bar:</b> slide time of day or tap the date pill for presets · <b>Controls</b> (top-right) for sun-hours &amp; measure</li>
          </ul>
        </div>
      </div>
    </div>

    <div id="crosshair"></div>
    <div id="hud">
      <div id="compass"><div id="compass-needle">N</div></div>
      <div id="hud-heading"></div>
    </div>
    <div id="info-floor" class="info"></div>

    <div id="mobile-bar" role="toolbar" aria-label="Quick navigation">
      <button id="mobile-mode" type="button" title="Switch Walk / Orbit">⇄ Orbit</button>
      <select id="mobile-goto" aria-label="Go to room"></select>
      <button id="mobile-plan" type="button" title="Top-down plan view">Plan</button>
      <button id="mobile-campus" type="button" title="${esc(exteriorTitle)}">${esc(exteriorBtn)}</button>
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

    <div id="sunbar">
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
      <div id="sun-readout" class="sun-secondary"></div>
    </div>
  `;
}
