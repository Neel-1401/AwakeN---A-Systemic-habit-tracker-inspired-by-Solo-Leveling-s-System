import type { Theme } from '../../../core/theme';
import { isDustFlying } from './dust';

export interface BackdropOptions {
  colors: Theme['backdrop'];
  dark: boolean;
  moving: boolean;
  /** 1 on Core, lower elsewhere so text stays easy to read. */
  level: number;
}

const VERTEX = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

/** Slow noise turned into ordered dots (a Bayer pattern), tinted with the theme's colours. */
const FRAGMENT = `precision highp float;
uniform vec2 res; uniform float t, dark, level; uniform vec3 a, b, c, base;
float hash(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y); }
float fbm(vec2 p){ float v = 0., k = .5; for (int i = 0; i < 4; i++) { v += k * noise(p); p = p * 2.03 + 7.1; k *= .5; } return v; }
float bayer2(vec2 q){ q = floor(q); return fract(q.x / 2. + q.y * q.y * .75); }
float bayer8(vec2 q){ return ((bayer2(q * .25) * .25 + bayer2(q * .5)) * .25) + bayer2(q); }
void main(){
  vec2 px = floor(gl_FragCoord.xy), uv = px / res, p = (px - .5 * res) / min(res.x, res.y) * 1.7;
  vec2 w = vec2(fbm(p + t * .10), fbm(p + 5.2 - t * .08));
  float v = fbm(p * .9 + 2.4 * w + t * .05);
  v = clamp((v - .43) * 2.4, 0., 1.);
  v *= mix(1., .55, smoothstep(.2, 1.1, length(p) * .6));
  float on = step(bayer8(px) + .02, v * level);
  vec3 tone = mix(a, b, smoothstep(.0, .5, v)); tone = mix(tone, c, smoothstep(.45, 1., v + .15 * (uv.y - .5)));
  vec3 night = mix(base, tone, on), day = mix(base, mix(b, c, smoothstep(.15, .7, v)), on * .5);
  gl_FragColor = vec4(mix(day, night, dark), 1.);
}`;

function compile(gl: WebGLRenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/** The moving background. Falls back to a still gradient where WebGL isn't available. */
export function createBackdrop(canvas: HTMLCanvasElement, first: BackdropOptions) {
  let options = first;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
  const program = gl && compile(gl);

  if (!gl || !program) {
    const paintPlain = () => {
      const { base, colors } = options.colors;
      const [low, mid] = colors.map((c) => `rgb(${c})`);
      canvas.style.background = options.dark
        ? `radial-gradient(circle at 30% 40%, ${mid}, ${low} 45%, rgb(${base}))`
        : `rgb(${base})`;
    };
    paintPlain();
    return {
      set(next: BackdropOptions) {
        options = next;
        paintPlain();
      },
      destroy() {},
    };
  }

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = { res: at('res'), t: at('t'), dark: at('dark'), level: at('level'), base: at('base') };
  const tones = ['a', 'b', 'c'].map(at);

  let time = 40;
  let last = 0;
  let frame = 0;

  function paint() {
    const { base, colors } = options.colors;
    const unit = (n: number) => n / 255;
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(uniforms.res, canvas.width, canvas.height);
    gl!.uniform1f(uniforms.t, time * 0.8);
    gl!.uniform1f(uniforms.dark, options.dark ? 1 : 0);
    gl!.uniform1f(uniforms.level, options.level);
    gl!.uniform3f(uniforms.base, unit(base[0]), unit(base[1]), unit(base[2]));
    colors.forEach((c, i) => gl!.uniform3f(tones[i], unit(c[0]), unit(c[1]), unit(c[2])));
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  const shouldMove = () => options.moving && !still.matches && !document.hidden;

  function loop(now: number) {
    frame = 0;
    if (!shouldMove()) return;
    // 25 frames a second is plenty for something this slow (15 on phones), and none while the
    // dust is flying, so the graphics chip has one job at a time.
    const wait = innerWidth <= 700 ? 66 : 40;
    if (!isDustFlying() && now - last > wait) {
      time += Math.min(0.1, (now - last) / 1000);
      last = now;
      paint();
    }
    frame = requestAnimationFrame(loop);
  }

  function wake() {
    paint();
    if (!frame && shouldMove()) {
      last = performance.now();
      frame = requestAnimationFrame(loop);
    }
  }

  // Half size, scaled up without smoothing: that's what makes the dots visible.
  function resize() {
    canvas.width = Math.max(1, Math.round((canvas.clientWidth || innerWidth) / 2));
    canvas.height = Math.max(1, Math.round((canvas.clientHeight || innerHeight) / 2));
    wake();
  }

  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', wake);
  still.addEventListener('change', wake);
  resize();

  return {
    set(next: BackdropOptions) {
      options = next;
      wake();
    },
    destroy() {
      cancelAnimationFrame(frame);
      removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', wake);
      still.removeEventListener('change', wake);
    },
  };
}
