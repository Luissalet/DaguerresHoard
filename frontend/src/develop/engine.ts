// Paints a photo with its recipe on the graphics card while a slider moves. The server develops the same picture with
// the same numbers (daguerre_hoard/develop.py): change one and change the other.
import type { Crop, Recipe } from "./recipe";

const NEUTRAL_KELVIN = 5500;
const LUMA = [0.2126, 0.7152, 0.0722];
const BASE_SIDE = 256, BASE_RADIUS = 8, BASE_EPS = 0.01;

const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const encode = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function white(kelvin: number): number[] {
  const t = Math.min(Math.max(kelvin, 1667), 25000);
  const x = t < 4000 ? -0.2661239e9 / t ** 3 - 0.2343589e6 / t ** 2 + 0.8776956e3 / t + 0.17991
    : -3.0258469e9 / t ** 3 + 2.1070379e6 / t ** 2 + 0.2226347e3 / t + 0.24039;
  const y = t < 2222 ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
    : t < 4000 ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
      : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  const X = x / y, Z = (1 - x - y) / y;
  return [3.2406 * X - 1.5372 - 0.4986 * Z, -0.9689 * X + 1.8758 + 0.0415 * Z, 0.0557 * X - 0.204 + 1.057 * Z];
}

export function gains(temperature?: number, tint?: number): number[] {
  let out = [1, 1, 1];
  if (temperature) {
    const from = white(NEUTRAL_KELVIN), to = white(temperature);
    out = out.map((_, i) => from[i] / Math.max(to[i], 0.02));
  }
  out[1] *= 2 ** ((-(tint ?? 0) / 150) * 0.6);
  const level = out.reduce((sum, v, i) => sum + v * LUMA[i], 0);
  return out.map(v => v / level);
}

export function straightenScale(width: number, height: number, angle: number): number {
  const a = Math.abs((angle * Math.PI) / 180);
  return Math.cos(a) + Math.sin(a) * Math.max(width / height, height / width);
}

