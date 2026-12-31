/**
 * The other player of the games' Trade Maps screen. It takes seat 1 of a two-player link: the game is player 1 and sets
 * the pace of the transfers, which a game that sends a map needs, since it repeats its blocks by its own clock.
 *
 * It speaks the games' packets through the adapter's Advance Wars mode, which answers the game's transfers and hands
 * over whole packets (see link/awProtocol). A trade goes like this:
 *   names       both players send their names again and again, until player 1 presses START
 *   settings    player 1 opens the trade and both say which maps they have
 *   barrier     both wait for each other, then exchange keys
 *   choice      who sends. Both players' keys move the cursor, which only stops at a player who has maps: the
 *               partner chooses, and goes by what the game does if the player was faster
 *   pick        the player picks a map to send or a slot to save in; the barrier again
 *   transfer    a header, then 128-byte blocks, each sent when the receiver asks for it by its number
 *   finish      both repeat a goodbye, and the receiver saves
 */
import {Observable, Subject} from 'rxjs';
import {AwFrame, AwState, checksumWords, CMD_NOP, GameVariant, maw1Serialize, Maw1StreamParser} from '../emulator/link/awProtocol';
import {Command, CommandType, DATA_ARRAY_LENGTH, DataArray, LinkStatus} from '../shared/linkExchange/common';
import {StatusEmitterAbstract} from '../shared/linkExchange/statusEmitter/statusEmitter.abstract';
import {DesignMap, emptyInfo, isMapData, MAP_INFO_BYTES, mapBytes, MapInfo, readInfo, readText} from './mapData';

const GAME_SEAT = 0;
const PARTNER_SEAT = 1;

const PACKET_START = 0x4FFF;
const KEY_A = 0x001;
/** The key that moves the cursor to player 2: the list goes down in Advance Wars 1 and across in Advance Wars 2. */
const KEY_NEXT: Record<GameVariant, number> = { [GameVariant.Aw1]: 0x080, [GameVariant.Aw2]: 0x010 };
/** The first data word of the packet that opens a trade, where a map's header has its length. */
const OPENS_TRADE = 0x00FF;

/** How a version of a game trades: its packets' types, which are the low byte of a packet's first word below the seat. */
interface GameVersion {
  name: number;
  open: number;
  settings: number;
  settled: number;
  request: number;
  finish: number;
  /**
   * The word it waits at a barrier with, when there are adapters whose mode doesn't know it. Such an adapter takes the
   * barrier and the keys for packets, and the partner gives the game their words itself.
   */
  ownBarrier?: number;
}

const AW1_USA: GameVersion = { name: 0x2C, open: 0x3F, settings: 0x3B, settled: 0x3A, request: 0x3E, finish: 0x38 };

/** USA, Europe, Japan: the name packet tells which one it is. */
const VERSIONS: Record<GameVariant, GameVersion[]> = {
  [GameVariant.Aw1]: [AW1_USA, { ...AW1_USA, name: 0x2D }, { ...AW1_USA, name: 0x3C }],
  [GameVariant.Aw2]: [
    { name: 0xAD, open: 0xAF, settings: 0xAB, settled: 0xAA, request: 0xAE, finish: 0xA8 },
    { name: 0xBD, open: 0xBF, settings: 0xBB, settled: 0xBA, request: 0xBE, finish: 0xB8, ownBarrier: 0x6821 },
    { name: 0x6D, open: 0x6F, settings: 0x6B, settled: 0x6A, request: 0x6E, finish: 0x68, ownBarrier: 0x5678 },
  ],
};

/** The second word of a name packet: the link screen the player opened. */
const SCREEN_TRADE_MAPS = 3;

/** Both games send this much for a map; what follows the map itself is not kept. */
const TRANSFER_BYTES = 2908;
/** A block's length in bytes; the header counts the full ones and the rest. */
const BLOCK_BYTES = 0x80;
const BLOCKS = Math.ceil(TRANSFER_BYTES / BLOCK_BYTES);
const HEADER_BYTES = 0x14;
const SETTINGS_WORDS = 64;
const SLOTS = 3;
/** Where the player's maps are in the settings, in bytes: after the game's own maps that are unlocked, one info per slot. */
const SLOT_INFOS: Record<GameVariant, { at: number; every: number }> = {
  [GameVariant.Aw1]: { at: 36, every: 32 },
  [GameVariant.Aw2]: { at: 34, every: 28 },
};

