import {NgTemplateOutlet} from '@angular/common';
import {Component, computed, effect, ElementRef, inject, OnDestroy, signal, viewChild} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {ActivatedRoute, Router} from '@angular/router';
import {map as mapValues, Subscription} from 'rxjs';
import {CountryComponent} from '../../component/country/country.component';
import {EmulatorComponent} from '../../component/emulator/emulator.component';
import {MapEditorComponent, MapToSave} from '../../component/map/mapEditor.component';
import {MapPreviewComponent} from '../../component/map/mapPreview.component';
import {MapSceneComponent} from '../../component/map/mapScene.component';
import {CelioConnectionStatusComponent} from '../../component/panel/connect/connect.component';
import {SpriteComponent} from '../../component/sprite/sprite.component';
import {GameVariant} from '../../emulator/link/awProtocol';
import {buildExample, EXAMPLE_MAPS, ExampleMap} from '../../maps/exampleMaps';
import {DesignMap, isMapName, MAP_NAME_LENGTH, readMap} from '../../maps/mapData';
import {newMap} from '../../maps/mapEditing';
import {GAME_NAMES, MAP_FILES, mapCode, mapFileName, mapFromCode, mapTitle} from '../../maps/mapFile';
import {MapTradeJob, MapTradeStep} from '../../maps/mapTradePartner';
import {EmulatorService} from '../../services/emulator.service';
import {LinkDeviceService} from '../../services/linkdevice.service';
import {MapLibraryService} from '../../services/mapLibrary.service';
import {MapTradeService} from '../../services/mapTrade.service';
import {MapViewService} from '../../services/mapView.service';
import {ToastService} from '../../services/toast.service';
import {StatusEmitterAbstract} from '../../shared/linkExchange/statusEmitter/statusEmitter.abstract';
import {StatusEmitterEmulator} from '../../shared/linkExchange/statusEmitter/statusEmitter.emulator';
import {StatusEmitterLinkDevice} from '../../shared/linkExchange/statusEmitter/statusEmitter.linkDevice';

/** What the GBA is linked through: a GB-Link on USB or the emulator in the page. */
type LinkDevice = 'usb' | 'emulator';

/** A map in the editor, with its number once it is one of the player's. */
interface EditedMap {
  id: number | null;
  map: DesignMap;
}

interface ShownExample {
  example: ExampleMap;
  map: DesignMap;
  variants: GameVariant[];
}

function showExample(example: ExampleMap): ShownExample {
  return {
    example,
    map: buildExample(example, GameVariant.Aw2),
    variants: example.onlyAw2 ? [GameVariant.Aw2] : [GameVariant.Aw1, GameVariant.Aw2],
  };
}

/** The way to the Trade Maps screen, as each game's menus call it. */
const LINK_MENU: Record<GameVariant, string> = { [GameVariant.Aw1]: 'Link Mode', [GameVariant.Aw2]: 'Link' };

