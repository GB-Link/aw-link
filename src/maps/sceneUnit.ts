/** A unit on the 3D map view. Ground units have moves of their own; ships and aircraft sway and turn their rotors. */
import {AnimationAction, AnimationMixer, BufferGeometry, DoubleSide, Group, Material, MeshBasicMaterial, Object3D} from 'three';
import {clone} from 'three/examples/jsm/utils/SkeletonUtils.js';
import {ARMY_MARKS, looksRight} from './modelArt';
import {isMesh, SceneModels} from './sceneModels';
import {SEA_LEVEL} from './sceneWater';
import {Army} from './terrain';
import {UnitName, UNITS} from './units';

type Move = 'idle' | 'move' | 'attack';
const NEXT: Record<Move, Move> = { idle: 'move', move: 'attack', attack: 'idle' };

/** They look best on a tile at these sizes. */
const SCALES: Partial<Record<UnitName, number>> = {
  neotank: 1.2, mdTank: 1.28, infantry: 1.25, mech: 1.2, battleship: 1.22, cruiser: 1.22, lander: 1.22, sub: 1.22, fighter: 1.15, bomber: 0.95, bCopter: 1.2, tCopter: 1.15,
};
const SCALE = 1.34;
const BACKWARD: ReadonlySet<UnitName> = new Set(['lander']);
/** How much higher than in the models they fly, to be clear of what is below. */
const LIFTS: Partial<Record<UnitName, number>> = { fighter: 0.5, bomber: 0.5, bCopter: 0.7, tCopter: 0.5 };
/** Seconds one move takes to go over into the next. */
const FADE = 0.15;
/** Turns of the rotors, in radians a second. */
const ROTOR_SPEED = 16, TAIL_SPEED = 22;

/** The ground units in the colors of the other armies: each has its own places on the texture. */
const recolored = new WeakMap<BufferGeometry, Map<Army, BufferGeometry>>();
const foam = new MeshBasicMaterial({ color: 0xE2F9FF, transparent: true, opacity: 0.85, side: DoubleSide });

export class SceneUnit {
  readonly root = new Group();
  private readonly mixer?: AnimationMixer;
  private readonly moves = new Map<Move, AnimationAction>();
  private readonly rotors: Object3D[] = [];
  private readonly height: number;
  private doing: Move = 'idle';

  /** `phase` is how far this one is ahead of others, so that they don't all move as one. */
  constructor(models: SceneModels, paint: Material, private readonly unit: UnitName, army: Army, private readonly phase: number) {
    const scale = SCALES[unit] ?? SCALE, isSoldier = UNITS[unit].movement === 'foot', name = `${unit}-${ARMY_MARKS[army]}`;
    // Soldiers look different in each army
    const key = isSoldier ? name : unit, rig = models.units.getObjectByName(key);
    const body = rig ? clone(rig) : models.pieces.get(name)!.clone();
    body.traverse(part => {
      if (/-(rotor|tail)\d$/.test(part.name)) this.rotors.push(part);
      if (!isMesh(part)) return;
      if (rig && !isSoldier) part.geometry = inArmy(part.geometry, army);
      part.material = paint;
      part.castShadow = part.receiveShadow = true;
      part.frustumCulled = false;
    });
    this.root.add(body);
    if (rig) {
      this.mixer = new AnimationMixer(body);
      for (const move of Object.keys(NEXT) as Move[]) {
        const clip = models.moves.find(({ name }) => name === `${key}-${move}`);
        if (clip) this.moves.set(move, this.mixer.clipAction(clip));
      }
      this.start('idle');
      this.mixer.update(0);
    }
    const wake = models.pieces.get(`wake-${unit}`)?.clone();
    if (wake) {
      wake.material = foam;
      this.root.add(wake);
    }
    const isRight = looksRight(army);
    this.root.scale.setScalar(scale);
    // Mirrored, a soldier's weapon is on the side one sees
    if (isSoldier && isRight) this.root.scale.x = -scale;
    this.root.rotation.y = isRight !== BACKWARD.has(unit) ? Math.PI / 2 : -Math.PI / 2;
    this.height = this.root.position.y = this.floats ? SEA_LEVEL * (1 - scale) : LIFTS[unit] ?? 0;
  }

  /** Whether it has moves to show. */
  get isLively(): boolean {
    return this.moves.size > 0;
  }

  private get floats(): boolean {
    return ['ship', 'lander'].includes(UNITS[this.unit].movement);
  }

  next(): void {
    this.start(NEXT[this.doing]);
  }

  /** Goes on by some seconds; `isCalm` leaves out what moves without having been asked to. */
  update(passed: number, time: number, isCalm: boolean): void {
    if (!isCalm || this.doing !== 'idle') this.mixer?.update(passed);
    if (isCalm || this.mixer) return;
    const at = time + this.phase;
    this.root.position.y = this.height + (this.floats ? 0.05 * Math.sin(1.6 * at) : 0.16 * Math.sin(2 * at));
    this.root.rotation.z = this.floats ? 0.035 * Math.sin(1.1 * at) : 0.04 * Math.sin(1.3 * at);
    for (const rotor of this.rotors) {
      if (rotor.name.includes('-tail')) rotor.rotation.x += passed * TAIL_SPEED;
      else rotor.rotation.y += passed * ROTOR_SPEED;
    }
  }

  dispose(): void {
    this.mixer?.stopAllAction();
  }

  private start(move: Move): void {
    const next = this.moves.get(move), before = this.moves.get(this.doing);
    if (!next) return;
    if (before && before !== next) before.fadeOut(FADE);
    next.reset().setEffectiveWeight(1);
    if (before !== next) next.fadeIn(FADE);
    if (move === 'idle') next.time = this.phase % next.getClip().duration;
    next.play();
    this.doing = move;
  }
}

function inArmy(geometry: BufferGeometry, army: Army): BufferGeometry {
  if (army === Army.OrangeStar) return geometry;
  let armies = recolored.get(geometry);
  if (!armies) recolored.set(geometry, armies = new Map());
  let made = armies.get(army);
  if (!made) {
    made = geometry.clone();
    made.setAttribute('uv', geometry.getAttribute(`uv${army}`));
    armies.set(army, made);
  }
  return made;
}