/** A packet is sent again after this long without an answer; the games do it every 16 to 40 frames. */
const RESEND_MS = 600;
/**
 * Nothing of the transfer is repeated before it could have been answered: a game sends the whole block again for every
 * request, and fails when more is waiting than it can hold.
 */
const BLOCK_RESEND_MS = 2500;
const FINISH_MS = 100;
/** The goodbye goes on until the game has left, or for this long. */
const FINISH_FOR_MS = 8000;
/** The choice screen takes keys once it has opened; the partner leaves the player time to see it. */
const CHOICE_OPENS_MS = 1200;
const CHOICE_AGAIN_MS = 1000;
const PRESS_WORDS = 6;
/** Words the partner gives a game itself at its own barrier and for its keys: a little more than it takes until the next. */
const OWN_WORDS = 14;
const OWN_WORDS_MS = 200;
/** This many fillers one after the other are what the game sends, not a gap between its words. */
const FILLERS_IN_A_ROW = 3;
/** Player 1's game stops the transfers when it leaves the link. */
const GAME_GONE_MS = 3000;
const GAME_LEFT_MS = 1200;

export type MapTradeJob = { kind: 'receive' } | { kind: 'send'; map: DesignMap };

export enum MapTradeStep {
  /** The game isn't on its Trade Maps screen yet. */
  WaitingForGame,
  /** The game is on another link screen, which it only leaves when the link ends. */
  WrongScreen,
  /** Both are listed: the player starts the trade with START. */
  Listed,
  Starting,
  /** The player picks a map to send, or the slot to save the map in. */
  Picking,
  Transferring,
  /** The game has no maps to send: it goes back to its menu by itself. */
  NoMaps,
  /** The map is over; the game saves it and goes back to its menu. */
  Finished,
  /** The game left, or it couldn't go on, before the map was over. */
  Failed,
}

export interface MapTradeProgress {
  step: MapTradeStep;
  /** 0 to 1, while transferring. */
  done: number;
  playerName: string;
  /** The maps in the game's three slots, null for an empty one; undefined until the game has said. */
  slots?: (MapInfo | null)[];
}

type Phase = 'names' | 'settings' | 'barrier' | 'choice' | 'picking' | 'transfer' | 'finish' | 'over';

export class MapTradePartner extends StatusEmitterAbstract {
  private readonly progressSubject = new Subject<MapTradeProgress>();
  readonly progress$: Observable<MapTradeProgress> = this.progressSubject.asObservable();
  private readonly mapSubject = new Subject<DesignMap>();
  /** The map the game sent, once it is whole. */
  readonly map$: Observable<DesignMap> = this.mapSubject.asObservable();

  private version: GameVersion;
  private readonly parser: Maw1StreamParser;
  private phase: Phase = 'names';
  private running = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  private gameState: number = AwState.PacketXg;
  private fillers = 0;
  /** The adapter handed the game's barrier word over: it doesn't know it. */
  private ownBarrier = false;
  private announced: number = AwState.PacketXg;
  /** The game went through the barrier the partner waits at. */
  private passed = false;
  private nameWords: number[] = [];
  private lastHeardMs: number | null = null;
  private lastSentMs = -Infinity;
  private phaseSince = 0;
  private gameSettings: Uint8Array | null = null;

  /** Receiving: the blocks so far. */
  private incoming: Uint8Array | null = null;
  private received = false;
  /** The number of the screen the game exchanges keys on, as its words carry it. */
  private keyScreen = 0;
  private presses: number[] = [];
  private lastPressMs = -Infinity;
  /** The next block to ask for, or the last one the game asked for. */
  private block = 0;
  private progress: MapTradeProgress = { step: MapTradeStep.WaitingForGame, done: 0, playerName: '' };

