// The editor owns one interactive preview; offline consumers create their own instances.
const AtlasEffectSurface = createAtlasEffectSurface();
const AtlasHitParticles = createAtlasHitParticles(AtlasEffectSurface);
const AtlasSpriteRaster = createAtlasSpriteRaster();
const AtlasScene = createAtlasScene(AtlasEffectSurface, AtlasHitParticles, AtlasSpriteRaster);
window.AtlasScene = AtlasScene;
