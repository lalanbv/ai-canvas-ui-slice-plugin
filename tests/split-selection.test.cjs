const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { crc32, deflateSync } = require('node:zlib');

const source = fs.readFileSync(path.join(__dirname, '../ui.js'), 'utf8');
const context = { window: { __AI_CANVAS_PLUGIN_HOST__: { exports: {} } }, Blob, DecompressionStream, crypto, atob, btoa, setTimeout };
vm.runInNewContext(source.replace('  window.__AI_CANVAS_PLUGIN_HOST__.exports.UiSliceDialog',
  '  Object.assign(window, { splitSelection, parseLayout, cropGenerationPrompt, traceSelectionMask, removeForeground, constrainDetailLayer, visionRegions, parseRegionReview, mergeRegionReview, noteLayoutBackings, readCanonicalRgba, copyCutoutRgba, uniqueAssetEntries, deliveryAssetNames, modelEnglishName, formatEnglishName, sameCropGeometry });\n  window.__AI_CANVAS_PLUGIN_HOST__.exports.UiSliceDialog'), context);
const { splitSelection, parseLayout, cropGenerationPrompt, traceSelectionMask, removeForeground, constrainDetailLayer,
  visionRegions, parseRegionReview, mergeRegionReview, noteLayoutBackings, readCanonicalRgba, copyCutoutRgba, uniqueAssetEntries,
  deliveryAssetNames, modelEnglishName, formatEnglishName, sameCropGeometry } = context.window;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('PSD2UI delivery names handle roles, siblings, reserved names and explicit shared identity without altering the draft', () => {
  const items = [
    { label: '手工选区' },
    { label: '图标 · 钻石', englishName: 'diamond' },
    { label: '钻石图标', englishName: 'DiamondIcon=PNG' },
    { label: '图标·备用钻石', englishName: 'diamond_1' },
    { label: '图标 · c_Shared.png=PNG', englishName: 'replacement' },
    { label: '面板 · 商店', englishName: '商店' },
    { label: '购买按钮', englishName: 'purchase' },
    { label: '旧名', englishName: 'CON' + ' '.repeat(61) + 'game' },
    { label: '旧名', englishName: 'Normal' },
    { label: '图像 · 联盟进度填充', englishName: 'alliance_progress_fill' },
    { label: '面板 · 联盟进度槽', englishName: 'Panel.alliance_progress_track=PNG.psd' },
    { label: '图标 · 联盟成员图标', englishName: 'Panel_alliance_members_icon_2' },
    { label: '装饰 · 联盟橙黄挂旗', englishName: 'Fx_Alliance Standard-Effect' },
    { label: 'Icon3_1=PNG' },
    { label: 'Image_alliance_progress_fill=PNG' },
    { label: '文字像素 · 联盟招牌', englishName: 'Alliance Title' },
    { label: '旧名', englishName: 'CON.file' },
    { label: '其他 · 联盟成员', englishName: 'alliance_members_icon' },
    { label: '徽记', englishName: 'C_unverified' },
  ];

  const original = structuredClone(items);
  assert.deepEqual(Array.from(deliveryAssetNames(items)), ['Image1=PNG', 'Icon_diamond=PNG', 'Icon_Diamond_2=PNG', 'Icon_diamond_1=PNG',
    'c_Shared=PNG', 'Panel6=PNG', 'BtnPurchase=PNG', 'Image_CON_game=PNG', 'Image_Normal=PNG',
    'Image_alliance_progress_fill=PNG', 'Panel_alliance_progress_track=PNG', 'Icon_alliance_members_2=PNG',
    'Fx_Alliance_Standard=PNG', 'Icon3_1=PNG', 'Image_alliance_progress_fill_1=PNG', 'Txt_Alliance_Title=PNG', 'Image17=PNG',
    'Icon_alliance_members=PNG', 'Image19=PNG']);
  assert.deepEqual(items, original);
  assert.equal(modelEnglishName('c_unverified=PNG'), '');
  assert.equal(modelEnglishName('C_unverified=PNG'), '');
  assert.equal(formatEnglishName(modelEnglishName('C.Shared'), 'lower'), '');
});

