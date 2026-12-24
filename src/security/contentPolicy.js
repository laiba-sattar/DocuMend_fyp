/**
 * contentPolicy.js — what the pages may load, run and talk to.
 *
 * vite.config.js puts these rules in index.html when the site is built. If code
 * ever got into a page, through a document or a package, the browser would not
 * run it, and it could not send anything to an address that is not listed here.
 *
 * The workers have no such rules: the optional model and the online reference
 * check, which run there, load from elsewhere once a person switches them on.
 */
const originOf = (address) => new URL(address).origin;

export function contentPolicy(apiAddress, signInDomain) {
  const api = originOf(apiAddress);
  const signIn = signInDomain ? [`https://${signInDomain}`] : [];
  return Object.entries({
    'default-src': ["'self'"],
    'script-src': ["'self'", "'wasm-unsafe-eval'", 'https://apis.google.com'], // the engine, and the Google sign-in window
    'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], // colours and widths a writer chooses are inline
    'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
    'img-src': ["'self'", 'data:', 'blob:'],
    'connect-src': ["'self'", api, api.replace(/^http/, 'ws'), 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com'],
    'frame-src': ["'self'", ...signIn],
    'worker-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  }).map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ');
}
