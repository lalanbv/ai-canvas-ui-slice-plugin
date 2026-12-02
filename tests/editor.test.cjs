const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM, VirtualConsole } = require('jsdom');
const bundle = fs.readFileSync(path.join(__dirname, '../ui.js'), 'utf8');

function createDom() {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => {
    // jsdom's CSS parser does not support the panel's container queries.
    if (error.type !== 'css parsing') console.error(error);
  });
  return new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
}

function fakeImageEncoding(callback, format = 'image/png') {
  callback(new this.ownerDocument.defaultView.Blob([this.width + 'x' + this.height], { type: format }));
}

function provideDialogMethods(window) {
  const dialog = window.HTMLDialogElement.prototype;
  dialog.showModal ??= function () { this.open = true; };
  dialog.close ??= function () {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new window.Event('close'));
  };
  window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,AA==';
}

test('canvas editing, splitting, merging and draft output', async () => {
  const dom = createDom();
  const { window } = dom;
  provideDialogMethods(window);
  window.__AI_CANVAS_PLUGIN_HOST__ = { exports: {} };
  window.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
  window.Image = class { naturalWidth = 100; naturalHeight = 100; async decode() {} };
  const contexts = new Map();
  window.HTMLCanvasElement.prototype.getContext = function () {
    if (!contexts.has(this)) contexts.set(this, {
      draws: 0, clears: 0, drawImage() { this.draws++; }, clearRect() { this.clears++; },
      stroke() {}, strokeRect() {}, fillRect() {}, clip() {}, setLineDash() {}, fillText() {},
      beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, save() {}, restore() {},
    });
    return contexts.get(this);
  };
  const frames = new Map();
  let frameId = 0;
  window.requestAnimationFrame = (callback) => { frames.set(++frameId, callback); return frameId; };
  window.cancelAnimationFrame = (id) => frames.delete(id);
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  window.HTMLCanvasElement.prototype.toBlob = fakeImageEncoding;
  const captures = new Set();
  window.HTMLElement.prototype.setPointerCapture = (id) => captures.add(id);
  window.HTMLElement.prototype.hasPointerCapture = (id) => captures.has(id);
  window.HTMLElement.prototype.releasePointerCapture = (id) => captures.delete(id);
  let hidden = false;
  Object.defineProperty(window.document, 'hidden', { get: () => hidden });
  const setHidden = (value) => {
    hidden = value;
    window.document.dispatchEvent(new window.Event('visibilitychange'));
  };
  const timers = new Set();
  let nextTimer = 0;
  window.setInterval = () => {
    const timer = ++nextTimer;
    timers.add(timer);
    return timer;
  };
  window.clearInterval = (timer) => { timers.delete(timer); };
  window.eval(bundle);
  const requests = [];
  const submissions = [];
  const cropReply = { ok: true, value: { url: 'data:image/png;base64,AA==', uiSliceCandidateId: 'new-candidate' } };
  let replyToCrop = (input) => ({ ok: true, value: { ...cropReply.value, uiSliceCandidateId: input.prompt.includes('轮廓') ? 'contour' : 'rectangle' } });
  let draftSaveReply = { cancelled: true };
  let finishOpenDraft;
  const draftReply = new Promise((resolve) => { finishOpenDraft = resolve; });
  const snapshot = { width: 100, height: 100, sourceSha256: 'source', previewPngBase64: 'AA==',
    supportsDraftSaveAs: true, draftRef: 'original-draft',
    previewPngBase64Chunks: ['iVBO', 'Rw0K'], missing: [
    { name: '背景', reason: '被遮挡', box: [100, 100, 400, 400] }, { name: '位置未知', reason: '无法分离' },
  ], items: [
    { label: '轮廓', rect: { x0: 10, y0: 10, x1: 70, y1: 70 }, rings: [[[10, 10], [70, 10], [70, 70], [10, 70]], [[20, 20], [30, 20], [30, 30], [20, 30]]] },
    { label: '矩形', rect: { x0: 88, y0: 75, x1: 94, y1: 95 }, rings: [], description: '蓝色竖条', prompt: '绘制带浅蓝边缘的竖条' },
  ] };
  const root = window.document.getElementById('root');
  const destroy = window.__AI_CANVAS_PLUGIN_HOST__.exports.UiSliceDialog(root, {
    host: { uiSliceDraft: true, uiSliceCropGenerationLimit: 144, uiSliceOriginalImages: true },
    node: { id: 'source-node', data: { label: '原始设计图' } },
    submit: async (payload) => { submissions.push(payload); },
    resources: { self: [{ mediaType: 'image/png', resourceId: 'test' }] },
    models: [{ id: 'image', name: '生图模型', category: 'image', provider: 'test', inputModalities: ['image'] }],
    runEffect: async (input) => {
      requests.push(input);
      if (input.type === 'model.generate' && input.uiSliceCrop) return replyToCrop(input);
      if (input.type === 'image.uiSlice.publish' && input.includeSource) return { ok: true, value: draftSaveReply };
      return { ok: true, value: input.type === 'image.uiSlice.openDraft' ? await draftReply : { cancelled: true } };
    },
    close: async () => {},
  });
  const action = (name) => root.querySelector('[data-action="' + name + '"]');
  const ready = async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!action('openDraft').disabled && root.querySelectorAll('.slice-row').length) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('editor did not become ready');
  };
  action('openDraft').click();
  assert.equal(timers.size, 1);
  setHidden(true);
  assert.equal(timers.size, 0);
  finishOpenDraft(snapshot);
  await ready();
  assert.equal(hidden, true);
  assert.equal(root.querySelector('[data-field="baseImage"]').getAttribute('src'), 'data:image/png;base64,iVBORw0K');
  assert.equal(root.querySelectorAll('.slice-row canvas:not([hidden])').length, snapshot.items.length);
  setHidden(false);
  assert.equal(timers.size, 0);
  assert.equal(requests.filter(({ type }) => type === 'image.uiSlice.openDraft').length, 1);
  const canvas = root.querySelector('canvas[data-field="canvas"]');
  const pointer = (type, x, y, id = 1, options = {}) => {
    const event = new window.MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y, ...options });
    Object.defineProperty(event, 'pointerId', { value: id });
    canvas.dispatchEvent(event);
    if (type === 'pointerup' || type === 'pointercancel' || type === 'lostpointercapture') captures.delete(id);
  };
  const button = (container, label) => [...container.querySelectorAll('button')].find((entry) => entry.textContent === label);
  let firstRow = root.querySelector('.slice-row');
  let narrow = root.querySelector('.slice-row:last-child');
  const selectionCount = () => root.querySelectorAll('.slice-row input:checked').length;
  const master = root.querySelector('[data-field="selectAll"]');
  const results = root.querySelector('[data-field="results"]');
  const viewport = root.querySelector('[data-field="viewport"]');
  let reveals = 0;
  viewport.scrollIntoView = () => { reveals++; };
  Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 40 });
  Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 50 });
  narrow.querySelector('.slice-card-title strong').click();
  assert.equal(narrow.dataset.active, 'true');
  const locationDialog = root.querySelector('[data-field="locationDialog"]');
  const locationBox = root.querySelector('[data-field="locationBox"]').style;
  assert.equal(locationDialog.open, false);
  assert.equal(viewport.scrollLeft, 71);
  assert.equal(viewport.scrollTop, 60);
  narrow.querySelector('.slice-thumbnail').click();
  assert.equal(locationDialog.open, true);
  assert.equal(root.querySelector('[data-field="locationDescription"]').textContent, '蓝色竖条');
  const narrowPrompt = root.querySelector('[data-field="locationPrompt"]').textContent;
  assert.match(narrowPrompt, /绘制带浅蓝边缘的竖条/);
  assert.match(root.querySelector('[data-field="locationInfo"]').textContent, /6 × 20 px/);
  assert.equal(root.querySelector('[data-field="locationImage"]').src, root.querySelector('[data-field="baseImage"]').src);
  assert.deepEqual([locationBox.left, locationBox.top, locationBox.width, locationBox.height], ['88%', '75%', '6%', '20%']);
  assert.match(locationDialog.textContent, /矩形/);
  let hostEscape = 0;
  const closeHost = (event) => {
    if (event.key === 'Escape') { hostEscape++; event.preventDefault(); }
  };
  window.addEventListener('keydown', closeHost);
  const pressEscape = (target) => target.dispatchEvent(new window.KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true,
  }));
  assert.equal(pressEscape(action('closeLocation')), true);
  assert.equal(hostEscape, 0);
  action('closeLocation').click();
  const originalLabel = narrow.querySelector('input[name="label"]');
  const labelValue = originalLabel.value;
  originalLabel.value = '暂存名称';
  assert.equal(pressEscape(narrow.querySelector('.slice-thumbnail')), false);
  assert.equal(hostEscape, 0);
  assert.equal(root.querySelector('[data-field="leaveDialog"]').open, true);
  root.querySelector('[data-field="leaveDialog"]').close();
  originalLabel.value = labelValue;
  window.removeEventListener('keydown', closeHost);
  firstRow.querySelector('button.slice-thumbnail').click();
  assert.equal(firstRow.dataset.active, 'true');
  assert.equal(narrow.dataset.active, 'false');
  assert.match(root.querySelector('[data-field="locationDescription"]').textContent, /没有识别描述/);
  assert.equal(locationDialog.open, true);
  assert.deepEqual([locationBox.left, locationBox.top, locationBox.width, locationBox.height], ['10%', '10%', '60%', '60%']);
  locationDialog.close();
  assert.equal(selectionCount(), 0);
  assert.equal(root.querySelector('[data-field="editActions"]').hidden, true);
  narrow.querySelector('input[type="checkbox"]').click();
  narrow.querySelector('summary').click();
  assert.equal(firstRow.dataset.active, 'true');
  assert.equal(reveals, 1);
  assert.equal(locationDialog.open, false);
  narrow.querySelector('summary').click();
  action('clearSelection').click();
  delete viewport.clientWidth;
  delete viewport.clientHeight;
  const modelPicker = root.querySelector('[data-field="imageModel"]');
  modelPicker.value = 'image';
  modelPicker.dispatchEvent(new window.Event('change'));
  master.click();
  assert.equal(selectionCount(), 2);
  action('invertSelection').click();
  assert.equal(selectionCount(), 0);
  firstRow.querySelector('input[type="checkbox"]').click();
  assert.equal(master.indeterminate, true);
  action('invertSelection').click();
  assert.equal(narrow.querySelector('input[type="checkbox"]').checked, true);
  action('clearSelection').click();
  assert.equal(selectionCount(), 0);
  const nativeQueryAll = window.Element.prototype.querySelectorAll;
  let singleSelectionQueries = 0;
  window.Element.prototype.querySelectorAll = function (...args) {
    singleSelectionQueries++;
    return nativeQueryAll.apply(this, args);
  };
  firstRow.querySelector('input[type="checkbox"]').click();
  assert.equal(singleSelectionQueries, 0);
  window.Element.prototype.querySelectorAll = nativeQueryAll;
  action('clearSelection').click();
  results.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'a', ctrlKey: true }));
  assert.equal(selectionCount(), 2);
  action('clearSelection').click();
  firstRow.querySelector('input[type="checkbox"]').click();
  narrow.querySelector('input[type="checkbox"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true, shiftKey: true }));
  assert.equal(selectionCount(), 2);
  action('clearSelection').click();

  const cropRequests = () => requests.filter(({ uiSliceCrop }) => uiSliceCrop);
  button(narrow, '此项生图').click();
  action('confirmGeneration').click();
  await ready();
  assert.equal(requests.filter(request => request.uiSliceCrop).at(-1).prompt, narrowPrompt);
  assert.equal(cropRequests().length, 1);
  assert.equal(cropRequests()[0].imageUrls[0], 'data:image/png;base64,' + Buffer.from('6x20').toString('base64'));
  assert.match(cropRequests()[0].prompt, /矩形/);
  assert.equal(button(narrow, '添加到画布').hidden, false);
  firstRow.querySelector('input[type="checkbox"]').click();
  action('generateSelected').click();
  action('confirmGeneration').click();
  await ready();
  assert.equal(cropRequests().length, 2);
  assert.match(cropRequests()[1].prompt, /轮廓/);
  replyToCrop = (input) => input.prompt.includes('轮廓') ? { ok: false, error: '测试失败' } : cropReply;
  action('generateAll').click();
  action('confirmGeneration').click();
  await ready();
  assert.equal(cropRequests().length, 4);
  assert.match(firstRow.querySelector('.slice-candidate').textContent, /已保留上次结果/);
  assert.equal(button(firstRow, '添加到画布').hidden, false);
  button(firstRow, '添加到画布').click();
  await ready();
  const nodeData = submissions.at(-1);
  assert.equal(nodeData.imageUrl, cropReply.value.url);
  assert.equal(nodeData.uiSliceCandidateId, 'contour');
  assert.equal(cropRequests()[2].uiSlicePreviousId, 'contour');
  assert.equal(nodeData.prompt, cropRequests()[1].prompt);
  assert.equal(nodeData.description, cropRequests()[1].uiSliceDescription);
  assert.match(nodeData.description, /轮廓.*60×60/);
  assert.equal(nodeData.model, 'image');
  assert.equal(nodeData.provider, 'test');
  assert.deepEqual(JSON.parse(JSON.stringify(nodeData.uiSliceSource)), {
    ...snapshot.items[0], nodeId: 'source-node', sourceLabel: '原始设计图', sha256: snapshot.sourceSha256,
    width: snapshot.width, height: snapshot.height, index: 1,
  });
  let releaseCrop;
  let markCropStarted;
  const cropStarted = new Promise((resolve) => { markCropStarted = resolve; });
  replyToCrop = () => new Promise((resolve) => { releaseCrop = resolve; markCropStarted(); });
  action('generateAll').click();
  action('confirmGeneration').click();
  await cropStarted;
  action('stopGeneration').click();
  releaseCrop(cropReply);
  await ready();
  assert.equal(cropRequests().length, 5);
  assert.match(root.querySelector('[data-field="status"]').textContent, /未运行 1/);
  assert.equal(button(narrow, '添加到画布').hidden, false);
  action('clearSelection').click();
  pointer('pointerdown', 91, 84);
  pointer('pointerup', 91, 84);
  assert.equal(narrow.dataset.active, 'true');
  assert.equal(action('saveDraft').disabled, false);
  pointer('pointerdown', 94, 84);
  pointer('pointerup', 99, 84);
  assert.equal(narrow.querySelector('input[name="x0"]').value, '88');
  assert.equal(narrow.querySelector('input[name="x1"]').value, '99');
  action('cancelEdit').click();
  assert.equal(narrow.querySelector('input[name="x1"]').value, '94');
  button(firstRow, '画布调整').click();
  const base = contexts.get(root.querySelector('canvas[data-field="baseCanvas"]'));
  const overlay = contexts.get(canvas);
  const baseDraws = base.draws;
  const overlayClears = overlay.clears;
  pointer('pointerdown', 45, 45);
  for (let pos = 46; pos < 50; pos++) pointer('pointermove', pos, pos);
  assert.equal(frames.size, 1);
  pointer('pointercancel', 49, 49, 2);
  assert.equal(frames.size, 1);
  const callback = frames.values().next().value;
  frames.clear();
  callback();
  assert.equal(base.draws, baseDraws);
  assert.equal(overlay.clears, overlayClears + 1);
  assert.equal(overlay.draws, 0);
  pointer('pointermove', 49, 49);
  pointer('pointerup', 50, 50);
  assert.equal(frames.size, 0);
  assert.equal(firstRow.querySelector('input[name="x0"]').value, '15');
  assert.equal(action('saveDraft').disabled, true);
  action('resetEdit').click();
  assert.equal(firstRow.querySelector('input[name="x0"]').value, '10');
  pointer('pointerdown', 45, 45);
  pointer('pointermove', 65, 65);
  pointer('lostpointercapture', 65, 65);
  assert.equal(frames.size, 0);
  pointer('pointerup', 65, 65);
  assert.equal(firstRow.querySelector('input[name="x0"]').value, '10');
  pointer('pointerdown', 45, 45);
  pointer('pointermove', 50, 50);
  pointer('pointerup', 50, 50);
  action('cancelEdit').click();
  assert.equal(firstRow.querySelector('input[name="x0"]').value, '10');
  button(firstRow, '编辑轮廓顶点').click();
  pointer('pointerdown', 10, 10);
  pointer('pointermove', 15, 15);
  pointer('pointerup', 15, 15);
  assert.deepEqual(JSON.parse(firstRow.querySelector('textarea[name="rings"]').value)[0][0], [15, 15]);
  action('confirmEdit').click();
  const visualDialog = root.querySelector('[data-field="visualDialog"]');
  assert.equal(visualDialog.open, true);
  action('visualClear').click();
  action('visualReset').click();
  assert.equal(visualDialog.open, true);
  action('visualConfirm').click();
  await ready();
  assert.deepEqual(JSON.parse(root.querySelector('.slice-row textarea[name="rings"]').value)[0][0], [15, 15]);
  action('undo').click();
  await ready();
  assert.deepEqual(JSON.parse(root.querySelector('.slice-row textarea[name="rings"]').value)[0][0], [10, 10]);
  firstRow = root.querySelector('.slice-row');
  const contour = () => JSON.parse(root.querySelector('.slice-row textarea[name="rings"]').value);
  button(firstRow, '编辑轮廓顶点').click();
  assert.equal(action('deleteVertex').disabled, true);
  action('addVertex').click();
  assert.equal(action('addVertex').getAttribute('aria-pressed'), 'true');
  pointer('pointerdown', 10, 40);
  pointer('pointercancel', 10, 40);
  assert.deepEqual(contour(), snapshot.items[0].rings);
  pointer('pointerdown', 55, 45);
  pointer('pointerup', 55, 45);
  assert.deepEqual(contour(), snapshot.items[0].rings);
  pointer('pointerdown', 10, 40);
  pointer('pointerup', 10, 40);
  assert.deepEqual(contour()[0].at(-1), [10, 40]);
  assert.equal(action('addVertex').getAttribute('aria-pressed'), 'false');
  assert.equal(action('deleteVertex').disabled, false);
  pointer('pointerdown', 10, 40);
  pointer('pointerup', 16, 43);
  assert.deepEqual(contour()[0].at(-1), [16, 43]);
  action('resetEdit').click();
  assert.deepEqual(contour(), snapshot.items[0].rings);
  assert.equal(action('deleteVertex').disabled, true);
  pointer('pointerdown', 20, 20);
  pointer('pointerup', 20, 20);
  action('deleteVertex').click();
  assert.deepEqual(contour()[0], snapshot.items[0].rings[0]);
  assert.deepEqual(contour()[1], [[30, 20], [30, 30], [20, 30]]);
  pointer('pointerdown', 30, 20);
  pointer('pointerup', 30, 20);
  assert.equal(action('deleteVertex').disabled, true);
  action('cancelEdit').click();
  assert.deepEqual(contour(), snapshot.items[0].rings);
  assert.equal(action('addVertex').hidden, true);
  button(firstRow, '编辑轮廓顶点').click();
  action('addVertex').click();
  pointer('pointerdown', 25, 18);
  pointer('pointerup', 25, 18);
  pointer('pointerdown', 10, 10);
  pointer('pointerup', 10, 10);
  action('deleteVertex').click();
  action('confirmEdit').click();
  action('visualConfirm').click();
  await ready();
  assert.deepEqual(contour(), [[[70, 10], [70, 70], [10, 70]], [[20, 20], [25, 20], [30, 20], [30, 30], [20, 30]]]);
  action('undo').click();
  await ready();
  assert.deepEqual(contour(), snapshot.items[0].rings);
  let gapRows = root.querySelectorAll('.slice-gap');
  assert.match(gapRows[0].textContent, /记录位置/);
  assert.match(gapRows[1].textContent, /暂无可定位范围/);
  gapRows[0].querySelector('textarea').value = '保留补图提示';
  button(gapRows[1], '手动框选位置').click();
  assert.equal(action('confirmEdit').disabled, true);
  pointer('pointerdown', 42, 42);
  pointer('pointerup', 58, 58);
  assert.equal(action('confirmEdit').disabled, false);
  action('resetEdit').click();
  assert.equal(action('confirmEdit').disabled, true);
  pointer('pointerdown', 40, 40);
  pointer('pointermove', 60, 60);
  pointer('pointerup', 60, 60);
  action('confirmEdit').click();
  await ready();
  gapRows = root.querySelectorAll('.slice-gap');
  assert.match(gapRows[1].textContent, /400, 400, 600, 600/);
  assert.equal(gapRows[0].querySelector('textarea').value, '保留补图提示');
  button(gapRows[1], '加入切图（保留待补记录）').click();
  await ready();
  assert.equal(root.querySelectorAll('.slice-row').length, 3);
  assert.equal(root.querySelectorAll('.slice-gap').length, 2);
  action('undo').click();
  await ready();
  assert.equal(root.querySelectorAll('.slice-row').length, 2);
  button(root.querySelector('.slice-row'), '画布调整').click();
  pointer('pointerdown', 45, 45);
  pointer('pointermove', 50, 50);
  pointer('pointerup', 50, 50);
  assert.equal(root.querySelector('.slice-row input[name="x0"]').value, '15');
  action('confirmEdit').click();
  action('visualConfirm').click();
  await ready();
  assert.equal(root.querySelector('.slice-row input[name="x0"]').value, '15');
  assert.equal(root.querySelector('.slice-row input[name="y0"]').value, '15');
  pointer('pointerdown', 75, 75);
  pointer('pointermove', 80, 80);
  pointer('pointerup', 80, 80);
  action('confirmEdit').click();
  action('visualConfirm').click();
  await ready();
  assert.equal(root.querySelector('.slice-row input[name="x1"]').value, '80');
  assert.equal(root.querySelector('.slice-row input[name="y1"]').value, '80');
  const boxSplit = button(root.querySelector('.slice-row'), '框选拆分');
  boxSplit.click();
  boxSplit.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  assert.match(root.querySelector('[data-field="editMode"]').textContent, /拖动边框/);
  boxSplit.click();
  pointer('pointerdown', 18, 18);
  pointer('pointermove', 45, 45);
  pointer('pointerup', 45, 45);
  await ready();
  assert.ok(root.querySelectorAll('.slice-row').length > 2);
  for (const checkbox of [...root.querySelectorAll('.slice-row input[type="checkbox"]')].slice(0, 2)) {
    checkbox.click();
  }
  action('merge').click();
  await ready();
  assert.equal(action('saveDraftAs').hidden, false);
  action('saveDraftAs').click();
  await ready();
  assert.equal(requests.at(-1).newDraft, true);
  assert.equal(requests.at(-1).draftRef, undefined);
  draftSaveReply = { fileName: 'original.zip', draftRef: 'original-draft' };
  action('saveDraft').click();
  await ready();
  const saved = requests.findLast((entry) => entry.type === 'image.uiSlice.publish');
  assert.ok(saved);
  assert.equal(saved.items[0].rings.length, 0);
  assert.equal(saved.includeSource, true);
  assert.equal(saved.draftRef, 'original-draft');
  assert.deepEqual(Array.from(saved.missing[1].box), [400, 400, 600, 600]);
  draftSaveReply = { fileName: 'copy.zip', draftRef: 'copied-draft' };
  action('saveDraftAs').click();
  await ready();
  assert.equal(requests.at(-1).newDraft, true);
  assert.equal(requests.at(-1).draftRef, undefined);
  action('saveDraft').click();
  await ready();
  assert.equal(requests.at(-1).draftRef, 'copied-draft');
  action('undo').click();
  await ready();
  assert.ok(JSON.parse(root.querySelector('.slice-row textarea[name="rings"]').value).length);
  action('add').click();
  await ready();
  assert.equal(root.querySelector('.slice-row[data-active="true"] input[name="label"]').value, '新选区');
  pointer('pointerdown', 50, 50);
  pointer('pointermove', 54, 54);
  assert.equal(frames.size, 1);
  assert.equal(captures.has(1), true);
  destroy();
  assert.equal(frames.size, 0);
  assert.equal(captures.size, 0);
  dom.window.close();
});

