// EXPERIMENTAL, DENY-ALL INTERCEPTION. This is not a sandbox or an execution
// authorization mechanism. It must not be used to enable portal execution.
//
// This hook substitutes an empty registry when the unmodified CLI agent loop
// imports its registry. It is only meaningful when installed at startup in a
// *fresh, dedicated process*, before any CLI modules have been imported. A
// Node loader hook is not an OS isolation boundary: direct filesystem/network
// access, other module paths, native code and other escape paths are not
// contained. The server deliberately does not import this module.
import { registerHooks } from 'node:module';

const registryURL = new URL('../../src/tools/registry.ts', import.meta.url).href;
const source = `
export function register() { throw new Error('Web agent tools are disabled'); }
export function getTool() { return undefined; }
export function allTools() { return []; }
export function toolCatalogue() { return ''; }
`;
const deniedRegistryURL = `data:text/javascript,${encodeURIComponent(source)}`;

/** Install before loading any CLI module, in a fresh isolated process only. */
export function installDenyAgentTools() {
  if (typeof registerHooks !== 'function') throw new Error('Node module hooks are unavailable');
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      // Query strings/fragments create distinct ESM identities; do not let one
      // bypass the substitution. A CLI change introducing another registry or
      // dispatcher still needs review; this hook cannot protect that path.
      const url = new URL(resolved.url);
      url.search = ''; url.hash = '';
      return url.href === registryURL ? {url:deniedRegistryURL,shortCircuit:true} : resolved;
    },
  });
}
