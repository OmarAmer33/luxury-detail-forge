/** Another appointment sitting on the same time as a request. */
export type ClashParty = {
  id: string;
  name: string;
  service: string;
  vehicle: string | null;
  startTime: string; // ISO
  endTime: string; // ISO
  /** True when it is already confirmed in the diary; false when it is also waiting. */
  confirmed: boolean;
};

export type OwnerRequest = {
  id: string;
  name: string;
  service: string;
  vehicle: string | null;
  phone: string | null;
  /** From the customer's contact record; null when the contact has none. */
  email?: string | null;
  startTime: string; // ISO
  endTime: string; // ISO
  createdAt: string | null; // ISO
  /** Set only when this request's time is already taken by another appointment. */
  clashesWith?: ClashParty[];
};