function box(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const across = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    let sum = 0, n = 0;
    for (let x = 0; x < Math.min(r, w); x++) { sum += a[y * w + x]; n++; }
    for (let x = 0; x < w; x++) {
      if (x + r < w) { sum += a[y * w + x + r]; n++; }
      if (x - r - 1 >= 0) { sum -= a[y * w + x - r - 1]; n--; }
      across[y * w + x] = sum / n;
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let y = 0; y < Math.min(r, h); y++) { sum += across[y * w + x]; n++; }
    for (let y = 0; y < h; y++) {
      if (y + r < h) { sum += across[(y + r) * w + x]; n++; }
      if (y - r - 1 >= 0) { sum -= across[(y - r - 1) * w + x]; n--; }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

/** The maps that tell how light the area around each pixel is, without crossing edges (a small guided filter). */
function baseMaps(image: CanvasImageSource, width: number, height: number) {
  const scale = BASE_SIDE / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  // halving step by step averages every pixel, as the server's box filter does
  let from = image, fw = width, fh = height;
  while (fw / 2 >= w && fh / 2 >= h) {
    const half = document.createElement("canvas");
    half.width = Math.max(w, Math.round(fw / 2)); half.height = Math.max(h, Math.round(fh / 2));
    half.getContext("2d")!.drawImage(from, 0, 0, half.width, half.height);
    from = half; fw = half.width; fh = half.height;
  }
  const small = document.createElement("canvas");
  small.width = w; small.height = h;
  const context = small.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(from, 0, 0, w, h);
  const data = context.getImageData(0, 0, w, h).data;
  const light = new Float32Array(w * h), square = new Float32Array(w * h);
  for (let i = 0; i < light.length; i++) {
    light[i] = encode(decode(data[4 * i] / 255) * LUMA[0] + decode(data[4 * i + 1] / 255) * LUMA[1] + decode(data[4 * i + 2] / 255) * LUMA[2]);
    square[i] = light[i] * light[i];
  }
  const mean = box(light, w, h, BASE_RADIUS), power = box(square, w, h, BASE_RADIUS);
  const a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) {
    const spread = power[i] - mean[i] * mean[i];
    a[i] = spread / (spread + BASE_EPS);
    b[i] = mean[i] * (1 - a[i]);
  }
  const slope = box(a, w, h, BASE_RADIUS), rest = box(b, w, h, BASE_RADIUS);
  const both = new Float32Array(2 * w * h);
  for (let i = 0; i < slope.length; i++) { both[2 * i] = slope[i]; both[2 * i + 1] = rest[i]; }
  return { both, w, h };
}

const VERTEX = `#version 300 es
out vec2 at;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); at = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0, 1); }`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at; out vec4 color;
uniform sampler2D photo, area;
uniform vec2 size; uniform vec4 crop; uniform float angle, grow, split, plain;
uniform vec3 gain; uniform float push, veil, contrast, highlights, shadows, whites, blacks, clarity, vibrance, saturation, haze;
const vec3 LUMA = vec3(.2126, .7152, .0722);
vec3 decode(vec3 v) { return mix(v / 12.92, pow((max(v, 0.) + .055) / 1.055, vec3(2.4)), step(.04045, v)); }
vec3 encode(vec3 v) { return mix(v * 12.92, 1.055 * pow(max(v, .0031308), vec3(1. / 2.4)) - .055, step(.0031308, v)); }
float dec(float v) { return decode(vec3(v)).x; }
float enc(float v) { return encode(vec3(v)).x; }
vec3 unveil(vec3 x) { return veil >= 0. ? max((x - veil) / (1. - veil), 0.) : x * (1. + veil) - veil * .9; }
float bump(float v, float c) { float d = (v - c) / .2; return exp(-d * d); }
void main() {
  vec2 p = (mix(crop.xy, crop.zw, at) - .5) * size;
  float c = cos(angle) / grow, s = sin(angle) / grow;
  vec2 uv = vec2(c * p.x + s * p.y, -s * p.x + c * p.y) / size + .5;
  vec3 seen = texture(photo, uv).rgb;
  if (plain > .5 || at.x < split) { color = vec4(seen, 1); return; }
  vec2 maps = texture(area, uv).rg;
  float around = clamp(maps.r * enc(dot(decode(seen), LUMA)) + maps.g, 0., 1.);
  vec3 rgb = unveil(decode(seen) * gain * push);
  float grey = dot(rgb, LUMA), tone = enc(grey), wide = enc(unveil(vec3(dec(around) * push)).x);
  float near = clamp(wide, 0., 1.), flat_ = clamp(tone, 0., 1.);
  float o = tone + shadows * .2 * bump(near, .22) + highlights * .2 * bump(near, .8) + min(highlights, 0.) * .6 * max(wide - 1., 0.);
  o += whites * .16 * pow(flat_, 4.) + blacks * .16 * pow(1. - flat_, 4.);
  o += clarity * .7 * (tone - wide) * (1. - (2. * near - 1.) * (2. * near - 1.));
  float x = clamp(o, 0., 1.);
  o += contrast * (contrast > 0. ? .75 : .6) * (x * x * (3. - 2. * x) - x);
  rgb *= min(dec(max(o, 0.)) / max(grey, 1e-4), 24.);
  grey = dot(rgb, LUMA);
  float high = max(rgb.r, max(rgb.g, rgb.b)), low = min(rgb.r, min(rgb.g, rgb.b));
  float much = (1. + saturation) * (1. + vibrance * .9 * (1. - (high - low) / max(high, 1e-4))) * (1. + .25 * haze);
  color = vec4(encode(clamp(grey + (rgb - grey) * much, 0., 1.)), 1);
}`;

const WHOLE: Crop = { left: 0, top: 0, right: 1, bottom: 1, angle: 0 };

export interface View {
  recipe: Recipe;
  /** Paint the whole frame, not only what the crop leaves: for the crop tool. */
  whole?: boolean;
  /** Paint the photo as it was, with its frame. */
  original?: boolean;
  /** From 0 to 1: the part on the left that stays as it was. */
  split?: number;
  /** Longest side in pixels; the picture is never painted larger than it was read. */
  longest: number;
}

export class DevelopEngine {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private at = new Map<string, WebGLUniformLocation | null>();
  private textures: WebGLTexture[] = [];
  width = 0;
  height = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error("webgl2");
    this.gl = gl;
    const program = gl.createProgram()!;
    for (const [kind, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    this.program = program;
    gl.useProgram(program);
    gl.uniform1i(this.where("photo"), 0);
    gl.uniform1i(this.where("area"), 1);
    gl.bindVertexArray(gl.createVertexArray());
  }

  private where(name: string) {
    if (!this.at.has(name)) this.at.set(name, this.gl.getUniformLocation(this.program, name));
    return this.at.get(name)!;
  }

  private texture(unit: number, smooth: number) {
    const gl = this.gl, made = gl.createTexture()!;
    this.textures.push(made);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, made);
    for (const [key, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, smooth], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]])
      gl.texParameteri(gl.TEXTURE_2D, key, value);
  }

  load(image: HTMLImageElement) {
    const gl = this.gl;
    this.textures.forEach(t => gl.deleteTexture(t));
    this.textures = [];
    this.width = image.naturalWidth;
    this.height = image.naturalHeight;
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    this.texture(0, gl.LINEAR_MIPMAP_LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    const { both, w, h } = baseMaps(image, this.width, this.height);
    // 16-bit floats blend between neighbours on every card, 32-bit ones do not
    this.texture(1, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, w, h, 0, gl.RG, gl.FLOAT, both);
  }

  /** Width and height of the framed picture, in pixels of the photo as it was read. */
  shape(recipe: Recipe, whole = false): [number, number] {
    const crop = whole ? WHOLE : { ...WHOLE, ...recipe.crop };
    return [Math.max(1, (crop.right - crop.left) * this.width), Math.max(1, (crop.bottom - crop.top) * this.height)];
  }

  paint({ recipe, whole, original, split = 0, longest }: View) {
    if (!this.width) return;
    const gl = this.gl, crop = { ...WHOLE, ...recipe.crop };
    const [w, h] = this.shape(recipe, whole), scale = Math.min(1, longest / Math.max(w, h));
    const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    gl.viewport(0, 0, width, height);
    const set = (name: string, value: number) => gl.uniform1f(this.where(name), value);
    gl.uniform2f(this.where("size"), this.width, this.height);
    gl.uniform4f(this.where("crop"), ...(whole ? [0, 0, 1, 1] : [crop.left, crop.top, crop.right, crop.bottom]) as [number, number, number, number]);
    set("angle", (crop.angle * Math.PI) / 180);
    set("grow", crop.angle ? straightenScale(this.width, this.height, crop.angle) : 1);
    set("split", split);
    set("plain", original ? 1 : 0);
    gl.uniform3fv(this.where("gain"), gains(recipe.temperature, recipe.tint));
    set("push", 2 ** (recipe.exposure ?? 0));
    set("veil", ((recipe.dehaze ?? 0) / 100) * 0.08);
    set("haze", Math.max(recipe.dehaze ?? 0, 0) / 100);
    for (const key of ["contrast", "highlights", "shadows", "whites", "blacks", "clarity", "vibrance", "saturation"] as const) set(key, (recipe[key] ?? 0) / 100);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** How many pixels there are of each level of red, green and blue in what is painted. */
  histogram(): [Uint32Array, Uint32Array, Uint32Array] {
    const small = document.createElement("canvas"), scale = Math.min(1, 220 / Math.max(this.canvas.width, this.canvas.height, 1));
    small.width = Math.max(1, Math.round(this.canvas.width * scale));
    small.height = Math.max(1, Math.round(this.canvas.height * scale));
    const context = small.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(this.canvas, 0, 0, small.width, small.height);
    const data = context.getImageData(0, 0, small.width, small.height).data;
    const out: [Uint32Array, Uint32Array, Uint32Array] = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) out[k][data[i + k]]++;
    return out;
  }

  dispose() {
    this.textures.forEach(t => this.gl.deleteTexture(t));
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
