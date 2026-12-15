#version 300 es
precision highp float;
precision highp usampler2D;

uniform usampler2D uFogTex;
uniform vec2 uMapSize;

in vec2 vWorldPos;
out vec4 fragColor;

void main() {
  ivec2 tile = ivec2(floor(vWorldPos));
  if (
    tile.x < 0 || tile.y < 0 ||
    tile.x >= int(uMapSize.x) || tile.y >= int(uMapSize.y)
  ) {
    discard;
  }

  uint visibility = texelFetch(uFogTex, tile, 0).r;
  // 2 = currently visible; leave it completely unobscured.
  if (visibility >= 2u) discard;

  if (visibility == 1u) {
    // Explored but currently outside vision: dim old information.
    fragColor = vec4(0.012, 0.018, 0.03, 0.72);
  } else {
    // Never explored: hide map ownership, structures, units and effects.
    fragColor = vec4(0.004, 0.007, 0.014, 0.985);
  }
}