test('recognition simplifies redundant contour points but reports a genuinely oversized outline as a gap', () => {
  const box = [15, 20, 240, 180];
  const outline = [[15, 20], [240, 20], [240, 180], [15, 180]];
  const hole = [[30, 40], [60, 40], [60, 60], [30, 60]];
  const dense = [...Array.from({ length: 226 }, (_, index) => [15 + index, 20]), ...outline.slice(2), outline[0]];
  const detailed = [...Array.from({ length: 226 }, (_, index) => [15 + index, 20 + index % 2]), ...outline.slice(2)];
  const item = { id: 'map', name: '折页地图', role: 'panel', layer: 1, box };
  const parse = rings => parseLayout(JSON.stringify({ items: [{ ...item, rings }], missing: [] }), { width: 1000, height: 1000 }, 'lower');

  const simplified = parse([dense, hole]);
  assert.deepEqual(plain(simplified.items[0].rings), [outline, hole]);
  assert.equal(simplified.missing.length, 0);
  const overLimit = parse([detailed]);
  assert.equal(overLimit.items.length, 0);
  assert.deepEqual(plain(overLimit.missing), [{ name: '折页地图', reason: '模型轮廓顶点数超限', box }]);
});

test('candidate geometry requires both the same rectangle and the same outline', () => {
  const crop = { rect: { x0: 0, y0: 0, x1: 8, y1: 6 }, rings: [[[0, 0], [8, 0], [8, 6]]] };
  assert.equal(sameCropGeometry(crop, structuredClone(crop)), true);
  assert.equal(sameCropGeometry(crop, { ...crop, rings: [[[0, 0], [8, 6], [0, 6]]] }), false);
  assert.equal(sameCropGeometry(crop, { ...crop, rect: { ...crop.rect, x1: 9 } }), false);
});

test('recognition keeps visual metadata per item and accepts older geometry-only results', () => {
  const geometry = { role: 'icon', box: [100, 100, 300, 350], rings: [] };
  const { items } = parseLayout(JSON.stringify({ missing: [], items: [
    { ...geometry, name: '星', description: '蓝色星形', prompt: '绘制蓝色星形，保留@标志' },
    { ...geometry, name: '月' },
  ] }), { width: 400, height: 200 });
  assert.equal(items[0].description, '蓝色星形');
  assert.equal(items[0].prompt, '绘制蓝色星形，保留@标志');
  assert.match(cropGenerationPrompt(items[0]), /绘制蓝色星形，保留＠标志/);
  assert.equal(items[1].description, undefined);
  assert.doesNotMatch(cropGenerationPrompt(items[1]), /蓝色星形/);
});

test('recognition orders numbered layers and keeps all three names independent', () => {
  const { items, validOrder, title } = parseLayout(JSON.stringify({ gameTitle: 'Example Game: Deluxe', missing: [], items: [
    { layer: 2, role: 'button', name: '开始', englishName: 'START GAME', box: [100, 100, 300, 350], rings: [],
      description: '米白色全大写文字', prompt: '在横向底板上保留原文 START GAME' },
    { layer: 1, role: 'background', name: '菜单', englishName: 'Menu Background', box: [0, 0, 1000, 1000], rings: [] },
  ] }), { width: 400, height: 200 }, 'other');
  assert.equal(validOrder, true);
  assert.equal(title, 'Example Game: Deluxe');
  assert.deepEqual(Array.from(items, ({ label, englishName }) => [label, englishName]), [
    ['背景 · 菜单', 'Menu Background'], ['按钮 · 开始', 'START GAME'],
  ]);
  assert.match(cropGenerationPrompt(items[1]), /保留原文 START GAME/);
  assert.doesNotMatch(cropGenerationPrompt(items[0]), /START GAME/);
});

test('duplicate layer numbers retain model order for review', () => {
  const { items, validOrder } = parseLayout(JSON.stringify({ missing: [], items: [
    { layer: 2, englishName: 'Foreground', box: [0, 0, 500, 500], rings: [] },
    { layer: 2, englishName: 'Background', box: [500, 500, 1000, 1000], rings: [] },
  ] }), { width: 400, height: 200 });
  assert.equal(validOrder, false);
  assert.deepEqual(Array.from(items, ({ englishName }) => englishName), ['foreground', 'background']);
});

