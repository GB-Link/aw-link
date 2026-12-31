import {Component, computed, effect, ElementRef, HostListener, inject, input, linkedSignal, output, signal, viewChild} from '@angular/core';
import {GameVariant} from '../../emulator/link/awProtocol';
import {DesignMap, isMapName, MAP_HEIGHT, MAP_NAME_LENGTH, MAP_WIDTH} from '../../maps/mapData';
import {
  Brush, connected, MOST_PROPERTIES, MOST_UNITS, opposite, paint, Place, Symmetry, terrainsOf, whatIsMissing
} from '../../maps/mapEditing';
import {GAME_NAMES} from '../../maps/mapFile';
import {Area, Art, paintTerrain} from '../../maps/mapPainter';
import {REACH} from '../../maps/modelPainter';
import {drawPicture} from '../../maps/pictureUrl';
import {Army, ARMY_NAMES, mapTerrain, PROPERTY_KINDS, Terrain, TERRAIN_NAMES} from '../../maps/terrain';
import {hasUnit, UNIT_NAMES, UnitName, UNITS} from '../../maps/units';
import {ArtService} from '../../services/art.service';
import {BrushIconComponent} from './brushIcon.component';
import {MapSceneComponent} from './mapScene.component';

type Tool = 'paint' | 'fill' | 'move';
type Palette = 'terrain' | 'units';

export interface MapToSave {
  map: DesignMap;
  /** Whether it goes beside the map it was made from, and not in its place. */
  asNew: boolean;
}

const ZOOMS = [1, 1.5, 2, 3];
/** Below this width, in pixels, a whole map is too small to paint on with a finger. */
const NARROW = 640;

/** The map designer of the page: paints terrain, properties and units on a map. */
@Component({
  selector: 'wars-map-editor',
  imports: [BrushIconComponent, MapSceneComponent],
  templateUrl: './mapEditor.component.html',
  host: { class: 'flex flex-col gap-3 min-h-0 h-full' }
})
export class MapEditorComponent {
  /** The map to start with. */
  readonly map = input.required<DesignMap>();
  /** Whether the player has this map already, so that a changed one can take its place. */
  readonly isKept = input(false);
  readonly saved = output<MapToSave>();
  readonly closed = output<void>();

  protected readonly armies = [Army.OrangeStar, Army.BlueMoon, Army.GreenEarth, Army.YellowComet, Army.Neutral];
  protected readonly armyNames = ARMY_NAMES;
  protected readonly armyColors = ['#ec5237', '#4a70ee', '#42b04a', '#f2bd2c', '#cfcfca'];
  protected readonly Army = Army;
  protected readonly GameVariant = GameVariant;
  protected readonly gameNames = GAME_NAMES;
  protected readonly nameLength = MAP_NAME_LENGTH;
  protected readonly symmetries: { value: Symmetry; title: string }[] = [
    { value: 'none', title: 'No mirror' },
    { value: 'sides', title: 'Mirror sides' },
    { value: 'topBottom', title: 'Mirror top/bottom' },
    { value: 'turned', title: 'Mirror corners' },
  ];

  protected readonly current = linkedSignal(() => this.map());
  private readonly undoable = signal<DesignMap[]>([]);
  private readonly redoable = signal<DesignMap[]>([]);
  protected readonly canUndo = computed(() => this.undoable().length > 0);
  protected readonly canRedo = computed(() => this.redoable().length > 0);
  protected readonly name = linkedSignal(() => this.map().info.name);
  /** What the page has of this map. */
  private readonly keptMap = linkedSignal(() => this.map());
  private readonly keptName = linkedSignal(() => this.map().info.name);
  readonly changed = computed(() => this.current() !== this.keptMap() || this.name() !== this.keptName());

  /** Whether the map is shown in 3D, to look at: painting goes on in 2D. */
  protected readonly is3d = signal(false);
  protected readonly tool = signal<Tool>('paint');
  protected readonly palette = signal<Palette>('terrain');
  protected readonly army = signal(Army.OrangeStar);
  protected readonly symmetry = signal<Symmetry>('none');
  protected readonly grid = signal(true);
  protected readonly zoom = signal(1);
  protected readonly zooms = ZOOMS;
  private readonly terrain = signal<Terrain>('plain');
  /** Null takes units away. */
  private readonly unit = signal<UnitName | null>('infantry');
  /** The place under the pointer or the keys. */
  protected readonly cursor = signal<Place | null>(null);
  /** What just happened, until the next change. */
  private readonly note = signal<string | null>(null);

  protected readonly terrains = computed(() => terrainsOf(this.map().variant).filter(terrain => !PROPERTY_KINDS.has(terrain)));
  protected readonly properties = computed(() => terrainsOf(this.map().variant).filter(terrain => PROPERTY_KINDS.has(terrain)));
  protected readonly units = computed(() => UNIT_NAMES.filter(unit => hasUnit(this.map().variant, unit)));
  protected readonly unitArmy = computed(() => this.army() === Army.Neutral ? Army.OrangeStar : this.army());

