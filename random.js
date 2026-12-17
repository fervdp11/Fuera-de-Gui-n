const integers = new Uint32Array(1);
export function randomInt(max) {
  const cutoff = 4294967296 - (4294967296 % max);
  do crypto.getRandomValues(integers); while (integers[0] >= cutoff);
  return integers[0] % max;
}
