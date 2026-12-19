const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Regression coverage for the 2026-12-19 audit round. Behavioral checks run
// the real modules in a vm where that is practical; DOM-wiring fixes use
// source assertions in the style of the existing wiring tests.

function readSource(...segments) {
  return fs.readFileSync(path.join(__dirname, '..', ...segments), 'utf8');
}

function loadModule(segments, extraSandbox = {}) {
  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Date,
    JSON,
    Promise,
    window: {},
    localStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {}
    },
    document: {
      createElement() {
        return { style: {}, appendChild() {}, setAttribute() {}, getContext() { return {}; } };
      }
    },
    ...extraSandbox
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(readSource(...segments), sandbox, { filename: segments.join('/') });
  return sandbox;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

// 1. Imported inline images must be data:image/ URLs, never external URLs.
function testProjectImportRejectsExternalImageUrls() {
  const sandbox = loadModule(['js', 'modules', 'project-manager.js']);
  const manager = Object.create(sandbox.window.ProjectManager.prototype);
  const resolve = () => 'data:image/png;base64,AAAA';

  const scene = manager.inflateSceneFromPackage({
    stampedImages: [
      { imageSrc: 'https://evil.example/x.png', x: 0, y: 0 },
      { src: 'http://evil.example/y.png', x: 0, y: 0 },
      { imageSrc: 'data:image/png;base64,BBBB', x: 1, y: 1 },
      { imageAsset: { id: 'a1' }, x: 2, y: 2 },
      { x: 3, y: 3 }
    ]
  }, resolve);
  assert.equal(scene.stampedImages.length, 2,
    'external-URL and source-less stamped images must be dropped on inflate');
  assert.ok(scene.stampedImages.every((img) => img.imageSrc.startsWith('data:image/')));

  const bgExternal = manager.inflateBackgroundFromPackage(
    { backgroundImageData: 'https://evil.example/bg.png' }, resolve);
  assert.equal(bgExternal.backgroundImageData, null,
    'external backgroundImageData must be nulled on inflate');
  const bgInline = manager.inflateBackgroundFromPackage(
    { backgroundImageData: 'data:image/png;base64,CCCC' }, resolve);
  assert.equal(bgInline.backgroundImageData, 'data:image/png;base64,CCCC');
  const bgAsset = manager.inflateBackgroundFromPackage(
    { backgroundImageAsset: { id: 'b1' } }, resolve);
  assert.equal(bgAsset.backgroundImageData, 'data:image/png;base64,AAAA');

  // The shared import entry (package + legacy) must sanitize the library,
  // page backgrounds and page scenes the same way.
  const source = readSource('js', 'modules', 'project-manager.js');
  assert.match(source, /isInlineImageDataUrl\(nextBackground\.backgroundImageData\)/,
    'normalizeImportedBackgroundState must gate backgroundImageData on data:image/');
  const applyBody = source.slice(source.indexOf('async applyImportedProjectState'));
  assert.match(applyBody, /isInlineImageDataUrl\(image\?\.data\)/,
    'applyImportedProjectState must drop non-inline uploaded library images');
}

