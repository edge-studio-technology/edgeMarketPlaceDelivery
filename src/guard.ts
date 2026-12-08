// The check in front of every file and stream route of the publisher's delivery service (the seller boundary).
// Access is verified where the data is served, not only on the marketplace website (TC-FR16-03, TC-FR17-02).
// The service never decides access itself: it asks the marketplace for every request, and fails closed.
// (Moved here from the marketplace repository, where it was src/publisher/deliveryGuard.ts.)

import type express from 'express';

// The three calls a delivery service makes to the marketplace (see src/marketplace.ts for the real client).
export interface Marketplace {
  // POST /api/delivery/check: may this credential access this listing right now?
  // sellerId is sent by the relay only: the seller it is about to hand the request to. The marketplace refuses
  // if the listing belongs to someone else.
  check(body: { token: string; listingId: string; sellerId?: string }): Promise<{ decision: string; reason: string }>;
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

// How often a running stream's entitlement is asked about again. Configurable downwards only: never more than
// 30 s, so that with the marketplace's own propagation a revoked buyer is cut off within 60 s (D-04).
export const recheckInterval = (ms?: number) => Math.min(ms && ms > 0 ? ms : 30_000, 30_000);

// A request that passed the guard carries the credential it was allowed with.
export type GuardedRequest = express.Request & { credential?: string };

export function deliveryGuard(opts: { marketplace: Pick<Marketplace, 'check'>; listingId: (req: express.Request) => string }): express.RequestHandler {
  return (req: GuardedRequest, res, next) => {
    const token = credentialOf(req);
    if (!token) return res.status(401).json({ error: 'credential_required' });
    opts.marketplace.check({ token, listingId: opts.listingId(req) }).then(
      (r) => {
        // The buyer may have left while the marketplace was being asked: then there is nobody to serve, and
        // starting anything now would never be cleaned up.
        if (res.destroyed || req.socket.destroyed) return;
        if (r.decision !== 'ALLOW') return res.status(403).json({ error: 'access_denied', reason: r.reason });
        req.credential = token;
        next();
      },
      () => res.status(503).json({ error: 'cannot_verify_access' }), // the marketplace cannot be asked: nobody gets in
    );
  };
}

// A21: a file is saved under the name in the buyer's own link (?name=, set by the marketplace from the listing).
// Only plain characters are accepted, so nothing can break out of the header; anything else saves the file unnamed.
const SAFE_NAME = /^[A-Za-z0-9_()][A-Za-z0-9 _().-]{0,99}$/;
export function attachmentFor(name: unknown): string {
  return typeof name === 'string' && SAFE_NAME.test(name) ? `attachment; filename="${name}"` : 'attachment';
}
