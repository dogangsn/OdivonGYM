import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ApiClient } from '../http/api-client';
import { LiveChannelService, LiveMessage } from './live-channel.service';

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static all: FakeSocket[] = [];
  readyState = FakeSocket.OPEN;
  sent: string[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.();
  }
  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

/** Runs due timers, then lets the ticket request's promise settle. */
async function advance(ms: number) {
  jasmine.clock().tick(ms);
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('LiveChannelService', () => {
  let post: jasmine.Spy;
  let original: typeof WebSocket;

  beforeEach(() => {
    jasmine.clock().install();
    FakeSocket.all = [];
    original = window.WebSocket;
    (window as unknown as { WebSocket: unknown }).WebSocket = FakeSocket;
    post = jasmine.createSpy('post').and.callFake((_path: string, body: { topics: string[] }) =>
      of({ data: { path: `/api/v1/live/socket?ticket=t1.${body.topics.join('-')}` } }),
    );
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), { provide: ApiClient, useValue: { post } }] });
  });

  afterEach(() => {
    jasmine.clock().uninstall();
    (window as unknown as { WebSocket: unknown }).WebSocket = original;
  });

  it('opens one socket for all topics, delivers signals by topic and reconnects after a drop', async () => {
    const live = TestBed.inject(LiveChannelService);
    const access: LiveMessage[] = [];
    const devices: LiveMessage[] = [];
    const a = live.on('gym.access').subscribe((m) => access.push(m));
    const d = live.on('gym.devices').subscribe((m) => devices.push(m));
    await advance(0);

    expect(post).toHaveBeenCalledTimes(1);
    expect(post.calls.mostRecent().args[1]).toEqual({ topics: ['gym.access', 'gym.devices'] });
    const socket = FakeSocket.all[0];
    expect(socket.url).toMatch(/^wss?:\/\/.+\/api\/v1\/live\/socket\?ticket=t1\./);

    socket.receive({ topic: 'hello', data: null, at: '' });
    expect(live.connected()).toBeTrue();
    socket.receive({ topic: 'gym.access', data: { count: 1 }, at: '' });
    expect(access.length).toBe(1);
    expect(devices.length).toBe(0);

    socket.close(); // dropped by the network
    expect(live.connected()).toBeFalse();
    await advance(1_000);
    expect(FakeSocket.all.length).toBe(2);

    a.unsubscribe();
    d.unsubscribe();
    await advance(0);
    expect(FakeSocket.all[1].readyState).toBe(FakeSocket.CLOSED);
  });

  it('stays on polling when the API has no live channel (503) and asks again much later', async () => {
    post.and.returnValue(throwError(() => ({ status: 503 })));
    const live = TestBed.inject(LiveChannelService);
    const subscription = live.on('gym.access').subscribe();
    await advance(0);
    expect(FakeSocket.all.length).toBe(0);
    expect(live.connected()).toBeFalse();
    await advance(60_000);
    expect(post).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
    await advance(10 * 60_000);
  });
});
