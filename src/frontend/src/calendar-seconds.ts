/** Seconds from one instant (epoch ms) to a later one on the calendar: one function for every view, so that what one works out by it answers the others (sharedSlices). */
export const calendarSeconds = (start: number, end: number): number => (end - start) / 1000;
