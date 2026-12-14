import { afterEach, beforeEach, expect, vi } from "vite-plus/test";

// Every test in this package runs with the network blocked. The calls are counted as well as
// refused, because a sink swallows errors and a thrown one alone would go unnoticed.
const network = vi.fn(() => {
  throw new Error("network is blocked in tests");
});

beforeEach(() => {
  network.mockClear();
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("WebSocket", network);
  vi.stubGlobal("XMLHttpRequest", network);
  vi.stubGlobal("EventSource", network);
  vi.stubGlobal("navigator", { sendBeacon: network });
});

afterEach(() => {
  expect(network).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
