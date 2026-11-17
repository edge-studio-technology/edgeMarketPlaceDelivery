// The check in front of every file and stream route of the publisher's delivery service (the seller boundary).
// Access is verified where the data is served, not only on the marketplace website (TC-FR16-03, TC-FR17-02).
// The service never decides access itself: it asks the marketplace for every request, and fails closed.
// (Moved here from the marketplace repository, where it was src/publisher/deliveryGuard.ts.)

import type express from 'express';

// The three calls a delivery service makes to the marketplace (see src/marketplace.ts for the real client).
export interface Marketplace {
  // POST /api/delivery/check: may this credential access this listing right now?
  check(body: { token: string; listingId: string }): Promise<{ decision: string; reason: string }>;
  // POST /api/delivery/confirm: the file was delivered in full (the sale becomes "earned").
  confirm(token: string): Promise<void>;
  // POST /api/delivery/errors: a delivery failed, and why.
  reportError(token: string, reason: string): Promise<void>;
}

// The credential arrives as "Authorization: Bearer <token>" or, for plain download links, as ?token=<token>.
export function credentialOf(req: express.Request): string | undefined {
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  return bearer ?? (typeof req.query.token === 'string' ? req.query.token : undefined);
}

// A request that passed the guard carries the credential it was allowed with.
export type GuardedRequest = express.Request & { credential?: string };

export function deliveryGuard(opts: { marketplace: Pick<Marketplace, 'check'>; listingId: (req: express.Request) => string }): express.RequestHandler {
  return (req: GuardedRequest, res, next) => {
    const token = credentialOf(req);
    if (!token) return res.status(401).json({ error: 'credential_required' });
    opts.marketplace.check({ token, listingId: opts.listingId(req) }).then(
      (r) => {
        if (r.decision !== 'ALLOW') return res.status(403).json({ error: 'access_denied', reason: r.reason });
        req.credential = token;
        next();
      },
      () => res.status(503).json({ error: 'cannot_verify_access' }), // the marketplace cannot be asked: nobody gets in
    );
  };
}
