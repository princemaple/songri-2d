import {AcTrLineMaterialManager} from '@mlightcad/three-renderer';

// The library shares one material between all plain lines of a layer and keeps their colours in the
// vertices. It does the same for lines with a dash pattern, but those take the colour of the
// material, so they all came out in the colour of the first one.
const lines = AcTrLineMaterialManager.prototype;
const useVertexColors = lines['shouldUseVertexColors'];
lines['shouldUseVertexColors'] = function (
  this: AcTrLineMaterialManager,
  ...args: Parameters<typeof useVertexColors>
) {
  return !this['isShaderMaterial'](...args) && useVertexColors.apply(this, args);
};
