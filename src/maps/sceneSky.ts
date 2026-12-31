/** Clouds of blocks that drift by around and below the map in the 3D view. The sky itself is the page's. */
import {BoxGeometry, InstancedMesh, Matrix4, MeshLambertMaterial} from 'three';
import {chance} from './modelTiles';

const CLOUDS = 16;
/** Of each cloud: where its blocks are from its middle, and their sizes. */
const PUFFS = [[0, 0, 0, 7, 2.2, 4], [-4, -0.3, 0.6, 5, 1.4, 3], [4.2, -0.2, -0.5, 5, 1.6, 3.2], [0.8, 1.2, 0.2, 4, 1.6, 2.6]] as const;
/** How far beyond the map they come and go, and how many units they drift in a second. */
const MARGIN = 45, SPEED = 0.9;

export class SceneSky {
  readonly clouds: InstancedMesh<BoxGeometry, MeshLambertMaterial>;
  private readonly matrix = new Matrix4();

  /** For a map of this size, in the scene's units. */
  constructor(private readonly width: number, private readonly height: number) {
    this.clouds = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial({ color: 0xFFFFFF, emissive: 0x8FA8C8, emissiveIntensity: 0.5 }), CLOUDS * PUFFS.length);
    this.clouds.frustumCulled = false;
    this.time = 0;
  }

  set time(seconds: number) {
    const { clouds, matrix, width, height } = this, way = width + 2 * MARGIN;
    for (let cloud = 0; cloud < CLOUDS; cloud++) {
      const luck = (salt: number) => chance(cloud, 3, salt), size = 0.7 + 0.7 * luck(1);
      const x = (luck(2) * way + seconds * SPEED * (0.6 + 0.8 * luck(3))) % way - MARGIN, y = -14 - 12 * luck(4), z = (cloud + luck(5)) / CLOUDS * (height + 2 * MARGIN) - MARGIN;
      PUFFS.forEach(([dx, dy, dz, w, h, d], puff) => {
        matrix.makeScale(size * w, size * h, size * d).setPosition(x + size * dx, y + size * dy, z + size * dz);
        clouds.setMatrixAt(cloud * PUFFS.length + puff, matrix);
      });
    }
    clouds.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.clouds.geometry.dispose();
    this.clouds.material.dispose();
    this.clouds.dispose();
  }
}