  protected readonly brush = computed<Brush>(() => {
    if (this.palette() === 'terrain') return this.terrainBrush(this.terrain());
    const unit = this.unit();
    return unit ? { kind: 'unit', unit, army: this.unitArmy() } : { kind: 'noUnit' };
  });
  protected readonly brushName = computed(() => {
    const brush = this.brush();
    if (brush.kind === 'noUnit') return 'Remove units';
    const name = brush.kind === 'unit' ? UNITS[brush.unit].title : TERRAIN_NAMES[brush.terrain];
    if (brush.kind === 'terrain' && !PROPERTY_KINDS.has(brush.terrain)) return name;
    return brush.army === Army.Neutral ? `${name}, nobody's` : `${name} of ${ARMY_NAMES[brush.army]}`;
  });
  protected readonly status = computed(() => this.note() ?? whatIsMissing(this.current()) ?? `Ready for ${this.current().info.players} players.`);
  protected readonly counts = computed(() => {
    const units = [0, 0, 0, 0];
    for (let y = 0; y < MAP_HEIGHT; y++) {
      for (let x = 0; x < MAP_WIDTH; x++) {
        const unit = this.current().unit(x, y);
        if (unit) units[unit >> 6]++;
      }
    }
    return `${this.current().info.properties} of ${MOST_PROPERTIES} properties, ${units[this.unitArmy()]} of ${MOST_UNITS} units of ${ARMY_NAMES[this.unitArmy()]}`;
  });
  protected readonly cursors = computed<Place[]>(() => {
    const cursor = this.cursor(), symmetry = this.symmetry();
    if (!cursor) return [];
    return symmetry === 'none' ? [cursor] : [cursor, opposite(...cursor, symmetry)];
  });
  protected readonly tileWidth = 100 / MAP_WIDTH;
  protected readonly tileHeight = 100 / MAP_HEIGHT;

  private readonly pictures = inject(ArtService);
  /** The art of the game the map is for. */
  protected readonly art = computed(() => this.pictures.ofGame(this.map().variant));
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly surface = viewChild.required<ElementRef<HTMLElement>>('surface');
  private drawn: { map: DesignMap; art: Art } | null = null;
  /** The map before the stroke that is being painted, and the last place of it. */
  private stroke: { before: DesignMap; last: Place } | null = null;

  constructor() {
    effect(() => {
      const art = this.art();
      if (art) this.draw(this.current(), art);
    });
    if (window.innerWidth < NARROW) this.zoom.set(2);
  }

  // ==================== Choosing ====================

  protected isTool(tool: Tool): boolean {
    return this.tool() === tool && !this.is3d();
  }

  protected chooseTool(tool: Tool): void {
    this.tool.set(tool);
    this.is3d.set(false);
  }

  protected no3d(): void {
    this.is3d.set(false);
    this.note.set("The 3D view didn't start.");
  }

  protected terrainBrush(terrain: Terrain): Extract<Brush, { kind: 'terrain' }> {
    const army = !PROPERTY_KINDS.has(terrain) ? Army.Neutral : terrain === 'hq' ? this.unitArmy() : this.army();
    return { kind: 'terrain', terrain, army };
  }

  protected isTerrain(terrain: Terrain): boolean {
    return this.palette() === 'terrain' && this.terrain() === terrain;
  }

  protected isUnit(unit: UnitName | null): boolean {
    return this.palette() === 'units' && this.unit() === unit;
  }

  protected chooseTerrain(terrain: Terrain): void {
    this.terrain.set(terrain);
    this.stopMoving();
    this.is3d.set(false);
  }

  protected chooseUnit(unit: UnitName | null): void {
    this.unit.set(unit);
    this.chooseTool('paint');
  }

  protected choosePalette(palette: Palette): void {
    this.palette.set(palette);
    if (palette === 'units') this.tool.set('paint');
  }

  private stopMoving(): void {
    if (this.tool() === 'move') this.tool.set('paint');
  }

  protected readonly terrainName = (terrain: Terrain) => TERRAIN_NAMES[terrain];
  protected readonly unitName = (unit: UnitName) => UNITS[unit].title;

  protected setZoom(zoom: number): void {
    this.zoom.set(zoom);
    if (zoom === 1) this.stopMoving();
  }

  // ==================== Painting ====================

  protected onPointerDown(event: PointerEvent): void {
    if (this.tool() === 'move' || event.button !== 0) return;
    event.preventDefault();
    const place = this.placeOf(event);
    if (!place) return;
    this.surface().nativeElement.setPointerCapture(event.pointerId);
    this.stroke = { before: this.current(), last: place };
    this.cursor.set(place);
    this.apply([place]);
  }

  protected onPointerMove(event: PointerEvent): void {
    const place = this.placeOf(event);
    if (this.tool() === 'move') return;
    if (!place || (this.cursor()?.[0] === place[0] && this.cursor()?.[1] === place[1])) return;
    this.cursor.set(place);
    if (!this.stroke || this.tool() === 'fill') return;
    this.apply(between(this.stroke.last, place));
    this.stroke.last = place;
  }

  protected onPointerUp(): void {
    if (this.stroke) this.remember(this.stroke.before);
    this.stroke = null;
  }

