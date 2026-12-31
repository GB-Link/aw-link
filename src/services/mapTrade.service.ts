import {Injectable, signal} from '@angular/core';
import {GameVariant} from '../emulator/link/awProtocol';
import {DesignMap} from '../maps/mapData';
import {MapTradeJob, MapTradePartner, MapTradeProgress, MapTradeStep} from '../maps/mapTradePartner';
import {LinkDeviceUtils} from '../shared/linkDeviceUtils';
import {CancelCommand, LinkMode} from '../shared/linkExchange/common';
import {LocalLinkSession} from '../shared/linkExchange/localLinkSession';
import {StatusEmitterAbstract} from '../shared/linkExchange/statusEmitter/statusEmitter.abstract';

export interface MapTrade {
  readonly variant: GameVariant;
  readonly job: MapTradeJob;
  readonly progress: MapTradeProgress;
  /** The map the game sent. */
  readonly received?: DesignMap;
}

/** The link ends with these. On another link screen the games only let the player go back once it has. */
const OVER = [MapTradeStep.WrongScreen, MapTradeStep.NoMaps, MapTradeStep.Finished, MapTradeStep.Failed];

/** One map trade at a time between a game and this page. */
@Injectable({ providedIn: 'root' })
export class MapTradeService {
  /** The trade that runs, or the last one until it is closed. */
  readonly trade = signal<MapTrade | null>(null);
  /** The link is on: the game must not be changed. */
  readonly linked = signal(false);

  private end: (() => void) | null = null;

  /**
   * Trades one map with the game behind the device. onMap gets the map the game sends, as soon as it is whole.
   * Fails when the device doesn't start the link mode.
   */
  async start(device: StatusEmitterAbstract, variant: GameVariant, job: MapTradeJob, onMap: (map: DesignMap) => void): Promise<void> {
    this.close();
    const partner = new MapTradePartner(variant, job);
    // The game takes the first seat, the page the second
    const session = new LocalLinkSession([device, partner]);
    const subscription = partner.progress$.subscribe(progress => {
      this.trade.update(trade => trade && { ...trade, progress });
      if (OVER.includes(progress.step)) end();
    });
    subscription.add(partner.map$.subscribe(map => {
      this.trade.update(trade => trade && { ...trade, received: map });
      onMap(map);
    }));

    const end = () => {
      if (this.end !== end) return;
      this.end = null;
      this.linked.set(false);
      subscription.unsubscribe();
      void device.receiveCommand(new CancelCommand());
      session.destroy();
    };
    this.end = end;
    this.linked.set(true);
    this.trade.set({ variant, job, progress: { step: MapTradeStep.WaitingForGame, done: 0, playerName: '' } });

    try {
      await LinkDeviceUtils.tryEnableLinkMode(device, LinkMode.advanceWars, variant);
      if (this.end === end) partner.start();
    } catch (error) {
      // Another trade may have taken over, or the player gave up
      if (this.end !== end) return;
      this.close();
      throw error;
    }
  }

  /** Ends the trade, wherever it is. */
  close(): void {
    this.end?.();
    this.trade.set(null);
  }
}
