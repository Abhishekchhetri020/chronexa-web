export function runWasm(page, school, options) {
  return page.evaluate(({ school, options }) => new Promise((resolve, reject) => {
    const worker = new Worker("/js/solver/wasm/cp_sat_worker.js", { type: "module" });
    const timeout = setTimeout(() => finish(reject, new Error("watchdog")), 400000);
    function finish(callback, value) {
      clearTimeout(timeout);
      worker.terminate();
      callback(value);
    }
    worker.onerror = e => finish(reject, new Error(e.message));
    worker.onmessage = ({ data }) => {
      if (data.type === "done") finish(resolve, data.result);
      if (data.type === "error") finish(reject, new Error(data.message));
    };
    worker.postMessage({ type: "solve", school, options });
  }), { school, options });
}
