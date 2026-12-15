import { defineConfig } from 'vite';
import fs from 'node:fs';

export default defineConfig({
  plugins: [{
    name: 'pick-logger',
    configureServer(server) {
      server.middlewares.use('/__pick', (req, res) => {
        let body = '';
        req.on('data', c => body += c);
        req.on('end', () => {
          fs.appendFileSync('picks.log', body + '\n---\n');
          res.end('ok');
        });
      });
    },
  }],
});
