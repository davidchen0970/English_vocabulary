import { run } from './tests/harness.mjs';

import './tests/store.mjs';
import './tests/review.mjs';
import './tests/ui.mjs';
import './tests/contract.mjs';
import './tests/commit-msg.mjs';
import './tests/repo.mjs';

await run();
