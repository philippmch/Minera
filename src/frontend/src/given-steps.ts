// Round SM: the steps a group of cases was picked by ("those that end declined or withdrawn"): that they go through them is no finding.
export type Given = number | readonly number[] | null | undefined;
export const isGiven = (given: Given, step: number | undefined): boolean => typeof given === "object" && given !== null ? step !== undefined && given.includes(step) : step !== undefined && step === given;
