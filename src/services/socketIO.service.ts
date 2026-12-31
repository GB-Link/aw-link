import { Injectable } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import {filter, firstValueFrom, fromEvent, map, Observable, race, take} from 'rxjs';
import { v4 as uuidv4 } from 'uuid';
import { environment } from '../environments/environment';

/** Milliseconds between the last message and the end of a connection: the server loses a message that arrives together with the end. */
const CLOSING_TIME = 250;

@Injectable({  providedIn: 'root',})
export class SocketIOService {

  protected socket: Socket = io(environment.apiUrl, {
    transports: ["websocket"],
    autoConnect: false,
    // Keep trying about as long as the server keeps the session after a disconnect (~7.5s)
    reconnectionAttempts: 10,
    reconnectionDelay: 100,
    reconnectionDelayMax: 1000,
    timeout: 2000
  });

  /** Settles once the connection that is being closed is gone. */
  private closing: Promise<void> | null = null;
  /** Counts the connections, so that nothing from one is sent again in the next. */
  private connection = 0;

  public onDisconnect$ = fromEvent<void>(this.socket, 'disconnect');
  private onConnect$ = fromEvent<void>(this.socket, 'connect');
  private onConnectError$ = fromEvent<Error>(this.socket, 'connect_error');

  /**
   * Create an observable from a socket.io event.
   * @param event - The name of the event to listen for.
   */
  fromEvent<T>(event: string): Observable<T> {
    return fromEvent<T>(this.socket, event).pipe(filter(() => !this.closing));
  }

  /**
   * Create an observable from a socket.io event with ack.
   * @param event - The name of the event to listen for.s
   */
  fromEventWithAck<T>(event: string): Observable<{ data: T, ack: Function }> {
    return new Observable<{ data: T, ack: Function }>((observer) => {
      const handler = (data: T, ack: Function) => { if (!this.closing) observer.next({ data, ack }); };
      this.socket.on(event, handler);
      return () => { this.socket.off(event, handler); };
    });
  }

  /**
   * Emit an event to the server.
   * @param event - The name of the event to emit.
   * @param args - Optional arguments to pass to the event handler.
   */
  emit(event: string, ...args: any[]) {
    this.socket.emit(event, ...args);
  }

  /**
   * Emit an event to the server with retry logic. Resolves with the ack value of the server.
   * Emits while disconnected are buffered by socket.io and retried after a timeout, so the server
   * must handle duplicates.
   * @param event
   * @param data
   * @param retries
   * @param timeout
   * @param backoff
   */
  emitWithRetry(event: string, data?: any, {
    retries = 5,
    timeout = 1000,
    backoff = 100  // ms added per retry
  } = {}): Promise<unknown> {
    return new Promise((resolve, reject) => {
      let attempt = 0;
      const connection = this.connection;

      const tryEmit = () => {
        if (connection !== this.connection) {
          reject(new Error("Disconnected"));
          return;
        }
        attempt++;

        this.socket.timeout(timeout).emit(event, data, (err: Error | null, ackValue: unknown) => {
          if (!err) {
            resolve(ackValue);
            return;
          }

          if (attempt > retries) {
            reject(new Error("Max retries reached"));
            return;
          }

          setTimeout(tryEmit, backoff * attempt);
        });
      };

      tryEmit();
    });
  }

  /**
   * Connect to the server as a new player. The server keeps a player's place in their session for some
   * seconds after they are gone, which is only meant for a connection that was lost.
   */
   async connect() {
     await this.closing;
     if (this.socket.connected) { return true; }
     this.socket.auth = { clientId: uuidv4() };

     const success$ = this.onConnect$.pipe(
       take(1),
       map(() => true)
     );

     const error$ = this.onConnectError$.pipe(
       take(1),
       map(() => false)
     );

     this.socket.connect();
     return firstValueFrom(race(success$, error$));
  }

  /**
   * Disconnect from the server, once what was just sent has arrived. Nothing is received any more from now on.
   * Disconnecting a not-connected socket will do nothing but end its attempts to reconnect.
   */
  disconnect() {
    if (this.closing || !this.socket.active) return;
    this.connection++;
    if (!this.socket.connected) {
      this.socket.disconnect();
      this.socket.sendBuffer = [];
      return;
    }
    this.closing = new Promise(resolve => setTimeout(() => {
      this.socket.disconnect();
      this.closing = null;
      resolve();
    }, CLOSING_TIME));
  }
}
