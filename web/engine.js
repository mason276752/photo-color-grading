// The page's side of the worker: LightCraft commands go out in order, renders are coalesced.
//
// Commands are queued and sent as one batch together with the render requests of every view on
// screen. While a batch is being worked on, new commands wait; the next batch takes them all, so a
// fast slider drag never piles up renders. Consecutive changes of the same thing (one slider, one
// mask handle) collapse into the last, or are merged (targeted adjustment deltas add up).

export class Engine {
  constructor({ build, onState, onFrames, onError, onCrash, views }) {
    this.build = build;
    this.onState = onState;
    this.onFrames = onFrames;
    this.onError = onError;
    this.onCrash = onCrash;
    this.views = views; // () => [render request with a `key`]
    this.pending = [];
    this.dirty = false;
    this.inFlight = false;
    this.interacting = 0;
    this.seq = 0;
    this.waiting = new Map();
  }

  start() {
    this.worker = new Worker(new URL(`./worker.js${this.build ? `?v=${this.build}` : ''}`, import.meta.url), { type: 'module' });
    this.inFlight = false;
    this.pending = [];
    this.interacting = 0;
    this.ready = new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    this.worker.onmessage = (e) => this.message(e.data);
    this.worker.onerror = (e) => this.readyReject(new Error(e.message || 'worker failed'));
    this.worker.postMessage({ type: 'init' });
    return this.ready;
  }

  message(m) {
    switch (m.type) {
      case 'ready':
        this.readyResolve(m.catalog);
        return;
      case 'opened':
        this.inFlight = false;
        this.settle('open', { state: m.state, decodedBy: m.decodedBy });
        return;
      case 'batch': {
        this.inFlight = false;
        const batch = this.waiting.get(m.seq) || [];
        this.waiting.delete(m.seq);
        batch.forEach((c, i) => {
          const r = m.results[i];
          if (r?.error != null) {
            if (!c.quiet) this.onError(r.error);
            c.reject?.(r.error);
          } else c.resolve?.(r?.ok);
        });
        this.onState(m.state);
        if (m.frames.length) this.onFrames(m.frames);
        for (const f of m.failed || []) this.onError(f);
        this.flush();
        return;
      }
      case 'exported':
        this.settle('export', m);
        return;
      case 'error':
        this.inFlight = false;
        if (m.where === 'init') this.readyReject(new Error(m.message));
        else if (m.where === 'open' || m.where === 'export') this.fail(m.where, m.message);
        else this.onError(m.message);
        this.flush();
        return;
      case 'crashed':
        this.fail('open', m.message);
        this.fail('export', m.message);
        this.worker.terminate();
        this.onCrash(m.message);
        return;
    }
  }

  settle(kind, value) {
    const w = this.waiting.get(kind);
    this.waiting.delete(kind);
    w?.resolve(value);
    this.flush();
  }

  fail(kind, message) {
    const w = this.waiting.get(kind);
    this.waiting.delete(kind);
    w?.reject(new Error(message));
  }

  // Open a photo; resolves with {state, decodedBy}. `browser`: decode with the browser's decoder
  // straight away (after LightCraft's took the worker down on this file).
  open(name, bytes, { browser = false } = {}) {
    this.pending = [];
    this.interacting = 0;
    return new Promise((resolve, reject) => {
      this.waiting.set('open', { resolve, reject });
      this.worker.postMessage({ type: 'open', name, bytes, browser }, [bytes]);
    });
  }

  export(options) {
    return new Promise((resolve, reject) => {
      this.waiting.set('export', { resolve, reject });
      this.worker.postMessage({ type: 'export', options });
    });
  }

  // Queue a LightCraft command. `slot`: a later command with the same slot replaces this one while
  // both wait (only the last slider value matters); `merge(prev, next)` combines them instead.
  // Resolves with the command's result.
  run(id, params = {}, { slot, merge, quiet } = {}) {
    return new Promise((resolve, reject) => {
      const cmd = { id, params, slot, merge, quiet, resolve, reject };
      const last = this.pending[this.pending.length - 1];
      if (slot && last && last.slot === slot) {
        if (merge) cmd.params = merge(last.params, params);
        last.resolve = undefined;
        this.pending[this.pending.length - 1] = cmd;
      } else {
        this.pending.push(cmd);
      }
      this.schedule();
    });
  }

  // A drag: everything until `end` is one undo step, and renders are drafts meanwhile.
  begin(label) {
    this.interacting++;
    return this.run('develop.beginInteraction', { label }, { quiet: true });
  }

  end() {
    this.interacting = Math.max(0, this.interacting - 1);
    return this.run('develop.endInteraction', {}, { quiet: true });
  }

  // The views changed (resized, zoomed, another layout): render again.
  invalidate() {
    this.dirty = true;
    this.schedule();
  }

  schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.flush();
    });
  }

  flush() {
    if (this.inFlight || this.waiting.has('open') || this.waiting.has('export')) return;
    if (!this.pending.length && !this.dirty) return;
    const commands = this.pending;
    this.pending = [];
    this.dirty = false;
    const views = (this.views() || []).map((v) => ({ ...v, draft: v.draft ?? this.interacting > 0 }));
    const seq = ++this.seq;
    this.waiting.set(seq, commands);
    this.inFlight = true;
    this.worker.postMessage({ type: 'batch', seq, commands: commands.map(({ id, params }) => ({ id, params })), views });
  }
}