  /** now: the clock in ms. */
  constructor(private readonly variant: GameVariant, private readonly job: MapTradeJob,
              private readonly now: () => number = () => performance.now()) {
    super();
    if (job.kind === 'send' && job.map.variant !== variant) throw new Error('This map is for the other Advance Wars.');
    this.version = VERSIONS[variant][0];
    this.parser = new Maw1StreamParser(frame => this.onFrame(frame));
  }

  // ==================== The link's device ====================

  /** Joins the link, as an adapter does after its mode was set. */
  start(): void {
    this.statusSubject.next(LinkStatus.AwaitPlayerSettings);
  }

  override receiveCommand(command: Command): Promise<boolean> {
    switch (command.type) {
      case CommandType.PlayerSettings:
        this.statusSubject.next(LinkStatus.HandshakeReceived);
        break;
      case CommandType.StartHandshake:
        this.running = true;
        this.enter('names');
        this.timer ??= setInterval(() => this.tick(), 50);
        this.statusSubject.next(LinkStatus.LinkConnected);
        break;
      case CommandType.Cancel:
        this.stop();
        break;
    }
    return Promise.resolve(true);
  }

  override receiveData(data: DataArray): Promise<boolean> {
    // A packet's first byte is its sender's seat
    if (this.running && data[0] === GAME_SEAT) {
      this.parser.push(data, 1);
      this.tick();
    }
    return Promise.resolve(true);
  }

  override destroy(): void {
    this.stop();
  }

