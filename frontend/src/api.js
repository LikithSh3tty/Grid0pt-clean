const API_BASE = import.meta.env.VITE_API_BASE || "";

// `certify` asks the backend to PROVE the angle rather than vote for it, which
// adds the rotation_* statistics to stats. It costs tens of seconds against well
// under one, and only does anything alongside `rotate`, so callers default it
// off -- see packer_service._solve.
// `job` is a name this client picks so it can call `cancelRun` on the run
// later; `signal` stops the browser waiting for it. The two are separate on
// purpose: aborting alone leaves the server proving an answer nobody is going
// to read, which for a fine grid is hours of a core.
export async function packPolygon(shape, obstacles, cellWidth, cellHeight, rotate,
                                  certify = false, job = null, signal = undefined) {
  const res = await fetch(`${API_BASE}/api/pack/polygon`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      shape,
      obstacles,
      cell_width: cellWidth,
      cell_height: cellHeight,
      rotate,
      certify,
      job,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Packing failed");
  }
  return data;
}

// `obstacles` are areas marked by hand on the image, in the same coordinate
// space the response's `shape` comes back in -- y up, image pixels. Sent as
// JSON because a multipart form cannot carry nested arrays.
export async function packImage(file, cellWidth, cellHeight, rotate,
                                certify = false, obstacles = [], job = null,
                                signal = undefined) {
  const form = new FormData();
  form.append("file", file);
  form.append("cell_width", String(cellWidth));
  form.append("cell_height", String(cellHeight));
  form.append("rotate", String(rotate));
  form.append("certify", String(certify));
  form.append("obstacles", JSON.stringify(obstacles));
  if (job) form.append("job", job);

  const res = await fetch(`${API_BASE}/api/pack/image`, {
    method: "POST",
    body: form,
    signal,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Packing failed");
  }
  return data;
}

// A name for one run, so Stop has something to point at. Random rather than a
// counter because the server keys its registry on it and two tabs would
// otherwise both call their run "1" -- and cancel each other's.
export function newJobId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `job-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Ask the server to stop a run. The answer says whether there was still one to
// stop, which the caller does not act on: a run that finished on its own in the
// meantime needs nothing done about it.
export async function cancelRun(job) {
  const res = await fetch(`${API_BASE}/api/cancel/${job}`, { method: "POST" });
  return res.ok ? res.json() : { cancelled: false };
}
