export interface ScheduledSlot {
  id: string;
  start: string; // ISO string in Asia/Kolkata (+05:30)
  end: string; // ISO string in Asia/Kolkata (+05:30)
  label?: string;
  completed?: boolean;
}
