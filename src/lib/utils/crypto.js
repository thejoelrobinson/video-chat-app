import logger from './logger.js';

export async function calculateSHA256(blob) {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  } catch (error) {
    logger.error('SHA-256 failed', error);
    throw error;
  }
}

export async function verifySHA256(blob, expectedHash) {
  const actualHash = await calculateSHA256(blob);
  return actualHash === expectedHash;
}
