// Slot identifiers from opensekai-atlas Material*Slots at e6a02b8 (schema v1).
const atlasCategories = Object.freeze({
  notes: '音符',
  lane: '轨道',
  judgment: '判定',
  combo: '连击',
  audio: '音效',
  hitFx: '打击特效',
  hud: '游戏界面',
  resultFx: '结算特效',
  background: '背景'
});

const atlasSlots = new Map(
  Object.entries({
    audio: `
    tap perfect great good critical long longCritical connect connectCritical flick flickCritical
    trace traceCritical countdown clear fullCombo allPerfect startVoice finishVoice clearVoice
    fullComboVoice allPerfectVoice`,
    notes: `
    line.long line.guide line.simultaneous notes_long_among notes_long_among_crtcl
    notes_friction_among_flick notes_friction_among_crtcl notes_friction_among_long notes_damage
    notes_0 notes_1 notes_2 notes_3 notes_4 notes_5 notes_6 notes_flick_arrow_01
    notes_flick_arrow_02 notes_flick_arrow_03 notes_flick_arrow_04 notes_flick_arrow_05
    notes_flick_arrow_06 notes_flick_arrow_01_diagonal notes_flick_arrow_02_diagonal
    notes_flick_arrow_03_diagonal notes_flick_arrow_05_diagonal notes_flick_arrow_06_diagonal
    notes_flick_arrow_crtcl_01 notes_flick_arrow_crtcl_02 notes_flick_arrow_crtcl_03
    notes_flick_arrow_crtcl_04 notes_flick_arrow_crtcl_05 notes_flick_arrow_crtcl_06
    notes_flick_arrow_crtcl_01_diagonal notes_flick_arrow_crtcl_02_diagonal
    notes_flick_arrow_crtcl_03_diagonal notes_flick_arrow_crtcl_04_diagonal
    notes_flick_arrow_crtcl_05_diagonal notes_flick_arrow_crtcl_06_diagonal`,
    lane: `
    base dividers judgeLine`,
    judgment: `
    miss bad good great perfect auto fast late flickMiss`,
    combo: `
    label digit.0 digit.1 digit.2 digit.3 digit.4 digit.5 digit.6 digit.7 digit.8 digit.9 ap.label
    ap.digit.0 ap.digit.1 ap.digit.2 ap.digit.3 ap.digit.4 ap.digit.5 ap.digit.6 ap.digit.7
    ap.digit.8 ap.digit.9 glow.label glow.digit.0 glow.digit.1 glow.digit.2 glow.digit.3
    glow.digit.4 glow.digit.5 glow.digit.6 glow.digit.7 glow.digit.8 glow.digit.9`,
    hud: `
    score.layout score.base score.gaugeBase score.gauge score.rankPlate score.skill life.layout
    life.base life.normal life.damage life.normalGauge life.damageGauge life.icon life.skill
    life.pause life.pauseDisabled life.skip auto.label continuous.shade continuous.pause
    continuous.pauseDisabled continuous.label countdown.layout countdown.1.text countdown.1.ring
    countdown.2.text countdown.2.ring countdown.3.text countdown.3.ring score.marker.C.base
    score.marker.C.line score.marker.C.label score.marker.B.base score.marker.B.line
    score.marker.B.label score.marker.A.base score.marker.A.line score.marker.A.label
    score.marker.S.base score.marker.S.line score.marker.S.label score.digit.layout
    score.outline.layout add.digit.layout add.outline.layout life.digit.layout life.outline.layout
    score.digit.0 score.digit.1 score.digit.2 score.digit.3 score.digit.4 score.digit.5
    score.digit.6 score.digit.7 score.digit.8 score.digit.9 score.outline.0 score.outline.1
    score.outline.2 score.outline.3 score.outline.4 score.outline.5 score.outline.6 score.outline.7
    score.outline.8 score.outline.9 add.digit.0 add.digit.1 add.digit.2 add.digit.3 add.digit.4
    add.digit.5 add.digit.6 add.digit.7 add.digit.8 add.digit.9 add.digit.plus add.digit.minus
    add.outline.0 add.outline.1 add.outline.2 add.outline.3 add.outline.4 add.outline.5
    add.outline.6 add.outline.7 add.outline.8 add.outline.9 add.outline.plus add.outline.minus
    life.digit.0 life.digit.1 life.digit.2 life.digit.3 life.digit.4 life.digit.5 life.digit.6
    life.digit.7 life.digit.8 life.digit.9 life.outline.0 life.outline.1 life.outline.2
    life.outline.3 life.outline.4 life.outline.5 life.outline.6 life.outline.7 life.outline.8
    life.outline.9 score.rank.S score.rankLabel.S score.rank.A score.rankLabel.A score.rank.B
    score.rankLabel.B score.rank.C score.rankLabel.C score.rank.D score.rankLabel.D`,
    hitFx: `
    lane.tap lane.normal lane.critical lane.normal.flick lane.critical.flick screen.damage
    normal.perfect.aura normal.perfect.particles trace.aura critical.trace.aura normal.great.aura
    normal.great.particles normal.good.aura normal.good.particles critical.aura critical.particles
    flick.aura flick.particles flick.flash critical.flick.aura critical.flick.particles
    critical.flick.flash tick.aura critical.tick.aura long.aura long.particles critical.long.aura
    critical.long.particles long.hold.aura long.hold.particles critical.long.hold.aura
    critical.long.hold.particles critical.aura.trail critical.long.aura.trail
    critical.flick.aura.trail`,
    resultFx: `
    background failure failure.layout failure.line failure.text lifeZero lifeZero.layout
    lifeZero.line lifeZero.flare lifeZero.particles lifeZero.L1 lifeZero.I lifeZero.V lifeZero.E1
    lifeZero.F lifeZero.I2 lifeZero.N lifeZero.I3 lifeZero.S lifeZero.H clear clear.layout
    clear.line clear.flare clear.particles clear.L1 clear.I clear.V clear.E1 clear.C1 clear.L2
    clear.E2 clear.A clear.R clear.bang fullCombo fullCombo.layout fullCombo.flare fullCombo.circle
    fullCombo.particles fullCombo.mesh fullCombo.F fullCombo.U fullCombo.L1 fullCombo.L2 fullCombo.C
    fullCombo.O1 fullCombo.M fullCombo.B fullCombo.O2 fullCombo.bang allPerfect allPerfect.layout
    allPerfect.line allPerfect.flare allPerfect.glow allPerfect.particles allPerfect.mesh
    allPerfect.A allPerfect.L1 allPerfect.L2 allPerfect.P allPerfect.E1 allPerfect.R allPerfect.F
    allPerfect.E2 allPerfect.C allPerfect.T allPerfect.bang1 allPerfect.bang2`
  }).map(([category, names]) => [
    category,
    names
      .trim()
      .split(/\s+/)
      .map(name => category + '.' + name)
  ])
);
