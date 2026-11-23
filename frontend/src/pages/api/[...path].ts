/**
 * Single-deployment bridge: serves the Express backend (../backend) from inside
 * the Next.js app, so one AWS Amplify app hosts both frontend and API.
 *
 * Every /api/* request (and /.well-known/*, via the rewrite in next.config.ts)
 * is handed to the existing Express app unchanged. Local development still runs
 * the backend separately on :5001; this route is only hit when the frontend is
 * configured with NEXT_PUBLIC_API_URL=/api.
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import app from '../../../../backend/src/index';

export const config = {
  api: {
    bodyParser: false, // Express parses the body itself (express.json)
    externalResolver: true, // Express sends the response, not Next
    responseLimit: false,
  },
};

// Prefix used by the /.well-known rewrite in next.config.ts.
const WELL_KNOWN_PREFIX = '/api/__well-known';

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.url?.startsWith(WELL_KNOWN_PREFIX)) {
    req.url = '/.well-known' + req.url.slice(WELL_KNOWN_PREFIX.length);
  }
  return new Promise<void>((resolve) => {
    res.on('finish', resolve);
    res.on('close', resolve);
    app(req as any, res as any);
  });
}
