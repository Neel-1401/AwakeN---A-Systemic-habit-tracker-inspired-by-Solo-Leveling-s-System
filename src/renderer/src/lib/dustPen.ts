/** Draws many small squares in one go on the graphics chip, with a plain canvas as a fallback. */
export interface DustPen {
  /** Starts a frame. x and y are where (0, 0) sits and `scale` is canvas pixels per CSS pixel. */
  begin(scale: number, x: number, y: number): void;
  color(css: string): void;
  dot(x: number, y: number, size: number, alpha: number): void;
  end(): void;
  clear(): void;
  destroy(): void;
}

const VERTEX = `attribute vec3 p; attribute vec4 c; uniform vec2 r; varying vec4 v;
void main(){ gl_Position = vec4(p.x / r.x * 2. - 1., 1. - p.y / r.y * 2., 0., 1.); gl_PointSize = p.z; v = vec4(c.rgb * c.a, c.a); }`;
const FRAGMENT = 'precision mediump float; varying vec4 v; void main(){ gl_FragColor = v; }';

/** x, y, size, red, green, blue, alpha */
const FIELDS = 7;

function parseColor(css: string): number[] {
  if (css[0] === '#') return [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16) / 255);
  return (css.match(/[\d.]+/g) ?? ['255', '255', '255']).slice(0, 3).map((n) => Number(n) / 255);
}

export function createDustPen(canvas: HTMLCanvasElement): DustPen {
  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: false,
    depth: false,
    premultipliedAlpha: true,
    powerPreference: 'low-power',
  });
  return gl ? glPen(canvas, gl) : plainPen(canvas);
}

function plainPen(canvas: HTMLCanvasElement): DustPen {
  const g = canvas.getContext('2d')!;
  const clear = () => {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
  };
  return {
    begin(scale, x, y) {
      clear();
      g.setTransform(scale, 0, 0, scale, x, y);
    },
    color(css) {
      g.fillStyle = css;
    },
    dot(x, y, size, alpha) {
      g.globalAlpha = Math.min(1, alpha);
      g.fillRect(x - size / 2, y - size / 2, size, size);
    },
    end() {},
    clear,
    destroy() {},
  };
}

function glPen(canvas: HTMLCanvasElement, gl: WebGLRenderingContext): DustPen {
  let resolution: WebGLUniformLocation | null = null;
  let buffer = new Float32Array(FIELDS * 6000);
  let count = 0;
  let scale = 1;
  let originX = 0;
  let originY = 0;
  let rgb = [1, 1, 1];
  const parsed = new Map<string, number[]>();

  function setUp() {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    const point = gl.getAttribLocation(program, 'p');
    const color = gl.getAttribLocation(program, 'c');
    gl.enableVertexAttribArray(point);
    gl.enableVertexAttribArray(color);
    gl.vertexAttribPointer(point, 3, gl.FLOAT, false, FIELDS * 4, 0);
    gl.vertexAttribPointer(color, 4, gl.FLOAT, false, FIELDS * 4, 12);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    resolution = gl.getUniformLocation(program, 'r');
  }

  const onLost = (event: Event) => {
    event.preventDefault();
    resolution = null;
  };
  setUp();
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', setUp);

  function clear() {
    count = 0;
    if (!resolution) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  return {
    begin(newScale, x, y) {
      count = 0;
      scale = newScale;
      originX = x;
      originY = y;
    },
    color(css) {
      let value = parsed.get(css);
      if (!value) {
        value = parseColor(css);
        if (parsed.size > 3000) parsed.clear();
        parsed.set(css, value);
      }
      rgb = value;
    },
    dot(x, y, size, alpha) {
      if ((count + 1) * FIELDS > buffer.length) {
        const bigger = new Float32Array(buffer.length * 2);
        bigger.set(buffer);
        buffer = bigger;
      }
      const i = count++ * FIELDS;
      buffer[i] = originX + x * scale;
      buffer[i + 1] = originY + y * scale;
      buffer[i + 2] = Math.max(1, size * scale);
      buffer[i + 3] = rgb[0];
      buffer[i + 4] = rgb[1];
      buffer[i + 5] = rgb[2];
      buffer[i + 6] = Math.min(1, alpha);
    },
    end() {
      const total = count;
      clear();
      if (!total || !resolution) return;
      gl.uniform2f(resolution, canvas.width, canvas.height);
      gl.bufferData(gl.ARRAY_BUFFER, buffer.subarray(0, total * FIELDS), gl.STREAM_DRAW);
      gl.drawArrays(gl.POINTS, 0, total);
    },
    clear,
    destroy() {
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', setUp);
      // Hands the graphics memory back, but only once the canvas has really left the page: React's
      // StrictMode runs effects twice on the same canvas in development.
      if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
