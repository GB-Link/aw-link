/** The water of the 3D map view: bands that get lighter toward the land, with surf that comes and goes. */
import {
  DataTexture, DoubleSide, LinearFilter, Mesh, MeshBasicMaterial, Object3D, OrthographicCamera, Plane, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector3,
  WebGLRenderer, WebGLRenderTarget
} from 'three';

/** How high the water stands, with the ground at 0. */
export const SEA_LEVEL = -0.39;
/** Places a tile for which the way to the land is known, and the longest way. */
const PLACES = 16, FARTHEST = 8;

const VERTEX = `
varying vec2 place;
void main() {
  place = position.xz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = `
varying vec2 place;
uniform float time;
uniform sampler2D shore;
uniform vec2 size;
uniform float halfTile;

float chance(vec2 cell) {
  return fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  float way = texture2D(shore, (place + halfTile) / size).r * ${FARTHEST.toFixed(1)};
  float wave = 0.10 * sin(place.x * 2.1 + time * 1.3) + 0.10 * sin(place.y * 2.4 - time * 1.1) + 0.06 * sin((place.x + place.y) * 3.7 + time * 1.9);
  float surf = way + wave - 0.10 * sin(time * 0.9);
  vec3 color = surf < 0.26 ? vec3(0.886, 0.976, 1.0) : surf < 0.72 ? vec3(0.408, 0.784, 0.980) : way + 1.3 * wave < 1.35 ? vec3(0.322, 0.612, 0.973) : vec3(0.275, 0.486, 0.941);
  vec2 grid = place / vec2(2.2, 1.5), from = abs(fract(grid) - 0.5);
  float luck = chance(floor(grid));
  if (way > 1.5 && luck > 0.72 && from.x < 0.22 && from.y < 0.035) color = mix(color, vec3(0.478, 0.690, 0.988), smoothstep(0.0, 0.5, sin(time * 0.8 + luck * 60.0)));
  gl_FragColor = vec4(pow(color, vec3(2.2)), 1.0);
  #include <colorspace_fragment>
}`;

export class SceneWater {
  readonly surface: Mesh<PlaneGeometry, ShaderMaterial>;

  /** `land` is everything that can stand out of the water, on a map of this many tiles. */
  constructor(renderer: WebGLRenderer, land: Object3D, width: number, height: number, tile: number) {
    const plane = new PlaneGeometry(width * tile, height * tile);
    plane.rotateX(-Math.PI / 2);
    plane.translate((width - 1) * tile / 2, SEA_LEVEL, (height - 1) * tile / 2);
    this.surface = new Mesh(plane, new ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
      uniforms: { time: { value: 0 }, shore: { value: wayToLand(renderer, land, width, height, tile) }, size: { value: new Vector2(width * tile, height * tile) }, halfTile: { value: tile / 2 } },
    }));
  }

  set time(seconds: number) {
    this.surface.material.uniforms['time'].value = seconds;
  }

  dispose(): void {
    this.surface.material.uniforms['shore'].value.dispose();
    this.surface.material.dispose();
    this.surface.geometry.dispose();
  }
}

/** A picture of how far each place is from the land: the land is drawn from above, as far as it is over the water. */
function wayToLand(renderer: WebGLRenderer, land: Object3D, width: number, height: number, tile: number): DataTexture {
  const columns = width * PLACES, rows = height * PLACES, half = tile / 2;
  const above = new OrthographicCamera(-half, width * tile - half, half, half - height * tile, 1, 60);
  above.position.set(0, 30, 0);
  above.up.set(0, 0, -1);
  above.lookAt(0, 0, 0);
  const white = new MeshBasicMaterial({ color: 0xFFFFFF, side: DoubleSide, clippingPlanes: [new Plane(new Vector3(0, 1, 0), -SEA_LEVEL)] });
  const scene = new Scene(), target = new WebGLRenderTarget(columns, rows), seen = new Uint8Array(4 * columns * rows), parent = land.parent;
  scene.overrideMaterial = white;
  scene.add(land);
  renderer.localClippingEnabled = true;
  renderer.setRenderTarget(target);
  renderer.setClearColor(0, 1);
  renderer.clear();
  renderer.render(scene, above);
  renderer.readRenderTargetPixels(target, 0, 0, columns, rows, seen);
  renderer.setRenderTarget(null);
  renderer.setClearColor(0, 0);
  scene.remove(land);
  parent?.add(land);
  target.dispose();
  white.dispose();

  const way = new Float32Array(columns * rows);
  for (let at = 0; at < way.length; at++) way[at] = seen[4 * at] > 127 ? 0 : Infinity;
  for (const turn of [1, -1]) {
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const at = turn > 0 ? row * columns + column : way.length - 1 - row * columns - column, before = at - turn * columns;
        if (column) way[at] = Math.min(way[at], way[at - turn] + 1);
        if (!row) continue;
        way[at] = Math.min(way[at], way[before] + 1);
        if (column) way[at] = Math.min(way[at], way[before - turn] + Math.SQRT2);
        if (column < columns - 1) way[at] = Math.min(way[at], way[before + turn] + Math.SQRT2);
      }
    }
  }
  const values = new Uint8Array(4 * way.length);
  for (let row = 0; row < rows; row++) {
    // The picture was read from the bottom up
    for (let column = 0; column < columns; column++) {
      values[4 * (row * columns + column)] = Math.min(255, way[(rows - 1 - row) * columns + column] * tile / PLACES / FARTHEST * 255);
    }
  }
  const texture = new DataTexture(values, columns, rows);
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