/** Design maps: getting them out of a game and into one, and keeping and sharing them as files and links. */
@Component({
  selector: 'app-maps',
  imports: [CelioConnectionStatusComponent, CountryComponent, EmulatorComponent, MapEditorComponent, MapPreviewComponent, MapSceneComponent, NgTemplateOutlet, SpriteComponent],
  templateUrl: './maps.component.html'
})
export class MapsComponent implements OnDestroy {
  private readonly emulator = inject(EmulatorService);
  private readonly linkDevice = inject(LinkDeviceService);
  private readonly trades = inject(MapTradeService);
  protected readonly library = inject(MapLibraryService);
  protected readonly view = inject(MapViewService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly GameVariant = GameVariant;
  protected readonly Step = MapTradeStep;
  protected readonly gameNames = GAME_NAMES;
  protected readonly mapFiles = MAP_FILES;
  protected readonly title = mapTitle;
  protected readonly round = (done: number) => Math.round(done * 100);

  protected readonly device = signal<LinkDevice | null>(this.linkDevice.isConnected() ? 'usb' : null);
  protected readonly trade = this.trades.trade;
  protected readonly linked = this.trades.linked;
  protected readonly dragging = signal(false);
  /** The map shown large. */
  protected readonly shown = signal<DesignMap | null>(null);
  /** A link the browser didn't let the page copy, for the player to copy. */
  protected readonly linkToCopy = signal<{ id: number; url: string } | null>(null);
  /** The map whose name is being changed. */
  protected readonly renaming = signal<number | null>(null);
  protected readonly nameLength = MAP_NAME_LENGTH;
  protected readonly edited = signal<EditedMap | null>(null);
  protected readonly isEditedKept = signal(false);
  protected readonly examples = EXAMPLE_MAPS.map(showExample);
  /** The map of the link this page was opened with. */
  protected readonly sharedMap = signal<DesignMap | null>(null);

  /** The games a map can be traded with now: the one in the emulator, or either one behind a GB-Link. */
  protected readonly variants = computed<GameVariant[]>(() => {
    const both = [GameVariant.Aw1, GameVariant.Aw2];
    if (this.device() === 'usb') return both;
    const game = this.device() === 'emulator' ? this.emulator.game() : null;
    if (!game) return [];
    return game.awVariant === undefined ? both : [game.awVariant];
  });

  protected readonly instruction = computed(() => {
    const trade = this.trade();
    if (!trade) return '';
    const sending = trade.job.kind === 'send' && !trade.received;
    switch (trade.progress.step) {
      case MapTradeStep.WaitingForGame:
        return `In ${GAME_NAMES[trade.variant]}, open ${LINK_MENU[trade.variant]}, then Trade Maps.`;
      case MapTradeStep.WrongScreen:
        return 'That was another link screen. Go back in your game and open Trade Maps, then press Try again here.';
      case MapTradeStep.Listed:
        return 'Your game is linked. Press START in it.';
      case MapTradeStep.Starting:
        return 'The trade is starting.';
      case MapTradeStep.Picking:
        return sending ? 'In your game, pick the place to save the map in. A map that is there is replaced.'
          : 'In your game, pick the map to get.';
      case MapTradeStep.Transferring:
        return sending ? 'Sending the map. Leave your game on.' : 'Getting the map. Leave your game on.';
      case MapTradeStep.NoMaps:
        return 'Your game has no maps of your own. Make one in its map designer first.';
      case MapTradeStep.Finished:
        return sending ? 'The map is in your game.' : 'The map is in your maps on this page.';
      case MapTradeStep.Failed:
        return 'The link ended before the map was over. Try again.';
    }
  });

  private readonly gamePanel = viewChild<ElementRef<HTMLElement>>('gamePanel');
  private readonly mapDialog = viewChild.required<ElementRef<HTMLDialogElement>>('mapDialog');
  private readonly editorDialog = viewChild.required<ElementRef<HTMLDialogElement>>('editorDialog');
  private readonly newDialog = viewChild.required<ElementRef<HTMLDialogElement>>('newDialog');
  protected readonly editor = viewChild(MapEditorComponent);
  private readonly code = toSignal(this.route.queryParamMap.pipe(mapValues(params => params.get('m'))));
  private readonly disconnects: Subscription;

  constructor() {
    this.disconnects = this.linkDevice.disconnectEvents$.subscribe(() => {
      if (this.device() !== 'usb') return;
      this.trades.close();
      this.device.set(null);
    });
    effect(() => void this.openLink(this.code()));
  }

  ngOnDestroy(): void {
    this.disconnects.unsubscribe();
    this.trades.close();
  }

  // ==================== The game ====================

  protected usbConnected(): void {
    this.device.set('usb');
  }

  protected async useEmulator(): Promise<void> {
    if (await this.emulator.prepare()) this.device.set('emulator');
    else this.toast.show('The emulator didn\'t load. Check your connection and try again.', 'error', 5000);
  }

  protected emulatorClosed(): void {
    this.trades.close();
    this.device.set(null);
  }

  protected get(variant: GameVariant): Promise<void> {
    return this.start(variant, { kind: 'receive' });
  }

  protected async send(map: DesignMap): Promise<void> {
    const problem = this.whyNotSend(map);
    if (!problem) return this.start(map.variant, { kind: 'send', map });
    this.showGame();
    this.toast.show(problem, 'warning', 4000);
  }

  protected again(): void {
    const trade = this.trade();
    if (trade) void this.start(trade.variant, trade.job);
  }

  protected closeTrade(): void {
    this.trades.close();
  }

  private async start(variant: GameVariant, job: MapTradeJob): Promise<void> {
    const device = this.createStatusEmitter();
    if (!device) return;
    this.showGame();
    try {
      await this.trades.start(device, variant, job, map => void this.library.add(map));
    } catch (error) {
      console.error(error);
      this.toast.show('The link didn\'t start. Check your GB-Link and try again.', 'error', 5000);
    }
  }

  /** Brings the panel of the game and the trade into view, once it shows them. */
  private showGame(): void {
    setTimeout(() => this.gamePanel()?.nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  private createStatusEmitter(): StatusEmitterAbstract | null {
    if (this.device() === 'usb') return new StatusEmitterLinkDevice(this.linkDevice);
    const adapter = this.emulator.linkAdapter;
    return adapter && new StatusEmitterEmulator(adapter);
  }

  /** Why a map can't be sent now, or null. */
  private whyNotSend(map: DesignMap): string | null {
    const variants = this.variants();
    if (!variants.length) return this.device() ? 'Load your game first, then send the map.' : 'Connect your game first, then send the map.';
    if (!variants.includes(map.variant)) return `This map is for ${GAME_NAMES[map.variant]}. Your game is ${GAME_NAMES[variants[0]]}.`;
    return null;
  }

  // ==================== The player's maps ====================

  protected facts(map: DesignMap): string {
    const { players, properties } = map.info, units = map.unitCount;
    const facts = [players ? `${players} players` : 'Not playable yet', `${properties} ${properties === 1 ? 'property' : 'properties'}`];
    if (units) facts.push(`${units} ${units === 1 ? 'unit' : 'units'}`);
    return facts.join(', ');
  }

  protected async onFiles(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    await this.addFiles(files);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  protected async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.dragging.set(false);
    await this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  private async addFiles(files: File[]): Promise<void> {
    if (!files.length) return;
    let added = 0;
    const refused: string[] = [];
    for (const file of files) {
      // A map is under 2 KB: nothing larger is worth reading
      const map = file.size < 0x1000 ? readMap(new Uint8Array(await file.arrayBuffer())) : null;
      if (!map) refused.push(file.name);
      else if (await this.library.add(map)) added++;
    }
    if (refused.length) this.toast.show(`Not an Advance Wars map: ${refused.join(', ')}`, 'error', 5000);
    else if (added) this.toast.show(added === 1 ? 'The map was added.' : `${added} maps were added.`, 'info');
    else this.toast.show(files.length === 1 ? 'You have this map already.' : 'You have these maps already.', 'info');
  }

  protected download(map: DesignMap): void {
    const url = URL.createObjectURL(new Blob([map.bytes.slice()], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = mapFileName(map);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  protected async copyLink(id: number, map: DesignMap): Promise<void> {
    const url = `${location.origin}${location.pathname}#/maps?m=${await mapCode(map)}`;
    try {
      await navigator.clipboard.writeText(url);
      this.linkToCopy.set(null);
      this.toast.show('The link was copied. Whoever opens it gets this map.', 'info', 4000);
    } catch {
      this.linkToCopy.set({ id, url });
    }
  }

  protected async remove(id: number, map: DesignMap): Promise<void> {
    if (confirm(`Delete "${mapTitle(map)}" from this page? Your game keeps its own maps.`)) await this.library.remove(id);
  }

  protected show(map: DesignMap): void {
    this.shown.set(map);
    this.mapDialog().nativeElement.showModal();
  }

  protected no3d(): void {
    this.view.leave3d();
    this.toast.show("The 3D view didn't start. Here is the map in 2D.", 'warning', 5000);
  }

  protected async rename(id: number, map: DesignMap, name: string): Promise<void> {
    name = name.trim();
    if (!isMapName(name)) {
      this.toast.show('The games can only show letters, digits and signs from an English keyboard.', 'warning', 5000);
      return;
    }
    if (name !== map.info.name) await this.library.update(id, map.renamed(name));
    this.renaming.set(null);
  }

  /** Puts the cursor into a field that just appeared, with what is in it chosen. */
  protected startTyping(id: number): void {
    this.renaming.set(id);
    setTimeout(() => {
      const field = document.getElementById(`name-${id}`) as HTMLInputElement | null;
      field?.focus();
      field?.select();
    });
  }

  // ==================== Drawing maps ====================

  protected edit(id: number | null, map: DesignMap): void {
    this.edited.set({ id, map });
    this.isEditedKept.set(id !== null);
    this.editorDialog().nativeElement.showModal();
  }

  protected askForNewMap(): void {
    this.newDialog().nativeElement.showModal();
  }

  protected createMap(variant: GameVariant, terrain: 'plain' | 'sea'): void {
    this.newDialog().nativeElement.close();
    this.edit(null, newMap(variant, '', terrain));
  }

  protected async saveEdited({ map, asNew }: MapToSave): Promise<void> {
    const edited = this.edited();
    if (!edited) return;
    this.isEditedKept.set(true);
    if (edited.id !== null && !asNew) await this.library.update(edited.id, map);
    else edited.id = await this.library.put(map);
  }

  protected closeEditor(): void {
    this.edited.set(null);
    this.editorDialog().nativeElement.close();
  }

  /** A browser can close a dialog without asking the page: changes that aren't saved bring the editor back. */
  protected onEditorClosed(): void {
    if (this.edited() && this.editor()?.changed()) this.editorDialog().nativeElement.showModal();
    else this.edited.set(null);
  }

  protected async addExample({ example }: ShownExample, variant: GameVariant): Promise<void> {
    const added = await this.library.add(buildExample(example, variant));
    this.toast.show(added ? `${example.name} was added to your maps.` : 'You have this map already.', 'info');
  }

  // ==================== A map from a link ====================

  private async openLink(code: string | null | undefined): Promise<void> {
    if (!code) {
      this.sharedMap.set(null);
      return;
    }
    const map = await mapFromCode(code);
    if (this.code() !== code) return;
    this.sharedMap.set(map);
    if (!map) {
      this.toast.show('This map link is damaged. Ask for it again.', 'error', 5000);
      this.leaveLink();
    }
  }

  protected async keepShared(map: DesignMap): Promise<void> {
    const added = await this.library.add(map);
    this.toast.show(added ? 'The map was added.' : 'You have this map already.', 'info');
    this.leaveLink();
  }

  protected leaveLink(): void {
    void this.router.navigate(['/maps'], { replaceUrl: true });
  }
}