test('whole-image normalization tightens a diamond without dropping instances or combining states', () => {
  const snapshot = { width: 1920, height: 1080 };
  const entry = { name: '聊天', englishName: 'Chat Badge', role: 'icon', reuseKey: 'chat', box: [95, 190, 210, 315] };
  const input = { coordinateSpace: 'normalized-1000', texts: [], missing: [], items: [
    { ...entry, id: 'chat-left', layer: 1, rings: [[[150, 200], [200, 250], [150, 300], [100, 250]]] },
    { ...entry, id: 'chat-right', layer: 2, englishName: 'Chat Shortcut', box: [400, 200, 500, 300], rings: [] },
    { ...entry, id: 'chat-dim', layer: 3, englishName: 'Disabled Chat', reuseKey: 'chat-disabled', box: [600, 200, 700, 300], rings: [] },
    { ...entry, id: 'chat-backing', layer: 4, role: 'button', englishName: 'Chat Backing', box: [800, 200, 900, 300], rings: [] },
  ] };
  const { items } = parseLayout(JSON.stringify(input), snapshot);
  assert.deepEqual(plain(items[0].rect), { x0: 192, y0: 216, x1: 384, y1: 324 });
  assert.deepEqual(plain(items[0].rings[0]), [[288, 216], [384, 270], [288, 324], [192, 270]]);
  assert.deepEqual(Array.from(items, ({ englishName }) => englishName), ['chat_badge', 'chat_badge', 'disabled_chat', 'chat_backing']);
  assert.equal(new Set(items.map(item => item.nodeKey)).size, 4);
  assert.throws(() => parseLayout(JSON.stringify({ ...input, coordinateSpace: 'tile-px' }), snapshot), /整图坐标单位不匹配/);
});

function regionReply(frame, items, texts, missing = []) {
  return JSON.stringify({ coordinateSpace: 'tile-px', imageSize: [frame.width, frame.height], items, texts, missing });
}

test('region pixels map to original X/Y independently, including corners, baseline and small text effects', () => {
  const snapshot = { width: 1920, height: 1080 };
  const regions = plain(visionRegions(snapshot));
  assert.deepEqual(regions, [
    { x0: 0, y0: 0, x1: 1152, y1: 648 }, { x0: 768, y0: 0, x1: 1920, y1: 648 },
    { x0: 0, y0: 432, x1: 1152, y1: 1080 }, { x0: 768, y0: 432, x1: 1920, y1: 1080 },
  ]);
  const region = regions[3], frame = { width: 1000, height: 512 };
  const icon = { name: '删除', role: 'icon', box: [90, 112, 210, 208],
    rings: [[[150, 118], [202, 160], [150, 204], [96, 160]]] };
  const text = { text: '镇妖塔2层', box: [60, 232, 170, 249], baselineY: 244, size: 12,
    stroke: { width: 2, color: '#FFFFFF' }, shadow: { distance: 2, blur: 1, angle: 120, opacity: 40 } };
  const reply = regionReply(frame, [icon, { ...icon, box: [0, 112, 12, 130], rings: [] },
    { ...icon, box: [900, 0, 1010, 120], rings: [] }, { ...icon, rings: undefined }],
  [text, { text: '真实屏幕右边缘', box: [900, 330, 1000, 350] }, { ...text, text: '   ' }],
  [{ name: '无法看清的字', reason: '对比度不足', box: [60, 232, 170, 249] }]);
  const review = plain(parseRegionReview('```json\n' + reply + '\n```', region, frame, snapshot));
  assert.equal(review.rejected, 3);
  assert.equal(review.items.length, 1);
  assert.deepEqual(review.items[0].item.rect, { x0: 879, y0: 581, x1: 1001, y1: 690 });
  assert.deepEqual(review.items[0].item.rings[0], [[941, 581], [1001, 635], [941, 690], [879, 635]]);
  assert.deepEqual(review.texts[0].evidence, [837, 725, 964, 748]);
  assert.equal(review.texts[0].baseline, 740.8125);
  assert.equal(review.texts[0].size, 15.1875);
  assert.equal(review.texts[0].stroke.width, 3);
  assert.deepEqual(review.texts[0].shadow, { distance: 3, blur: 1, angle: 120, opacity: 40 });
  assert.equal(review.texts[1].evidence[2], 1920);
  assert.deepEqual(review.missing[0].box, [435, 671, 503, 693]);
  assert.throws(() => parseRegionReview(regionReply({ ...frame, height: 511 }, [icon], []), region, frame, snapshot), /实际附图尺寸或坐标单位/);
  assert.throws(() => parseRegionReview(reply.replace('tile-px', 'normalized-1000'), region, frame, snapshot), /实际附图尺寸或坐标单位/);
});

