const stableIdentityHash = (value: string, seed: number): string => {
  let hash = seed;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};

export const identityDigest = (identity: string): string =>
  stableIdentityHash(identity, 0x811c9dc5) +
  stableIdentityHash(identity, 0x9e3779b9);
