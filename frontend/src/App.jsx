import { useRef, useState } from "react";
import ImageInput from "./components/ImageInput";
import DrawCanvas from "./components/DrawCanvas";
import ResultView from "./components/ResultView";
import ExportButtons from "./components/ExportButtons";
import { cancelRun, newJobId, packImage, packPolygon } from "./api";
import "./App.css";

export default function App() {
  const [mode, setMode] = useState("image");
  const [file, setFile] = useState(null);
  const [polygons, setPolygons] = useState([]);
  const [cellWidth, setCellWidth] = useState(40);
  const [cellHeight, setCellHeight] = useState(40);
  const [rotate, setRotate] = useState(false);
  const [certify, setCertify] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  // The request that produced `result`, kept so an export asks for the
  // layout on screen rather than for whatever the controls say now -- the
  // two differ the moment someone changes a cell size without re-running.
  const [served, setServed] = useState(null);
  // Obstacles marked on an uploaded plan, in the space the response uses.
  const [imageObstacles, setImageObstacles] = useState([]);
  // The run in flight: the name the server knows it by, and the handle that
  // stops this side waiting. Held in a ref rather than state because Stop only
  // ever reads them, and re-rendering on every run would buy nothing.
  const running = useRef(null);

  // The proof only exists over angles, so asking for it without rotation would
  // buy nothing and cost tens of seconds. The checkbox below is disabled in
  // that state; this makes the request agree with what the box shows, so a
  // stale tick left over from a previous run cannot quietly pay for a proof
  // that would not be produced.
  const proving = rotate && certify;

  // Stopping is two requests, not one. `cancelRun` reaches the search itself,
  // which checks between angle windows and drops what it was doing; the abort
  // frees this side immediately rather than waiting for that window to end.
  // Without the first the server would prove an answer nobody wants; without
  // the second the interface would sit on "Proving..." for seconds after the
  // user gave up.
  async function handleStop() {
    const current = running.current;
    if (!current) return;
    cancelRun(current.job).catch(() => {});
    current.controller.abort();
  }

  async function handleRun() {
    setError(null);
    setLoading(true);
    const job = newJobId();
    const controller = new AbortController();
    running.current = { job, controller };
    try {
      let data;
      if (mode === "image") {
        if (!file) throw new Error("Choose an image first.");
        data = await packImage(file, Number(cellWidth), Number(cellHeight),
                               rotate, proving, imageObstacles, job,
                               controller.signal);
      } else {
        if (polygons.length === 0) throw new Error("Draw or enter a shape first.");
        const [shape, ...obstacles] = polygons;
        data = await packPolygon(shape, obstacles, Number(cellWidth),
                                 Number(cellHeight), rotate, proving, job,
                                 controller.signal);
      }
      setResult(data);
      // Built from the RESPONSE, not from the inputs. That covers the image
      // tab, whose outline the client never had -- it was traced server-side
      // and comes back in the result -- and it guarantees an export describes
      // the placement being displayed rather than what the controls now say.
      setServed({
        shape: data.shape,
        obstacles: data.obstacles || [],
        cell_width: Number(cellWidth),
        cell_height: Number(cellHeight),
        rotate,
        certify: proving,
      });
    } catch (err) {
      // Stopping on purpose is not a failure and must not be shown as one.
      // Both spellings of it land here: the abort this client raises, and the
      // 409 the server answers with when it got the cancel first.
      const stopped = err.name === "AbortError" || err.message === "cancelled";
      if (!stopped) setError(err.message);
      setResult(null);
      setServed(null);
    } finally {
      running.current = null;
      setLoading(false);
    }
  }

  return (
    <div className="app">
      <h1>Grid Packer</h1>

      <div className="tabs">
        <button
          type="button"
          className={mode === "image" ? "tab active" : "tab"}
          onClick={() => setMode("image")}
        >
          Image
        </button>
        <button
          type="button"
          className={mode === "draw" ? "tab active" : "tab"}
          onClick={() => setMode("draw")}
        >
          Draw
        </button>
      </div>

      <div className="controls">
        <label>
          Cell width
          <input type="number" min="0.01" step="any" value={cellWidth}
                 onChange={(e) => setCellWidth(e.target.value)} />
        </label>
        <label>
          Cell height
          <input type="number" min="0.01" step="any" value={cellHeight}
                 onChange={(e) => setCellHeight(e.target.value)} />
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={rotate}
                 onChange={(e) => setRotate(e.target.checked)} />
          Allow rotation
        </label>
        <label
          className={rotate ? "checkbox-label" : "checkbox-label disabled"}
          title={
            rotate
              ? "Prove no placement at any angle fits more cells. Takes tens of seconds."
              : "Needs rotation: without it there is no angle to prove, and the offsets are already solved exactly."
          }
        >
          <input type="checkbox" checked={proving} disabled={!rotate}
                 onChange={(e) => setCertify(e.target.checked)} />
          Prove optimal
        </label>
        <button onClick={handleRun} disabled={loading}>
          {loading ? (proving ? "Proving..." : "Running...") : "Run"}
        </button>
        {loading && (
          <button type="button" className="stop" onClick={handleStop}>
            Stop
          </button>
        )}
      </div>

      {proving && !loading && (
        <p className="hint">
          Proving searches every angle rather than trusting the one the walls
          voted for. Expect tens of seconds; curved outlines take longest.
        </p>
      )}

      {error && (
        <div className="error-banner">
          <span>{error}</span>
          <button type="button" className="error-dismiss" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {mode === "image" ? (
        <ImageInput onFileSelected={setFile}
                    onObstaclesChange={setImageObstacles} />
      ) : (
        <DrawCanvas polygons={polygons} onPolygonsChange={setPolygons} />
      )}

      <ResultView result={result} />
      <ExportButtons request={result ? served : null} />
    </div>
  );
}
