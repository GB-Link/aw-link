/** A map in 3D on a canvas, to look at from all sides. It is loaded only when somebody wants to see one. */
import {
  DirectionalLight, DoubleSide, Group, HemisphereLight, InstancedMesh, Matrix4, MeshLambertMaterial, PCFShadowMap, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer
} from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {ModelTiles} from './modelTiles';
import {SceneIsland} from './sceneIsland';
import {loadSceneModels, isMesh, SceneModels} from './sceneModels';
import {SceneSky} from './sceneSky';
import {SceneUnit} from './sceneUnit';
import {SceneWater} from './sceneWater';
import type {TerrainGrid} from './terrain';

/** Width of a tile in the models. */
const TILE = 3;
/** Tiles reach a little over each other, so that nothing shows between them. */
const OVERLAP = 1.004;
/** The slant a map is first seen at, and how far down one can go: a little below it. */
const SLANT = 44 * Math.PI / 180, LOWEST = 1.8;
const FIELD_OF_VIEW = 30;
/** How much of the view a whole map takes up at most. */
const FILL = 0.95;
/** Lies flat, so it throws no shadow. */
const FLAT = /^(land|road|river|beach|bay|mouth|quay)-/;
const NOBODYS_AIRPORT = 'airport-no', GREY_MODEL = 'airport-bm';
/** Below this width shadows need less detail. */
const SMALL_VIEW = 640;
/** How close to a unit a click has to be, and how far the pointer may go in one. */
const CLICK_REACH = 1.7, CLICK_SLACK = 5;

