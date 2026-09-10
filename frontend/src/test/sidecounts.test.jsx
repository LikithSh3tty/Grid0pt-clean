/**
 * Tests for the partial-cell side counts in the stats strip.
 *
 * The numbers themselves are a backend concern and are pinned there. What is
 * pinned here is the reading of them: that the strip shows them at all, and
 * that a response without them prints nothing rather than "undefined" -- the
 * fields are additive, so a frontend served by an older backend has to cope.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import ResultView from "../components/ResultView";

const SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10]];

function result(stats) {
  return {
    shape: SQUARE,
    obstacles: [],
    complete_cells: [],
    partial_cells: [],
    stats: {
      complete: 12, partial: 7, coverage: 0.9, dx: 0, dy: 0, angle: 0,
      ...stats,
    },
  };
}

describe("the partial-cell side counts", () => {
  test("shows both splits when the response carries them", () => {
    render(<ResultView result={result({
      partial_left: 3, partial_right: 4,
      partial_bottom: 5, partial_top: 2,
    })} />);

    expect(screen.getByText("Partial left/right: 3 / 4")).toBeInTheDocument();
    expect(screen.getByText("Partial bottom/top: 5 / 2")).toBeInTheDocument();
  });

  test("says nothing when the response does not carry them", () => {
    render(<ResultView result={result({})} />);

    expect(screen.queryByText(/Partial left\/right/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Partial bottom\/top/)).not.toBeInTheDocument();
    expect(screen.getByText("Partial: 7")).toBeInTheDocument();
  });
});
