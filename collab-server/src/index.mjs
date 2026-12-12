import { createCollabServer, createHttpPersistenceAdapter } from './server.mjs';

const port = Number(process.env.COLLAB_PORT || 8001);
const host = process.env.COLLAB_HOST || '127.0.0.1';
const ticketSecret =
  process.env.COLLAB_TICKET_SECRET || 'dev-collab-ticket-secret-change-in-prod';
const internalSecret =
  process.env.INTERNAL_API_SECRET || 'dev-internal-collab-secret-change-in-prod';
const apiBaseUrl = process.env.BACKEND_INTERNAL_URL || 'http://127.0.0.1:8000';
const maxMessageBytes = Number(process.env.MAX_WS_FRAME_BYTES || 512 * 1024);
const snapshotIntervalMs = Number(process.env.SNAPSHOT_INTERVAL_MS || 30_000);
const allowedOrigins = (
  process.env.ALLOWED_ORIGINS ||
  'http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000'
)
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const persistence = createHttpPersistenceAdapter({ apiBaseUrl, internalSecret });
const collab = createCollabServer({
  ticketSecret,
  internalSecret,
  persistence,
  allowedOrigins,
  maxMessageBytes,
  snapshotIntervalMs,
});

collab.listen(port, host).then((boundPort) => {
  console.log(
    JSON.stringify({
      event: 'collab_server_listening',
      host,
      port: boundPort,
      api_base_url: apiBaseUrl,
    })
  );
});

const shutdown = async () => {
  await collab.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
