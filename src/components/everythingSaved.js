/**
 * everythingSaved.js — before something that ends the page's work: a reload for
 * a new version, or logging out.
 *
 * A page asked whether it can be left (`beforeunload`) saves what it holds.
 * This asks until none objects, for at most five seconds, and answers whether
 * everything was saved.
 */
export async function everythingSaved() {
  const mayLeave = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  for (let tries = 0; tries < 25; tries += 1) {
    if (mayLeave()) return true;
    await new Promise((resolve) => { window.setTimeout(resolve, 200); });
  }
  return mayLeave();
}
