/** Create panel/.env with random secrets. Never overwrites an existing file. */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../.env', import.meta.url));
const random = (bytes) => randomBytes(bytes).toString('hex');
try {
  writeFileSync(
    file,
    `# MongoDB Atlas: Connect > Drivers, then put your database password in the string\nMONGODB_URI=\nADMIN_PASSWORD=${random(12)}\nSESSION_SECRET=${random(32)}\nAGENT_KEY=${random(32)}\nPORT=8080\n`,
    { flag: 'wx', mode: 0o600 },
  );
  console.log(`Created ${file}. Open it, paste your MONGODB_URI, and note your password and agent key.`);
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log(`${file} already exists; left unchanged.`);
}
