/** Entry point of the admin panel. */
import app from './src/app.js';
import { env } from './src/config/env.js';
import { connectDatabase, disconnectDatabase } from './src/config/database.js';

try {
  await connectDatabase();
} catch (error) {
  // Never echo the connection string: it holds the database password.
  console.error(`Cannot connect to MongoDB: ${error.message.split(env.mongoUri).join('***')}`);
  console.error('Check MONGODB_URI, and in Atlas that this machine\'s IP address is allowed under Network Access.');
  process.exit(1);
}

const server = app.listen(env.port, (error) => {
  if (error) throw error;
  console.log(`Panel on http://localhost:${server.address().port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await disconnectDatabase();
    process.exit(0);
  });
}
