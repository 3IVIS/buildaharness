/**
 * Whether the page opens on the visitor's own routines rather than the sample. Choosing to keep their own is not enough on a
 * phone: it can make none there, so an empty screen would have no way on and no way back.
 */
export const showsOwn = ({ connected, chose, kept, phone }: { connected: boolean; chose: boolean; kept: number; phone: boolean }): boolean =>
  connected || kept > 0 || (chose && !phone)
