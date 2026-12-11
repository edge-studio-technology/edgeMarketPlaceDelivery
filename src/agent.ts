// The seller-side agent for the relay path (see src/relay.ts). It runs next to the publisher delivery service on
// the seller's machine, connects OUT to the relay, waits for buyers' requests, fetches each from the local
// delivery service and uploads the answer to the relay as a stream. Nothing is held: the local response body is
// handed to the upload as it arrives. The local service still runs its own entitlement check with the buyer's
// credential, so access is enforced at the relay and again at the seller.
// When the relay reports that the buyer received a file in full, the agent tells the local service
// (POST /relay-ack/<job>); only then does that delivery count (see src/publisher.ts).

interface AgentJob { id: string; path: string; token: string; headers: Record<string, string> }
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'x-content-sha3-256'];
const JOB_PATH = /^\/(files|streams)\/[^/?#]+$/; // the only local addresses a job may name
const JOB_ID = /^[0-9a-f-]{36}$/;

// What the agent last heard from the relay. "refused" means the relay rejected this publisher's id or secret.
export type RelayState = 'connected' | 'refused' | 'unreachable';

export async function runAgent(opts: {
  relayUrl: string; // the relay, reached over HTTPS in a deployment
  publisherId: string;
  secret: string; // this publisher's relay secret
  localOrigin: string; // the publisher delivery service on this machine, e.g. http://127.0.0.1:8443
  localSecret?: string; // the delivery service's relaySecret, so it knows these requests come through the relay
  pollTimeoutMs?: number; // give up on a poll that got no answer at all (default 40 s) and connect again
  signal?: AbortSignal; // stops the agent
  onState?: (state: RelayState) => void; // called when the state changes, not on every poll
}) {
  const auth = { Authorization: `Bearer ${opts.secret}`, 'X-Publisher': opts.publisherId };
  const stopped = () => opts.signal?.aborted === true;
  const either = (...signals: (AbortSignal | undefined)[]) => AbortSignal.any(signals.filter((s): s is AbortSignal => s !== undefined));
  const relayHeaders: Record<string, string> = opts.localSecret ? { 'X-Relay-Secret': opts.localSecret } : {};
  let state: RelayState | null = null;
  const report = (next: RelayState) => { if (next !== state) { state = next; opts.onState?.(next); } };

  // One buyer request: fetch locally, upload the body to the relay as it is produced.
  async function serve(job: AgentJob) {
    if (!JOB_ID.test(job.id) || !JOB_PATH.test(job.path)) return; // not something this agent fetches
    const local = new AbortController(); // ends the local request when the relay or the buyer has gone
    let res: Response;
    try {
      res = await fetch(`${opts.localOrigin}${job.path}`, {
        // X-Forwarded-Proto: the buyer's connection to the relay is TLS, which the local service requires
        // (it believes this header only from this machine).
        headers: { Authorization: `Bearer ${job.token}`, 'X-Forwarded-Proto': 'https', 'X-Relay-Job': job.id, ...relayHeaders, ...job.headers },
        signal: either(local.signal, opts.signal),
      });
    } catch {
      res = new Response(JSON.stringify({ error: 'delivery_service_unreachable' }), { status: 502, headers: { 'content-type': 'application/json' } });
    }
    const headers: Record<string, string> = {};
    for (const h of PASS_HEADERS) { const v = res.headers.get(h); if (v !== null) headers[h] = v; }
    // The local body is passed through a pipe this function controls, so the local request can be ended
    // cleanly whatever the upload does.
    const pipe = new TransformStream<Uint8Array, Uint8Array>();
    void res.body?.pipeTo(pipe.writable, { signal: local.signal }).catch(() => {});
    if (!res.body) void pipe.writable.close().catch(() => {});
    let relayed = false;
    try {
      const up = await fetch(`${opts.relayUrl}/agent/respond/${job.id}`, {
        method: 'POST', body: pipe.readable, signal: opts.signal,
        ...({ duplex: 'half' } as object), // the body is a stream that is sent while it is still being read
        headers: { ...auth, 'X-Relay-Status': String(res.status), 'X-Relay-Headers': JSON.stringify(headers) },
      });
      // Every answer body is read or cancelled: Node's fetch (undici, seen on 24.22) crashes the process with an
      // internal assertion when a socket closes under a body that was left unread.
      relayed = up.ok ? (await up.json().catch(() => ({})) as { relayed?: boolean }).relayed === true : (await up.body?.cancel().catch(() => {}), false);
    } catch { /* the relay or the buyer went away */ }
    local.abort(); // nothing more to send: release the local response if it is still open
    // The buyer has the whole file: let the delivery service count it.
    if (relayed && job.path.startsWith('/files/') && res.status >= 200 && res.status < 300) {
      await fetch(`${opts.localOrigin}/relay-ack/${job.id}`, { method: 'POST', headers: { 'X-Forwarded-Proto': 'https', ...relayHeaders } }).then((r) => r.body?.cancel()).catch(() => {});
    }
  }

  // Wait for work, hand each job off without waiting for it to finish, wait again.
  while (!stopped()) {
    try {
      // A poll that gets no answer at all (the connection died silently) is abandoned and started again.
      const res = await fetch(`${opts.relayUrl}/agent/poll`, { headers: auth, signal: either(opts.signal, AbortSignal.timeout(opts.pollTimeoutMs ?? 40_000)) });
      report(res.status === 200 || res.status === 204 ? 'connected' : res.status === 401 || res.status === 403 ? 'refused' : 'unreachable');
      if (res.status === 200) serve(await res.json() as AgentJob).catch(() => {}); // one failed job must not stop the agent
      else {
        await res.body?.cancel().catch(() => {}); // never leave an answer unread (see above)
        if (res.status !== 204) await new Promise((r) => setTimeout(r, 1000)); // refused or relay fault: do not spin
      }
    } catch {
      if (stopped()) break;
      report('unreachable');
      await new Promise((r) => setTimeout(r, 1000)); // relay unreachable: try again shortly
    }
  }
}