// 2. Custom fonts must be inline base64 data URLs; FontFace url() is quoted.
function testCustomFontDataMustBeInlineBase64() {
  const settings = readSource('js', 'modules', 'settings-manager.js');
  const isValid = settings.slice(settings.indexOf('function isValidCustomFont'));
  assert.match(isValid.slice(0, 600), /data:/,
    'isValidCustomFont must require a data: URL');
  assert.match(isValid.slice(0, 600), /;base64,/,
    'isValidCustomFont must require ;base64, payload');
  for (const file of [['js', 'modules', 'settings-manager.js'], ['js', 'modules', 'insert-text-manager.js']]) {
    const source = readSource(...file);
    assert.doesNotMatch(source, /new FontFace\(name, `url\(\$\{data\}\)`\)/,
      `${file.join('/')} must not interpolate font data into an unquoted url()`);
    assert.match(source, /url\("/, `${file.join('/')} must quote the FontFace url()`);
  }
}

// 3. Plot expressions are length-capped so imports cannot freeze redraws.
function testPlotExpressionLengthCap() {
  const sandbox = loadModule(['js', 'background.js']);
  const proto = sandbox.window.BackgroundManager.prototype;
  const stub = Object.create(proto);
  const long = 'x+'.repeat(50000) + 'x';
  const normalized = proto.normalizePlotExpression.call(stub, long, 'coordinate');
  assert.ok(normalized.length <= 512,
    `normalized plot expression must be capped at 512 chars, got ${normalized.length}`);
  assert.equal(proto.normalizePlotExpression.call(stub, 'y = x^2', 'coordinate'), 'x^2');
}

// 4. Multi-page zip entry names are sanitized like single-page downloads.
function testZipEntryNamesSanitized() {
  const source = readSource('js', 'export.js');
  const capture = source.slice(source.indexOf('async captureCurrentPageImage'),
    source.indexOf('async getProjectManagerForArchive'));
  assert.match(capture, /replace\(\/\[\\\\\/:\*\?"<>\|\]\/g, '-'\)/,
    'captureCurrentPageImage must sanitize the entry filename');
  const archive = source.slice(source.indexOf('async downloadImageArchive'),
    source.indexOf('async exportCanvas'));
  assert.match(archive, /replace\(\/\[\\\\\/:\*\?"<>\|\]\/g, '-'\)/,
    'downloadImageArchive must sanitize entry names before zipping');
}

// 5. Badge sync workflow must commit the sw.js change its script makes.
function testBadgeWorkflowCommitsSwJs() {
  const workflow = readSource('.github', 'workflows', 'sync-version-badge.yml');
  assert.match(workflow, /git diff --quiet --[^\n]*\bsw\.js\b/,
    'badge workflow diff check must include sw.js');
  assert.match(workflow, /git add[^\n]*\bsw\.js\b/,
    'badge workflow must stage sw.js');
}

// 6. /sw.js must revalidate instead of sitting in HTTP cache for an hour.
function testServiceWorkerNotLongCached() {
  const source = readSource('server.js');
  assert.match(source, /sw\.js[\s\S]{0,200}no-cache|no-cache[\s\S]{0,200}sw\.js/,
    'server must special-case /sw.js to no-cache');
}

// 7. History memory estimate counts imageSrc data URLs and decoded bitmaps.
function testHistoryEstimateCountsImageSrc() {
  const sandbox = loadModule(['js', 'history.js']);
  const proto = sandbox.window.HistoryManager.prototype;
  const stub = Object.create(proto);
  const dataUrl = 'data:image/png;base64,' + 'A'.repeat(100000);
  const bytes = proto.estimateSceneStateByteLength.call(stub, {
    stampedImages: [{ imageSrc: dataUrl, imageElement: { naturalWidth: 100, naturalHeight: 50 } }]
  });
  assert.ok(bytes >= dataUrl.length * 2,
    `imageSrc data URL must count toward the history cap, got ${bytes}`);
  assert.ok(bytes >= 100 * 50 * 4,
    'decoded imageElement bitmap must count toward the history cap');
}

// 8. Sub-threshold circles/ellipses are not stored or written to history.
function testTinyShapeNotCommitted() {
  const source = readSource('js', 'modules', 'shape-drawing.js');
  assert.match(source, /isDegenerateShape|hasDrawableGeometry|isShapeBelowDrawThreshold/,
    'shape manager must gate commits on the draw threshold');
  const stop = source.slice(source.indexOf('stopDrawing() {'), source.indexOf('isDegenerateShape(shapeType'));
  assert.match(stop, /isDegenerateShape|hasDrawableGeometry|isShapeBelowDrawThreshold/,
    'stopDrawing must consult the threshold gate before storing/history');
}

// 9. Hit testing respects breakIndices and single-point strokes.
function testPointNearStrokeSegments() {
  const sandbox = loadModule(['js', 'drawing.js']);
  const proto = sandbox.window.DrawingEngine.prototype;
  const stub = Object.create(proto);

  const single = { points: [{ x: 10, y: 10 }], breakIndices: [] };
  assert.equal(proto.isPointNearStroke.call(stub, 11, 10, single, 5), true,
    'single-point stroke must be selectable near the point');
  assert.equal(proto.isPointNearStroke.call(stub, 100, 100, single, 5), false);

  const broken = {
    points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 100, y: 100 }, { x: 110, y: 100 }],
    breakIndices: [2]
  };
  // Midpoint of the phantom segment across the break (10,0)->(100,100).
  assert.equal(proto.isPointNearStroke.call(stub, 55, 50, broken, 5), false,
    'the segment across a break must not register a hit');
  assert.equal(proto.isPointNearStroke.call(stub, 5, 1, broken, 5), true);
}

// 10. Short arrows clamp the arrowhead so the shaft never overshoots.
function testShortArrowClamped() {
  const source = readSource('js', 'modules', 'shape-drawing.js');
  const canvasArrow = source.slice(source.indexOf('drawArrowLine(ctx, start, end, isDouble'));
  assert.match(canvasArrow.slice(0, 1400), /Math\.min\([\s\S]{0,200}?length/,
    'canvas arrow size must clamp against line length');
  const svgArrow = source.slice(source.indexOf('buildSvgArrowMarkup(stroke'));
  assert.match(svgArrow.slice(0, 1400), /Math\.min\([\s\S]{0,200}?length/,
    'SVG arrow size must clamp against line length');
}

// 11. Ctrl+wheel with deltaY === 0 is not a zoom-out.
function testZeroDeltaWheelIgnored() {
  const source = readSource('js', 'modules', 'zoom-runtime.js');
  assert.match(source, /deltaY === 0|delta === 0/,
    'zoom handler must ignore zero-delta wheel events');
}

// 12. Sync snapshot respects the clear-local-data guard.
function testSyncSnapshotClearGuard() {
  const source = readSource('js', 'modules', 'session-persistence-runtime.js');
  const sync = source.slice(source.indexOf('function saveSessionSnapshotSync'),
    source.indexOf('async function saveSession'));
  assert.match(sync, /isClearingLocalData/,
    'saveSessionSnapshotSync must bail out while clearing local data');
}

// 13. Timezone setting is validated; empty/invalid values cannot stick.
function testTimezoneValidation() {
  const source = readSource('js', 'time-display.js');
  assert.match(source, /isValidTimezone|normalizeTimezone/,
    'time display must validate timezone values with Intl');
  const setter = source.slice(source.indexOf('setTimezone(timezone)'));
  assert.match(setter.slice(0, 500), /isValidTimezone|normalizeTimezone/,
    'setTimezone must reject invalid/empty timezones');
}

// 14. Scoreboard name edit ignores Enter during IME composition.
function testScoreboardImeEnterGuard() {
  const source = readSource('js', 'modules', 'scoreboard.js');
  const handler = source.slice(source.indexOf("nameEl.addEventListener('keydown'"));
  assert.match(handler.slice(0, 400), /isComposing/,
    'team-name Enter handler must ignore IME composition');
  assert.match(handler.slice(0, 400), /229/,
    'team-name Enter handler must ignore the IME 229 keyCode');
}

// 15. A saved empty name list stays empty instead of reviving defaults.
function testRandomPickerEmptyNamesRespected() {
  const source = readSource('js', 'modules', 'random-picker.js');
  assert.doesNotMatch(source,
    /!\(Array\.isArray\(savedConfig\.names\) && savedConfig\.names\.length > 0\)/,
    'empty saved names array must not be replaced with defaults');
  assert.match(source, /!Array\.isArray\(savedConfig\.names\)/,
    'defaults apply only when saved names is not an array');
}

// 16. Teaching-tool gestures end when the pointer is released outside.
function testTeachingToolsButtonsGuard() {
  const source = readSource('js', 'modules', 'teaching-tools.js');
  const move = source.slice(source.indexOf('handleMouseMove(e)'),
    source.indexOf('handleResize(e)'));
  assert.match(move, /buttons === 0/,
    'handleMouseMove must detect release-outside via buttons === 0');
  assert.match(move, /handleMouseUp/,
    'handleMouseMove must run mouse-up cleanup on release-outside');
}

// 17. Tool overlay is attached before layout reads offsetWidth.
function testToolOverlayAttachedBeforeLayout() {
  const source = readSource('js', 'modules', 'teaching-tools.js');
  const create = source.slice(source.indexOf('createToolOverlay(tool)'),
    source.indexOf('clamp(value, min, max)'));
  const appendAt = create.indexOf('document.body.appendChild(overlay)');
  const updateAt = create.indexOf('this.updateToolOverlay(tool, overlay)');
  assert.ok(appendAt !== -1 && updateAt !== -1 && appendAt < updateAt,
    'createToolOverlay must appendChild before updateToolOverlay');
}

// 18. Inserted tools are clamped inside the canvas.
function testInsertToolsClampedToCanvas() {
  const source = readSource('js', 'modules', 'teaching-tools.js');
  const insert = source.slice(source.indexOf('insertTools()'),
    source.indexOf('addTool(tool)'));
  assert.match(insert, /clamp|Math\.min\(Math\.max/,
    'insertTools must clamp tool positions into the canvas');
  assert.match(insert, /canvasHeight -/,
    'insertTools y clamp must account for tool height');
  assert.match(insert, /canvasWidth -/,
    'insertTools x clamp must account for tool width');
}

const tests = [
  testProjectImportRejectsExternalImageUrls,
  testCustomFontDataMustBeInlineBase64,
  testPlotExpressionLengthCap,
  testZipEntryNamesSanitized,
  testBadgeWorkflowCommitsSwJs,
  testServiceWorkerNotLongCached,
  testHistoryEstimateCountsImageSrc,
  testTinyShapeNotCommitted,
  testPointNearStrokeSegments,
  testShortArrowClamped,
  testZeroDeltaWheelIgnored,
  testSyncSnapshotClearGuard,
  testTimezoneValidation,
  testScoreboardImeEnterGuard,
  testRandomPickerEmptyNamesRespected,
  testTeachingToolsButtonsGuard,
  testToolOverlayAttachedBeforeLayout,
  testInsertToolsClampedToCanvas
];

let failures = 0;
for (const test of tests) {
  try {
    test();
    console.log(`ok - ${test.name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL - ${test.name}: ${error.message}`);
  }
}
assert.equal(failures, 0, `${failures} audit regression check(s) failed`);
console.log('audit-2026-12-19-regression.test: all assertions passed');