export class MapScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 900);
  private readonly controls: OrbitControls;
  private readonly sun = new DirectionalLight(0xFFF3DD, 2.6);
  private readonly paint: MeshLambertMaterial;
  private readonly grey: MeshLambertMaterial;
  private readonly stopListening = new AbortController();
  private world = new Group();
  private units: SceneUnit[] = [];
  private water: SceneWater | null = null;
  private island: SceneIsland | null = null;
  private sky: SceneSky | null = null;
  private size = { width: 1, height: 1 };
  /** Where the camera was put to show the whole map. */
  private readonly fitted = new Vector3();
  private last = performance.now();
  private time = 0;

  private constructor(private readonly canvas: HTMLCanvasElement, private readonly renderer: WebGLRenderer, private readonly models: SceneModels, private readonly isCalm: boolean) {
    this.paint = new MeshLambertMaterial({ map: models.colors, side: DoubleSide });
    this.grey = this.paint.clone();
    // Nobody's airport is white on white in the models, which hides its runway
    this.grey.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',
        '#include <map_fragment>\nfloat light = dot(diffuseColor.rgb, vec3(0.25, 0.35, 0.4));\ndiffuseColor.rgb = vec3(light > 0.5 ? light : 0.9 * light);');
    };
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(canvas.clientWidth < SMALL_VIEW ? 2048 : 4096);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target, new HemisphereLight(0xE4F0FF, 0xB4AC98, 1.75));
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = !isCalm;
    this.controls.maxPolarAngle = LOWEST;
    this.controls.minDistance = 8;
    this.controls.screenSpacePanning = false;
    this.controls.listenToKeyEvents(canvas);
    this.listenForClicks();
    renderer.setAnimationLoop(() => this.draw());
  }

  /** Throws when the browser has no WebGL or the models don't load. `isCalm` leaves out all movement nobody asked for. */
  static async open(canvas: HTMLCanvasElement, isCalm: boolean): Promise<MapScene> {
    const models = await loadSceneModels();
    return new MapScene(canvas, new WebGLRenderer({ canvas, antialias: true, alpha: true }), models, isCalm);
  }

  show(grid: TerrainGrid): void {
    this.clear();
    const isSameSize = grid.width === this.size.width && grid.height === this.size.height;
    this.size = { width: grid.width, height: grid.height };
    const land = this.build(grid);
    this.world.add(land);
    this.water = new SceneWater(this.renderer, land, grid.width, grid.height, TILE);
    this.island = new SceneIsland(grid, TILE);
    this.sky = new SceneSky(TILE * grid.width, TILE * grid.height);
    this.world.add(this.water.surface, this.island.root, this.sky.clouds);
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const placed = grid.unit(x, y);
        if (!placed) continue;
        const unit = new SceneUnit(this.models, this.paint, placed.unit, placed.army, (x * 7 + y * 13) % 10);
        unit.root.position.x = TILE * x;
        unit.root.position.z = TILE * y;
        this.units.push(unit);
        this.world.add(unit.root);
      }
    }
    this.scene.add(this.world);
    this.shine();
    if (!isSameSize) this.resetView();
  }

  /** Whether there is a unit to click on. */
  get hasLivelyUnits(): boolean {
    return this.units.some(unit => unit.isLively);
  }

  resize(width: number, height: number): void {
    if (!width || !height) return;
    const wasFitted = this.isFitted;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (wasFitted) this.resetView();
  }

  /** The whole map, from the front, as large as it fits. */
  resetView(): void {
    const { width, height } = this.size, half = TILE / 2, back = -half, front = TILE * height - half;
    const corners = [-half, TILE * width - half].flatMap(x => [new Vector3(x, 0, back), new Vector3(x, 0, front), new Vector3(x, -(this.island?.edgeDepth ?? 0), front)]);
    const target = this.center, tan = Math.tan(FIELD_OF_VIEW * Math.PI / 360);
    let way = TILE * (width + height);
    // What is near looks larger, so the right place is found step by step
    for (let step = 0; step < 12; step++) {
      this.camera.position.set(target.x, way * Math.sin(SLANT), target.z + way * Math.cos(SLANT));
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld();
      const seen = corners.map(corner => corner.clone().project(this.camera)), xs = seen.map(({ x }) => x), ys = seen.map(({ y }) => y);
      const top = Math.max(...ys), bottom = Math.min(...ys);
      target.z -= (top + bottom) / 2 * way * tan / Math.sin(SLANT);
      way *= Math.max(Math.max(...xs), (top - bottom) / 2) / FILL;
    }
    this.camera.position.set(target.x, way * Math.sin(SLANT), target.z + way * Math.cos(SLANT));
    this.controls.target.copy(target);
    this.controls.maxDistance = 1.6 * way;
    this.controls.update();
    this.fitted.copy(this.camera.position);
  }

  dispose(): void {
    this.stopListening.abort();
    this.renderer.setAnimationLoop(null);
    this.controls.dispose();
    this.clear();
    this.sun.dispose();
    // The next scene uses the models again; this lets go of their copies on the graphics card
    for (const root of [...this.models.pieces.values(), this.models.units]) {
      root.traverse(part => {
        if (isMesh(part)) part.geometry.dispose();
      });
    }
    this.models.colors.dispose();
    this.paint.dispose();
    this.grey.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  /** Whether nobody has moved the view yet. */
  private get isFitted(): boolean {
    return this.camera.position.distanceTo(this.fitted) < 0.01;
  }

  private get center(): Vector3 {
    return new Vector3(TILE * (this.size.width - 1) / 2, 0, TILE * (this.size.height - 1) / 2);
  }

  /** All that doesn't move, each model once with all its places. */
  private build(grid: TerrainGrid): Group {
    const tiles = new ModelTiles(grid, name => this.models.pieces.has(name)), places = new Map<string, [number, number][]>(), land = new Group(), matrix = new Matrix4();
    const put = (name: string, x: number, y: number) => {
      const found = places.get(name);
      if (found) found.push([x, y]);
      else places.set(name, [[x, y]]);
    };
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        for (const name of tiles.all(x, y)) {
          put(name, x, y);
          // A road is only a surface
          if (name.startsWith('road-')) put('land-0', x, y);
        }
      }
    }
    for (const [name, all] of places) {
      const isGrey = name === NOBODYS_AIRPORT, model = this.models.pieces.get(isGrey ? GREY_MODEL : name);
      if (!model) continue;
      const many = new InstancedMesh(model.geometry, isGrey ? this.grey : this.paint, all.length), isFlat = FLAT.test(name);
      all.forEach(([x, y], i) => many.setMatrixAt(i, matrix.makeScale(isFlat ? OVERLAP : 1, 1, isFlat ? OVERLAP : 1).setPosition(TILE * x, 0, TILE * y)));
      many.castShadow = !isFlat;
      many.receiveShadow = true;
      many.frustumCulled = false;
      land.add(many);
    }
    return land;
  }

  /** From the front left, as in the pages' pictures, with the whole map in the light. */
  private shine(): void {
    const center = this.center, half = Math.hypot(this.size.width, this.size.height) * TILE / 2 + 4, { camera } = this.sun.shadow;
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).add(new Vector3(-40, 75, 27));
    Object.assign(camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 260 });
    camera.updateProjectionMatrix();
  }

  private listenForClicks(): void {
    const { canvas } = this, { signal } = this.stopListening, from = new Vector2(), ray = new Raycaster();
    canvas.addEventListener('pointerdown', event => from.set(event.clientX, event.clientY), { signal });
    canvas.addEventListener('click', event => {
      if (from.distanceTo(new Vector2(event.clientX, event.clientY)) > CLICK_SLACK) return;
      const { left, top, width, height } = canvas.getBoundingClientRect();
      ray.setFromCamera(new Vector2((event.clientX - left) / width * 2 - 1, 1 - (event.clientY - top) / height * 2), this.camera);
      const away = (unit: SceneUnit) => ray.ray.distanceToPoint(unit.root.position.clone().setY(1));
      const nearest = this.units.filter(unit => unit.isLively && away(unit) < CLICK_REACH).sort((a, b) => away(a) - away(b))[0];
      nearest?.next();
    }, { signal });
  }

  private draw(): void {
    const now = performance.now(), passed = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.time += passed;
    for (const unit of this.units) unit.update(passed, this.time, this.isCalm);
    if (!this.isCalm) {
      if (this.water) this.water.time = this.time;
      if (this.sky) this.sky.time = this.time;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  private clear(): void {
    this.units.forEach(unit => unit.dispose());
    this.units = [];
    this.water?.dispose();
    this.water = null;
    this.island?.dispose();
    this.island = null;
    this.sky?.dispose();
    this.sky = null;
    this.world.traverse(part => {
      if (part instanceof InstancedMesh) part.dispose();
    });
    this.scene.remove(this.world);
    this.world = new Group();
  }
}
