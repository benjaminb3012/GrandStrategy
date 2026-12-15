import fogFragSrc from "../shaders/map-overlay/fog.frag.glsl?raw";
import overlayVertSrc from "../shaders/map-overlay/overlay.vert.glsl?raw";
import {
  createMapQuad,
  createProgram,
  createTexture2D,
} from "../utils/GlUtils";

/**
 * Draws opaque unexplored fog and translucent explored fog above all map FX.
 */
export class FogPass {
  private readonly program: WebGLProgram;
  private readonly texture: WebGLTexture;
  private readonly vao: WebGLVertexArrayObject;
  private readonly uCamera: WebGLUniformLocation;
  private readonly uMapSize: WebGLUniformLocation;
  private readonly uFogTex: WebGLUniformLocation;
  private enabled = false;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly mapW: number,
    private readonly mapH: number,
  ) {
    this.program = createProgram(
      gl,
      overlayVertSrc,
      fogFragSrc,
      "FogPass",
    );
    this.uCamera = gl.getUniformLocation(this.program, "uCamera")!;
    this.uMapSize = gl.getUniformLocation(this.program, "uMapSize")!;
    this.uFogTex = gl.getUniformLocation(this.program, "uFogTex")!;

    gl.useProgram(this.program);
    gl.uniform1i(this.uFogTex, 0);

    this.texture = createTexture2D(gl, {
      width: mapW,
      height: mapH,
      internalFormat: gl.R8UI,
      format: gl.RED_INTEGER,
      type: gl.UNSIGNED_BYTE,
      data: new Uint8Array(mapW * mapH),
      filter: gl.NEAREST,
    });
    this.vao = createMapQuad(gl, mapW, mapH);
  }

  /** A null state disables fog for replays, singleplayer and spectators. */
  setState(state: Uint8Array | null): void {
    this.enabled = state !== null;
    if (state === null) return;
    if (state.length !== this.mapW * this.mapH) {
      throw new Error("fog-of-war buffer does not match map dimensions");
    }

    this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
    this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
    this.gl.texSubImage2D(
      this.gl.TEXTURE_2D,
      0,
      0,
      0,
      this.mapW,
      this.mapH,
      this.gl.RED_INTEGER,
      this.gl.UNSIGNED_BYTE,
      state,
    );
  }

  /** Draw over all map and unit layers; blending must be enabled by caller. */
  draw(cameraMatrix: Float32Array): void {
    if (!this.enabled) return;
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniformMatrix3fv(this.uCamera, false, cameraMatrix);
    gl.uniform2f(this.uMapSize, this.mapW, this.mapH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  dispose(): void {
    this.gl.deleteProgram(this.program);
    this.gl.deleteTexture(this.texture);
    this.gl.deleteVertexArray(this.vao);
  }
}
