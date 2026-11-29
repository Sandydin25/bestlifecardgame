// MEDHAJ — tiny shared uniforms (no three.js import, so anything can use them). Built by Claude.
// WIND: one clock for grass, leaves and flags.
export const WIND = { uTime: { value: 0 }, uStrength: { value: 1 } };
// STAINS: up to four temporary colour splats on the grass (x, z, radius, strength 0..1). Fx.splatDecal writes them,
// the grass shader tints blades inside each star-burst so a splat still reads in the tall rough.
const v4 = () => ({ x: 0, y: 0, z: 0, w: 0, isVector4: true, toArray(a = [], o = 0) { a[o] = this.x; a[o + 1] = this.y; a[o + 2] = this.z; a[o + 3] = this.w; return a; } });
export const STAINS = { uStains: { value: [v4(), v4(), v4(), v4()] }, uStainCol: { value: { r: 1, g: 0.075, b: 0.19, isColor: true, toArray(a = [], o = 0) { a[o] = this.r; a[o + 1] = this.g; a[o + 2] = this.b; return a; } } } };
