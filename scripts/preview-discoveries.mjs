// Serve the exported files directly, independent of Next.js and host-based rewrites.
const root = new URL('../public/discoveries/', import.meta.url);
const files = new Map();
for (const path of new Bun.Glob('**/*').scanSync({ cwd: root.pathname, onlyFiles: true })) {
  files.set('/' + path, Bun.file(new URL(path, root)));
}

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 3010,
  fetch(request) {
    const { pathname } = new URL(request.url);
    const file = files.get(
      pathname === '/' || /^\/[a-z0-9-]+$/i.test(pathname) ? '/index.html' : pathname
    );
    return file ? new Response(file) : new Response('Not found', { status: 404 });
  },
});
console.log('Worldwide Discoveries', server.url.href);