function queueFixture(t, count, cropLimit, originalImages = false, extraHost = {}, initialDraft, configureWindow) {
  const { window } = createDom();
  provideDialogMethods(window);
  configureWindow?.(window);
  t.after(() => window.close());
  window.__AI_CANVAS_PLUGIN_HOST__ = { exports: {} };
  window.Image = class { naturalWidth = 128; naturalHeight = 16; async decode() {} };
  const context = { clearRect() {}, drawImage() {}, strokeRect() {}, fillRect() {} };
  Object.assign(context, { clip() {}, stroke() {}, fillText() {}, setLineDash() {}, save() {}, restore() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {} });
  window.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
  window.HTMLCanvasElement.prototype.getContext = () => context;
  window.HTMLCanvasElement.prototype.toBlob = fakeImageEncoding;
  window.eval(bundle);
  const requests = [];
  const encoders = new Set();
  const candidate = { ok: true, value: { url: 'data:image/png;base64,AA==' } };
  const fixture = {
    window, requests, encoders, candidate, openDraftReply: initialDraft,
    encode: fakeImageEncoding,
    generate(input) {
      return input.type === 'image.uiSlice.publish' ? { ok: true, value: { assetCount: input.items.length, fileName: 'workpack.zip' } } : candidate;
    },
    close: async () => {},
  };
  window.HTMLCanvasElement.prototype.toBlob = function (callback, format) {
    encoders.add(this);
    fixture.encode.call(this, callback, format);
  };
  const root = window.document.getElementById('root');
  const destroy = window.__AI_CANVAS_PLUGIN_HOST__.exports.UiSliceDialog(root, {
    host: { uiSliceDraft: true, uiSliceCropGenerationLimit: cropLimit, uiSliceOriginalImages: originalImages, ...extraHost },
    resources: { self: [{ mediaType: 'image/png', resourceId: 'source' }] },
    models: [{ id: 'image', name: '生图', category: 'image', provider: 'test' },
      { id: 'alt', name: '补图', category: 'image', provider: 'test', inputModalities: ['text'] },
      { id: 'vision', name: '视觉', category: 'text', provider: 'test', inputModalities: ['image'] },
      { id: 'vision-legacy', name: '旧目录视觉模型', category: 'text', provider: 'test' },
      { id: 'vision-alias', name: '视觉模型别名', category: 'text', provider: 'test', inputModalities: ['text'] }],
    close: () => fixture.close(),
    runEffect: async (input) => {
      if (input.type === 'image.uiSlice.openDraft') {
        if (fixture.openDraftReply) return { ok: true, value: fixture.openDraftReply };
        return { ok: true, value: { width: 128, height: 16, sourceSha256: 'source', previewPngBase64: '', missing: [],
          items: Array.from({ length: count }, (_, index) => ({
            label: '图 ' + index, rect: { x0: index, y0: 0, x1: index + 1, y1: 16 }, rings: [],
          })),
        } };
      }
      requests.push(input);
      return fixture.generate(input);
    },
  });
  t.after(destroy);
  const action = (name) => root.querySelector('[data-action="' + name + '"]');
  const field = (name) => root.querySelector('[data-field="' + name + '"]');
  const picker = field('imageModel');
  picker.value = 'image';
  picker.dispatchEvent(new window.Event('change'));
  Object.assign(fixture, { root, action, field, destroy, ready: () => until(() => !action('openDraft').disabled) });
  action('openDraft').click();
  return fixture;
}

