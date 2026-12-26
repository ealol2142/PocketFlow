// Shared by the file view, transfer queue and device panel. Modal state
// and selection of artwork remain local to their respective editors.
const state = {
  connected: false,
  readerInfo: null,
  view: "files",
  path: "/",
  entries: [],
  selected: new Set(),
  ready: false,
  transferring: false,
  navigationId: 0,
};

const limits = () => state.readerInfo.limits;

export { limits, state };
