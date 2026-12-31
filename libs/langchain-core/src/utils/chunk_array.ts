export const chunkArray = <T>(arr: T[], chunkSize: number) => {
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    throw new Error(
      `chunkSize must be a positive integer, received ${chunkSize}`
    );
  }
  return arr.reduce((chunks, elem, index) => {
    const chunkIndex = Math.floor(index / chunkSize);
    const chunk = chunks[chunkIndex] || [];
    chunks[chunkIndex] = chunk.concat([elem]);
    return chunks;
  }, [] as T[][]);
};
