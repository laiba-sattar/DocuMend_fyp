/**
 * vaultSetup.js — the steps a person takes to turn encrypted sync on, unlock
 * it on a new device, and lock it again. The Settings card and the unlock
 * dialog only call these.
 *
 * Opening the vault also protects this browser: the text stored here is sealed
 * with the same key (storage/atRest.js). A copy of the locked key is kept in
 * this browser so that the password also works with no connection.
 */
import { api } from '../api/client';
import { createVault, unlockWithPassphrase, unlockWithRecoveryCode } from '../storage/vault';
import { setVaultKey, getVaultKey, clearVaultKey } from '../storage/vaultSession';
import { giveBackText, localVault, rememberVault, sealStoredText } from '../storage/atRest';
import { logEvent } from '../storage/auditLog';
import { startBlobSync } from './blobs';
import { afterClaimed } from './metadata';
import { startSharing } from '../share/sharedDocs';

const MIN_PASSPHRASE = 12;

const unreachable = (error) => error?.code === 'offline' || (error?.status ?? 0) >= 500;

const sealOwnText = () => sealStoredText().catch((error) => console.error('[vault] some text is not encrypted yet:', error.message));
afterClaimed(sealOwnText);

/**
 * What every way of opening the vault does next: encrypt whatever this account
 * still has plain in this browser, then exchange copies with the account.
 * Neither is waited for, and a failure leaves everything as it was, to be
 * tried again at the next unlock.
 */
export async function afterUnlock() {
  try {
    if (!(await localVault())) await rememberVault((await api.getVault()).vault);
  } catch { /* no connection: kept at the next unlock */ }
  await sealOwnText();
  await giveBackText().catch((error) => console.error('[vault] some text was not given back:', error.message));
  await startBlobSync().catch(() => {});
  startSharing();
}

/**
 * 'none'     nothing set up on this account yet
 * 'locked'   set up on the account, but this device has not unlocked it
 * 'unlocked' this device can read and write encrypted copies
 */
export async function vaultStatus() {
  if (getVaultKey()) return 'unlocked';
  if (await localVault()) return 'locked';
  try {
    await api.getVault();
    return 'locked';
  } catch (error) {
    if (error?.status === 404) return 'none';
    throw error;
  }
}

/**
 * Creates the vault and returns the recovery code, which the caller must show
 * once. Refuses if the account already has a vault: replacing it would make
 * every encrypted copy on the other devices unreadable.
 */
export async function setUpSync(passphrase) {
  if (passphrase.length < MIN_PASSPHRASE) {
    throw new Error(`Use a password of at least ${MIN_PASSPHRASE} characters.`);
  }
  if ((await vaultStatus()) !== 'none') {
    throw new Error('Sync is already set up for this account.');
  }
  const { recoveryCode, record } = await createVault(passphrase);
  await api.saveVault(record);
  await rememberVault(record);
  setVaultKey(await unlockWithPassphrase(record, passphrase));
  logEvent('protect-on');
  afterUnlock();
  return recoveryCode;
}

/** The account's locked key: from the server, or this browser's copy when the server cannot be asked. */
async function lockedKey() {
  try {
    const { vault } = await api.getVault();
    await rememberVault(vault);
    return vault;
  } catch (error) {
    const local = unreachable(error) || error?.status === 404 ? await localVault() : null;
    if (local) return local;
    if (error?.status === 404) throw new Error('These documents were locked by another account. Sign in to that account to open them.');
    throw error;
  }
}

/**
 * Unlocks this device with the passphrase, or with the recovery code when
 * `recovery` is true. Every error it throws can be shown to the reader.
 */
export async function unlockSync(secret, { recovery = false } = {}) {
  const vault = await lockedKey();
  let key;
  try {
    key = recovery
      ? await unlockWithRecoveryCode(vault, secret)
      : await unlockWithPassphrase(vault, secret);
  } catch (error) {
    if (recovery && error?.message?.includes('right format')) throw new Error('That backup code is not in the right format.');
    throw new Error(recovery ? "That backup code didn't work." : "That password didn't work.");
  }
  setVaultKey(key);
  logEvent('unlock');
  afterUnlock();
}

export function lockSync() {
  clearVaultKey();
  logEvent('lock');
}
