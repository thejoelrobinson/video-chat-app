import logger from '../utils/logger.js';

const FRAGMENT_SIZE = 16 * 1024; // 16KB fragments

/**
 * Calculate total number of fragments needed for a blob
 * @param {number} blobSize - Size of blob in bytes
 * @param {number} fragmentSize - Size of each fragment in bytes
 * @returns {number} Total number of fragments
 */
function calculateTotalFragments(blobSize, fragmentSize = FRAGMENT_SIZE) {
  return Math.ceil(blobSize / fragmentSize);
}

/**
 * Fragment a Blob into 16KB ArrayBuffers
 * Returns an async generator that yields ArrayBuffer chunks
 * @param {Blob} blob - Blob to fragment
 * @param {number} fragmentSize - Size of each fragment (default 16KB)
 * @yields {ArrayBuffer} 16KB fragment
 */
async function* fragmentBlob(blob, fragmentSize = FRAGMENT_SIZE) {
  const arrayBuffer = await blob.arrayBuffer();
  const totalSize = arrayBuffer.byteLength;
  const totalFragments = calculateTotalFragments(totalSize, fragmentSize);

  logger.info('Fragmenting blob: ' + totalSize + ' bytes into ' + totalFragments + ' fragments');

  for (let i = 0; i < totalFragments; i++) {
    const start = i * fragmentSize;
    const end = Math.min(start + fragmentSize, totalSize);
    const fragment = arrayBuffer.slice(start, end);
    yield fragment;
  }

  logger.info('Blob fragmentation complete');
}

/**
 * Reassemble ArrayBuffer fragments back into a single ArrayBuffer
 * @param {ArrayBuffer[]} fragments - Array of ArrayBuffer fragments
 * @returns {ArrayBuffer} Concatenated ArrayBuffer
 */
function reassembleFragments(fragments) {
  if (fragments.length === 0) {
    return new ArrayBuffer(0);
  }

  const totalLength = fragments.reduce((sum, buf) => sum + buf.byteLength, 0);
  const result = new Uint8Array(totalLength);

  let offset = 0;
  for (const fragment of fragments) {
    result.set(new Uint8Array(fragment), offset);
    offset += fragment.byteLength;
  }

  logger.info('Reassembled ' + fragments.length + ' fragments into ' + totalLength + ' bytes');
  return result.buffer;
}

export {
  FRAGMENT_SIZE,
  calculateTotalFragments,
  fragmentBlob,
  reassembleFragments
};
