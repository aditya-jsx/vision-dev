// Starter for backend projects. `npm run dev` must start a server so the preview has something to show.
const INDEX_JS = `import { createServer } from "node:http";

const PORT = 3000;

const html = \`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Node Server</title>
  </head>
  <body style="font-family: system-ui, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0;">
    <p>Server is running.</p>
  </body>
</html>\`;

createServer((req, res) => {
  if (req.url === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true }));
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
}).listen(PORT, () => console.log(\`Server listening on http://localhost:\${PORT}\`));
`;

const PACKAGE_JSON = `{
  "name": "node-starter",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "node index.js",
    "start": "node index.js"
  }
}
`;

export const NODE_PROMPT = `<visionArtifact id="project-import" title="Project Files"><visionAction type="file" filePath="index.js">${INDEX_JS}</visionAction><visionAction type="file" filePath="package.json">${PACKAGE_JSON}</visionAction></visionArtifact>`;
