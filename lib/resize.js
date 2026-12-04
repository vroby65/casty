// Keep at most one resize waiting in the shared view queue.
export function coalesceResize(enqueue, resize) {
  let queued = false;

  return () => {
    if (queued) return;
    queued = true;
    enqueue(() => {
      // Read the current geometry when this job runs. A resize during this
      // run may need one follow-up, ordered after any already queued tab work.
      queued = false;
      return resize();
    });
  };
}