  private stop(): void {
    this.running = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  // ==================== The game's side ====================

  private onFrame(frame: AwFrame): void {
    this.lastHeardMs = this.now();
    this.gameState = this.stateOf(frame);
    // Several frames can come at once: what happened in between is kept
    if (this.announced === AwState.Sync) {
      this.passed ||= this.gameState === AwState.Intersync || (this.ownBarrier && this.gameState !== AwState.Sync);
    }
    if (this.gameState === AwState.Intersync && isKeyWord(frame.cmd)) this.keyScreen = frame.cmd & 0xFC00;
    if (frame.state === AwState.PacketXg && frame.cmd === PACKET_START) this.onPacket(frame.words);
  }

  private stateOf(frame: AwFrame): number {
    if (frame.state !== AwState.PacketXg || frame.words.length) return frame.state;
    if (this.version.ownBarrier !== undefined && frame.cmd === this.version.ownBarrier) this.ownBarrier = true;
    if (!this.ownBarrier) return frame.state;
    // The adapter only lets one word in a quarter second through, and a filler can stand between any two others
    this.fillers = frame.cmd === CMD_NOP ? this.fillers + 1 : 0;
    if (this.fillers > 0 && this.fillers < FILLERS_IN_A_ROW) return this.gameState;
    if (frame.cmd === this.version.ownBarrier) return AwState.Sync;
    return isKeyWord(frame.cmd) ? AwState.Intersync : AwState.PacketXg;
  }

  /** A packet's words from its size on. */
  private onPacket(words: readonly number[]): void {
    const checksums = checksumWords(this.variant);
    const body = words.slice(1 + checksums);
    if (body.length !== words[0] || words[1] !== checksum(body)) return;
    const type = body[0] & 0xFF;
    this.version = VERSIONS[this.variant].find(version => version.name === type) ?? this.version;
    const { version } = this;
    if (type === version.name) this.onName(body);
    else if (type === version.settings) this.onSettings(body);
    else if (type === version.settled) this.onSettled();
    else if (type === version.request) this.onRequest(body[1]);
    else if (type === version.finish) this.onFinish();
    else if (type === version.open && body[1] === 0 && body[3] === OPENS_TRADE) this.onOpen();
    else if (type === version.open) this.onBlock(body);
  }

  private onName(body: number[]): void {
    this.nameWords = body.slice(3);
    this.progress.playerName = readText(toBytes(this.nameWords));
    // The game is back on its first screen when the player left a trade and opened it again
    if (this.phase === 'finish' || this.phase === 'over') return;
    if (this.nothingToReceive) {
      this.enter('over');
      return;
    }
    if (this.phase !== 'names') this.enter('names');
    const trading = body[1] === SCREEN_TRADE_MAPS;
    this.show(trading ? MapTradeStep.Listed : MapTradeStep.WrongScreen);
    if (trading) this.sendName();
  }

  private onOpen(): void {
    if (this.phase === 'names') this.enter('settings');
  }

  private onSettings(body: number[]): void {
    if (this.phase !== 'settings') return;
    this.gameSettings = toBytes(body.slice(2));
    this.progress.slots = Array.from({ length: SLOTS }, (_, slot) => {
      const at = this.slotInfoAt(slot);
      return readInfo(this.gameSettings!.subarray(at, at + MAP_INFO_BYTES));
    });
    this.show(MapTradeStep.Starting);
    this.report();
    this.sendSettings();
    this.send([this.version.settled, 0]);
  }

  private onSettled(): void {
    if (this.phase === 'settings') this.enter('barrier');
  }

  /** The game asks for a block, which says that it has the ones before it. */
  private onRequest(block: number): void {
    if (this.job.kind !== 'send' || this.phase !== 'transfer' || this.incoming || block < this.block) return;
    // The first request answers the header; asking for the same block again means that it didn't arrive whole
    if (block === this.block && !this.due(BLOCK_RESEND_MS)) return;
    this.block = block;
    if (block > BLOCKS) {
      this.enter('finish');
      return;
    }
    this.show(MapTradeStep.Transferring, (block - 1) / BLOCKS);
    this.sendBlock(block);
  }

  private onBlock([, number, length, ...words]: number[]): void {
    if (this.phase !== 'transfer') return;
    const bytes = toBytes(words);
    if (number === 0) {
      // The header: how many full blocks, and the bytes of the last one
      if (this.incoming || bytes[2] * BLOCK_BYTES + bytes[3] !== TRANSFER_BYTES) return;
      this.incoming = new Uint8Array(BLOCKS * BLOCK_BYTES);
    } else {
      if (!this.incoming || number !== this.block || length !== BLOCK_BYTES) return;
      this.incoming.set(bytes.subarray(0, BLOCK_BYTES), (number - 1) * BLOCK_BYTES);
    }
    this.block = number + 1;
    this.request();
    this.show(MapTradeStep.Transferring, number / BLOCKS);
    const size = mapBytes(this.variant);
    if (!this.received && number * BLOCK_BYTES >= size) {
      const map = this.incoming.slice(0, size);
      if (!isMapData(this.variant, map)) return;
      this.received = true;
      this.mapSubject.next(new DesignMap(this.variant, map));
    }
    if (number === BLOCKS) this.enter('finish');
  }

  /** The game is done. As the sender, Advance Wars 2 is so before its last block, which is past the end of the map. */
  private onFinish(): void {
    if (this.phase === 'transfer' && this.complete) this.enter('finish');
  }

  /** The map is over as a whole, whatever else the games still send. */
  private get complete(): boolean {
    return this.incoming ? this.received : this.job.kind === 'send' && this.block === BLOCKS;
  }

  // ==================== The partner's side ====================

  private tick(): void {
    if (!this.running || this.phase === 'over') return;
    const silence = this.lastHeardMs === null ? 0 : this.now() - this.lastHeardMs;
    // Advance Wars 2 can leave with the last block in hand, without a word
    if ((this.phase === 'finish' || (this.phase === 'transfer' && this.complete)) && silence > GAME_LEFT_MS) {
      this.finish();
      return;
    }
    if (silence > GAME_GONE_MS) {
      this.lastHeardMs = null;
      if (this.nothingToReceive) {
        this.enter('over');
      } else if (this.phase === 'transfer') {
        this.enter('over');
        this.show(MapTradeStep.Failed);
      } else {
        this.enter('names');
      }
      return;
    }
    switch (this.phase) {
      case 'barrier':
        this.meetAtBarrier('choice');
        break;
      case 'choice':
        // The game takes no keys any more: the choice is made
        if (this.gameState !== AwState.Intersync) this.enter('picking');
        else this.choose();
        break;
      case 'picking':
        this.meetAtBarrier('transfer');
        break;
      case 'transfer':
        if (this.gameState !== AwState.PacketXg) break;
        if (this.announced !== AwState.PacketXg) this.announce(AwState.PacketXg);
        if (this.incoming) {
          if (this.due(BLOCK_RESEND_MS)) this.request();
        } else if (this.job.kind === 'receive') {
          break;
        } else if (this.block === 0) {
          if (this.due(RESEND_MS)) this.sendHeader();
        } else if (this.due(BLOCK_RESEND_MS)) this.sendBlock(this.block);
        break;
      case 'finish':
        if (this.due(FINISH_MS)) this.send([this.version.finish, 0]);
        if (this.now() - this.phaseSince > FINISH_FOR_MS) this.finish();
        break;
    }
  }

  /**
   * Waits at the barrier once the game does. Never before it: a game that is let through while it still sends its
   * last packet would leave the adapter behind.
   */
  private meetAtBarrier(next: Phase): void {
    if (this.passed) {
      this.enter(next);
    } else if (this.gameState === AwState.Sync) {
      if (this.announced !== AwState.Sync) this.announce(AwState.Sync);
      if (this.ownBarrier && this.due(OWN_WORDS_MS)) this.sendWords(new Array(OWN_WORDS).fill(this.version.ownBarrier));
    }
  }

  /** Moves the cursor to the player who is to send, one press at a time, and presses A. */
  private choose(): void {
    if (!this.keyScreen) return;
    const opened = this.now() - this.phaseSince >= CHOICE_OPENS_MS;
    if (opened && this.now() - this.lastPressMs >= CHOICE_AGAIN_MS) {
      const press = new Array(PRESS_WORDS).fill(this.keyScreen | (this.presses.shift() ?? KEY_A));
      this.lastPressMs = this.now();
      if (this.ownBarrier) this.sendWords([this.keyScreen, ...press, this.keyScreen, this.keyScreen]);
      else this.announce(AwState.Intersync, this.keyScreen, press);
    } else if (this.ownBarrier && this.due(OWN_WORDS_MS)) {
      this.sendWords(new Array(OWN_WORDS).fill(this.keyScreen));
    }
  }

  private finish(): void {
    this.enter('over');
    this.show(MapTradeStep.Finished, 1);
  }

  private enter(phase: Phase): void {
    this.phase = phase;
    this.phaseSince = this.now();
    this.passed = false;
    this.lastSentMs = -Infinity;
    switch (phase) {
      case 'names':
        this.block = 0;
        this.incoming = null;
        this.received = false;
        this.keyScreen = 0;
        if (this.announced !== AwState.PacketXg) this.announce(AwState.PacketXg);
        this.show(MapTradeStep.WaitingForGame);
        break;
      case 'settings':
        this.show(MapTradeStep.Starting);
        break;
      case 'choice':
        this.announce(AwState.Intersync);
        this.lastPressMs = -Infinity;
        // Without maps in the game, the cursor is at the partner already
        this.presses = this.job.kind === 'send' && this.progress.slots?.some(slot => slot) ? [KEY_NEXT[this.variant]] : [];
        break;
      case 'picking':
        this.announce(AwState.PacketXg);
        this.show(MapTradeStep.Picking);
        break;
      case 'transfer':
        this.block = 0;
        this.show(MapTradeStep.Transferring);
        break;
      case 'finish':
        this.show(MapTradeStep.Transferring, 1);
        break;
    }
  }

  /** The page waits for a map, and the game has none. */
  private get nothingToReceive(): boolean {
    return this.job.kind === 'receive' && !!this.progress.slots?.every(slot => !slot);
  }

  private show(step: MapTradeStep, done = 0): void {
    if (this.nothingToReceive) step = MapTradeStep.NoMaps;
    if (this.progress.step === step && this.progress.done === done) return;
    this.progress.step = step;
    this.progress.done = done;
    this.report();
  }

  private report(): void {
    this.progressSubject.next({ ...this.progress });
  }

  // ==================== Packets ====================

  private due(every: number): boolean {
    return this.now() - this.lastSentMs >= every;
  }

  /** The partner goes by the player's own name: a name the game can show in any language. */
  private sendName(): void {
    this.send([this.version.name, SCREEN_TRADE_MAPS, 0, ...this.nameWords]);
  }

  /** The unlocked maps the game itself reports, and the partner's one map or none. */
  private sendSettings(): void {
    const settings = new Uint8Array(2 * SETTINGS_WORDS);
    if (this.gameSettings) settings.set(this.gameSettings.subarray(0, this.slotInfoAt(0)));
    for (let slot = 0; slot < SLOTS; slot++) {
      const info = slot === 0 && this.job.kind === 'send' ? this.job.map.infoBytes : emptyInfo();
      settings.set(info, this.slotInfoAt(slot));
    }
    this.send([this.version.settings, 0, ...toWords(settings)]);
  }

  private slotInfoAt(slot: number): number {
    const { at, every } = SLOT_INFOS[this.variant];
    return at + slot * every;
  }

  private sendHeader(): void {
    this.sendTransfer(0, HEADER_BYTES, [0, Math.floor(TRANSFER_BYTES / BLOCK_BYTES) | ((TRANSFER_BYTES % BLOCK_BYTES) << 8)]);
  }

  private sendBlock(block: number): void {
    if (this.job.kind !== 'send') return;
    const bytes = new Uint8Array(BLOCK_BYTES);
    bytes.set(this.job.map.bytes.subarray((block - 1) * BLOCK_BYTES, block * BLOCK_BYTES));
    this.sendTransfer(block, BLOCK_BYTES, toWords(bytes));
  }

  private sendTransfer(block: number, length: number, words: number[]): void {
    this.send([this.version.open, block, length, ...padded(words, length / 2)]);
  }

  private request(): void {
    this.send([this.version.request, this.block]);
  }

  /** A packet: its first word is its type with the sender's seat above it. */
  private send([type, ...data]: number[]): void {
    const body = [(PARTNER_SEAT << 8) | type, ...data];
    const checks = [checksum(body)];
    if (checksumWords(this.variant) === 2) checks.push(secondChecksum(body));
    this.announce(AwState.PacketXg, PACKET_START, [body.length, ...checks, ...body]);
    this.lastSentMs = this.now();
  }

  /** Words for the game as they are: the adapter hands them over one a transfer. */
  private sendWords([first, ...rest]: number[]): void {
    const { announced } = this;
    this.announce(AwState.PacketXg, first, rest);
    this.announced = announced;
    this.lastSentMs = this.now();
  }

  /** A frame to the game's adapter: the partner's state, with words of its own or without. */
  private announce(state: number, cmd = 0, words: number[] = []): void {
    this.announced = state;
    const bytes = maw1Serialize({ cmd, state, words });
    const room = DATA_ARRAY_LENGTH - 1;
    for (let at = 0; at < bytes.length; at += room) {
      const packet = padded([PARTNER_SEAT, ...bytes.slice(at, at + room)], DATA_ARRAY_LENGTH);
      this.dataSubject.next(packet as DataArray);
    }
  }
}

/** The words of a screen both players' keys count on: the keys are the low ten bits. */
function isKeyWord(word: number): boolean {
  return word >= 0x8000 && word <= 0x9F00;
}

function checksum(body: readonly number[]): number {
  return (PACKET_START + body.length + body.reduce((sum, word, i) => sum + (i + 1) * word, 0)) & 0xFFFF;
}

function secondChecksum(body: readonly number[]): number {
  return body.reduce((sum, word, i) => sum + ~((i + 1) * word), 0) & 0xFFFF;
}

function padded(words: number[], length: number): number[] {
  return [...words, ...new Array(Math.max(0, length - words.length)).fill(0)];
}

function toBytes(words: readonly number[]): Uint8Array {
  return Uint8Array.from(words.flatMap(word => [word & 0xFF, word >> 8]));
}

function toWords(bytes: Uint8Array): number[] {
  return Array.from({ length: Math.ceil(bytes.length / 2) }, (_, i) => bytes[2 * i] | ((bytes[2 * i + 1] ?? 0) << 8));
}
