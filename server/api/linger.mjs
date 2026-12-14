// Keep the Vercel function separate from the Fastify application factory.
// Load the API after Vercel has resolved this module's single default export.
export default async function linger(req, res) {
  const { default: handle } = await import('../src/server.js');
  return handle(req, res);
}
