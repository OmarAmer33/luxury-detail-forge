export type OwnerRequest = {
  id: string;
  name: string;
  service: string;
  vehicle: string | null;
  phone: string | null;
  startTime: string; // ISO
  endTime: string; // ISO
  createdAt: string | null; // ISO
};
