// Builds the downloadable laptop script: one file with the server address and
// access code filled in, so it runs with plain Node.js and nothing else.
import engine from './engine.mjs?raw'
import report from './report.mjs?raw'
import cli from './cli.mjs?raw'

// Everything ends up in one file, so imports between the modules and `export`
// go away. Top-level names must therefore be unique across the three modules.
function inline(source: string) {
  return source.replace(/^import .* from '\.\/.*'\n/gm, '').replace(/^export /gm, '')
}

export function buildScript(config: { baseUrl: string, code: string, key: string, lang: string }) {
  // The imports of cli.mjs have to come first in a readable file; ESM hoists them anyway.
  return `#!/usr/bin/env node
// Ask Away! load test for event ${config.code}
//
//   node ${scriptName(config.code)}
//
// 🔒 Contains a secret access code. Don't share this file. It stops working as
// soon as the load test is deleted, or after 24 hours.

${inline(cli)}
${inline(engine)}
${inline(report)}
process.exit(await runCli(${JSON.stringify(config, null, 2)}))
`
}

export function scriptName(code: string) {
  return `askaway-loadtest-${code}.mjs`
}
