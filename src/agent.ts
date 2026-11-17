// The seller-side agent for the relay path (see src/relay.ts). It runs next to the publisher delivery service on
// the seller's machine, connects OUT to the relay, waits for buyers' requests, fetches each from the local
// delivery service and uploads the answer to the relay as a stream. Nothing is held: the local response body is
// handed to the upload as it arrives. The local service still runs its own entitlement check with the buyer's
// credential, so access is enforced at the relay and again at the seller.

interface AgentJob { id: string; path: string; token: string; headers: Record<string, string> }
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'x-content-sha3-256', 'cache-control'];

export async function runAgent(opts: {
  relayUrl: string; // the relay, reached over HTTPS in a deployment
  publisherId: string;
  secret: string; // this publisher's relay secret
  localOrigin: string; // the publisher delivery service on this machine, e.g. http://127.0.0.1:8443
  signal?: AbortSignal; // stops the agent
}) {
  const auth = { Authorization: `Bearer ${opts.secret}`, 'X-Publisher': opts.publisherId };
  const stopped = () => opts.signal?.aborted === true;

  // One buyer request: fetch locally, upload the body to the relay as it is produced.
  async function serve(job: AgentJob) {
    let local: Response;
    try {
      local = await fetch(`${opts.localOrigin}${job.path}`, {
        // X-Forwarded-Proto: the buyer's connection to the relay is TLS, which the local service requires.
        headers: { Authorization: `Bearer ${job.token}`, 'X-Forwarded-Proto': 'https', ...job.headers },
      });
    } catch {
      local = new Response(JSON.stringify({ error: 'delivery_service_unreachable' }), { status: 502, headers: { 'content-type': 'application/json' } });
    }
    const headers: Record<string, string> = {};
    for (const h of PASS_HEADERS) { const v = local.headers.get(h); if (v !== null) headers[h] = v; }
    await fetch(`${opts.relayUrl}/agent/respond/${job.id}`, {
      // Stopping the agent stops the upload; the upload then releases the local response, which ends the local request.
      method: 'POST', body: local.body, signal: opts.signal,
      // duplex: the body is a stream that is sent while it is still being read.
      ...({ duplex: 'half' } as object),
      headers: { ...auth, 'X-Relay-Status': String(local.status), 'X-Relay-Headers': JSON.stringify(headers) },
    }).catch(() => {
      // The buyer or the relay went away. The failed upload has already released the local response body
      // (which closes the local connection), so there is nothing left to stop here.
      local.body?.cancel().catch(() => {});
    });
  }

  // Wait for work, hand each job off without waiting for it to finish, wait again.
  while (!stopped()) {
    try {
      const res = await fetch(`${opts.relayUrl}/agent/poll`, { headers: auth, signal: opts.signal });
      if (res.status === 200) serve(await res.json() as AgentJob).catch(() => {}); // one failed job must not stop the agent
      else if (res.status !== 204) await new Promise((r) => setTimeout(r, 1000)); // refused or relay fault: do not spin
    } catch {
      if (!stopped()) await new Promise((r) => setTimeout(r, 1000)); // relay unreachable: try again shortly
    }
  }
}
