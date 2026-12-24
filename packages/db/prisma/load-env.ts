import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Loads the repo's .env for the commands run by hand (migrations, the seed), which
 * nothing else loads it for. A variable that is already set wins.
 */
const file = join(__dirname, '../../../.env');
if (existsSync(file)) process.loadEnvFile(file);
