import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(
  new URL("../../apps/viewer-ohif/wrapper.js", import.meta.url),
  "utf8",
);
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
function harness() {
  const h = {
    wall: 100000,
    mono: 0,
    frames: [],
    timers: new Map(),
    requests: [],
    events: {},
    hidden: false,
  };
  let timerId = 0;
  h.session = {
    authenticated: true,
    role: "radiologist",
    expiresInSeconds: 10,
    sessionEpoch: "synthetic-epoch",
  };
  h.reply = (path) =>
    path === "/auth/session" ? h.session : { studyUid: "1.2.3" };
  const main = {
    replaceChildren: () => {
      h.frames = [];
    },
    append: (frame) => h.frames.push(frame),
  };
  const document = {
    get hidden() {
      return h.hidden;
    },
    querySelector: (selector) => (selector === "main" ? main : {}),
    createElement: () => ({}),
    addEventListener: (name, fn) => {
      h.events[name] = fn;
    },
  };
  const context = {
    document,
    location: {
      href: "http://127.0.0.1:8080/images?case=18000000-0000-0000-0000-000000000088",
    },
    URL,
    Date: { now: () => h.wall },
    performance: { now: () => h.mono },
    AbortController,
    setTimeout: (fn, ms) => {
      h.timers.set(++timerId, { fn, at: h.mono + ms });
      return timerId;
    },
    clearTimeout: (id) => h.timers.delete(id),
    BroadcastChannel: class {},
    addEventListener: (name, fn) => {
      h.events[name] = fn;
    },
    fetch: async (path, options) => {
      h.requests.push({ path, signal: options.signal });
      const body = await h.reply(path);
      return { ok: true, json: async () => body };
    },
  };
  context.window = context;
  h.start = async () => {
    vm.runInNewContext(source, context);
    await flush();
  };
  h.event = async (name) => {
    h.events[name]({ persisted: false });
    await flush();
  };
  h.tick = async (ms) => {
    h.mono += ms;
    for (const [id, timer] of [...h.timers])
      if (timer.at <= h.mono) {
        h.timers.delete(id);
        timer.fn();
      }
    await flush();
  };
  return h;
}
for (const event of ["focus", "pageshow", "visibilitychange"]) {
  test(`actual wrapper clears on ${event} after wall-only expiry and never reopens`, async () => {
    const h = harness();
    await h.start();
    assert.equal(h.frames.length, 1);
    h.wall += 11000;
    await h.event(event);
    assert.equal(h.frames.length, 0);
    await h.event("focus");
    assert.equal(h.frames.length, 0);
    assert.equal(h.requests.length, 2);
  });
}
test("wall-only expiry clears at next bounded watchdog even with no lifecycle event", async () => {
  const h = harness();
  await h.start();
  h.wall += 11000;
  await h.tick(1000);
  assert.equal(h.frames.length, 0);
});
test("wall rollback cannot extend monotonic expiry", async () => {
  const h = harness();
  await h.start();
  h.wall -= 60000;
  await h.tick(9000);
  assert.equal(h.frames.length, 0);
});
test("session response latency consumes lifetime on wall clock before preflight", async () => {
  const h = harness(),
    pending = deferred();
  h.reply = () => pending.promise;
  await h.start();
  h.wall += 11000;
  pending.resolve(h.session);
  await flush();
  assert.equal(h.frames.length, 0);
  assert.equal(h.requests.length, 1);
});
test("monotonic response latency consumes lifetime even when wall clock rolls back", async () => {
  const h = harness(),
    pending = deferred();
  h.reply = () => pending.promise;
  await h.start();
  h.wall -= 60000;
  h.mono += 11000;
  pending.resolve(h.session);
  await flush();
  assert.equal(h.frames.length, 0);
  assert.equal(h.requests.length, 1);
});
test("pending preflight is aborted on expiry and late response cannot display content", async () => {
  const h = harness(),
    pending = deferred();
  h.reply = (path) => (path === "/auth/session" ? h.session : pending.promise);
  await h.start();
  h.wall += 11000;
  await h.tick(1000);
  assert.equal(h.requests[1].signal.aborted, true);
  pending.resolve({ studyUid: "1.2.3" });
  await flush();
  assert.equal(h.frames.length, 0);
});
test("same epoch revalidation never extends original deadline", async () => {
  const h = harness();
  await h.start();
  h.wall += 5000;
  await h.tick(5000);
  h.session.expiresInSeconds = 900;
  await h.event("focus");
  assert.equal(h.frames.length, 1);
  h.wall += 4000;
  await h.tick(4000);
  assert.equal(h.frames.length, 0);
});
test("epoch change revokes viewer instead of adopting another session", async () => {
  const h = harness();
  await h.start();
  h.session.sessionEpoch = "different-epoch";
  await h.event("focus");
  assert.equal(h.frames.length, 0);
  await h.event("pageshow");
  assert.equal(h.frames.length, 0);
});
test("stale successful preflight cannot clear a newer generation", async () => {
  const h = harness(),
    pending = deferred();
  let preflights = 0;
  h.reply = (path) =>
    path === "/auth/session"
      ? h.session
      : ++preflights === 1
        ? pending.promise
        : { studyUid: "1.2.3" };
  await h.start();
  await h.event("focus");
  assert.equal(h.frames.length, 1);
  pending.resolve({ studyUid: "1.2.3" });
  await flush();
  assert.equal(h.frames.length, 1);
});
for (const expiresInSeconds of [0, -1, NaN, Infinity, Number.MAX_VALUE]) {
  test(`invalid or overflowing lifetime fails closed (${expiresInSeconds})`, async () => {
    const h = harness();
    h.session.expiresInSeconds = expiresInSeconds;
    await h.start();
    assert.equal(h.frames.length, 0);
    assert.equal(h.requests.length, 1);
    assert.equal(h.timers.size, 0);
  });
}