  protected onPointerLeave(): void {
    if (!this.stroke) this.cursor.set(null);
  }

  private apply(places: Place[]): void {
    const brush = this.brush();
    const filling = this.tool() === 'fill' && brush.kind === 'terrain';
    const { map, refused } = paint(this.current(), filling ? connected(this.current(), places[0]) : places, brush, this.symmetry());
    this.note.set(refused);
    if (!sameTiles(map, this.current())) this.current.set(map);
  }

  /** Lets the last change be taken back. */
  private remember(before: DesignMap): void {
    if (before === this.current()) return;
    this.undoable.update(maps => [...maps, before]);
    this.redoable.set([]);
  }

  protected undo(): void {
    this.step(this.undoable, this.redoable);
  }

  protected redo(): void {
    this.step(this.redoable, this.undoable);
  }

  private step(from: typeof this.undoable, to: typeof this.undoable): void {
    const map = from().at(-1);
    if (!map || this.stroke) return;
    to.update(maps => [...maps, this.current()]);
    from.update(maps => maps.slice(0, -1));
    this.note.set(null);
    this.current.set(map);
  }

  private placeOf(event: PointerEvent): Place | null {
    const { left, top, width, height } = this.surface().nativeElement.getBoundingClientRect();
    const x = Math.floor((event.clientX - left) / width * MAP_WIDTH), y = Math.floor((event.clientY - top) / height * MAP_HEIGHT);
    return x >= 0 && y >= 0 && x < MAP_WIDTH && y < MAP_HEIGHT ? [x, y] : null;
  }

  @HostListener('keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    const typing = event.target instanceof HTMLInputElement;
    if (!(event.ctrlKey || event.metaKey) || typing) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) this.redo();
    else this.undo();
  }

  protected onSurfaceKey(event: KeyboardEvent): void {
    const [x, y] = this.cursor() ?? [Math.floor(MAP_WIDTH / 2), Math.floor(MAP_HEIGHT / 2)];
    const moves: Record<string, Place> = { ArrowUp: [x, y - 1], ArrowDown: [x, y + 1], ArrowLeft: [x - 1, y], ArrowRight: [x + 1, y] };
    const to = moves[event.key];
    if (!to && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (to) {
      this.cursor.set([Math.min(MAP_WIDTH - 1, Math.max(0, to[0])), Math.min(MAP_HEIGHT - 1, Math.max(0, to[1]))]);
      return;
    }
    const before = this.current();
    this.cursor.set([x, y]);
    this.apply([[x, y]]);
    this.remember(before);
  }

  /** Paints what changed since the last time, or everything. */
  private draw(map: DesignMap, art: Art): void {
    const canvas = this.canvas().nativeElement, area = this.drawn?.art === art && changedArea(this.drawn.map, map);
    this.drawn = { map, art };
    if (!area) {
      drawPicture(canvas, paintTerrain(mapTerrain(map), art));
      return;
    }
    if (!area.width) return;
    const { pixels, width, height } = paintTerrain(mapTerrain(map), art, area);
    canvas.getContext('2d')?.putImageData(new ImageData(pixels, width, height), area.x * width / area.width, area.y * height / area.height);
  }

  // ==================== Keeping ====================

  protected onName(event: Event): void {
    const field = event.target as HTMLInputElement;
    if (isMapName(field.value)) this.name.set(field.value);
    else field.value = this.name();
  }

  protected save(asNew: boolean): void {
    const name = this.name().trim(), map = name === this.map().info.name ? this.current() : this.current().renamed(name);
    this.saved.emit({ map, asNew });
    this.keptMap.set(this.current());
    this.keptName.set(this.name());
    this.note.set('Saved to your maps.');
  }

  close(): void {
    if (!this.changed() || confirm('Close without saving your changes?')) this.closed.emit();
  }

  @HostListener('window:beforeunload', ['$event'])
  protected beforeUnload(event: BeforeUnloadEvent): void {
    if (this.changed()) event.preventDefault();
  }
}

/** The places on a straight line, without the first. */
function between([x0, y0]: Place, [x1, y1]: Place): Place[] {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  return Array.from({ length: steps }, (_, i) => [Math.round(x0 + (x1 - x0) * (i + 1) / steps), Math.round(y0 + (y1 - y0) * (i + 1) / steps)] as const);
}

function sameTiles(a: DesignMap, b: DesignMap): boolean {
  return a.bytes.every((byte, i) => byte === b.bytes[i]);
}

/** The part of the picture two maps differ in; it is empty when they are alike. */
function changedArea(a: DesignMap, b: DesignMap): Area {
  let left = MAP_WIDTH, top = MAP_HEIGHT, right = -1, bottom = -1;
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      if (a.tile(x, y) === b.tile(x, y) && a.unit(x, y) === b.unit(x, y)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return { x: 0, y: 0, width: 0, height: 0 };
  left = Math.max(0, left - REACH);
  top = Math.max(0, top - REACH);
  return { x: left, y: top, width: Math.min(MAP_WIDTH, right + REACH + 1) - left, height: Math.min(MAP_HEIGHT, bottom + REACH + 1) - top };
}