test('region review corrects matching boxes and text, fills spatial omissions, and preserves the mixed workpack order', () => {
  const snapshot = { width: 1000, height: 1000 };
  const region = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const image = { name: '在线徽章', englishName: 'Online Badge', role: 'icon', reuseKey: 'online-badge', box: [100, 150, 180, 230], rings: [] };
  const text = { name: '状态', englishName: 'Online Label', text: '在线', reuseKey: 'online', box: [118, 176, 165, 201], baselineY: 194 };
  const layout = parseLayout(JSON.stringify({ missing: [], items: [
    { id: 'panel', name: '好友面板', role: 'panel', layer: 1, box: [50, 50, 650, 550], rings: [] },
    { id: 'other', name: '右侧图像', role: 'image', layer: 2, box: [750, 120, 880, 300], rings: [] },
    { ...image, id: 'badge', layer: 3, parentId: 'panel' },
    { id: 'front', name: '前景', role: 'decoration', layer: 5, box: [620, 150, 640, 245], rings: [] },
  ], texts: [{ ...text, text: '在钱', layer: 4, parentId: 'badge' }] }), snapshot);
  const [panel, other, badge, foreground] = layout.items;
  const state = { snapshot, reviewedImages: new Set(), reviewedTexts: new Set() };
  const diamond = { ...image, parentId: panel.nodeKey, rings: [[[140, 151], [178, 189], [140, 228], [101, 189]]] };
  const repeat = { ...image, englishName: 'Friend Status Jewel', box: [400, 150, 480, 230], parentId: panel.nodeKey };
  const repeatText = { ...text, englishName: 'Status Text', box: [416, 176, 466, 201], baselineY: 195 };
  const review = parseRegionReview(regionReply(snapshot, [diamond, repeat], [{ ...text, parentId: badge.nodeKey }, repeatText]), region, snapshot, snapshot);
  const newKey = () => 'new-badge';
  assert.deepEqual(plain(mergeRegionReview(layout, review, state, 'lower', newKey)), { updated: 2, additions: 2, conflicts: 0 });
  assert.deepEqual(Array.from(layout.items, item => item.nodeKey), [panel.nodeKey, other.nodeKey, badge.nodeKey, 'new-badge', foreground.nodeKey]);
  assert.deepEqual(plain(badge.rect), { x0: 101, y0: 151, x1: 178, y1: 228 });
  assert.equal(badge.parentKey, panel.nodeKey);
  assert.equal(layout.items[3].englishName, badge.englishName);
  assert.deepEqual(Array.from(layout.texts, row => [row.text, row.englishName, row.beforeImage, row.parentKey]), [
    ['在线', 'online_label', 4, badge.nodeKey], ['在线', 'online_label', 4, 'new-badge'],
  ]);
  const conflict = parseRegionReview(regionReply(snapshot, [repeat], [{ ...text, text: '在线中' }, repeatText]), region, snapshot, snapshot);
  assert.deepEqual(plain(mergeRegionReview(layout, conflict, state, 'lower', newKey)), { updated: 0, additions: 0, conflicts: 1 });
  assert.deepEqual(Array.from(layout.texts, row => row.text), ['在线', '在线']);
  noteLayoutBackings(layout, snapshot);
  assert.equal(panel.rings.length, 3);
  assert.ok(layout.missing.some(row => /底板可能含原文字像素/.test(row.reason)));
});

