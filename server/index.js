// Entry point: open the database, build the app, listen.
import { config } from './config.js';
import { openDatabase } from './db.js';
import { createApp } from './app.js';

const db = openDatabase(config.dataDir, {
  seedDemo: config.seedDemo,
  demoPassword: config.demoPassword,
  demoPin: config.demoPin,
  savedPapersDir: config.savedPapersDir,
});
const { app, services } = createApp(db, config);

const server = app.listen(config.port, () => {
  console.log(`Scribe Voice is running on http://localhost:${config.port}`);
  console.log(`Database: ${config.dataDir}`);
  console.log(`Smart mode (Wispr): ${services.wispr.enabled ? 'configured (unverified)' : 'off'}`);
  if (config.seedDemo) console.log('Demo logins: helper / teacher  (password and PIN: see README)');
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
