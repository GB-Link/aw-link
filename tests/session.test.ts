import { test, expect } from "vitest";
import { PlayerSessionService, ErrorType } from "../src/services/playersession.service.js";
import { SocketIOService } from "../src/services/socketIO.service";
import { LinkStatus } from '../src/shared/linkExchange/common';
import { v4 as uuidv4 } from 'uuid';

function delay(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test("Create Session", async () => {

  const websocketService = new SocketIOService();
  const playerSessionService = new PlayerSessionService(websocketService);

  await websocketService.connect();

  let sessionInfo = await playerSessionService.createSession(2)

  expect(sessionInfo.full).toEqual(false);
});

test("Join Session", async () => {

  const websocketService = new SocketIOService();
  const playerSessionService = new PlayerSessionService(websocketService);
  await websocketService.connect();
  let sessionInfo = await playerSessionService.createSession(2);

  expect(sessionInfo.full).toEqual(false);

  const websocketServiceJoin = new SocketIOService();
  const playerSessionServiceJoin = new PlayerSessionService(websocketServiceJoin);
  await websocketServiceJoin.connect();
  sessionInfo = await playerSessionServiceJoin.enterSession(sessionInfo.id);

  expect(sessionInfo.full).toEqual(true);
});

test("Partner Join Event", () => new Promise<void>(async done => {

  const events: boolean[] = [];

  const websocketService = new SocketIOService();
  const playerSessionService = new PlayerSessionService(websocketService);
  await websocketService.connect();
  let sessionInfo = await playerSessionService.createSession(2);

  playerSessionService.partnerEvents$.subscribe(partnerConnected => {
    events.push(partnerConnected);
    if (events.length == 1) {
      expect(events).toEqual([true]);
      done();
    }
  })

  expect(sessionInfo.full).toEqual(false);

  const websocketServiceJoin = new SocketIOService();
  const playerSessionServiceJoin = new PlayerSessionService(websocketServiceJoin);
  await websocketServiceJoin.connect();
  sessionInfo = await playerSessionServiceJoin.enterSession(sessionInfo.id);

  expect(sessionInfo.full).toEqual(true);
}));

test("Partner Leave Event", () => new Promise<void>(async done => {

  const events: boolean[] = [];

  const websocketService = new SocketIOService();
  const playerSessionService = new PlayerSessionService(websocketService);
  await websocketService.connect();
  let sessionInfo = await playerSessionService.createSession(2);

  playerSessionService.partnerEvents$.subscribe(partnerConnected => {
    events.push(partnerConnected);
    if (events.length == 2) {
      expect(events).toEqual([true, false]);
      done();
    }
  })

  expect(sessionInfo.full).toEqual(false);

  const websocketServiceJoin = new SocketIOService();
  const playerSessionServiceJoin = new PlayerSessionService(websocketServiceJoin);
  await websocketServiceJoin.connect();
  sessionInfo = await playerSessionServiceJoin.enterSession(sessionInfo.id);

  playerSessionServiceJoin.leaveSession();

  expect(sessionInfo.full).toEqual(true);
}));

test("Partner Rejoin Session", () => new Promise<void>(async done => {

  const events: boolean[] = [];

  const websocketService = new SocketIOService();
  const playerSessionService = new PlayerSessionService(websocketService);
  await websocketService.connect();
  let sessionInfo = await playerSessionService.createSession(2);

  const websocketServiceJoin = new SocketIOService();
  const playerSessionServiceJoin = new PlayerSessionService(websocketServiceJoin);
  await websocketServiceJoin.connect();

  playerSessionService.partnerEvents$.subscribe(partnerConnected => {
    events.push(partnerConnected);

    if (events.length === 3) {   // when we received everything we expected
      expect(events).toEqual([true, false, true]);
      done();
    }
  })

  expect(sessionInfo.full).toEqual(false);

  setTimeout(() => {
    playerSessionServiceJoin.enterSession(sessionInfo.id).then(sessionInfo => {
      expect(sessionInfo.full).toEqual(true);
    });
  }, 200)

  setTimeout(() => {
    playerSessionServiceJoin.leaveSession();
  }, 400)

  setTimeout(() => {
    playerSessionServiceJoin.enterSession(sessionInfo.id).then(sessionInfo => {
      expect(sessionInfo.full).toEqual(true);
    });
  }, 600)
}));

test("Both Parties Leave", () => new Promise<void>(async done => {

  const events: boolean[] = [];

  const websocketService = new SocketIOService();
  const playerSessionService = new PlayerSessionService(websocketService);
  await websocketService.connect();
  let sessionInfo = await playerSessionService.createSession(2);

  const websocketServiceJoin = new SocketIOService();
  const playerSessionServiceJoin = new PlayerSessionService(websocketServiceJoin);
  await websocketServiceJoin.connect();

  playerSessionService.partnerEvents$.subscribe(partnerConnected => {
    events.push(partnerConnected);

    if (events.length === 2) {
      expect(events).toEqual([true, false]);
    }
  })

  setTimeout(() => {
    playerSessionServiceJoin.enterSession(sessionInfo.id).then(sessionInfo => {
      expect(sessionInfo.full).toEqual(true);
    });
  }, 200)

  setTimeout(() => {
    playerSessionServiceJoin.leaveSession();
  }, 400)

  setTimeout(() => {
    playerSessionService.leaveSession();
  }, 600)

  setTimeout(() => {
    playerSessionServiceJoin.enterSession(sessionInfo.id).then(sessionInfo => {
    },(error: ErrorType) => {
      expect(error).toEqual(ErrorType.NotFound)
      done();
    });
  }, 800)
}));

test("Partner Disconnect Event", {timeout: 7000}, () => new Promise<void>(async done => {

  const events: boolean[] = [];

  const websocketService = new SocketIOService();
  const playerSessionService = new PlayerSessionService(websocketService);
  await websocketService.connect();
  let sessionInfo = await playerSessionService.createSession(2);

  playerSessionService.partnerEvents$.subscribe(partnerConnected => {
    events.push(partnerConnected);
    if (events.length == 2) {
      expect(events).toEqual([true, false]);
      done();
    }
  })

  expect(sessionInfo.full).toEqual(false);

  const websocketServiceJoin = new SocketIOService();
  const playerSessionServiceJoin = new PlayerSessionService(websocketServiceJoin);
  await websocketServiceJoin.connect();
  sessionInfo = await playerSessionServiceJoin.enterSession(sessionInfo.id);

  expect(sessionInfo.full).toEqual(true);

  setTimeout(() => websocketServiceJoin.disconnect(), 500)


}));

test("Only the partner gets sessionClose when a player leaves a started session", async () => {

  const websocketService = new SocketIOService();
  const playerSessionService = new PlayerSessionService(websocketService);
  await websocketService.connect();
  const sessionInfo = await playerSessionService.createSession(2);

  const websocketServiceLeave = new SocketIOService();
  const playerSessionServiceLeave = new PlayerSessionService(websocketServiceLeave);
  await websocketServiceLeave.connect();
  await playerSessionServiceLeave.enterSession(sessionInfo.id);

  let partnerClosed = false;
  let leaverClosed = false;
  playerSessionService.sessionClose$.subscribe(() => partnerClosed = true);
  playerSessionServiceLeave.sessionClose$.subscribe(() => leaverClosed = true);

  // A status starts the session, so leaving now closes it for both
  await websocketServiceLeave.emitWithRetry('deviceStatus', {uuid: uuidv4(), linkStatus: LinkStatus.AwaitPlayerSettings});
  playerSessionServiceLeave.leaveSession();
  await delay(500);

  expect(partnerClosed).toEqual(true);
  expect(leaverClosed).toEqual(false);
});

test("A new session right after leaving one", async () => {

  const websocketServices = [new SocketIOService(), new SocketIOService()];
  const [host, guest] = websocketServices.map(service => new PlayerSessionService(service));
  const unexpected: string[] = [];
  const sessionIds: string[] = [];

  for (let round = 0; round < 3; round++) {
    await websocketServices[0].connect();
    const { id } = await host.createSession(2);
    sessionIds.push(id);
    await websocketServices[1].connect();
    expect((await guest.enterSession(id)).full).toEqual(true);

    const afterwards = [host, guest].flatMap((player, i) => [
      player.sessionClose$.subscribe(() => unexpected.push(`player ${i + 1}: session closed`)),
      player.partnerEvents$.subscribe(ready => { if (!ready) unexpected.push(`player ${i + 1}: partner left`); }),
    ]);
    await delay(300);
    afterwards.forEach(subscription => subscription.unsubscribe());

    [host, guest].forEach((player, i) => {
      player.leaveSession();
      websocketServices[i].disconnect();
    });
  }

  expect(unexpected).toEqual([]);
  expect(new Set(sessionIds).size).toEqual(3);
});

test("Nothing is received any more while disconnecting", async () => {

  const websocketServices = [new SocketIOService(), new SocketIOService()];
  const [host, guest] = websocketServices.map(service => new PlayerSessionService(service));
  for (const service of websocketServices) await service.connect();
  await guest.enterSession((await host.createSession(2)).id);

  const events: string[] = [];
  host.partnerEvents$.subscribe(ready => events.push(`host: partner ${ready ? 'ready' : 'left'}`));
  host.sessionClose$.subscribe(() => events.push('host: closed'));
  guest.sessionClose$.subscribe(() => events.push('guest: closed'));

  host.leaveSession();
  websocketServices[0].disconnect();
  await delay(100);
  guest.leaveSession();
  websocketServices[1].disconnect();
  await delay(600);

  expect(events.filter(event => event.startsWith('host'))).toEqual([]);
});
