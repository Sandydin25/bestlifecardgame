// MEDHAJ asset API (see SPEC.md §12 "Rendering contract"). Built by Claude.
export { buildCourse, paintGround } from './course.js';
export {
  createMedhajRig, createMarshalRig, createHorseRig, createCartRig, createBallMesh, createSpotterFlag,
  createLauncherViewModel, createAirHornMesh, COLORS, vcMat, MARSHAL_VARIANTS, DEFAULT_MARSHAL, createLieMarker,
} from './models.js';
export { Fx } from './fx.js';
export { createPostFX } from './postfx.js';
export { createFirstPersonView } from './fpview.js';
export { setAssetQuality, assetQuality } from './models.js';
export { WIND, STAINS } from './wind.js';
export { SKY, SUN_DIR, LIGHT } from './sky.js';
export { grassAt } from './grass.js';
export { default as COURSE } from './courseData.js';
