/**
 * Tests for stopping a run from the interface.
 *
 * The button is only worth having if it reaches the SERVER: a proof that has
 * been abandoned in the browser and is still burning a core is the state this
 * exists to end. So what is pinned here is that a run carries a job id, that
 * Stop posts that id to the cancel endpoint, and that giving up is not
 * reported to the reader as a failure.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import App from "../App";
import { cancelRun, packPolygon } from "../api";

const SHAPE = "shape: 0,0 10,0 10,10 0,10";

describe("the request carries a job id", () => {
  beforeEach(() => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
  });
  afterEach(() => vi.restoreAllMocks());

  test("a polygon request sends the job it can be cancelled by", async () => {
    await packPolygon([[0, 0], [1, 0], [1, 1]], [], 3, 3, false, false, "job-7");

    expect(JSON.parse(global.fetch.mock.calls[0][1].body).job).toBe("job-7");
  });

  test("cancelling posts that id to the endpoint", async () => {
    await cancelRun("job-7");

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toContain("/api/cancel/job-7");
    expect(options.method).toBe("POST");
  });
});

describe("the Stop button", () => {
  let settle;

  beforeEach(() => {
    settle = null;
    global.fetch = vi.fn((url, options) => {
      if (String(url).includes("/api/cancel/")) {
        return Promise.resolve({ ok: true, json: async () => ({ cancelled: true }) });
      }
      // The pack request hangs until the test lets it go, which is the state
      // the button exists for.
      return new Promise((resolve, reject) => {
        settle = { resolve, reject };
        options?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });
  });
  afterEach(() => vi.restoreAllMocks());

  async function startRun() {
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Draw" }));
    await userEvent.type(screen.getByPlaceholderText(/shape:/), SHAPE);
    await userEvent.click(screen.getByRole("button", { name: "Run" }));
  }

  test("appears only while a run is in flight", async () => {
    render(<App />);
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  });

  test("shows up once a run starts", async () => {
    await startRun();

    expect(await screen.findByRole("button", { name: "Stop" })).toBeInTheDocument();
  });

  test("tells the server to stop the job that is running", async () => {
    await startRun();
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));

    const sent = JSON.parse(global.fetch.mock.calls[0][1].body).job;
    await waitFor(() => {
      const cancels = global.fetch.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.includes("/api/cancel/"));
      expect(cancels).toContain(`/api/cancel/${sent}`);
    });
  });

  test("stopping is not reported as a failure", async () => {
    await startRun();
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));

    expect(await screen.findByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(screen.queryByText(/failed/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dismiss" })).not.toBeInTheDocument();
  });
});
