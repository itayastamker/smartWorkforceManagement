// The limits for time on duty in a rotation with standby that allows sleep, in hours. Planning, the check before saving
// and the texts all read them here.
// The usual limit for one stretch, standby included, and the least time fully off after it. A manager can set others.
export const usualStretchHours=18,usualOffHours=4
// How long a stretch may become when a place would otherwise stay open. With 18 here, the place stays open instead.
export const lastResortHours=24
