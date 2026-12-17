import type { Area } from "./character";
import { type AppWindow, BODY, EDGE, type Ledge } from "./ledges";

/** A ladder beside a window: up from the desktop onto its edge, or down. */
export interface Climb {
	kind: "up" | "down";
	ledge: Ledge;
	x: number; // the ladder
	ground: number; // where it stands on the desktop (the feet's y)
	end: number; // the end of the ledge that it is next to (x)
}

/** A jump to another window's edge. */
export interface Leap {
	kind: "leap";
	to: Ledge;
	x: number; // from here on this edge
	toX: number; // to here on that one
}

const LEAP_GAP = 144; // the widest gap between windows it jumps (px)
const LEAP_UP = 60; // the highest (px)
const LEAP_DOWN = 300; // and the deepest: well under what hurts (px)
const LADDER_OUT = 26; // a ladder's middle is this far outside the window (px): half a block, and a little
const LADDER_HALF = 24; // half its width (px)
const LADDER_MIN = 96; // the lowest climb (px): two blocks
const GROUND_STEP = 48; // looking for a clear spot to stand it on, go up this much at a time (px)

/** Where the trip starts: the feet's spot. */
export function tripStart(t: Climb | Leap, here: number) {
	return t.kind === "leap" ? { x: t.x, y: here } : t.kind === "up" ? { x: t.x, y: t.ground } : { x: t.end, y: t.ledge.y };
}

/** What the character can do from where it is: from the desktop (at: null), climb any window; on a window's edge (at x), jump to another or climb down. */
export function findTrips(windows: AppWindow[], ledges: Ledge[], area: Area, at: Ledge | null, x: number): (Climb | Leap)[] {
	if (!at) return ledges.flatMap((l) => ladders(windows, l, area).map((c): Climb => ({ kind: "up", ...c })));
	const here = ledges.filter((l) => l.id === at.id && l.left <= x && l.right >= x);
	const down = here.flatMap((l) => ladders(windows, l, area).map((c): Climb => ({ kind: "down", ...c })));
	return [...down, ...ledges.flatMap((l) => leap(at, l, x) ?? [])];
}

/** The ladders that fit beside a ledge, at the ends that are the window's own. */
function ladders(windows: AppWindow[], ledge: Ledge, area: Area) {
	const i = windows.findIndex((w) => w.id === ledge.id), w = windows[i];
	return ([-1, 1] as const).flatMap((side) => {
		const edge = side < 0 ? w.x : w.x + w.w, end = side < 0 ? ledge.left : ledge.right;
		const x = edge + side * LADDER_OUT;
		if (Math.abs(edge - side * EDGE - end) > 1 || x < area.left || x > area.right) return [];
		const over = (o: AppWindow, top: number, bottom: number) => o.x < x + LADDER_HALF && o.x + o.w > x - LADDER_HALF && o.y < bottom && o.y + o.h > top;
		// On the ground at the window's foot, or as near it as nothing hides the character there; the climb is in front of what is behind the window.
		for (let ground = Math.min(ledge.bottom, area.bottom); ground >= ledge.y + LADDER_MIN; ground -= GROUND_STEP) {
			if (windows.some((o) => over(o, ground - BODY, ground)) || windows.slice(0, i).some((o) => over(o, ledge.y - BODY, ground))) continue;
			return [{ ledge, x, ground, end }];
		}
		return [];
	});
}

/** The jump from a point on one ledge's window to another, if it is near enough: across the gap, or where one is over the other. */
function leap(from: Ledge, to: Ledge, x: number): Leap | null {
	if (to.id === from.id || from.y - to.y > LEAP_UP || to.y - from.y > LEAP_DOWN) return null;
	const left = Math.max(from.left, to.left), right = Math.min(from.right, to.right);
	if (left <= right) {
		const at = Math.min(Math.max(x, left), right);
		return { kind: "leap", to, x: at, toX: at };
	}
	if (left - right - 2 * EDGE > LEAP_GAP) return null;
	return to.left > from.right ? { kind: "leap", to, x: from.right, toX: to.left } : { kind: "leap", to, x: from.left, toX: to.right };
}

/** Whether a trip planned before is still the one found now. */
export function sameTrip(a: Climb | Leap, b: Climb | Leap) {
	if (a.kind === "leap" || b.kind === "leap") return a.kind === b.kind && (a as Leap).to.id === (b as Leap).to.id;
	return a.kind === b.kind && a.ledge.id === b.ledge.id && a.x === b.x && a.ground === b.ground;
}
