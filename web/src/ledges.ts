import type { Area } from "./character";

/** An app window, in CSS px of the page; the character may stand on it, or it only hides the character. */
export interface AppWindow {
	id: number;
	x: number;
	y: number;
	w: number;
	h: number;
	stand: boolean;
}

/** A stretch of a window's top edge where the character can walk with its whole body in sight: where the feet may go. */
export interface Ledge {
	id: number; // the window
	y: number;
	left: number;
	right: number;
	bottom: number; // of the window
}

export const BODY = 100; // the body takes up this much above the edge (px)
export const EDGE = 16; // the feet stay this far from the ends (px)
const MIN = 200; // shorter stretches are left out: lying down takes up half of this (px)
const CATCH = 100; // let go with the feet this near above an edge, the character lands on it (px)

/** The ledges of these windows (front to back) inside the area, front to back. */
export function findLedges(windows: AppWindow[], area: Area): Ledge[] {
	return windows.flatMap((w, i) => {
		if (!w.stand || w.y < area.top || w.y > area.bottom) return [];
		let stretches = [[Math.max(w.x + EDGE, area.left), Math.min(w.x + w.w - EDGE, area.right)]];
		for (const f of windows.slice(0, i)) {
			if (f.y >= w.y || f.y + f.h <= w.y - BODY) continue; // in front, but wholly below the edge or above the head
			const from = f.x - EDGE, to = f.x + f.w + EDGE;
			stretches = stretches.flatMap(([l, r]) => (to <= l || from >= r ? [[l, r]] : [[l, from], [to, r]]));
		}
		return stretches.filter(([l, r]) => r - l >= MIN).map(([left, right]) => ({ id: w.id, y: w.y, left, right, bottom: w.y + w.h }));
	});
}

/** The next ledge under feet at (x, y). */
export function ledgeBelow(ledges: Ledge[], x: number, y: number): Ledge | null {
	const below = ledges.filter((l) => x >= l.left - EDGE && x <= l.right + EDGE && l.y > y + 8);
	return below.reduce<Ledge | null>((a, l) => (a && a.y <= l.y ? a : l), null);
}

/** The ledge for a character let go with its feet at (x, y), just above a window's edge or anywhere on the window; the front one of several. */
export function ledgeAt(ledges: Ledge[], x: number, y: number): Ledge | null {
	return ledges.find((l) => x >= l.left - EDGE && x <= l.right + EDGE && y >= l.y - CATCH && y <= l.bottom) ?? null;
}