test('region review keeps existing holes and children and does not overwrite a weak text match', () => {
  const frame = { width: 1000, height: 1000 };
  const region = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
  const panel = { id: 'panel', layer: 1, role: 'panel', name: '镂空面板', box: [10, 10, 190, 190],
    rings: [[[10, 10], [190, 10], [190, 190], [10, 190]], [[50, 50], [70, 50], [70, 70], [50, 70]]] };
  const text = { name: '下拉项', text: '第2层', layer: 3, parentId: 'panel', box: [76, 108, 116, 128], baselineY: 122 };
  const layout = parseLayout(JSON.stringify({ items: [panel,
    { id: 'leaf', name: '按钮', layer: 2, role: 'button', box: [140, 110, 182, 140], rings: [], parentId: 'panel' }],
  texts: [text], missing: [] }), frame);
  const review = parseRegionReview(regionReply(frame, [{ ...panel, box: [15, 13, 171, 188], rings: [] }], [
    { ...text, parentId: '', text: '第3层', box: [76, 117, 116, 137] },
  ]), region, frame, frame);
  const before = plain({ items: layout.items, texts: layout.texts });
  const result = mergeRegionReview(layout, review, { snapshot: frame, reviewedImages: new Set(), reviewedTexts: new Set() }, 'lower', () => 'unused');
  assert.deepEqual(plain(result), { updated: 0, additions: 0, conflicts: 2 });
  assert.deepEqual(plain({ items: layout.items, texts: layout.texts }), before);
  assert.equal(layout.missing.length, 2);
});

function contains(item, column, row) {
  const { rect, rings } = item;
  if (column < rect.x0 || column >= rect.x1 || row < rect.y0 || row >= rect.y1) return false;
  if (!rings.length) return true;
  const x = column + 0.5;
  const y = row + 0.5;
  let inside = false;
  for (const ring of rings) {
    let previous = ring[ring.length - 1];
    for (const point of ring) {
      if ((previous[1] > y) !== (point[1] > y)
        && x >= previous[0] + (y - previous[1]) * (point[0] - previous[0]) / (point[1] - previous[1])) inside = !inside;
      previous = point;
    }
  }
  return inside;
}

function rgbaPng(width, height, encodedRows) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length);
    body.copy(bytes, 4);
    bytes.writeUInt32BE(crc32(body), bytes.length - 4);
    return bytes;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6], 8);
  const compressed = deflateSync(encodedRows);
  const split = Math.floor(compressed.length / 2);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr),
    chunk('IDAT', compressed.subarray(0, split)), chunk('IDAT', compressed.subarray(split)), chunk('IEND', Buffer.alloc(0))]);
}

test('canonical PNG decoding preserves RGBA bytes for every row filter and split IDAT chunks', async () => {
  const snapshot = { width: 3, height: 5 };
  const rowStride = 13;
  const rgba = Buffer.from(Array.from({ length: 60 }, (_, index) => index % 4 === 3 ? index % 3 * 65 : (index * 89 + 17) % 256));
  const filtered = Buffer.alloc(rowStride * snapshot.height);
  for (let row = 0; row < snapshot.height; row++) {
    filtered[row * rowStride] = row;
    for (let byte = 0; byte < 12; byte++) {
      const index = row * 12 + byte;
      const left = byte >= 4 ? rgba[index - 4] : 0;
      const up = row ? rgba[index - 12] : 0;
      const diagonal = row && byte >= 4 ? rgba[index - 16] : 0;
      const paeth = [left, up, diagonal].sort((first, second) => Math.abs(left + up - diagonal - first) - Math.abs(left + up - diagonal - second))[0];
      filtered[row * rowStride + byte + 1] = rgba[index] - [0, left, up, Math.floor((left + up) / 2), paeth][row];
    }
  }
  const png = rgbaPng(snapshot.width, snapshot.height, filtered);
  const preview = (bytes) => ({ naturalWidth: 3, naturalHeight: 5, src: 'data:image/png;base64,' + bytes.toString('base64') });
  const signal = new AbortController().signal;
  const decoded = await readCanonicalRgba(preview(png), snapshot, signal);
  const out = new Uint8Array(rgba.length);
  copyCutoutRgba(decoded, { rect: { x0: 0, y0: 0, x1: 3, y1: 5 }, rings: [] }, out, []);
  assert.deepEqual(Buffer.from(out), rgba);
  assert.ok(Array.from(rgba).some((alpha, index) => index % 4 === 3 && alpha === 0 && rgba[index - 1] > 0));
  await assert.rejects(readCanonicalRgba(preview(png.subarray(0, png.length - 4)), snapshot, signal), /缺失 PNG/);
  await assert.rejects(readCanonicalRgba(preview(rgbaPng(3, 5, filtered.subarray(0, -1))), snapshot, signal), /无法验证原图 PNG/);
  filtered[rowStride] = 5;
  await assert.rejects(readCanonicalRgba(preview(rgbaPng(3, 5, filtered)), snapshot, signal), /过滤器无效/);
  await assert.rejects(readCanonicalRgba(preview(png), snapshot, AbortSignal.abort()), { name: 'AbortError' });
});

