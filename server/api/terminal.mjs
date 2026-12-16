import { createServer } from 'node:http';

// Vercel dispatches upgrades to a Node HTTP server. Hand the original socket
// and cookie headers to Fastify so the usual origin and session checks run.
const server = createServer((req, res) => res.writeHead(426).end());
server.on('upgrade', async (req, socket, head) => {
  try {
    const url = new URL(req.url, 'https://localhost');
    const id = url.pathname.match(/^\/ws\/([^/]+)$/)?.[1] || url.searchParams.get('pane');
    if (!/^[a-f0-9-]{36}$/.test(id)) return socket.destroy();
    req.url = '/ws/' + id;
    const { getApiServer } = await import('../src/server.js');
    const api = await getApiServer();
    if (!socket.destroyed) api.emit('upgrade', req, socket, head);
  } catch { socket.destroy(); }
});
export default server;
