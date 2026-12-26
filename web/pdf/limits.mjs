// Browser memory limits are independent of the reader's upload capacity.
// Keep the input and the uncompressed publication within the same budget.
export const documentMiB = 192;
export const documentBytes = documentMiB * 1024 * 1024;
export const pageLimit = 1500;

// Reserve room in the reader's EPUB index for page images, chapters and notes.
export const fragmentLimit = 8000;
export const screen = Object.freeze({ shortEdge: 1404, longEdge: 1872 });
