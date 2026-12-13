// The Next SEKAI engine's skin atlas (next_sekai.png, one per built-in note set) and the pack slots drawn over it.
// Ported from opensekai-atlas NextSekaiSkinLayout and NextSekaiSkinSlots at e3bbce24; keep the order of the pieces.
const AtlasNextSekaiLayout = (() => {
  const WIDTH = 2048,
    HEIGHT = 1536,
    GUTTER = 4,
    ARROW_SIZES = 6,
    STAGE_DEPTH = 1.5,
    STAGE_ROWS = 256,
    BORDER_REACH = 0.25,
    BAR_CAP = 48,
    BAR_MARGIN = 6,
    BAR_SLAB = 83,
    BAR_MIDDLE = 256,
    EDGE_SIZE = 16,
    CELL_INSET = 1;
  const pieces = [
    'CriticalNote', 'HoldNote', 'TapNote', 'FlickNote', 'TraceNote', 'CriticalTraceNote', 'FlickTraceNote',
    'DamageNote', 'Node', 'CriticalNode', 'TraceNode', 'FlickTraceNode', 'CriticalTraceNode', 'DamageNode',
    'HoldLine', 'SimultaneousLine', 'Solid', 'Gradient', 'Glow', 'StageFloor', 'StageDivider', 'StageBorder',
    'JudgeBar', 'JudgeTick', 'JudgeEdge'
  ];
  const piece = Object.fromEntries(pieces.map((name, i) => [name, i]));
  // Width and height of flick arrows 1 to 6, then of the diagonal ones.
  const arrowSizes = [
    144, 158, 188, 174, 248, 194, 312, 216, 374, 236, 436, 258, 176, 160, 228, 182, 298, 212, 376, 242, 444, 270,
    514, 300
  ];
  const regionCount = pieces.length + 4 * ARROW_SIZES;

  function sizeOf(index) {
    if (index >= pieces.length) {
      const arrow = (index - pieces.length) % (2 * ARROW_SIZES);
      return [arrowSizes[arrow * 2], arrowSizes[arrow * 2 + 1]];
    }
    switch (pieces[index]) {
      case 'Node':
      case 'CriticalNode':
        return [158, 160];
      case 'TraceNode':
      case 'FlickTraceNode':
      case 'CriticalTraceNode':
      case 'DamageNode':
        return [104, 112];
      case 'HoldLine':
        return [306, 16];
      case 'SimultaneousLine':
        return [10, 40];
      case 'Solid':
        return [16, 16];
      case 'Gradient':
        return [16, 64];
      case 'Glow':
        return [64, 64];
      case 'StageFloor':
      case 'StageBorder':
        return [32, STAGE_ROWS];
      case 'StageDivider':
        return [16, STAGE_ROWS];
      case 'JudgeBar':
        return [2 * BAR_CAP + BAR_MIDDLE, BAR_SLAB + 2 * BAR_MARGIN];
      case 'JudgeTick':
        return [16, 64];
      case 'JudgeEdge':
        return [EDGE_SIZE, EDGE_SIZE];
      default:
        return [354, 188];
    }
  }

  function arrowIndex(size, diagonal, critical) {
    if (size < 1 || size > ARROW_SIZES) throw new RangeError('size');
    return pieces.length + (critical ? 2 * ARROW_SIZES : 0) + (diagonal ? ARROW_SIZES : 0) + size - 1;
  }

  // Shelves, tallest pieces first, each piece in a gutter and on a four-pixel grid. Sorting is stable by index.
  const regions = (() => {
    const align = value => (value + 3) & ~3;
    const order = Array.from({ length: regionCount }, (_, i) => i);
    const heights = order.map(i => sizeOf(i)[1]);
    order.sort((a, b) => heights[b] - heights[a] || a - b);
    const out = new Array(regionCount);
    let x = 0,
      y = 0,
      shelf = 0;
    for (const index of order) {
      const [width, height] = sizeOf(index);
      const cellWidth = align(width + 2 * GUTTER),
        cellHeight = align(height + 2 * GUTTER);
      if (x + cellWidth > WIDTH) {
        x = 0;
        y += shelf;
        shelf = 0;
      }
      if (shelf === 0) shelf = cellHeight;
      out[index] = Object.freeze({ x: x + GUTTER, y: y + GUTTER, width, height });
      x += cellWidth;
    }
    if (y + shelf > HEIGHT) throw new Error('The skin atlas pieces do not fit.');
    return Object.freeze(out);
  })();

  // Note slots: the note cells, the slide and trace nodes, the upward arrows and the hold and simultaneous lines.
  const noteSlots = (() => {
    const slots = [];
    for (let row = 0; row < 7; row++) slots.push({ key: 'notes.notes_' + row, region: piece.CriticalNote + row, cell: true });
    slots.push({ key: 'notes.notes_damage', region: piece.DamageNote, cell: true });
    const add = (key, name) => slots.push({ key, region: piece[name], cell: false });
    add('notes.notes_long_among', 'Node');
    add('notes.notes_long_among_crtcl', 'CriticalNode');
    add('notes.notes_friction_among_long', 'TraceNode');
    add('notes.notes_friction_among_flick', 'FlickTraceNode');
    add('notes.notes_friction_among_crtcl', 'CriticalTraceNode');
    add('notes.line.long', 'HoldLine');
    add('notes.line.simultaneous', 'SimultaneousLine');
    for (const critical of [false, true])
      for (const diagonal of [false, true])
        for (let size = 1; size <= ARROW_SIZES; size++)
          slots.push({
            key: 'notes.notes_flick_arrow_' + (critical ? 'crtcl_' : '') + '0' + size + (diagonal ? '_diagonal' : ''),
            region: arrowIndex(size, diagonal, critical),
            cell: false
          });
    return Object.freeze(slots.map(Object.freeze));
  })();

  // Stage slots from the pack's lane group, each laid flat as its region holds the built-in piece.
  const stageSlots = Object.freeze(
    [
      ['lane.stage.floor', 'StageFloor'],
      ['lane.stage.divider', 'StageDivider'],
      ['lane.stage.border', 'StageBorder'],
      ['lane.stage.judgeLine', 'JudgeBar'],
      ['lane.stage.judgeTick', 'JudgeTick'],
      ['lane.stage.judgeEdge', 'JudgeEdge']
    ].map(([key, name]) => Object.freeze({ key, region: piece[name], cell: false }))
  );

  return {
    WIDTH, HEIGHT, GUTTER, ARROW_SIZES, STAGE_DEPTH, STAGE_ROWS, BORDER_REACH, BAR_CAP, BAR_MARGIN, BAR_SLAB,
    BAR_MIDDLE, EDGE_SIZE, CELL_INSET, piece, pieces, regionCount, regions, sizeOf, arrowIndex, noteSlots, stageSlots,
    region: index => regions[index]
  };
})();
if (typeof module !== 'undefined') module.exports = AtlasNextSekaiLayout;
