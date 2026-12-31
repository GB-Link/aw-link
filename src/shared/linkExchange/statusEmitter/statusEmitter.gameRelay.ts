import {BehaviorSubject, distinctUntilChanged, Subscription} from 'rxjs';
import {GameVariant} from '../../../emulator/link/awProtocol';
import {Command, DataArray} from '../common';
import {GameRelay} from '../gameRelay';
import {StatusEmitterAbstract} from './statusEmitter.abstract';

/** A link device whose data goes through the GameRelay. */
export class StatusEmitterGameRelay extends StatusEmitterAbstract {

  private subscriptions = new Subscription();
  private relay: GameRelay;
  private mapsDifferSubject = new BehaviorSubject(false);
  /** Whether the players' games don't have all the same maps, once they have met. */
  readonly mapsDiffer$ = this.mapsDifferSubject.pipe(distinctUntilChanged());

  constructor(private device: StatusEmitterAbstract, variant: () => GameVariant | undefined, now?: () => number) {
    super();
    this.relay = new GameRelay(variant, now);
    this.subscriptions.add(device.status$().subscribe(status => this.statusSubject.next(status)));
    this.subscriptions.add(device.data$().subscribe(data => {
      const { toOthers, toDevice } = this.relay.send(data);
      toDevice.forEach(packet => void this.device.receiveData(packet));
      toOthers.forEach(packet => this.dataSubject.next(packet));
      this.mapsDifferSubject.next(this.relay.mapsDiffer);
    }));
  }

  receiveCommand(command: Command): Promise<boolean> {
    return this.device.receiveCommand(command);
  }

  receiveData(data: DataArray): Promise<boolean> {
    // All at once: what comes next must not get in between
    const sent = Promise.all(this.relay.receive(data).map(ready => this.device.receiveData(ready)));
    this.mapsDifferSubject.next(this.relay.mapsDiffer);
    return sent.then(all => all.every(Boolean));
  }

  destroy(): void {
    this.subscriptions.unsubscribe();
    this.device.destroy();
  }
}
