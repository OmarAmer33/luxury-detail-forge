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
};