test('pixel comparison uses the original half-open rectangle and keeps only pixels inside the even-odd mask', () => {
  const width = 13, height = 11, rowStride = width * 4 + 1;
  const bytes = new Uint8Array(height * rowStride);
  for (let index = 0; index < bytes.length; index++) bytes[index] = (index * 53 + 17) % 256;
  const rect = { x0: 2, y0: 1, x1: 12, y1: 10 };
  const item = { rect, rings: [
    [[2, 4], [7, 1], [12, 5], [8, 10], [4, 9]],
    [[5, 4], [9, 4], [9, 7], [5, 8]],
  ] };
  const out = new Uint8Array(90 * 4).fill(255);
  copyCutoutRgba({ bytes, rowStride }, item, out, []);
  const transparent = new Uint8Array(4);
  let index = 0;
  for (let row = rect.y0; row < rect.y1; row++) {
    for (let column = rect.x0; column < rect.x1; column++) {
      const offset = row * rowStride + 1 + column * 4;
      const expected = contains(item, column, row) ? bytes.subarray(offset, offset + 4) : transparent;
      assert.deepEqual(out.subarray(index, index + 4), expected, `pixel ${column},${row}`);
      index += 4;
    }
  }
});

test('asset dedupe requires identical geometry size and every RGBA byte, and leaves the source list alone', async () => {
  const bytes = Uint8Array.of(0, 9, 8, 7, 0, 9, 8, 7, 0, 9, 8, 7, 1, 14, 8, 7, 0);
  const rowStride = bytes.length;
  const entries = Array.from({ length: 4 }, (_, index) => ({ item: {
    label: `图标 ${index}`, englishName: index === 1 ? 'Another Name' : 'Same Name',
    rect: { x0: index, y0: 0, x1: index + 1, y1: 1 }, rings: [],
  } }));
  entries.push({ item: { label: '长图标', rect: { x0: 0, y0: 0, x1: 2, y1: 1 }, rings: [] } });
  const before = plain(entries);
  const signal = new AbortController().signal;
  const kept = await uniqueAssetEntries(entries, async () => ({ bytes, rowStride }), signal);
  assert.equal(kept.length, 4);
  assert.equal(kept[0], entries[0]);
  assert.equal(kept[1], entries[2]);
  assert.equal(kept[2], entries[3]);
  assert.equal(kept[3], entries[4]);
  assert.deepEqual(entries, before);
  assert.equal(await uniqueAssetEntries([entries[4]], () => assert.fail('no repeated sizes'), signal).then(kept => kept.length), 1);
  await assert.rejects(uniqueAssetEntries(entries, () => assert.fail('aborted before decoding'), AbortSignal.abort()), { name: 'AbortError' });
});

function verify(item, selection) {
  const pieces = splitSelection(item, selection);
  assert.ok(pieces.length >= 2);
  for (const piece of pieces) {
    assert.ok(piece.rings.length <= 16);
    assert.ok(piece.rings.reduce((sum, ring) => sum + ring.length, 0) <= 128);
    for (const ring of piece.rings) {
      assert.ok(ring.length >= 3);
      for (const [x, y] of ring) assert.ok(x >= piece.rect.x0 && x <= piece.rect.x1 && y >= piece.rect.y0 && y <= piece.rect.y1);
    }
  }
  for (let row = item.rect.y0; row < item.rect.y1; row++) {
    for (let column = item.rect.x0; column < item.rect.x1; column++) {
      assert.equal(pieces.filter((piece) => contains(piece, column, row)).length, Number(contains(item, column, row)),
        `pixel ${column},${row}`);
    }
  }
}

test('splits rectangles at the requested position', () => {
  verify({ label: 'rectangle', rect: { x0: 0, y0: 0, x1: 12, y1: 10 }, rings: [] },
    { x0: 3, y0: 2, x1: 8, y1: 7 });
});