async function until(predicate) {
  for (let attempt = 0; attempt < 500; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('operation did not settle');
}

test('named saves bind only successful drafts and keep delivery exports separate', async (context) => {
  const fixture = queueFixture(context, 0, 2048, false, { uiSliceTextWorkpack: true }, {
    width: 128, height: 16, sourceSha256: 'source', previewPngBase64: '', missing: [],
    supportsDraftSaveAs: true, supportsDraftFileName: true,
    items: [{ label: '图标', rect: { x0: 0, y0: 0, x1: 16, y1: 16 }, rings: [] }],
  });
  const { window, action, field, ready, requests } = fixture;
  const dialog = field('workpackNameDialog'), input = field('workpackFileName');
  const nameDraft = (value) => {
    assert.equal(dialog.open, true);
    input.value = value;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    field('workpackNameForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  };
  let reply = 'first';
  fixture.generate = request => {
    if (reply === 'cancel') return { ok: true, value: { cancelled: true } };
    if (reply === 'fail') return { ok: false, error: '文件名已被占用' };
    const fileName = request.fileName ?? (request.draftRef === 'copy' ? '审阅版.ZIP' : '商店草稿.zip');
    return { ok: true, value: { assetCount: request.items.length, fileName, draftRef: reply } };
  };
  await ready();
  action('saveDraft').click();
  for (const invalid of ['', 'CON', 'COM¹.zip', '文件/名', '文件.', '文件 ', 'x'.repeat(252)]) {
    nameDraft(invalid);
    assert.equal(dialog.open, true);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assert.equal(requests.length, 0);
  }
  nameDraft('商店草稿');
  await ready();
  assert.equal(requests.at(-1).fileName, '商店草稿.zip');
  assert.equal(requests.at(-1).newDraft, true);
  assert.match(action('saveDraft').title, /商店草稿\.zip/);

  action('saveDraft').click();
  await ready();
  assert.equal(dialog.open, false);
  assert.equal(requests.at(-1).draftRef, 'first');
  assert.equal(requests.at(-1).fileName, undefined);
  const savedRequests = requests.length;
  action('saveDraftAs').click();
  assert.equal(input.value, '商店草稿-副本.zip');
  action('cancelWorkpackName').click();
  await ready();
  assert.equal(requests.length, savedRequests);

  for (const failed of ['cancel', 'fail']) {
    reply = failed;
    action('saveDraftAs').click();
    nameDraft('审阅版.ZIP');
    await ready();
    assert.equal(requests.at(-1).draftRef, undefined);
    assert.match(action('saveDraft').title, /商店草稿\.zip/);
    assert.match(field('status').textContent, failed === 'cancel' ? /已取消保存/ : /文件名已被占用/);
  }
  reply = 'copy';
  action('saveDraftAs').click();
  nameDraft('审阅版.ZIP');
  await ready();
  assert.equal(requests.at(-1).fileName, '审阅版.ZIP');
  assert.match(action('saveDraft').title, /审阅版\.ZIP/);

  reply = 'delivery';
  action('export').click();
  assert.equal(input.value, '审阅版-交付.zip');
  nameDraft('商店交付');
  await ready();
  assert.equal(requests.at(-1).fileName, '商店交付.zip');
  assert.equal(requests.at(-1).newDraft, undefined);
  action('exportAssets').click();
  await ready();
  assert.equal(dialog.open, false);
  assert.equal(requests.at(-1).fileName, undefined);
  assert.equal(requests.at(-1).includeSource, undefined);

  reply = 'copy';
  action('saveDraft').click();
  await ready();
  assert.equal(requests.at(-1).draftRef, 'copy');
});

test('local OCR shows the suggested price and preserves raw source text', async (t) => {
  const fixture = queueFixture(t, 1, 2048, false, { uiSliceTextWorkpack: true, uiSliceLocalOcr: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  fixture.generate = () => ({ ok: true, value: { texts: [
    { text: '8.00', transcript: '8 ． 00', evidence: [12, 1, 58, 16] },
    { text: '购买', evidence: [60, 1, 90, 16] },
  ] } });
  action('scanLocalText').click();
  await ready();
  const rows = field('items').children;
  assert.equal(rows.length, 3);
  assert.match(rows[1].textContent, /8\.00/);
  assert.match(rows[1].textContent, /识别原文 · 8 ． 00/);
  assert.match(rows[2].textContent, /识别原文 · 购买/);
  assert.equal(requests[0].type, 'image.uiSlice.ocr');
});

test('96 images and 32 texts still allow adding, recognizing and undoing layers', async (t) => {
  const images = Array.from({ length: 96 }, (_, index) => ({
    label: '图 ' + index, rect: { x0: index, y0: 0, x1: index + 1, y1: 16 }, rings: [],
  }));
  const texts = Array.from({ length: 32 }, (_, index) => ({
    id: 'text-' + index, beforeImage: 96, name: '文字 ' + index, englishName: '', text: '在线', transcript: '在 线',
    evidence: [index * 4, 0, index * 4 + 3, 5], x: index * 4, y: 4, paragraph: null, align: 'left', font: '',
    size: 5, fill: [255, 255, 255], stroke: null, shadow: null, approved: false, visible: false,
  }));
  const fixture = queueFixture(t, 0, 2048, true, {
    uiSliceTextWorkpack: true, uiSliceGenerationHistory: true, uiSliceLocalOcr: true,
  }, { width: 128, height: 16, sourceSha256: 'source', previewPngBase64: '', missing: [], items: images,
    textWorkpack: { images: [], texts } });
  const { action, field, ready, requests } = fixture;
  await ready();
  assert.equal(field('items').children.length, 128);
  for (const name of ['add', 'addText', 'scanText', 'scanLocalText']) assert.equal(action(name).disabled, false, name);
  assert.equal(action('undo').disabled, true);
  const edit = [...field('items').firstElementChild.querySelectorAll('button')].find(button => button.textContent === '画布调整');
  edit.click();
  assert.equal(action('add').disabled, true);
  assert.equal(action('cancelListEdit').hidden, false);
  action('cancelListEdit').click();
  assert.equal(action('cancelListEdit').hidden, true);
  assert.equal(action('add').disabled, false);
  fixture.generate = (input) => input.type === 'image.uiSlice.ocr'
    ? { ok: true, value: { texts: [
      { text: '在线', transcript: '在 线', evidence: [0, 0, 3, 5] },
      { text: '在线', evidence: [0, 6, 3, 11] },
      { text: '删除好友', evidence: [20, 6, 42, 14] },
    ] } } : { ok: true, value: { assetCount: input.items.length, fileName: 'assets-' + requests.length + '.zip' } };
  action('scanLocalText').click();
  await ready();
  assert.equal(requests[0].limit, 128);
  assert.equal(field('items').children.length, 130);
  assert.match(field('items').lastElementChild.textContent, /删除好友/);
  action('addText').click();
  assert.equal(field('items').children.length, 131);
  action('undo').click();
  assert.equal(field('items').children.length, 130);
  action('add').click();
  await ready();
  assert.equal(field('items').children.length, 131);
  assert.match(field('assetCount').textContent, /131 项.*97.*34/);
  action('export').click();
  await ready();
  assert.equal(requests.length, 1);
  assert.match(field('status').textContent, /当前宿主.*单份 PS 工作包.*128/);
  action('exportAssets').click();
  await ready();
  assert.equal(requests[1].items.length, 97);
  assert.equal(requests[1].includeSource, undefined);
});

test('raw export walks every count- and pixel-bounded volume in layer order', async (t) => {
  const items = Array.from({ length: 139 }, (_, index) => ({ label: '图 ' + index,
    rect: { x0: 0, y0: 0, x1: index < 130 ? 1 : 4000, y1: index < 130 ? 1 : 2000 }, rings: [] }));
  const fixture = queueFixture(t, 0, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true }, {
    width: 4000, height: 2000, sourceSha256: 'source', previewPngBase64: '', missing: [], items,
    textWorkpack: { images: [], texts: [] },
  });
  const { action, field, requests, ready, window } = fixture;
  await ready();
  assert.equal(field('items').children.length, 139);
  assert.equal(action('add').disabled, false);
  action('add').click();
  await ready();
  assert.equal(field('items').children.length, 140);
  action('undo').click();
  await ready();
  fixture.generate = input => ({ ok: true, value: { assetCount: input.items.length, fileName: 'vol-' + requests.length + '.zip' } });
  action('exportAssets').click();
  await ready();
  assert.deepEqual(requests.map(request => request.items.length), [128, 9, 2]);
  assert.deepEqual(requests.flatMap(request => Array.from(request.items, row => row.label)), items.map((_, index) => `Image${index + 1}=PNG`));
  assert.deepEqual(requests.flatMap(request => Array.from(request.items, row => ({ ...row.rect }))), items.map(row => row.rect));
  assert.ok(requests.every(request => !request.includeSource && request.textWorkpack === undefined));
  assert.match(field('status').textContent, /139 个裁片.*3 卷/);
  const selectAll = field('selectAll');
  selectAll.checked = true;
  selectAll.dispatchEvent(new window.Event('change'));
  fixture.generate = input => ({ ok: true, value: requests.length === 5 ? { cancelled: true } : { assetCount: input.items.length, fileName: 'vol.zip' } });
  action('exportSelected').click();
  await ready();
  assert.deepEqual(requests.slice(3).map(request => request.items.length), [128, 9]);
  assert.match(field('status').textContent, /已取消导出.*128 \/ 139/);
  assert.equal(field('items').children.length, 139);
  assert.equal(selectAll.checked, true);
});

test('large vision layouts keep all layers and gaps, and local OCR supplements partially recognized text', async (t) => {
  const fixture = queueFixture(t, 0, 2048, true, { uiSliceTextWorkpack: true, uiSliceLocalOcr: true });
  const { action, field, requests, ready } = fixture;
  await ready();
  const items = Array.from({ length: 135 }, (_, index) => ({ id: 'icon-' + index, layer: index + 1, name: '图标 ' + index,
    role: 'icon', englishName: 'Tab Icon', box: [index * 3, 0, index * 3 + 2, 10], rings: [] }));
  const missing = Array.from({ length: 257 }, (_, index) => ({ name: '待补 ' + index, reason: '被遮挡' }));
  const texts = [{ name: '页签标题', text: '个人', englishName: 'Profile', box: [10, 10, 40, 45], layer: 136 }];
  fixture.generate = input => {
    if (input.type === 'image.uiSlice.inspect') return { ok: true, value: { width: 1000, height: 1000, sourceSha256: 'source', previewPngBase64: '' } };
    if (input.type === 'image.uiSlice.ocr') return { ok: true, value: { texts: [
      { text: '个人', evidence: [10, 10, 40, 45] },
      { text: '设置', evidence: [10, 55, 40, 75] },
    ] } };
    return { ok: true, value: { text: JSON.stringify({ items, texts, missing }) } };
  };
  action('start').click();
  await ready();
  assert.deepEqual(requests.map(({ type }) => type), ['image.uiSlice.inspect', 'model.generate', 'image.uiSlice.ocr']);
  assert.equal(field('items').children.length, 137);
  assert.equal(field('missing').children.length, 257);
  assert.match(field('items').lastElementChild.textContent, /设置/);
  assert.equal(field('items').querySelectorAll('[lang="en"]').length, 137);
  assert.match(requests[1].prompt, /x 从左到右，y 从上到下.*原点为图片左上角/);
  assert.match(requests[1].prompt, /同一英文名/);
});

function suggestionBlock(notes) {
  return '【本图切分建议】\n' + notes + '\n【本图切分建议结束】\n\n';
}

const visionBusyReply = { ok: false, error: 'Concurrency limit exceeded for account, please retry later (request id: test-vision)' };

function mockVisionAnalysis(fixture, reply) {
  fixture.generate = (input) => input.type === 'image.uiSlice.inspect' ? { ok: true, value: {
    width: 128, height: 16, sourceSha256: 'source', previewPngBase64: 'AA==',
  } } : reply(input);
}

function visionLayoutReply(items, texts) {
  return { ok: true, value: { text: JSON.stringify({ coordinateSpace: 'normalized-1000', items, texts, missing: [] }) } };
}

function tileVisionReply(items = [], texts = [], imageSize = [77, 10]) {
  return { ok: true, value: { text: JSON.stringify({ coordinateSpace: 'tile-px', imageSize, items, texts }) } };
}

function chooseSliceWorkflow({ field }, mode) {
  field('workflowPicker').querySelector('input[value="' + mode + '"]').click();
}

function chooseVisionModel({ field, window }, id) {
  const picker = field('vision');
  picker.value = id;
  picker.dispatchEvent(new window.Event('change'));
}

function enableRegionReview({ field }) {
  const checkbox = field('preciseScan');
  checkbox.closest('details').open = true;
  assert.equal(checkbox.disabled, false);
  checkbox.closest('label').click();
  assert.equal(checkbox.checked, true);
  return checkbox;
}

function gapButton(row, label) {
  return Array.from(row.querySelectorAll('button')).find(button => button.textContent === label);
}

function gapCanvas({ field, window }, width, height) {
  const canvas = field('canvas'), viewport = field('viewport');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width, height });
  viewport.setPointerCapture = () => {};
  return (x0, y0, x1, y1) => {
    for (const [type, clientX, clientY] of [['pointerdown', x0, y0], ['pointerup', x1, y1]]) {
      const event = new window.MouseEvent(type, { bubbles: true, button: 0, clientX, clientY });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      canvas.dispatchEvent(event);
    }
  };
}

test('guided atlas keeps the draft while preparing and shares the actual host model budget', async (t) => {
  const fixture = queueFixture(t, 1, 2048, false, { limits: { ui: { ordinary: 4 } }, uiSliceRetainsSnapshots: true });
  const { action, field, ready, requests, window } = fixture;
  await ready();
  chooseVisionModel(fixture, 'vision-alias');
  assert.match(field('visionDetail').textContent, /请确认所选模型支持图片输入/);
  const originalRow = field('items').firstElementChild;
  chooseSliceWorkflow(fixture, 'atlas-first');
  assert.equal(action('start').hidden, true);
  action('useCurrentSlices').click();
  assert.equal(action('generateReference').hidden, false);
  assert.equal(action('start').hidden, true);
  action('toggleReference').click();
  assert.equal(action('start').hidden, false);
  action('toggleReference').click();
  assert.equal(action('start').hidden, true);
  assert.equal(field('items').firstElementChild, originalRow);

  const model = field('imageModel');
  model.value = 'alt';
  model.dispatchEvent(new window.Event('change'));
  assert.equal(action('generateReference').disabled, true);
  model.value = 'image';
  model.dispatchEvent(new window.Event('change'));
  const atlas = 'data:image/png;base64,AQ==';
  mockVisionAnalysis(fixture, input => {
    if (input.modelId === 'image') return { ok: true, value: { url: atlas, width: 1024, height: 512 } };
    if (input.resourceIds) return visionLayoutReply([
      { id: 'panel', name: '主面板', role: 'panel', layer: 1, box: [125, 250, 500, 750], rings: [] },
    ], []);
    const frame = Buffer.from(input.imageUrls[0].split(',')[1], 'base64').toString().split('x').map(Number);
    return tileVisionReply([], [], frame);
  });
  action('generateReference').click();
  await ready();
  assert.deepEqual(requests.map(({ type }) => type), ['image.uiSlice.inspect', 'model.generate']);
  assert.equal(field('items').firstElementChild, originalRow);
  assert.equal(action('start').hidden, false);
  assert.match(field('preciseScanLabel').textContent, /最多额外 2 次/);
  action('viewReference').click();
  assert.equal(field('referenceDialog').open, true);
  assert.equal(field('referenceSheet').getAttribute('src'), atlas);
  action('closeReference').click();
  assert.equal(field('referenceSheet').hasAttribute('src'), false);

  const review = enableRegionReview(fixture);
  assert.equal(action('start').disabled, false);
  action('start').click();
  await ready();
  const calls = requests.filter(({ type }) => type === 'model.generate');
  assert.equal(calls.length, 4);
  assert.deepEqual(Array.from(calls[1].resourceIds), ['source']);
  assert.deepEqual(Array.from(calls[1].imageUrls), [atlas]);
  assert.match(calls[1].prompt, /第一张.*图集缩略图，第二张是唯一权威原图/);
  assert.ok(calls.slice(2).every(call => !call.resourceIds && !call.imageUrls.includes(atlas)));
  assert.match(field('status').textContent, /分区复查 2\/4.*共享模型额度用完/);
  assert.equal(action('start').disabled, true);
  assert.equal(review.disabled, true);
  assert.match(field('preciseScanLabel').textContent, /共享模型额度已用完/);
  assert.equal(action('stopRegionReview').hidden, true);
  assert.match(field('limit').textContent, /仍可手工编辑、保存或导出/);
  assert.match(field('items').textContent, /主面板/);
  const reviewedRow = field('items').firstElementChild;
  chooseSliceWorkflow(fixture, 'source-first');
  assert.equal(field('items').firstElementChild, reviewedRow);
  assert.equal(action('generateAll').hidden, false);
  assert.equal(action('generateAll').disabled, false);
});

test('unlimited review supports an atlas and all four review regions in one window without spending crop calls', async (context) => {
  const fixture = queueFixture(context, 1, 2048, false, { limits: { ui: { ordinary: 4 } }, uiSliceUnlimitedReview: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  chooseSliceWorkflow(fixture, 'atlas-first');
  mockVisionAnalysis(fixture, input => {
    if (input.modelId === 'image') return { ok: true, value: { url: 'data:image/png;base64,AQ==', width: 128, height: 16 } };
    if (input.resourceIds) return visionLayoutReply([
      { id: 'panel', name: '主面板', role: 'panel', layer: 1, box: [125, 250, 500, 750], rings: [] },
    ], []);
    const frame = Buffer.from(input.imageUrls[0].split(',')[1], 'base64').toString().split('x').map(Number);
    return tileVisionReply([], [], frame);
  });
  action('generateReference').click();
  await ready();
  assert.equal(field('limit').hidden, true);
  assert.match(field('preciseScanLabel').textContent, /最多额外 4 次/);
  enableRegionReview(fixture);
  action('start').click();
  await ready();
  assert.equal(requests.filter(({ type }) => type === 'model.generate').length, 6);
  assert.deepEqual(requests.map(({ uiSliceReviewSequence }) => uiSliceReviewSequence), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.match(field('status').textContent, /分区复查 4\/4/);
  assert.equal(action('start').disabled, false);
  assert.equal(action('regenerateReference').disabled, false);
  chooseSliceWorkflow(fixture, 'source-first');
  assert.match(field('generationQuota').textContent, /剩余 2048 次/);
  action('generateAll').click();
  action('confirmGeneration').click();
  await ready();
  assert.equal(requests.at(-1).uiSliceCrop, true);
  assert.equal(requests.at(-1).uiSliceReviewSequence, undefined);
  assert.match(field('generationQuota').textContent, /剩余 2047 次/);
});

test('region review survives a switch to guided mode without an atlas and runs only when opted in', async (testContext) => {
  const fixture = queueFixture(testContext, 1, 2048);
  const { action, field, ready, requests } = fixture;
  await ready();
  chooseVisionModel(fixture, 'vision-legacy');
  const review = enableRegionReview(fixture);
  chooseSliceWorkflow(fixture, 'atlas-first');
  action('useCurrentSlices').click();
  assert.equal(requests.length, 0);
  assert.equal(review.checked, true);
  assert.equal(review.disabled, false);
  action('toggleReference').click();
  mockVisionAnalysis(fixture, input => input.resourceIds ? visionLayoutReply([
    { name: '状态图标', role: 'icon', layer: 1, box: [125, 250, 500, 750], rings: [] },
  ], []) : tileVisionReply());

  assert.equal(action('start').disabled, false);
  action('start').click();
  assert.equal(review.disabled, true);
  await ready();

  const calls = requests.filter(({ type }) => type === 'model.generate');
  assert.equal(calls.length, 5);
  assert.ok(calls.every(call => call.modelId === 'vision-legacy'));
  assert.deepEqual(Array.from(calls[0].resourceIds), ['source']);
  assert.equal(calls[0].imageUrls, undefined);
  assert.ok(calls.slice(1).every(call => !call.resourceIds && call.imageUrls?.length === 1));
  assert.match(field('status').textContent, /分区复查 4\/4/);

  chooseSliceWorkflow(fixture, 'source-first');
  assert.equal(review.checked, true);
  review.click();
  assert.equal(review.checked, false);
  action('start').click();
  const leave = field('leaveDialog');
  assert.equal(leave.open, true);
  leave.returnValue = 'discard';
  leave.close();
  await ready();
  assert.equal(requests.filter(({ type }) => type === 'model.generate').length, 6);
  assert.doesNotMatch(field('status').textContent, /分区复查/);
});

test('the last legacy model call is available for whole-image analysis but not region review', async (testContext) => {
  const fixture = queueFixture(testContext, 1, undefined, false, { limits: { ui: { ordinary: 1 } } });
  const { action, field, ready, requests } = fixture;
  await ready();
  chooseVisionModel(fixture, 'vision-alias');
  const review = field('preciseScan');
  assert.equal(review.disabled, true);
  assert.match(field('preciseScanLabel').textContent, /只剩整图识别额度/);
  assert.equal(action('start').disabled, false);
  chooseSliceWorkflow(fixture, 'atlas-first');
  action('toggleReference').click();
  assert.equal(review.disabled, true);
  assert.equal(action('start').disabled, false);
  mockVisionAnalysis(fixture, () => visionLayoutReply([], []));
  action('start').click();
  await ready();
  assert.equal(requests.filter(({ type }) => type === 'model.generate').length, 1);
  assert.match(field('preciseScanLabel').textContent, /共享模型额度已用完/);
});

test('guided atlas failures retain the verified draft and discard a stale source reference', async (t) => {
  const fixture = queueFixture(t, 1, 2048, false, { limits: { ui: { ordinary: 4 } }, uiSliceRetainsSnapshots: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  chooseSliceWorkflow(fixture, 'atlas-first');
  action('useCurrentSlices').click();
  const originalRow = field('items').firstElementChild;
  const atlas = 'data:image/png;base64,AQ==';
  let failReference = false, sourceSha256 = 'source';
  fixture.generate = input => input.type === 'image.uiSlice.inspect' ? { ok: true, value: {
    width: 128, height: 16, sourceSha256, previewPngBase64: 'AA==',
  } } : input.modelId === 'image' && !failReference ? { ok: true, value: { url: atlas } }
    : { ok: false, error: '连接不可用' };
  action('generateReference').click();
  await ready();
  enableRegionReview(fixture);
  action('viewReference').click();
  failReference = true;
  action('regenerateReference').click();
  await ready();
  assert.match(field('status').textContent, /操作失败.*连接不可用/);
  action('viewReference').click();
  assert.equal(field('referenceSheet').getAttribute('src'), atlas);
  action('closeReference').click();

  action('start').click();
  await ready();
  assert.match(field('status').textContent, /保留之前的选区.*连接不可用/);
  assert.equal(field('items').firstElementChild, originalRow);
  assert.equal(action('viewReference').hidden, false);
  assert.equal(action('start').disabled, false);

  sourceSha256 = 'changed-source';
  action('start').click();
  await ready();
  assert.match(field('status').textContent, /保留之前的选区.*参考图集与当前原图不一致/);
  assert.equal(field('items').firstElementChild, originalRow);
  assert.equal(action('viewReference').hidden, true);
  assert.equal(action('start').hidden, true);
  action('generateReference').click();
  await ready();
  assert.match(field('status').textContent, /原图已变化，当前草稿未替换/);
  assert.equal(requests.filter(({ type }) => type === 'model.generate').length, 3);

  sourceSha256 = 'source';
  mockVisionAnalysis(fixture, () => visionLayoutReply([
    { id: 'icon', name: '图标', role: 'icon', layer: 1, box: [125, 250, 500, 750], rings: [] },
  ], []));
  action('toggleReference').click();
  action('start').click();
  await ready();
  assert.equal(requests.at(-1).modelId, 'vision');
  assert.equal(requests.at(-1).imageUrls, undefined);
  assert.match(field('items').textContent, /图标/);
});

test('guided atlas local gap edits preserve other rows and archive only the confirmed pixel box', async (t) => {
  const fixture = queueFixture(t, 1, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true }, {
    width: 128, height: 16, sourceSha256: 'source', previewPngBase64: 'AA==',
    items: [{ label: '原图裁片', rect: { x0: 20, y0: 2, x1: 35, y1: 8 }, rings: [] }],
    missing: [{ name: '待核对徽章', reason: '边缘被遮挡', box: [300, 125, 400, 500] }],
  });
  const { action, field, ready, requests } = fixture;
  await ready();
  chooseSliceWorkflow(fixture, 'atlas-first');
  action('useCurrentSlices').click();
  const layer = field('items').firstElementChild;
  const selection = layer.querySelector('input[type="checkbox"]'), label = layer.querySelector('input[name="label"]');
  selection.click();
  label.value = '尚未应用的名字';
  const otherGap = field('missing').firstElementChild, otherPrompt = otherGap.querySelector('textarea');
  otherPrompt.value = '另一个待补项的手工提示';
  const drag = gapCanvas(fixture, 128, 16);
  const name = '边'.repeat(64);
  action('markGap').click();
  field('gapName').value = name + '超长';
  drag(0, 0, 128, 16);
  action('confirmEdit').click();
  assert.match(field('editMode').textContent, /不能是整图/);
  assert.equal(field('missing').children.length, 1);
  drag(10, 3, 17, 8);
  action('confirmEdit').click();
  assert.equal(field('missing').firstElementChild, otherGap);
  assert.equal(otherPrompt.value, '另一个待补项的手工提示');
  assert.equal(field('items').firstElementChild, layer);
  assert.equal(label.value, '尚未应用的名字');
  assert.equal(selection.checked, true);
  action('undo').click();
  assert.deepEqual(Array.from(field('missing').children), [otherGap]);
  assert.equal(selection.checked, true);
  assert.equal(label.value, '尚未应用的名字');

  label.value = '原图裁片';
  action('markGap').click();
  field('gapName').value = name + '超长';
  drag(10, 3, 17, 8);
  action('confirmEdit').click();
  const gap = field('missing').lastElementChild;
  assert.match(gap.textContent, /已确认原位 \(10, 3\) · 7 × 5 px/);
  const modelUrl = 'data:image/png;base64,AQ==';
  const candidateId = '00000000-0000-4000-8000-000000000001', digest = 'a'.repeat(64);
  let encoderReleased, placement;
  field('baseCanvas').getContext('2d').drawImage = (image, ...args) => {
    if (image.src === modelUrl && args.length === 4) placement = args;
  };
  fixture.generate = input => {
    if (input.type === 'model.generate') {
      encoderReleased = Array.from(fixture.encoders).every(canvas => canvas.width === 0 && canvas.height === 0);
      return { ok: true, value: { url: modelUrl, width: 301, height: 100, uiSliceCandidateId: candidateId, outputSha256: digest } };
    }
    return { ok: true, value: { draftRef: digest, fileName: 'draft.zip' } };
  };
  gapButton(gap, '生成局部候选').click();
  assert.match(field('generationInfo').textContent, /7×5 px.*只发送框内原图.*候选不覆盖原裁片/);
  const confirmedPrompt = field('generationPrompt').value;
  assert.match(confirmedPrompt, /目标补片 7×5 像素/);
  action('confirmGeneration').click();
  await ready();
  const [request] = requests;
  assert.equal(encoderReleased, true);
  assert.equal(request.uiSliceCrop, true);
  assert.equal(request.resourceIds, undefined);
  assert.equal(request.imageUrls.length, 1);
  assert.equal(Buffer.from(request.imageUrls[0].split(',')[1], 'base64').toString(), '7x5');
  assert.equal(request.prompt, confirmedPrompt);
  const rect = { x0: 10, y0: 3, x1: 17, y1: 8 };
  assert.deepEqual(JSON.parse(request.uiSliceSelection), { label: name, rect, rings: [], index: 2 });
  assert.deepEqual(placement, [0, 1, 7, 2]);
  assert.match(gap.textContent, /模型画面只占 7×2 px，存在留边/);
  assert.equal(field('items').firstElementChild, layer);
  action('saveDraft').click();
  await ready();
  const saved = requests.at(-1);
  assert.equal(saved.type, 'image.uiSlice.publish');
  assert.equal(saved.missing.at(-1).name, name);
  assert.equal(saved.items.length, 1);
  assert.deepEqual(Array.from(saved.textWorkpack.generationHistory[0].rect), [10, 3, 17, 8]);
  assert.equal(saved.textWorkpack.generationHistory[0].reference, 'crop');
});

test('guided atlas never links reopened local history by a rounded normalized box', async (t) => {
  const digest = 'a'.repeat(64), width = 4000, height = 16;
  const gap = { name: '徽章缺角', reason: '边缘被挡', box: [25, 125, 26, 500] };
  const versions = [100, 101].map((left, index) => ({
    id: '00000000-0000-4000-8000-00000000000' + (index + 1),
    ownerKey: '', name: gap.name, occlusion: gap.reason, rect: [left, 2, left + 2, 8], rings: [],
    reference: 'crop', model: 'image', provider: 'test', width: 2, height: 6, layer: 1,
    createdAt: index + 1, description: '局部候选', prompt: '补缺', outputSha256: digest,
  }));
  const fixture = queueFixture(t, 0, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true }, {
    width, height, sourceSha256: 'source', previewPngBase64: 'AA==', draftRef: digest, items: [], missing: [gap, { ...gap }],
    textWorkpack: { version: 2, images: [], texts: [], generationHistory: versions },
    generationPreviews: Object.fromEntries(versions.map(version => [version.id, 'AA=='])),
  });
  const { action, field, ready, requests } = fixture;
  await ready();
  chooseSliceWorkflow(fixture, 'atlas-first');
  action('useCurrentSlices').click();
  const list = field('missing');
  assert.equal(list.querySelectorAll('button[title="查看生成结果"]:not([hidden])').length, 0);
  assert.equal(field('historyList').children.length, 2);
  gapButton(list.lastElementChild, '框选确认补绘范围').click();
  gapCanvas(fixture, width, height)(101, 2, 103, 8);
  action('confirmEdit').click();
  const matching = list.lastElementChild;
  const preview = matching.querySelector('button[title="查看生成结果"]');
  assert.equal(preview.hidden, false);
  assert.equal(list.firstElementChild.querySelector('button[title="查看生成结果"]').hidden, true);
  preview.click();
  assert.equal(field('locationVersion').options.length, 1);
  assert.equal(field('locationVersion').value, versions[1].id);
  action('closeLocation').click();
  fixture.generate = () => ({ ok: false, error: '仅验证续投标识' });
  gapButton(matching, '生成局部候选').click();
  action('confirmGeneration').click();
  await ready();
  assert.equal(requests[0].uiSlicePreviousId, versions[1].id);
  assert.equal(preview.hidden, false);
});

test('disposing a guided atlas request drops its late response without changing the draft controls', async (t) => {
  const fixture = queueFixture(t, 1, 2048, false, { uiSliceRetainsSnapshots: true });
  const { action, field, ready, destroy, requests, root } = fixture;
  await ready();
  chooseSliceWorkflow(fixture, 'atlas-first');
  let resolveModel;
  mockVisionAnalysis(fixture, () => new Promise(resolve => { resolveModel = resolve; }));
  const view = action('viewReference'), start = action('start');
  action('generateReference').click();
  await until(() => Boolean(resolveModel));
  assert.equal(field('workflowPicker').disabled, true);
  destroy();
  resolveModel(fixture.candidate);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(root.childElementCount, 0);
  assert.deepEqual(requests.map(({ type }) => type), ['image.uiSlice.inspect', 'model.generate']);
  assert.equal(view.hidden, true);
  assert.equal(start.hidden, true);
});

test('optional tile requests use the exact reference frame and current prompt, and retain corrections in a complete workpack', async (t) => {
  const fixture = queueFixture(t, 0, 2048, false, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true, uiSliceLocalOcr: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  chooseVisionModel(fixture, 'vision-alias');
  field('layoutPrompt').value = '逐项检查右侧菜单、在线徽章和底栏。';
  enableRegionReview(fixture);
  const icon = { name: '状态徽章', role: 'icon', englishName: 'Online Badge', reuseKey: 'online-badge' };
  const region = { ...icon, box: [10, 3, 20, 8], rings: [[[15, 3], [20, 5], [15, 8], [10, 5]]] };
  const original = visionLayoutReply([
    { id: 'panel', name: '好友面板', role: 'panel', layer: 1, box: [0, 0, 600, 625], rings: [] },
    { ...icon, id: 'badge', parentId: 'panel', layer: 2, box: [78, 125, 157, 500], rings: [] },
  ], [{ layer: 3, parentId: 'badge', text: '在钱', box: [94, 250, 140, 437] }]);
  const tiles = [
    tileVisionReply([region], [{ name: '在线状态', text: '在线', box: [12, 4, 18, 7], size: 3, baselineY: 6, fill: '#32A054' }]),
    tileVisionReply([{ ...icon, englishName: 'Status Jewel', box: [50, 3, 60, 8], rings: [] }]),
    tileVisionReply([], [], [76, 10]),
    tileVisionReply([], [{ name: '底栏标签', text: '背包', box: [52, 6, 66, 10], baselineY: 9 }]),
  ];
  mockVisionAnalysis(fixture, (input) => {
    if (input.type === 'image.uiSlice.ocr') return { ok: true, value: { texts: [
      { text: '在钱', evidence: [12, 4, 18, 7] }, { text: '好友列表', evidence: [30, 1, 54, 5] },
    ] } };
    if (input.type === 'image.uiSlice.publish') return { ok: true, value: { assetCount: input.items.length, fileName: 'workpack.zip' } };
    return input.imageUrls ? tiles.shift() : original;
  });
  action('start').click();
  await ready();
  assert.equal(tiles.length, 0);
  assert.match(field('status').textContent, /分区复查 3\/4，修正 2，补入 2，1 区未通过.*实际附图尺寸/);
  assert.equal(action('stopRegionReview').hidden, true);
  assert.ok(Array.from(fixture.encoders).every(canvas => canvas.width === 0 && canvas.height === 0));
  const calls = requests.filter(request => request.type === 'model.generate');
  assert.equal(calls.length, 5);
  assert.ok(calls[0].prompt.includes(field('layoutPrompt').value));
  assert.deepEqual(Array.from(calls[0].resourceIds), ['source']);
  for (const call of calls.slice(1)) {
    assert.equal(call.resourceIds, undefined);
    assert.match(call.prompt, /附图实际尺寸 77×10 像素.*"coordinateSpace":"tile-px"/s);
    assert.ok(call.prompt.includes(field('layoutPrompt').value));
    assert.equal(call.imageUrls.length, 1);
    assert.equal(Buffer.from(call.imageUrls[0].split(',')[1], 'base64').toString(), '77x10');
  }
  action('export').click();
  await ready();
  const published = requests.at(-1);
  assert.equal(published.includeSource, true);
  assert.equal(published.items.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(published.items[1].rect)), { x0: 10, y0: 3, x1: 20, y1: 8 });
  assert.deepEqual(JSON.parse(JSON.stringify(published.items[2].rect)), { x0: 101, y0: 3, x1: 111, y1: 8 });
  assert.equal(published.textWorkpack.images[1].englishName, published.textWorkpack.images[2].englishName);
  const online = published.textWorkpack.texts.find(row => row.text === '在线');
  assert.equal(online.y, 6);
  assert.equal(online.size, 3);
  assert.equal(online.parentKey, published.textWorkpack.images[1].nodeKey);
  assert.deepEqual(Array.from(online.fill), [50, 160, 84]);
  assert.deepEqual(Array.from(published.textWorkpack.texts.find(row => row.text === '背包').evidence), [103, 12, 117, 16]);
  assert.ok(published.textWorkpack.texts.some(row => row.text === '好友列表'));
  assert.ok(published.textWorkpack.texts.every(row => row.text !== '在钱'));
});

test('stopping the tile queue retains completed work and drops its late reply without another vision request', async (t) => {
  const fixture = queueFixture(t, 0, 2048, false, { uiSliceTextWorkpack: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  enableRegionReview(fixture);
  const layout = visionLayoutReply([{ name: '底图', layer: 1, role: 'background', box: [0, 0, 1000, 1000], rings: [] }]);
  const icon = { name: '已完成候选', role: 'icon', box: [15, 2, 23, 7], rings: [] };
  let resolveLate, sent = 0;
  const pending = new Promise(resolve => { resolveLate = resolve; });
  mockVisionAnalysis(fixture, input => !input.imageUrls ? layout : ++sent === 1 ? tileVisionReply([icon]) : pending);
  action('start').click();
  await until(() => sent === 2);
  action('stopRegionReview').click();
  assert.equal(action('stopRegionReview').disabled, true);
  resolveLate(tileVisionReply([{ ...icon, name: '不采用的候选' }]));
  await ready();
  assert.equal(requests.filter(request => request.type === 'model.generate').length, 3);
  assert.match(field('status').textContent, /分区复查 1\/4.*已停止/);
  assert.match(field('items').textContent, /底图.*已完成候选/s);
  assert.doesNotMatch(field('items').textContent, /不采用的候选/);
});

test('a tile model failure stops paid requests and preserves the whole-image result', async (t) => {
  const fixture = queueFixture(t, 0, 2048, false, { uiSliceTextWorkpack: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  enableRegionReview(fixture);
  const layout = visionLayoutReply([{ name: '整图底板', role: 'panel', layer: 1, box: [0, 0, 1000, 1000], rings: [] }]);
  mockVisionAnalysis(fixture, input => input.imageUrls ? { ok: false, error: 'HTTP 401 private provider detail' } : layout);
  action('start').click();
  await ready();
  assert.equal(requests.filter(request => request.type === 'model.generate').length, 2);
  assert.match(field('status').textContent, /1 区未通过.*3 区未完成.*模型调用失败/);
  assert.doesNotMatch(field('status').textContent, /private provider detail/);
  assert.match(field('items').textContent, /整图底板/);
});

test('pixel dedupe is opt-in for assets and never removes full workpack instances', async (t) => {
  const previewPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAIAAAAAQCAYAAADeWHeIAAAASElEQVR4Ae3BQRGDAADEwHAOkICUKmNQTh99VESye5zX5+XnAW6iMv5uojOiNqI2ojaiNqI2ojaiNqI2ojaiNqI2ojaiNqL2BV4wAxHiaE0ZAAAAAElFTkSuQmCC';
  const host = { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true };
  const items = Array.from({ length: 3 }, (_, index) => ({ label: '图标 ' + index, rect: { x0: index, x1: index + 1, y0: 0, y1: 1 }, rings: [] }));
  const snapshot = { width: 128, height: 16, sourceSha256: 'source', previewPngBase64, missing: [], items,
    textWorkpack: { images: [], texts: [] } };
  const fixture = queueFixture(t, 0, 2048, false, host, snapshot, window => {
    Object.assign(window, { Blob, DecompressionStream });
    Object.defineProperty(window.crypto, 'subtle', { value: crypto.subtle });
  });
  const { action, field, ready, requests } = fixture;
  await ready();
  const dedupe = field('dedupeAssets');
  assert.equal(dedupe.disabled, false);
  assert.equal(dedupe.checked, false);
  action('exportAssets').click();
  await ready();
  assert.equal(requests.at(-1).items.length, 3);
  dedupe.click();
  action('exportAssets').click();
  await ready();
  assert.equal(requests.at(-1).includeSource, undefined);
  assert.deepEqual(Array.from(requests.at(-1).items, row => [row.label, row.rect.x0]), [['Image1=PNG', 0], ['Image2=PNG', 2]]);
  assert.match(field('status').textContent, /跳过 1 份像素相同的副本/);
  action('export').click();
  await ready();
  assert.equal(requests.at(-1).includeSource, true);
  assert.deepEqual(Array.from(requests.at(-1).items, row => row.label), ['图标 0', '图标 1', '图标 2']);
  assert.equal(field('items').children.length, 3);
  fixture.openDraftReply = { ...snapshot, width: 256 };
  action('openDraft').click();
  await ready();
  assert.equal(dedupe.checked, true);
  assert.equal(dedupe.disabled, false);
  const previousCalls = requests.length;
  action('exportAssets').click();
  await ready();
  assert.equal(requests.length, previousCalls);
  assert.match(field('status').textContent, /无法验证原图像素，请取消去重后导出/);
  dedupe.click();
  assert.equal(dedupe.disabled, true);
  action('exportAssets').click();
  await ready();
  assert.equal(requests.at(-1).items.length, 3);
});

function captureVisionRetryTimers(window) {
  const schedule = window.setTimeout.bind(window);
  const cancel = window.clearTimeout.bind(window);
  const pending = new Map();
  let nextId = -1;
  window.setTimeout = (callback, delay, ...args) => {
    if (!(delay >= 5_000)) return schedule(callback, delay, ...args);
    const id = nextId--;
    pending.set(id, { delay, fire: () => callback(...args) });
    return id;
  };
  window.clearTimeout = (id) => { if (!pending.delete(id)) cancel(id); };
  return {
    pending,
    fire(expectedDelay) {
      assert.equal(pending.size, 1);
      const retry = pending.values().next().value;
      assert.ok(retry.delay >= expectedDelay && retry.delay < expectedDelay + 1_000);
      retry.fire();
    },
  };
}

test('busy layout analysis resends the same recognition request without reloading the image', async (testContext) => {
  const fixture = queueFixture(testContext, 1, 2048, false, { uiSliceTextWorkpack: true, uiSliceRetainsSnapshots: true });
  const { action, field, requests, ready, window } = fixture;
  const timers = captureVisionRetryTimers(window);
  await ready();
  const layout = { ok: true, value: { text: JSON.stringify({
    items: [{ name: '识别底板', role: 'panel', layer: 1, box: [0, 0, 1000, 1000], rings: [] }], texts: [], missing: [],
  }) } };
  const replies = [visionBusyReply, visionBusyReply, layout];
  mockVisionAnalysis(fixture, () => replies.shift());

  action('start').click();
  await until(() => !action('stopVisionRetry').hidden);
  assert.match(field('status').textContent, /账号并发已满.*1\/2/);
  assert.equal(action('start').disabled, true);
  action('start').click();
  assert.equal(requests.length, 2);
  timers.fire(5_000);
  await until(() => !action('stopVisionRetry').hidden);
  assert.match(field('status').textContent, /账号并发已满.*2\/2/);
  timers.fire(15_000);
  await ready();

  assert.deepEqual(requests.map(({ type }) => type), ['image.uiSlice.inspect', 'model.generate', 'model.generate', 'model.generate']);
  assert.deepEqual(requests[2], requests[1]);
  assert.deepEqual(requests[3], requests[1]);
  assert.match(field('items').textContent, /识别底板/);
  assert.equal(timers.pending.size, 0);
});

test('busy recognition stops within the retry and legacy window limits and preserves the previous draft', async (testContext) => {
  const fixture = queueFixture(testContext, 1, undefined, false, { uiSliceRetainsSnapshots: true });
  const { action, field, requests, ready, window } = fixture;
  const timers = captureVisionRetryTimers(window);
  await ready();
  mockVisionAnalysis(fixture, () => visionBusyReply);

  action('start').click();
  await until(() => !action('stopVisionRetry').hidden);
  timers.fire(5_000);
  await until(() => !action('stopVisionRetry').hidden);
  timers.fire(15_000);
  await ready();
  assert.equal(timers.pending.size, 0);
  assert.match(field('status').textContent, /保留之前的选区.*同账号.*test-vision/);
  assert.match(field('items').textContent, /图 0/);
  assert.equal(action('start').disabled, false);

  action('start').click();
  await ready();
  assert.equal(requests.filter(({ type }) => type === 'model.generate').length, 4);
  assert.equal(timers.pending.size, 0);
  assert.equal(action('start').disabled, true);
  assert.match(field('status').textContent, /模型调用次数已用完/);
  assert.match(field('items').textContent, /图 0/);
});

test('stopping or disposing a text retry does not discard the already recognized slices or resend the request', async (testContext) => {
  const fixture = queueFixture(testContext, 1, 2048, false, { uiSliceTextWorkpack: true, uiSliceRetainsSnapshots: true });
  const { action, field, requests, ready, window, destroy, root } = fixture;
  const timers = captureVisionRetryTimers(window);
  await ready();
  const layout = { ok: true, value: { text: JSON.stringify({
    items: [{ name: '识别底板', role: 'panel', layer: 1, box: [0, 0, 1000, 1000], rings: [] }], missing: [],
  }) } };
  mockVisionAnalysis(fixture, (input) => input.prompt.startsWith('转写截图') ? visionBusyReply : layout);

  action('start').click();
  await until(() => !action('stopVisionRetry').hidden);
  action('stopVisionRetry').click();
  await ready();
  assert.equal(timers.pending.size, 0);
  assert.match(field('status').textContent, /裁片可导出.*补充文字识别失败.*已停止自动重试/);
  assert.match(field('items').textContent, /识别底板/);

  action('scanText').click();
  await until(() => !action('stopVisionRetry').hidden);
  destroy();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(timers.pending.size, 0);
  assert.equal(root.childElementCount, 0);
  assert.equal(requests.filter(({ type }) => type === 'model.generate').length, 3);
});

test('timeouts, credential errors and quota errors do not schedule a recognition retry', async (testContext) => {
  const fixture = queueFixture(testContext, 1, 2048, false, { uiSliceRetainsSnapshots: true });
  const { action, field, requests, ready, window } = fixture;
  const timers = captureVisionRetryTimers(window);
  await ready();
  for (const error of ['模型调用在 1 秒内未完成，已停止等待。', 'HTTP 401 invalid API key', 'HTTP 429 insufficient_quota']) {
    mockVisionAnalysis(fixture, () => ({ ok: false, error }));
    action('start').click();
    await until(() => timers.pending.size || !action('openDraft').disabled);
    assert.equal(timers.pending.size, 0);
    assert.equal(action('stopVisionRetry').hidden, true);
    assert.ok(field('status').textContent.includes(error));
  }
  assert.equal(requests.filter(({ type }) => type === 'model.generate').length, 3);
});

test('a short model wait budget skips a concurrency retry that cannot fit', async (testContext) => {
  const fixture = queueFixture(testContext, 0, 2048, false, {
    uiSliceWait: { hostSeconds: 180, modelSeconds: 1, replySeconds: 30, maxSeconds: 300 },
  });
  const { action, field, requests, ready, window } = fixture;
  const timers = captureVisionRetryTimers(window);
  await ready();
  mockVisionAnalysis(fixture, () => visionBusyReply);
  action('start').click();
  await until(() => timers.pending.size || !action('openDraft').disabled);
  assert.equal(timers.pending.size, 0);
  const calls = requests.filter(({ type }) => type === 'model.generate');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].uiSliceWait.modelSeconds, 1);
  assert.match(field('status').textContent, /模型等待时间不足以自动重试.*test-vision/);
});

test('AI prompt recognition refreshes the image notes, preserves edits and feeds the next cut', async (t) => {
  const fixture = queueFixture(t, 1, 2048);
  const { action, field, ready, requests } = fixture;
  await ready();
  const layout = field('layoutPrompt');
  const original = layout.value;
  const button = action('generateLayoutPrompt');
  const row = field('items').firstElementChild;
  field('naming').value = 'camel';
  const firstSuggestion = '拆出左侧页签底板、底板上的钻石图标及「钻石」文字。';
  let resolveModel;
  fixture.generate = () => new Promise(resolve => { resolveModel = resolve; });
  button.click();
  assert.equal(button.disabled, true);
  assert.equal(layout.disabled, true);
  assert.equal(action('start').disabled, true);
  button.click();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].type, 'model.generate');
  assert.equal(requests[0].modelId, 'vision');
  assert.deepEqual(Array.from(requests[0].resourceIds), ['source']);
  assert.match(requests[0].prompt, /confirmButton/);
  assert.match(requests[0].prompt, /0–1000 整数框.*右\/下边界不包含/);
  assert.match(requests[0].prompt, /直接父底板.*从底到顶/);
  assert.match(requests[0].prompt, /描边、投影/);
  assert.doesNotMatch(requests[0].prompt, /只输出一张完整素材/);
  const markedReply = suggestionBlock(firstSuggestion).replace(/^【/gm, '　【');
  resolveModel({ ok: true, value: { text: '```json\n' + JSON.stringify({ prompt: markedReply }) + '\n```' } });
  await ready();
  assert.equal(layout.disabled, false);
  assert.equal(layout.value, suggestionBlock(firstSuggestion) + original);
  assert.equal(field('items').firstElementChild, row);
  assert.match(field('status').textContent, /本图切分建议/);

  const manual = '\n保留当前页签的外框留白。 ';
  const manualPrefix = '优先切左侧区域。\n\n';
  layout.value = manualPrefix + layout.value.replace(firstSuggestion, '暂时调整上一轮建议。\n\n仍需核对。') + manual;
  const nextSuggestion = '右下角保留 @player，角标文字为「@asset{literal.png}」。';
  fixture.generate = () => ({ ok: true, value: { text: JSON.stringify({ prompt: nextSuggestion }) } });
  button.click();
  await ready();
  assert.equal(layout.value, suggestionBlock(nextSuggestion) + manualPrefix + original + manual);
  assert.match(requests[1].prompt, /当前手工切图要求.*优先切左侧区域/s);

  fixture.generate = (input) => input.type === 'image.uiSlice.inspect'
    ? { ok: true, value: { width: 128, height: 16, sourceSha256: 'source', previewPngBase64: 'AA==' } }
    : { ok: true, value: { text: JSON.stringify({ items: [
      { id: 'tab', name: '页签', englishName: 'Active Tab', layer: 1, role: 'panel', box: [0, 0, 600, 1000], rings: [] },
    ], texts: [], missing: [] }) } };
  action('start').click();
  await ready();
  assert.deepEqual(requests.map(({ type }) => type), ['model.generate', 'model.generate', 'image.uiSlice.inspect', 'model.generate']);
  assert.match(requests.at(-1).prompt, /保留 @player，角标文字为「＠asset\{literal\.png\}」/);
  assert.ok(requests.at(-1).prompt.includes(manual.trimEnd()));
  assert.ok(requests.at(-1).prompt.includes(manualPrefix));
  assert.match(requests.at(-1).prompt, /不推断不可见的按钮状态/);
  assert.match(requests.at(-1).prompt, /不能照抄未经证实的框、文字或层序/);
  assert.match(requests.at(-1).prompt, /不同位置、版式或样式的文字分项/);
  assert.match(requests.at(-1).prompt, /逐片绘制要求写给后续生图：只输出一张完整素材。需要透明的区域使用真实 Alpha/);
  assert.match(field('items').textContent, /页签.*activeTab/s);
  action('resetLayoutPrompt').click();
  assert.equal(layout.value, original);
});

test('AI prompt recognition keeps all distinct observations after a long manual prompt', async (t) => {
  const fixture = queueFixture(t, 1, 2048);
  const { action, field, ready, requests } = fixture;
  await ready();
  const layout = field('layoutPrompt');
  const generic = layout.value.split('\n\n')[0];
  const structure = '结构｜左上页签 [12,40,268,171]：底板在下，钻石图标在上。';
  const otherInstance = '结构｜右下页签 [580,740,868,901]：底板在下，钻石图标在上。';
  const transcript = '文字｜页签标题「VIP 1.2。\n💎￥6.00」居中。';
  const expected = ['命名｜diamond_tab', structure, otherInstance, transcript, '待核对｜右下薄边。'].join('\n');
  const manual = '  手工备注\n\n' + '留'.repeat(12_000);
  const overflowing = ['命名｜diamond_tab', generic, structure, structure, otherInstance,
    transcript.replaceAll('\n', '\r\n'), '待核对｜右下薄边。'].join('\r\n');
  layout.value = manual;
  fixture.generate = () => ({ ok: true, value: { text: JSON.stringify({ prompt: overflowing }) } });
  action('generateLayoutPrompt').click();
  await ready();

  assert.equal(layout.value, suggestionBlock(expected) + manual);
  assert.equal(layout.hasAttribute('maxlength'), false);
  assert.match(field('status').textContent, /已填入本图切分建议/);
  assert.equal(requests.length, 1);
  assert.ok(requests[0].prompt.includes(manual.trim().split('\n').at(-1)));
});

test('AI prompt recognition keeps complete prose sentences and leaves unmatched manual markers alone', async (t) => {
  const fixture = queueFixture(t, 1, 2048);
  const { action, field, ready, requests } = fixture;
  await ready();
  const layout = field('layoutPrompt');
  const first = '左下角标为「抵扣 ￥6.00。VIP」；与左下卡片同组。';
  const second = '卡片应在角标下方。';
  const prefix = '【本图切分建议】\n仅供人工参考，保留这段没有结束标记的文字。\n';
  const manual = prefix + '手'.repeat(2_000);
  layout.value = manual;
  const prose = first + second + '后'.repeat(65_000) + '。';
  fixture.generate = () => ({ ok: true, value: { text: JSON.stringify({ prompt: prose }) } });
  action('generateLayoutPrompt').click();
  await ready();
  assert.equal(layout.value, suggestionBlock(prose) + manual);

  fixture.generate = () => ({ ok: true, value: { text: JSON.stringify({ prompt: second }) } });
  action('generateLayoutPrompt').click();
  await ready();
  assert.equal(layout.value, suggestionBlock(second) + manual);
  assert.equal(requests.length, 2);
});

test('AI prompt recognition preserves the input on reply errors and recovers on the fifth modern host call', async (t) => {
  const fixture = queueFixture(t, 1, 2048);
  const { action, field, ready, requests } = fixture;
  await ready();
  const layout = field('layoutPrompt');
  const button = action('generateLayoutPrompt');
  const existing = '手动保留的规则';
  layout.value = existing;
  for (const [text, message] of [
    ['{"prompt":', /没有返回有效 JSON/],
    [JSON.stringify({ prompt: '' }), /未识别到/],
    [JSON.stringify({ unexpected: '右下角标题' }), /缺少有效的 prompt/],
    [JSON.stringify({ prompt: '右下角\u202e标题' }), /不可用控制字符/],
  ]) {
    fixture.generate = () => ({ ok: true, value: { text } });
    button.click();
    await ready();
    assert.equal(layout.value, existing);
    assert.match(field('status').textContent, message);
  }
  assert.equal(requests.length, 4);
  assert.equal(button.disabled, false);
  assert.equal(action('start').disabled, false);
  fixture.generate = () => ({ ok: true, value: { text: '{"prompt":"核对右下角标题"}' } });
  button.click();
  await ready();
  assert.equal(requests.length, 5);
  assert.equal(layout.value, suggestionBlock('核对右下角标题') + existing);
});

test('AI prompt recognition never overwrites a prompt changed while the model is running', async (t) => {
  const fixture = queueFixture(t, 1, 2048);
  const { action, field, ready, requests } = fixture;
  await ready();
  const layout = field('layoutPrompt');
  let resolveModel;
  fixture.generate = () => new Promise(resolve => { resolveModel = resolve; });
  action('generateLayoutPrompt').click();
  const updated = layout.value + '\n改为只处理底部菜单。';
  layout.value = updated;
  resolveModel({ ok: true, value: { text: JSON.stringify({ prompt: '处理上方标签。' }) } });
  await ready();
  assert.equal(layout.value, updated);
  assert.equal(requests.length, 1);
  assert.match(field('status').textContent, /提示词已修改，未覆盖当前内容/);
});

test('AI prompt recognition discards replies after the plugin window is disposed', async (t) => {
  const fixture = queueFixture(t, 0, 2048);
  const { action, field, ready, destroy, root } = fixture;
  await ready();
  action('closeDraft').click();
  await ready();
  const layout = field('layoutPrompt');
  const original = layout.value;
  let resolveModel;
  fixture.generate = () => new Promise(resolve => { resolveModel = resolve; });
  action('generateLayoutPrompt').click();
  destroy();
  resolveModel({ ok: true, value: { text: '{"prompt":"窗口关闭前的迟到结果"}' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(root.childElementCount, 0);
  assert.equal(layout.value, original);
});

test('one vision request proposes a backing, icon and editable text in one order and can locate the text', async (t) => {
  const fixture = queueFixture(t, 1, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  fixture.generate = input => input.type === 'image.uiSlice.inspect' ? { ok: true, value: {
    width: 128, height: 16, sourceSha256: 'source', previewPngBase64: 'AA==',
  } } : { ok: true, value: { text: JSON.stringify({ items: [
    { id: 'diamond', parentId: 'tab', name: '钻石', englishName: 'Diamond Icon', layer: 3, role: 'icon', box: [100, 200, 200, 800], rings: [] },
    { id: 'tab', name: '当前页签', englishName: 'Active Tab', layer: 1, role: 'panel', box: [0, 0, 600, 1000], rings: [] },
  ], texts: [{ parentId: 'tab', layer: 2, name: '标签', englishName: 'Diamond Label', text: '钻石',
    box: [300, 200, 550, 800], align: 'center', size: 9, fill: '#3210AB', stroke: { width: 1, color: '#FFFFFF' } }],
  missing: [{ name: '头像', reason: '下缘被遮挡', box: [700, 100, 900, 900] }] }) } };
  action('start').click();
  await ready();
  assert.deepEqual(requests.map(({ type }) => type), ['image.uiSlice.inspect', 'model.generate']);
  const [backing, text, icon] = field('items').children;
  assert.match(backing.textContent, /当前页签.*active_tab/s);
  assert.match(text.textContent, /diamond_label/);
  assert.match(icon.textContent, /图标 · 钻石/);
  backing.querySelector('button[title="向顶层移动"]').click();
  assert.match(field('orderStatus').textContent, /承载底板/);
  assert.equal(field('items').firstElementChild, backing);
  text.querySelector('button[title="向顶层移动"]').click();
  assert.deepEqual([...field('items').children], [backing, icon, text]);
  action('undo').click();
  assert.deepEqual([...field('items').children].map(row => row.querySelector('strong').textContent), ['面板 · 当前页签', '标签 · 钻石', '图标 · 钻石']);
  const textRow = field('items').children[1];
  const viewport = field('viewport');
  Object.defineProperties(viewport, { clientWidth: { value: 40 }, clientHeight: { value: 8 } });
  field('canvas').getBoundingClientRect = () => ({ width: 128, height: 16 });
  let reveals = 0;
  viewport.scrollIntoView = () => { reveals++; };
  const textOutlines = [];
  field('baseCanvas').getContext('2d').strokeRect = function (...rect) {
    if (this.strokeStyle === '#ffb37a') textOutlines.push(rect);
  };
  const dialog = field('locationDialog');
  icon.querySelector('strong').click();
  assert.equal(icon.dataset.active, 'true');
  textRow.querySelector('summary').click();
  assert.equal(icon.dataset.active, 'true');
  assert.equal(dialog.open, false);
  const locateOnCanvas = textRow.querySelector('button.slice-text-location');
  locateOnCanvas.focus();
  assert.equal(textRow.ownerDocument.activeElement, locateOnCanvas);
  assert.equal(locateOnCanvas.type, 'button');
  assert.match(locateOnCanvas.getAttribute('aria-label'), /在原图定位文字.*标签.*钻石/);
  textRow.querySelector('strong').click();
  assert.equal(dialog.open, false);
  assert.equal(textRow.dataset.active, 'true');
  assert.equal(icon.dataset.active, 'false');
  assert.deepEqual(textOutlines, [[38, 3, 33, 10]]);
  assert.deepEqual([viewport.scrollLeft, viewport.scrollTop, reveals], [34.5, 4, 2]);
  assert.match(field('editMode').textContent, /标签.*识别区域/);
  const previewLocation = textRow.querySelector('button[data-locate-text]');
  assert.notEqual(previewLocation, locateOnCanvas);
  assert.equal(previewLocation.getAttribute('aria-haspopup'), 'dialog');
  previewLocation.click();
  assert.equal(dialog.open, true);
  assert.equal(reveals, 2);
  assert.match(field('locationInfo').textContent, /第 2 \/ 3 层.*所属 面板 · 当前页签/);
  assert.match(field('locationPrompt').textContent, /9 px · RGB 50, 16, 171.*描边 1 px/s);
  assert.equal(action('generateFromLocation').hidden, true);
  action('closeLocation').click();
  const gap = field('missing').firstElementChild;
  const outlinesBeforeGap = textOutlines.length;
  [...gap.querySelectorAll('button')].find(button => button.textContent === '查看原图位置').click();
  assert.equal(gap.dataset.active, 'true');
  assert.equal(textRow.dataset.active, 'false');
  assert.equal(textOutlines.length, outlinesBeforeGap);
  textRow.click();
  assert.equal(dialog.open, false);
  assert.equal(gap.dataset.active, 'false');
  assert.equal(textRow.dataset.active, 'true');
  assert.deepEqual([viewport.scrollLeft, viewport.scrollTop, reveals], [34.5, 4, 4]);
  const outlinesBeforeImage = textOutlines.length;
  icon.querySelector('strong').click();
  assert.equal(textRow.dataset.active, 'false');
  assert.equal(textOutlines.length, outlinesBeforeImage);
});

test('a text-only draft exports with no generation history and locates a manual text anchor', async (t) => {
  const { action, field, ready, requests } = queueFixture(t, 0, 2048, false, { uiSliceTextWorkpack: true });
  await ready();
  action('addText').click();
  const row = field('items').firstElementChild;
  assert.equal(action('export').disabled, false);
  action('export').click();
  await ready();
  const exported = requests.at(-1);
  assert.equal(exported.type, 'image.uiSlice.publish');
  assert.equal(exported.includeSource, true);
  assert.equal(exported.items.length, 0);
  assert.equal(exported.textWorkpack.images.length, 0);
  assert.equal(exported.textWorkpack.texts.length, 1);
  assert.equal(exported.textWorkpack.generationHistory, undefined);
  const dialog = field('locationDialog');
  const textOutlines = [];
  field('baseCanvas').getContext('2d').strokeRect = function (...rect) { textOutlines.push(rect); };
  row.querySelector('strong').click();
  assert.equal(dialog.open, false);
  assert.equal(row.dataset.active, 'true');
  assert.deepEqual(textOutlines, [[64, 0, 24, 16]]);
  assert.match(field('editMode').textContent, /锚点估计区域/);
  row.querySelector('[data-locate-text]').click();
  assert.equal(dialog.open, true);
  assert.match(field('locationInfo').textContent, /24 × 16 px · 左上角 \(64, 0\)/);
  action('closeLocation').click();
  [...row.querySelectorAll('button')].find(button => button.textContent === '移除文字层').click();
  const outlinesAfterRemoval = textOutlines.length;
  row.click();
  row.querySelector('button.slice-text-location').click();
  row.querySelector('[data-locate-text]').click();
  assert.equal(dialog.open, false);
  assert.equal(textOutlines.length, outlinesAfterRemoval);
  assert.doesNotMatch(field('editMode').textContent, /已定位文字/);
});

test('image location opens generation review and uses the confirmed prompt and model', async (t) => {
  const { action, field, ready, requests } = queueFixture(t, 1, 2048, true);
  await ready();
  const openLocation = () => field('items').querySelector('.slice-thumbnail').click();
  openLocation();
  assert.equal(field('locationDialog').open, true);
  assert.equal(action('generateFromLocation').hidden, false);
  action('generateFromLocation').click();
  assert.equal(field('locationDialog').open, false);
  assert.equal(field('generationDialog').open, true);
  action('cancelGenerationReview').click();
  assert.equal(requests.length, 0);
  openLocation();
  action('generateFromLocation').click();
  field('generationModel').value = 'alt';
  field('generationPrompt').value = '补齐头像被遮挡的下缘';
  action('confirmGeneration').click();
  await ready();
  assert.deepEqual(requests.map(({ modelId, prompt }) => [modelId, prompt]), [['alt', '补齐头像被遮挡的下缘']]);
});

test('batch generation confirms per-item settings, exports both versions, and retains history after removing the slices', async (t) => {
  const fixture = queueFixture(t, 2, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true });
  const { action, field, ready, requests, window } = fixture;
  const digest = 'a'.repeat(64);
  let sequence = 0;
  fixture.generate = input => input.type === 'model.generate' ? { ok: true, value: { ...fixture.candidate.value,
    uiSliceCandidateId: '00000000-0000-4000-8000-' + String(++sequence).padStart(12, '0'), outputSha256: digest, width: 4, height: 4,
  } } : { ok: true, value: { cancelled: false, assetCount: 0, fileName: 'workpack.zip', draftRef: digest } };
  await ready();
  action('generateAll').click();
  assert.equal(field('generationDialog').open, true);
  assert.ok(field('generationSource').getAttribute('src'));
  action('cancelGenerationReview').click();
  assert.equal(requests.length, 0);
  action('generateAll').click();
  assert.equal(field('generationModel').options.length, 3);
  field('generationModel').value = 'alt';
  field('generationPrompt').value = '完成被挡住的头像下缘';
  field('generationEntry').value = '1';
  field('generationEntry').dispatchEvent(new window.Event('change'));
  assert.equal(field('generationModel').value, 'image');
  field('generationPrompt').value = '保持可见部分的原色';
  action('confirmGeneration').click();
  await ready();
  assert.deepEqual(requests.map(({ modelId, prompt }) => [modelId, prompt]), [
    ['alt', '完成被挡住的头像下缘'], ['image', '保持可见部分的原色'],
  ]);
  assert.equal(field('historyList').children.length, 2);
  for (let i = 0; i < 2; i++) {
    [...field('items').firstElementChild.querySelectorAll('button')].find(button => button.textContent === '删除').click();
    await ready();
  }
  assert.equal(field('items').children.length, 0);
  field('historyList').querySelector('button').click();
  assert.equal(field('locationDialog').open, true);
  assert.match(field('locationVersionDetails').textContent, /保持可见部分的原色/);
  action('closeLocation').click();
  action('export').click();
  await ready();
  const exported = requests.at(-1);
  assert.equal(exported.includeSource, true);
  assert.equal(exported.items.length, 0);
  assert.equal(exported.textWorkpack.generationHistory.length, 2);
  assert.equal(exported.textWorkpack.generationHistory[0].outputSha256, digest);
  assert.equal(exported.textWorkpack.generationHistory[1].layer, 2);
});

test('candidate pixel review warns without replacing the output or consuming another model call', async (t) => {
  const fixture = queueFixture(t, 1, 2048);
  const { action, field, ready, requests } = fixture;
  await ready();
  const context = field('canvas').getContext('2d');
  const pixels = new Uint8ClampedArray(128 * 16 * 4);
  let scans = 0;
  context.getImageData = (left, top, width, height) => {
    scans++;
    assert.deepEqual([left, top, width, height], [0, 0, 128, 16]);
    return { data: pixels };
  };
  action('generateAll').click();
  assert.match(field('generationPrompt').value, /真实 Alpha.*长条不拉伸端盖/);
  action('confirmGeneration').click();
  await ready();
  assert.equal(requests.filter(request => request.type === 'model.generate').length, 1);
  assert.equal(scans, 1);
  assert.match(field('items').textContent, /生图已完成.*没有可用像素.*请核对/);
  assert.equal(field('items').querySelector('.slice-candidate').dataset.state, 'ready');
  assert.equal(field('items').querySelector('.slice-candidate img').getAttribute('src'), fixture.candidate.value.url);
  assert.equal(pixels.some(Boolean), false);
  for (const encoder of fixture.encoders) assert.deepEqual([encoder.width, encoder.height], [0, 0]);
});

test('uses the host placement preview and keeps size failures out of canvas placement', async (t) => {
  const fixture = queueFixture(t, 3, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true, uiSliceSelectionPlacement: true });
  const { action, field, ready, requests } = fixture;
  const digest = 'a'.repeat(64);
  const url = 'data:image/png;base64,AA==';
  fixture.generate = input => {
    if (input.type === 'image.uiSlice.publish') return { ok: true, value: { assetCount: 3, fileName: 'workpack.zip', draftRef: digest } };
    const { rect: { x0 } } = JSON.parse(input.uiSliceSelection);
    return { ok: true, value: { url, width: 1024, height: 1024, targetWidth: 1, targetHeight: x0 === 2 ? 15 : 16,
      uiSliceCandidateId: '00000000-0000-4000-8000-' + String(x0).padStart(12, '0'), outputSha256: digest,
      placement: { algorithm: 'selection-v1', ...(x0 === 1 ? { issue: 'aspect' } : {}) } } };
  };
  await ready();
  action('generateAll').click();
  action('confirmGeneration').click();
  await ready();
  assert.deepEqual(requests.map(input => input.uiSlicePlacement), ['subject', 'subject', 'subject']);
  const [readyRow, reviewRow, failedRow] = field('items').children;
  const insert = row => [...row.querySelectorAll('button')].find(button => button.textContent === '添加到画布');
  assert.equal(readyRow.querySelector('.slice-candidate img').getAttribute('src'), url);
  assert.match(readyRow.textContent, /模型原图 1024×1024 px → 原位成品 1×16 px/);
  assert.equal(insert(readyRow).hidden, false);
  assert.equal(insert(reviewRow).hidden, true);
  assert.match(reviewRow.textContent, /尺寸待核对/);
  assert.match(failedRow.textContent, /没有返回与原选区同尺寸的生图成品/);
  action('export').click();
  await ready();
  const [usable, pending] = requests.at(-1).textWorkpack.generationHistory;
  assert.equal(requests.at(-1).textWorkpack.generationHistory.length, 2);
  assert.equal(usable.placement.algorithm, 'selection-v1');
  assert.equal(pending.placement.issue, 'aspect');
});

test('generation previews switch versions, preserve their placement and save deletion across draft reloads', async (t) => {
  const fixture = queueFixture(t, 1, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true });
  const { action, field, ready, requests, window } = fixture;
  const digest = 'a'.repeat(64);
  let sequence = 0;
  fixture.generate = input => input.type === 'model.generate' ? { ok: true, value: { ...fixture.candidate.value,
    uiSliceCandidateId: '00000000-0000-4000-8000-' + String(++sequence).padStart(12, '0'), outputSha256: digest, width: 4, height: 4,
  } } : { ok: true, value: { cancelled: false, fileName: 'draft.zip', draftRef: digest } };
  await ready();
  for (const prompt of ['还原红发头像', '补齐头像下缘']) {
    field('items').querySelector('.slice-card-main .slice-actions button:last-child').click();
    field('generationPrompt').value = prompt;
    action('confirmGeneration').click();
    await ready();
  }
  const preview = field('items').querySelector('button[title="查看生成结果"]');
  preview.querySelector('img').click();
  assert.equal(field('locationDialog').open, true);
  assert.equal(field('locationVersion').options.length, 2);
  assert.equal(field('locationResult').hidden, false);
  assert.match(field('locationVersionDetails').textContent, /test · image · 模型原图 4 × 4 px.*素材描述.*补齐头像下缘/s);
  action('closeLocation').click();
  field('items').querySelector('button[title="在原图预览"]').click();
  assert.equal(field('locationOverlay').style.width, '0.78125%');
  assert.equal(field('locationOverlay').style.height, '100%');
  assert.equal(field('locationOverlay').hidden, false);
  const picker = field('locationVersion');
  picker.selectedIndex = 0;
  picker.dispatchEvent(new window.Event('change'));
  assert.match(field('locationVersionDetails').textContent, /还原红发头像/);
  const dismissRemoval = choice => {
    action('removeVersion').click();
    const dialog = field('removeVersionDialog');
    assert.equal(dialog.open, true);
    dialog.returnValue = choice;
    dialog.close();
  };
  dismissRemoval('cancel');
  assert.equal(picker.options.length, 2);
  dismissRemoval('remove');
  assert.equal(picker.options.length, 1);
  assert.match(field('locationVersionDetails').textContent, /补齐头像下缘/);
  action('closeLocation').click();
  action('undo').click();
  assert.equal(field('historyList').children.length, 2);
  preview.click();
  dismissRemoval('remove');
  assert.match(field('locationVersionDetails').textContent, /还原红发头像/);
  action('saveVersion').click();
  await ready();
  const saved = requests.at(-1);
  const [kept] = saved.textWorkpack.generationHistory;
  assert.equal(saved.textWorkpack.generationHistory.length, 1);
  assert.equal(kept.prompt, '还原红发头像');
  assert.equal(action('undo').disabled, true);
  fixture.openDraftReply = JSON.parse(JSON.stringify({ width: 128, height: 16, previewPngBase64: 'AA==',
    ...saved, draftRef: digest, generationPreviews: { [kept.id]: 'AA==' } }));
  action('closeLocation').click();
  action('openDraft').click();
  await ready();
  field('items').querySelector('button[title="查看生成结果"]').click();
  assert.equal(field('locationResult').getAttribute('src'), 'data:image/png;base64,AA==');
  action('closeLocation').click();
  field('historyList').querySelector('button').click();
  dismissRemoval('remove');
  assert.equal(field('historySection').hidden, true);
  assert.equal(field('locationDialog').open, false);
});

test('a reopened crop defaults to matching history and an outline edit hides the overlay until undone', async (context) => {
  const rect = { x0: 0, y0: 0, x1: 8, y1: 16 };
  const outline = [[[0, 0], [8, 0], [8, 16]]];
  const version = (number, rings) => ({ id: '00000000-0000-4000-8000-' + String(number).padStart(12, '0'),
    ownerKey: 'diamond', name: '图标 · 钻石', englishName: 'diamond', rect: [0, 0, 8, 16], rings, layer: 1, createdAt: number,
    model: 'fixture', provider: 'test', width: 8, height: 16, reference: 'crop', description: '', prompt: '' });
  const current = version(1, outline), stale = version(2, [[[0, 0], [8, 16], [0, 16]]]);
  const fixture = queueFixture(context, 0, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true }, {
    width: 128, height: 16, sourceSha256: 'source', previewPngBase64: 'AA==', missing: [],
    items: [{ label: current.name, rect, rings: outline }],
    textWorkpack: { images: [{ nodeKey: current.ownerKey }], texts: [], generationHistory: [current, stale] },
    generationPreviews: { [current.id]: 'AA==', [stale.id]: 'AQ==' },
  });
  const { action, field, ready, window } = fixture;
  const preview = () => field('items').querySelector('button[title="查看生成结果"]');
  const overlay = () => field('items').querySelector('button[title="在原图预览"]');
  const picker = field('locationVersion');
  await ready();
  assert.equal(preview().querySelector('img').getAttribute('src'), 'data:image/png;base64,AA==');
  overlay().click();
  assert.equal(picker.value, current.id);
  assert.equal(field('locationOverlay').hidden, false);
  action('closeLocation').click();

  stageVisualEdit(fixture, { rings: JSON.stringify([[[0, 0], [8, 0], [8, 16], [2, 16]]]) });
  action('visualConfirm').click();
  await ready();
  assert.equal(overlay().hidden, true);
  assert.equal(preview().querySelector('img').hidden, true);
  preview().click();
  assert.equal(picker.value, '');
  assert.equal(field('locationResult').hidden, true);
  picker.value = stale.id;
  picker.dispatchEvent(new window.Event('change'));
  assert.equal(field('locationResult').getAttribute('src'), 'data:image/png;base64,AQ==');
  action('closeLocation').click();
  action('undo').click();
  assert.equal(overlay().hidden, false);
  assert.equal(preview().querySelector('img').getAttribute('src'), 'data:image/png;base64,AA==');
});

test('recursive detail uses absolute coordinates and preserves the existing branch, text styles and export order', async (t) => {
  const fixture = queueFixture(t, 0, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true });
  const { action, field, ready, requests, window } = fixture;
  const cart = { label: '按钮 · 60钻石购买卡', rect: { x0: 8, y0: 1, x1: 100, y1: 15 }, rings: [] };
  const sibling = { label: '背景 · 商店前景', rect: { x0: 105, y0: 0, x1: 128, y1: 16 }, rings: [] };
  await ready();
  fixture.openDraftReply = { width: 128, height: 16, sourceSha256: 'source', previewPngBase64: 'AA==', missing: [],
    items: [cart, sibling], textWorkpack: { images: [{ nodeKey: 'cart', englishName: 'diamond_60_purchase_card' }, {}], texts: [] } };
  action('openDraft').click();
  await ready();
  const layer = (id, name, englishName, role, order, box, parentId = '') => ({ id, name, englishName, role, layer: order, box, rings: [], parentId });
  const flag = layer('flag', '首充旗帜', 'First Purchase Flag', 'panel', 1, [1, 1, 20, 10]);
  const flagText = { layer: 2, parentId: 'flag', name: '奖励数量', englishName: 'Bonus Label', text: '+60', box: [3, 6, 11, 9],
    align: 'center', size: 3, fill: '#FFEF99', stroke: { width: 1, color: '#852400' } };
  const vision = value => ({ ok: true, value: { text: JSON.stringify(value) } });
  const response = { items: [layer('gem', '钻石', 'Diamond Icon', 'icon', 3, [25, 4, 47, 11]), flag], texts: [flagText,
    { layer: 4, name: '价格', englishName: 'Price Label', text: '¥6', box: [34, 11, 39, 14], size: 2, fill: '#FFFFFF' }],
    base: { description: '金色留白购卡', prompt: '保留金边与价格条' }, missing: [] };
  fixture.generate = () => vision(response);
  const refine = index => field('items').children[index].querySelector('button[title="二次精切"]').click();
  refine(0);
  await ready();
  const first = requests.at(-1);
  assert.equal(first.resourceIds, undefined);
  assert.equal(first.imageUrls.length, 1);
  assert.match(first.prompt, /92×14.*整数像素/s);
  assert.match(field('detailStatus').textContent, /新增 2 个图片图层、2 条待审文字/);
  assert.equal(field('items').children.length, 2);
  action('confirmDetail').click();
  await ready();
  assert.equal(field('items').children.length, 6);
  assert.match(field('items').children[2].textContent, /奖励数量.*\+60.*第 3 层/s);
  fixture.generate = input => {
    if (input.type !== 'model.generate') return { ok: true, value: { assetCount: 4, fileName: 'recursive.zip' } };
    return vision({ items: [flag, layer('seal', '旗角圆点', 'Flag Seal', 'decoration', 3, [16, 2, 19, 5], 'flag')],
      texts: [{ ...flagText, layer: 2, parentId: 'existing-2', name: '首充', englishName: 'First Purchase', text: '首充', box: [3, 2, 11, 5] }],
      missing: [] });
  };
  refine(0);
  await ready();
  assert.match(requests.at(-1).prompt, /"id":"existing-2","name":"面板 · 首充旗帜"/);
  const candidatePicker = field('detailLayer');
  assert.deepEqual([...candidatePicker.options].map(option => option.textContent), [
    '第 1 层 · 按钮 · 60钻石购买卡', '第 2 层 · 面板 · 首充旗帜', '第 4 层 · 首充', '第 5 层 · 装饰 · 旗角圆点',
  ]);
  candidatePicker.value = '2';
  candidatePicker.dispatchEvent(new window.Event('change'));
  assert.match(field('detailInfo').textContent, /所属 面板 · 首充旗帜.*首充/s);
  action('confirmDetail').click();
  await ready();
  action('export').click();
  await ready();
  const exported = requests.at(-1);
  assert.equal(exported.includeSource, true);
  assert.equal(exported.items[0].rings.length, 3);
  assert.equal(exported.items[1].rings.length, 2);
  assert.deepEqual({ ...exported.items[2].rect }, { x0: 24, y0: 3, x1: 27, y1: 6 });
  assert.deepEqual(Array.from(exported.items, row => row.label), ['按钮 · 60钻石购买卡', '面板 · 首充旗帜', '装饰 · 旗角圆点', '图标 · 钻石', sibling.label]);
  const { images, texts } = exported.textWorkpack;
  assert.deepEqual(Array.from(images, row => row.parentKey ?? ''), ['', 'cart', images[1].nodeKey, 'cart', '']);
  assert.deepEqual(Array.from(texts, row => [row.beforeImage, row.parentKey, row.visible]), [
    [2, images[1].nodeKey, false], [2, images[1].nodeKey, false], [4, 'cart', false],
  ]);
  assert.deepEqual([...texts[0].evidence], [11, 7, 19, 10]);
  assert.deepEqual([...texts[0].stroke.color], [133, 36, 0]);
  assert.equal(images[0].englishName, 'diamond_60_purchase_card');
  assert.match(images[0].description, /金色留白购卡/);
  assert.ok(exported.missing.some(row => row.name.includes('首充旗帜') && row.reason.includes('补底')));
  if (process.env.UI_SLICE_RECURSIVE_REQUEST_FIXTURE) fs.writeFileSync(process.env.UI_SLICE_RECURSIVE_REQUEST_FIXTURE, JSON.stringify(exported));
  action('undo').click();
  await ready();
  assert.equal(field('items').children.length, 6);
  assert.equal(field('items').children[1].querySelector('strong').textContent, '面板 · 首充旗帜');
});

test('closing detail discards late replies and invalid geometry leaves the working draft intact', async (t) => {
  const fixture = queueFixture(t, 1, 2048, false, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  const button = field('items').querySelector('button[title="二次精切"]');
  let resolve;
  fixture.generate = () => new Promise(done => { resolve = done; });
  button.click();
  await until(() => requests.length === 1);
  action('closeDetail').click();
  resolve({ ok: true, value: { text: 'invalid' } });
  await ready();
  assert.equal(field('detailDialog').open, false);
  assert.equal(field('detailContext').width, 0);
  assert.equal(field('items').children.length, 1);
  fixture.generate = () => ({ ok: true, value: { text: JSON.stringify({ items: [
    { id: 'wrong', layer: 1, name: '越界', box: [0, 0, 2, 9], rings: [] },
  ], texts: [], missing: [] }) } });
  button.click();
  await ready();
  assert.match(field('detailStatus').textContent, /边框无效/);
  assert.equal(action('confirmDetail').disabled, true);
  action('closeDetail').click();
  assert.equal(field('items').children.length, 1);
});

test('a new child can occupy its backing cutout while original source holes stay transparent', async (t) => {
  const fixture = queueFixture(t, 0, 2048, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true });
  const { action, field, ready, requests } = fixture;
  const outer = [[0, 0], [16, 0], [16, 16], [0, 16]];
  const transparent = [[2, 2], [5, 2], [5, 5], [2, 5]];
  const backing = [[7, 3], [13, 3], [13, 11], [7, 11]];
  const cutout = [[9, 5], [11, 5], [11, 8], [9, 8]];
  await ready();
  fixture.openDraftReply = { width: 16, height: 16, sourceSha256: 'source', previewPngBase64: 'AA==', missing: [],
    items: [{ label: '购买卡', rect: { x0: 0, y0: 0, x1: 16, y1: 16 }, rings: [outer, transparent] }] };
  action('openDraft').click();
  await ready();
  fixture.generate = input => input.type !== 'model.generate' ? { ok: true, value: { fileName: 'recursive.zip', assetCount: 3 } }
    : { ok: true, value: { text: JSON.stringify({ items: [
      { id: 'flag', layer: 1, name: '首充旗帜', role: 'panel', box: [7, 3, 13, 11], rings: [backing, cutout] },
      { id: 'seal', layer: 2, parentId: 'flag', name: '旗帜徽章', role: 'decoration', box: [9, 5, 11, 8], rings: [] },
      { id: 'empty', layer: 3, name: '无效选区', role: 'icon', box: [2, 2, 5, 5], rings: [] },
    ], texts: [], missing: [] }) } };
  field('items').querySelector('button[title="二次精切"]').click();
  await ready();
  assert.match(field('detailStatus').textContent, /新增 2 个图片图层.*跳过 1 项/);
  action('confirmDetail').click();
  await ready();
  action('export').click();
  await ready();
  const exported = requests.at(-1);
  assert.deepEqual(Array.from(exported.items, row => row.label), ['购买卡', '面板 · 首充旗帜', '装饰 · 旗帜徽章']);
  assert.deepEqual(JSON.parse(JSON.stringify(exported.items[1].rings)), [backing, cutout]);
  assert.equal(exported.textWorkpack.images[2].parentKey, exported.textWorkpack.images[1].nodeKey);
  const rootRings = exported.items[0].rings;
  const contains = (ring, x, y) => {
    let inside = false;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
      const [x0, y0] = ring[previous], [x1, y1] = ring[index];
      if ((y0 > y) !== (y1 > y) && x < x0 + (y - y0) * (x1 - x0) / (y1 - y0)) inside = !inside;
    }
    return inside;
  };
  assert.equal(rootRings.length, 3);
  assert.equal(rootRings.filter(ring => contains(ring, 10.5, 6.5)).length, 2);
  assert.equal(rootRings.filter(ring => contains(ring, 3.5, 3.5)).length, 2);
  assert.equal(rootRings.filter(ring => contains(ring, 0.5, 0.5)).length, 1);
});

test('layer moves retain rows and selection, and update draft, export and generation order', async (t) => {
  const { window, field, action, ready, requests } = queueFixture(t, 3, 2048, true, { uiSliceTextWorkpack: true });
  await ready();
  const list = field('items');
  const [first, second, third] = list.children;
  const move = first.querySelector('button[title="向顶层移动"]');
  first.querySelector('input[type="checkbox"]').click();
  first.querySelector('details').open = true;
  move.focus();
  move.click();
  assert.deepEqual([...list.children], [second, first, third]);
  assert.equal(window.document.activeElement, move);
  assert.equal(first.querySelector('details').open, true);
  assert.equal(first.querySelector('input[type="checkbox"]').checked, true);
  move.click();
  assert.deepEqual([...list.children], [second, third, first]);
  assert.equal(move.getAttribute('aria-disabled'), 'true');
  move.click();
  assert.deepEqual([...list.children], [second, third, first]);
  action('undo').click();
  assert.deepEqual([...list.children], [second, first, third]);
  const labels = ['图 1', '图 0', '图 2'];
  action('saveDraft').click();
  await ready();
  assert.equal(requests[0].includeSource, true);
  assert.deepEqual(Array.from(requests[0].items, ({ label }) => label), labels);
  action('export').click();
  await ready();
  assert.deepEqual(Array.from(requests[1].items, ({ label }) => label), labels);
  third.querySelector('input[type="checkbox"]').click();
  action('exportSelected').click();
  await ready();
  assert.deepEqual(Array.from(requests[2].items, ({ label, rect }) => [label, rect.x0]), [['Image1=PNG', 0], ['Image2=PNG', 2]]);
  action('generateAll').click();
  action('confirmGeneration').click();
  await ready();
  const generated = requests.filter(({ uiSliceCrop }) => uiSliceCrop).map(({ uiSliceSelection }) => JSON.parse(uiSliceSelection));
  assert.deepEqual(generated.map(({ label }) => label), labels);
  assert.deepEqual(generated.map(({ index }) => index), [1, 2, 3]);
});

test('per-slice prompt edits match the text sent to generation', async (t) => {
  const { field, action, ready, requests } = queueFixture(t, 1, 2048);
  await ready();
  const row = field('items').firstElementChild;
  const form = row.querySelector('form');
  form.elements.label.value = 'Example Game - START GAME';
  form.elements.description.value = '米白色大写标题';
  form.elements.prompt.value = '保留 START GAME 的大小写和居中对齐';
  form.querySelector('button[type="submit"]').click();
  await ready();
  field('items').firstElementChild.querySelector('.slice-thumbnail').click();
  const viewed = field('locationPrompt').textContent;
  assert.match(viewed, /保留 START GAME 的大小写和居中对齐/);
  assert.match(viewed, /米白色大写标题/);
  action('closeLocation').click();
  action('generateAll').click();
  action('confirmGeneration').click();
  await ready();
  assert.equal(requests.find(({ uiSliceCrop }) => uiSliceCrop).prompt, viewed);
});

function stageVisualEdit(fixture, values) {
  const form = fixture.field('items').firstElementChild.querySelector('form');
  for (const [key, value] of Object.entries(values)) form.elements[key].value = String(value);
  form.querySelector('button[type="submit"]').click();
  assert.equal(fixture.field('visualDialog').open, true);
  return form;
}

test('one visual update reviews all fields and pixel-accurate geometry before publishing', async (t) => {
  const fixture = queueFixture(t, 2, 4, true, { uiSliceTextWorkpack: true, uiSliceGenerationHistory: true });
  const { action, field, ready, requests } = fixture;
  await ready();
  const source = { width: 128, height: 16, sourceSha256: 'source', previewPngBase64: '', missing: [], draftRef: 'draft',
    items: [
      { label: '面板 · 旧底板', rect: { x0: 5, y0: 1, x1: 31, y1: 15 }, rings: [] },
      { label: '图标 · 钻石', rect: { x0: 18, y0: 5, x1: 22, y1: 9 }, rings: [] },
    ],
    textWorkpack: { gameTitle: 'Example Game', titleSource: 'Official Store', images: [
      { nodeKey: 'base', englishName: 'oldName', description: '旧描述', prompt: '旧要求' },
      { nodeKey: 'gem', parentKey: 'base', englishName: 'gemIcon' },
    ], texts: [{ id: 'text', name: '价签', englishName: 'priceLabel', parentKey: 'base', beforeImage: 1,
      text: '8.00', font: 'ArialMT', size: 8, x: 24, y: 9, align: 'left', fill: [0, 0, 0],
      evidence: [24, 5, 29, 9], approved: true, visible: false }] },
  };
  fixture.openDraftReply = source;
  action('openDraft').click();
  await ready();
  field('naming').value = 'camel';
  field('items').firstElementChild.querySelector('input[type="checkbox"]').click();
  const form = stageVisualEdit(fixture, { x0: 6 });
  assert.equal(field('visualOptimize').checked, false);
  assert.equal(field('visualSuggestion').hidden, true);
  field('visualOptimize').click();
  const rings = [[[7, 3], [9, 2], [32, 2], [33, 12], [31, 14], [7, 14]], [[18, 5], [22, 5], [22, 9], [18, 9]]];
  fixture.generate = input => ({ ok: true, value: input.type === 'model.generate' ? { text: '```json\n' + JSON.stringify({
    role: 'button', name: '钻石购买底板', englishName: 'Diamond Purchase Backing', description: '蓝色圆角底板，右缘被价签覆盖。',
    prompt: '绘制蓝色圆角底板并为钻石和价签留白。', occlusion: '右缘被价签覆盖', inference: '沿右上圆角向下延续',
    selection: { box: [7, 2, 33, 14], rings }, nodeKey: 'foreign', layer: 8, gameTitle: 'Wrong Game',
  }) + '\n```' } : { fileName: 'draft.zip', assetCount: 2, draftRef: 'draft' } });
  action('visualAi').click();
  action('visualAi').click();
  await ready();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].modelId, 'vision');
  assert.deepEqual(Array.from(requests[0].resourceIds), ['source']);
  assert.match(requests[0].imageUrls[0], /^data:image\/png;base64,/);
  assert.match(requests[0].prompt, /整张原图的整数像素坐标/);
  assert.match(requests[0].prompt, /confirmButton/);
  assert.match(requests[0].prompt, /Example Game.*价签/);
  assert.equal(field('visualLabel').value, '按钮 · 钻石购买底板');
  assert.equal(field('visualEnglishName').value, 'diamondPurchaseBacking');
  assert.equal(field('visualSuggestion').hidden, false);
  assert.equal(field('visualApplySelection').checked, true);
  assert.match(field('visualSuggestionInfo').textContent, /26 × 12 px · \(7, 2\) · 2 环 \/ 10 顶点/);
  assert.equal(form.elements.label.value, '面板 · 旧底板');
  assert.equal(form.elements.rings.value, '[]');
  field('visualPrompt').value = '保留蓝色圆角，并为图标和价格留白。';
  action('visualConfirm').click();
  await ready();
  assert.equal(field('visualDialog').open, false);
  assert.equal(field('visualSuggestedCrop').width, 0);
  assert.equal(field('items').firstElementChild.querySelector('input[type="checkbox"]').checked, true);
  assert.deepEqual([...field('items').children].map(row => row.querySelector('strong').textContent),
    ['按钮 · 钻石购买底板', '价签 · 8.00', '图标 · 钻石']);
  action('export').click();
  await ready();
  const published = JSON.parse(JSON.stringify(requests.at(-1)));
  assert.deepEqual(published.items[0].rect, { x0: 7, y0: 2, x1: 33, y1: 14 });
  assert.deepEqual(published.items[0].rings, rings);
  assert.equal(published.textWorkpack.images[0].englishName, 'diamondPurchaseBacking');
  assert.equal(published.textWorkpack.images[0].description, '蓝色圆角底板，右缘被价签覆盖。');
  assert.equal(published.textWorkpack.images[0].prompt, '保留蓝色圆角，并为图标和价格留白。');
  assert.equal(published.textWorkpack.images[0].occlusion, '右缘被价签覆盖');
  assert.equal(published.textWorkpack.images[0].inference, '沿右上圆角向下延续');
  assert.match(published.textWorkpack.images[0].generationPrompt, /沿右上圆角向下延续/);
  assert.equal(published.textWorkpack.images[0].nodeKey, 'base');
  assert.equal(published.textWorkpack.images[1].parentKey, 'base');
  assert.deepEqual(published.textWorkpack.texts, source.textWorkpack.texts);
  assert.equal(published.textWorkpack.gameTitle, 'Example Game');
  action('undo').click();
  await ready();
  assert.equal(field('items').firstElementChild.querySelector('input[name="x0"]').value, '5');
  assert.match(field('items').firstElementChild.textContent, /旧底板.*oldName/s);
  assert.equal(action('undo').disabled, true);
});

test('optional refinement keeps manual coordinates when disabled, rejected or declined', async (t) => {
  const fixture = queueFixture(t, 1, 4);
  const { action, field, ready, requests } = fixture;
  await ready();
  stageVisualEdit(fixture, { x0: 6, x1: 25, y0: 1, y1: 15 });
  field('visualEnglishName').value = 'Manual_Icon';
  const proposal = { box: [7, 2, 24, 14], rings: [[[7, 2], [24, 2], [24, 14], [7, 14]]] };
  function reply(selection) {
    fixture.generate = () => ({ ok: true, value: { text: JSON.stringify({
      englishName: '错误英文名', description: '绿色部件', selection,
    }) } });
  }
  reply(proposal);
  action('visualAi').click();
  await ready();
  assert.match(requests[0].prompt, /省略 selection/);
  assert.equal(field('visualSuggestion').hidden, true);
  assert.equal(field('visualEnglishName').value, 'Manual_Icon');
  field('visualOptimize').click();
  reply({ box: [7, 2, 24, 14], rings: [[[7, 2], [24, 14], [7, 13], [24, 2], [23, 3]]] });
  action('visualAi').click();
  await ready();
  assert.equal(field('visualSuggestion').hidden, true);
  assert.match(field('visualStatus').textContent, /自交/);
  reply({ box: [50, 2, 68, 14], rings: [] });
  action('visualAi').click();
  await ready();
  assert.equal(field('visualSuggestion').hidden, true);
  assert.match(field('visualStatus').textContent, /超出局部参考或偏离/);
  reply(proposal);
  action('visualAi').click();
  await ready();
  assert.equal(field('visualApplySelection').checked, true);
  field('visualApplySelection').click();
  action('visualConfirm').click();
  await ready();
  const form = field('items').firstElementChild.querySelector('form');
  assert.equal(form.elements.x0.value, '6');
  assert.equal(form.elements.x1.value, '25');
  assert.equal(form.elements.rings.value, '[]');
  assert.equal(form.elements.description.value, '绿色部件');
});

test('visual review restores pending fields and ignores a reply after closing', async (t) => {
  const fixture = queueFixture(t, 1, 4);
  const { action, field, ready, requests, window } = fixture;
  await ready();
  let form = stageVisualEdit(fixture, { label: '手填名称', x1: 12, description: '手填描述' });
  action('visualClear').click();
  assert.equal(field('visualLabel').value, '手填名称');
  assert.equal(field('visualDescription').value, '');
  field('visualOptimize').click();
  action('visualReset').click();
  assert.equal(field('visualDialog').open, true);
  assert.equal(field('visualDescription').value, '手填描述');
  assert.equal(field('visualOptimize').checked, false);
  action('visualManual').click();
  assert.equal(window.document.activeElement, field('visualLabel'));
  field('visualEnglishName').value = '错误英文名';
  action('visualConfirm').click();
  assert.equal(field('visualDialog').open, true);
  assert.equal(field('visualEnglishName').validity.customError, true);
  action('visualKeep').click();
  assert.equal(field('visualLabel').value, '图 0');
  assert.equal(field('visualDescription').value, '');
  let resolveModel;
  fixture.generate = () => new Promise(resolve => { resolveModel = resolve; });
  action('visualAi').click();
  await until(() => resolveModel);
  assert.equal(action('visualConfirm').disabled, true);
  assert.equal(field('visualMetadata').disabled, true);
  action('visualClose').click();
  assert.equal(field('visualDialog').open, false);
  assert.equal(form.elements.label.value, '图 0');
  assert.equal(form.elements.x1.value, '1');
  resolveModel({ ok: true, value: { text: '{"role":"panel","name":"过期结果","englishName":"Stale Backing"}' } });
  await ready();
  form = stageVisualEdit(fixture, { x1: 13 });
  assert.equal(requests.length, 1);
  assert.equal(field('visualLabel').value, '图 0');
  assert.equal(field('visualEnglishName').value, '');
  assert.equal(field('visualSuggestion').hidden, true);
  action('visualConfirm').click();
  await ready();
  assert.equal(field('items').firstElementChild.querySelector('input[name="x1"]').value, '13');
});

test('preview reopens without repainting the same item and ignores retired cards', async (t) => {
  const { field, action, ready, destroy } = queueFixture(t, 2, 2048);
  await ready();
  let reveals = 0;
  let clears = 0;
  const dialog = field('locationDialog');
  dialog.showModal = () => { dialog.open = true; reveals++; };
  const context = field('canvas').getContext('2d');
  context.fillRect = () => {};
  context.clearRect = () => { clears++; };
  const thumbnail = () => field('items').querySelector('button.slice-thumbnail');
  const first = thumbnail();
  first.click();
  assert.equal(first.closest('.slice-row').dataset.active, 'true');
  assert.ok(clears > 0);
  clears = 0;
  dialog.close();
  first.click();
  assert.deepEqual({ reveals, clears }, { reveals: 2, clears: 0 });
  dialog.close();
  action('add').click();
  await ready();
  assert.equal(thumbnail(), first);
  const remove = [...first.closest('.slice-row').querySelectorAll('button')].find(button => button.textContent === '删除');
  remove.click();
  await ready();
  const replacement = thumbnail();
  assert.notEqual(replacement, first);
  first.click();
  assert.equal(reveals, 2);
  replacement.click();
  assert.equal(reveals, 3);
  destroy();
  assert.equal(dialog.open, false);
  replacement.click();
  assert.equal(reveals, 3);
});

test('large crop lists draw off-screen thumbnails on demand and ignore stale observer callbacks', async (t) => {
  let observer;
  const { action, field, ready, destroy } = queueFixture(t, 14, 2048, false, {}, undefined, window => {
    window.IntersectionObserver = class {
      targets = new Set();
      constructor(callback) { this.callback = callback; observer = this; }
      observe(target) { this.targets.add(target); }
      unobserve(target) { this.targets.delete(target); }
      disconnect() { this.targets.clear(); }
    };
  });
  await ready();
  const visible = field('items').children[9];
  const retired = field('items').children[10];
  assert.equal(visible.querySelector('canvas').hidden, true);
  assert.ok(observer.targets.has(visible));
  observer.callback([{ target: visible, isIntersecting: true }]);
  assert.equal(visible.querySelector('canvas').hidden, false);
  assert.equal(observer.targets.has(visible), false);
  action('closeDraft').click();
  await ready();
  assert.equal(observer.targets.size, 0);
  observer.callback([{ target: retired, isIntersecting: true }]);
  assert.equal(retired.querySelector('canvas').hidden, true);
  destroy();
  assert.equal(observer.targets.size, 0);
});

test('a full 128-item batch runs once in order and reuses one encoder', async (t) => {
  const fixture = queueFixture(t, 128, 2048, true);
  const { action, field, requests, encoders, candidate } = fixture;
  let concurrent = 0;
  let peakConcurrency = 0;
  fixture.generate = async (input) => {
    peakConcurrency = Math.max(peakConcurrency, ++concurrent);
    await Promise.resolve();
    concurrent--;
    return JSON.parse(input.uiSliceSelection).index === 8 ? { ok: false, error: '模型调用超时' }
      : { ok: true, value: { ...candidate.value, uiSliceCandidateId: 'id-' + JSON.parse(input.uiSliceSelection).index } };
  };
  await fixture.ready();
  const profiler = process.env.UI_SLICE_GC_PROFILE ? new (require('node:v8').GCProfiler)() : undefined;
  profiler?.start();
  action('generateAll').click();
  action('generateAll').click();
  assert.equal(requests.length, 0);
  action('confirmGeneration').click();
  await fixture.ready();
  if (profiler) t.diagnostic('128 项批次运行期间 V8 GC 次数 ' + profiler.stop().statistics.length);
  assert.equal(peakConcurrency, 1);
  assert.equal(requests.length, 128);
  assert.equal(encoders.size, 1);
  assert.equal([...encoders][0].width, 0);
  for (let index = 0; index < requests.length; index++) {
    assert.equal(requests[index].uiSliceCrop, true);
    assert.match(requests[index].prompt, new RegExp('图 ' + index + '(?:[^0-9]|$)'));
    assert.equal(requests[index].imageUrls.length, 1);
    assert.equal(JSON.parse(requests[index].uiSliceSelection).index, index + 1);
  }
  assert.match(field('status').textContent, /成功 127 · 失败 1/);
  assert.match(field('generationQuota').textContent, /剩余 1920 次/);
  assert.equal(action('generateAll').disabled, false);
  fixture.generate = () => ({ ok: true, value: { ...candidate.value, uiSliceCandidateId: 'retry-8' } });
  field('items').children[7].querySelector('.slice-card-main button:last-child').click();
  action('confirmGeneration').click();
  await fixture.ready();
  assert.equal(requests.length, 129);
  assert.equal(field('items').children[7].querySelector('.slice-candidate').dataset.state, 'ready');
});

test('stop during encoding skips unsent items without charging calls', async (t) => {
  const fixture = queueFixture(t, 2, 2);
  const { action, field, requests, window } = fixture;
  let savedCallback;
  fixture.encode = (callback) => { savedCallback = callback; };
  await fixture.ready();
  action('generateAll').click();
  action('confirmGeneration').click();
  await until(() => savedCallback);
  action('stopGeneration').click();
  savedCallback(new window.Blob(['test'], { type: 'image/png' }));
  await fixture.ready();
  assert.equal(requests.length, 0);
  assert.equal(action('generateAll').disabled, false);
  assert.match(field('status').textContent, /未运行 2/);
  assert.equal(field('items').querySelectorAll('.slice-candidate:not([hidden])').length, 0);
});

test('close sends once for a clean draft', async (t) => {
  const fixture = queueFixture(t, 2, 4);
  let closeCalls = 0;
  fixture.close = async () => { closeCalls++; };
  await fixture.ready();
  fixture.action('close').click();
  fixture.action('close').click();
  assert.equal(closeCalls, 1);
  assert.equal(fixture.field('leaveDialog').open, false);
});

test('closing a dirty draft prompts and leaves the panel open', async (t) => {
  const fixture = queueFixture(t, 2, 4);
  const { action, field, root, window } = fixture;
  await fixture.ready();
  const label = field('items').querySelector('input[name="label"]');
  label.value = '尚未应用';
  const dialog = field('leaveDialog');
  action('closeDraft').click();
  assert.equal(dialog.open, true);
  dialog.returnValue = 'cancel';
  dialog.close();
  assert.equal(label.value, '尚未应用');
  assert.equal(window.dispatchEvent(new window.Event('ai-canvas-plugin-close-request', { cancelable: true })), false);
  assert.equal(dialog.open, true);
  dialog.returnValue = 'cancel';
  dialog.close();
  action('closeDraft').click();
  dialog.returnValue = 'discard';
  dialog.close();
  await fixture.ready();
  assert.equal(field('items').children.length, 0);
  assert.ok(root.querySelector('.slice-panel'));
});

test('an active generation ignores a late model response after teardown', async (t) => {
  const fixture = queueFixture(t, 2, 4);
  const { action, field, requests, candidate, root, destroy } = fixture;
  let resolveModel;
  let closeCalls = 0;
  fixture.generate = () => new Promise((resolve) => { resolveModel = resolve; });
  fixture.close = async () => { closeCalls++; };
  await fixture.ready();
  const close = action('close');
  const row = field('items').firstElementChild;
  action('generateAll').click();
  action('confirmGeneration').click();
  await until(() => resolveModel);
  close.click();
  close.click();
  assert.equal(closeCalls, 0);
  destroy();
  resolveModel(candidate);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(root.childElementCount, 0);
  assert.equal(row.querySelector('.slice-candidate').dataset.state, 'running');
});

test('old hosts share four calls and an explicit zero rejects crop generation', async (t) => {
  const legacy = queueFixture(t, 5, undefined);
  const disabled = queueFixture(t, 1, 0);
  await Promise.all([legacy.ready(), disabled.ready()]);
  assert.equal(legacy.action('generateAll').disabled, true);
  assert.equal(disabled.action('generateAll').disabled, true);
  for (const row of Array.from(legacy.field('items').children).slice(0, 4)) row.querySelector('input').click();
  legacy.action('generateSelected').click();
  legacy.action('confirmGeneration').click();
  await legacy.ready();
  assert.equal(legacy.requests.length, 4);
  assert.ok(legacy.requests.every((request) => !Object.hasOwn(request, 'uiSliceCrop')));
  assert.equal(legacy.action('generateSelected').disabled, true);
  assert.equal(disabled.requests.length, 0);
});