test('splits contours while retaining holes and diagonal pixel coverage', () => {
  const item = { label: 'contour', rect: { x0: 0, y0: 0, x1: 12, y1: 12 },
    rings: [[[1, 1], [10, 1], [11, 8], [7, 11], [1, 9]], [[3, 3], [7, 3], [7, 7], [3, 7]]] };
  for (const selection of [
    { x0: 2, y0: 2, x1: 6, y1: 8 }, { x0: 0, y0: 0, x1: 5, y1: 12 },
    { x0: 4, y0: 0, x1: 12, y1: 6 }, { x0: 3, y0: 4, x1: 10, y1: 11 },
  ]) verify(item, selection);
});

test('rejects empty and complete cuts without changing the input', () => {
  const item = { label: 'rectangle', rect: { x0: 0, y0: 0, x1: 10, y1: 10 }, rings: [] };
  const original = JSON.stringify(item);
  assert.throws(() => splitSelection(item, { x0: 11, y0: 11, x1: 12, y1: 12 }));
  assert.throws(() => splitSelection(item, { x0: 0, y0: 0, x1: 10, y1: 10 }));
  assert.equal(JSON.stringify(item), original);
});

test('preserves pixel parity across many cut positions and separate rings', () => {
  const item = { label: 'multiple', rect: { x0: 0, y0: 0, x1: 14, y1: 14 },
    rings: [[[0, 0], [12, 0], [0, 12]], [[2, 2], [4, 2], [4, 4], [2, 4]],
      [[9, 9], [14, 9], [14, 14], [9, 14]]] };
  for (let x = 1; x < 10; x += 2) {
    for (let y = 1; y < 10; y += 2) {
      const selection = { x0: x, y0: y, x1: x + 4, y1: y + 4 };
      let covered = false;
      for (let row = y; row < y + 4; row++) {
        for (let column = x; column < x + 4; column++) covered ||= contains(item, column, row);
      }
      if (covered) verify(item, selection);
      else assert.throws(() => splitSelection(item, selection), /没有覆盖/);
    }
  }
});

test('rejects a cut entirely inside a transparent hole', () => {
  const item = { label: 'hole', rect: { x0: 0, y0: 0, x1: 10, y1: 10 },
    rings: [[[0, 0], [10, 0], [10, 10], [0, 10]], [[2, 2], [8, 2], [8, 8], [2, 8]]] };
  assert.throws(() => splitSelection(item, { x0: 3, y0: 3, x1: 6, y1: 6 }), /没有覆盖/);
});

test('contour tracing retains every pixel across disconnected shapes and corner contacts', () => {
  const rect = { x0: 3, y0: 4, x1: 7, y1: 7 };
  const mask = new Uint8Array(12);
  for (let state = 1; state < 1 << mask.length; state++) {
    for (let index = 0; index < mask.length; index++) mask[index] = (state >> index) & 1;
    const rings = traceSelectionMask(mask, rect);
    assert.ok(rings.every(ring => ring.length >= 4));
    for (let index = 0; index < mask.length; index++) {
      assert.equal(Number(contains({ rect, rings }, 3 + index % 4, 4 + Math.floor(index / 4))), (state >> index) & 1, `${state}:${index}`);
    }
  }
});

test('detail layers remove foreground without restoring old holes or clipping unrelated pixels', () => {
  const root = { rect: { x0: 0, y0: 0, x1: 12, y1: 10 }, rings: [
    [[0, 0], [12, 0], [12, 10], [0, 10]], [[3, 2], [9, 2], [9, 5], [3, 5]],
  ] };
  const front = { rect: { x0: 2, y0: 0, x1: 6, y1: 7 }, rings: [] };
  const other = { rect: { x0: 5, y0: 6, x1: 11, y1: 9 }, rings: [] };
  const hole = { rect: { x0: 4, y0: 3, x1: 6, y1: 4 }, rings: [] };
  const scratch = { crossings: [] };
  const child = constrainDetailLayer(front, root, scratch);
  const base = removeForeground(root, [child, other], scratch);
  assert.equal(constrainDetailLayer(hole, root, scratch), undefined);
  assert.throws(() => removeForeground(root, [root], scratch), /覆盖了整层/);
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 12; x++) {
      assert.equal(contains(child, x, y), contains(front, x, y) && contains(root, x, y));
      assert.equal(contains(base, x, y), contains(root, x, y) && !contains(child, x, y) && !contains(other, x, y));
    }
  }
});
