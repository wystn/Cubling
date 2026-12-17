import { Object3D, Vector2 } from "three";
import { clamp, smooth } from "./math";

/** Hip to sole (units). The legs have no knees: a leg points at its foot, and the foot is on the ground when the hips are low enough. */
const LEG = 12;
// Under each hip: legs sit 1.9 units either side of the middle and 0.1 back (skinview3d's right leg first), seen from the body.
const HIPS = [new Vector2(-1.9, -0.1), new Vector2(1.9, -0.1)];
/** A step is STRIDE units long at STRIDE_SPEED (blocks/s), longer or shorter with the square root of the speed, at most STRIDE_MAX:
 * by default one block, 2.5 steps a second. Longer steps would spread the legs wide and bob the body a lot. */
const STRIDE = 16;
const STRIDE_SPEED = 2.5;
const STRIDE_MAX = 18;
/** Standing, a planted foot left farther than this from under its hip (units) steps back under it in STEP_TIME (s);
 * a smaller gap is tidied up once the body stops turning. */
const STEP_AT = 1;
const TIDY_AT = 0.3;
const STEP_TIME = 0.2;
/** A step under way is planned again the new way when the walk turns more than this (cosine of about 20°). */
const REPLAN_COS = 0.94;

export const strideFor = (blocksPerSecond: number) => Math.min(STRIDE * Math.sqrt(blocksPerSecond / STRIDE_SPEED), STRIDE_MAX);

/** A walk this frame: its direction on the ground (length 1), the facing to plant the feet for, the step length, and where it ends (null: it goes on). */
export type Walk = { dir: Vector2; heading: number; stride: number; goal: Vector2 | null };

/** One foot moving from `from` to `to`: by the body's progress from `start` to `end` along `along` while walking, else in STEP_TIME,
 * leaving at speed `kick` (units/s) if it was already moving. */
type Step = { foot: number; from: Vector2; to: Vector2; u: number; along: Vector2 | null; start: number; end: number; kick: Vector2 | null };

/** Where under the hip foot `i` stands, on the ground (x right, z toward the viewer, in units), for a body at `body` facing `yaw`. */
function home(out: Vector2, body: Vector2, yaw: number, i: number) {
	const h = HIPS[i], c = Math.cos(yaw), s = Math.sin(yaw);
	return out.set(body.x + h.x * c + h.y * s, body.y - h.x * s + h.y * c);
}

/** The feet of a character on the ground. Planted feet stay put while the body moves or turns; one foot at a time steps. */
export class Steps {
	private readonly feet = [new Vector2(), new Vector2()];
	private step: Step | null = null;
	private walking = false; // it walked last frame
	private yaw = 0; // the body's facing last frame
	private walked = 0; // walking steps taken
	private readonly was = new Vector2(); // the stepping foot last frame
	private readonly speed = new Vector2(); // and how fast it moved (units/s)
	/** Grows by PI with each walking step (the legs pass each other at every multiple of PI): for the arm and head sway. */
	phase = 0;
	/** How far (units) the hips must come down for the straighter leg's foot to touch the ground; set by pose(). */
	drop = 0;

	/** A foot is on its way somewhere. */
	get stepping() {
		return this.step !== null;
	}

	/** Both feet under the hips. */
	stand(body: Vector2, yaw: number) {
		this.feet.forEach((f, i) => home(f, body, yaw, i));
		this.step = null;
		this.yaw = yaw;
	}

	/** The ground moved (a window carrying the character): the feet and the step under way go with it. */
	carry(by: Vector2) {
		for (const f of this.feet) f.add(by);
		const s = this.step;
		if (!s) return;
		s.from.add(by);
		s.to.add(by);
		if (!s.along) return;
		s.start += s.along.dot(by);
		s.end += s.along.dot(by);
	}

	update(dt: number, body: Vector2, yaw: number, walk: Walk | null) {
		const turnRate = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)) / dt;
		this.yaw = yaw;
		let s = this.step;
		// The walk turned, or began while a foot was tidied up: that foot goes on into the walking step (waiting for it to land,
		// a run would leave the first step one or two frames).
		if (s && walk && (s.along ? s.along.dot(walk.dir) < REPLAN_COS : !this.walking)) s = this.step = this.plan(body, walk, s.foot);
		this.walking = walk !== null;
		if (s?.along) {
			s.u = clamp((body.dot(s.along) - s.start) / (s.end - s.start), 0, 1);
			// Stopped mid-step: finish under the hip, carrying on as the foot was moving.
			if (s.u < 1 && !walk) s = this.step = this.under(s.foot, body, yaw, this.speed);
		}
		if (s && !s.along) s.u = Math.min(1, s.u + dt / STEP_TIME);
		if (s) {
			this.was.copy(this.feet[s.foot]);
			this.move(s);
			this.speed.subVectors(this.feet[s.foot], this.was).divideScalar(dt);
		}
		if (this.step) return;
		if (walk) {
			// The next step starts on the same frame the last one landed.
			s = this.step = this.plan(body, walk);
			if (s?.along) {
				s.u = clamp((body.dot(s.along) - s.start) / (s.end - s.start), 0, 1);
				this.move(s);
			}
			return;
		}
		// Turning on the spot: the foot left farther from under its hip steps under where the hip will be.
		const gaps = this.feet.map((f, i) => f.distanceTo(home(spot, body, yaw, i)));
		const i = gaps[0] >= gaps[1] ? 0 : 1;
		if (gaps[i] > (Math.abs(turnRate) > 0.05 ? STEP_AT : TIDY_AT)) this.step = this.under(i, body, yaw + turnRate * STEP_TIME);
	}

	/** Put the stepping foot where it is along its step; a finished step lands it. */
	private move(s: Step) {
		const e = smooth(s.u); // the foot leaves and lands at rest on the ground, never sliding
		this.feet[s.foot].lerpVectors(s.from, s.to, e);
		if (s.kick) this.feet[s.foot].addScaledVector(s.kick, STEP_TIME * s.u * (1 - s.u) ** 2); // Hermite: leaves at that speed
		if (s.along) this.phase = (this.walked + e) * Math.PI;
		if (s.u < 1) return;
		if (s.along) this.walked++;
		this.step = null;
	}

	/** Point each leg (right, left) at its foot, as seen from the body: rotations about x (forward) and z (sideways). */
	pose(body: Vector2, yaw: number, legs: Object3D[]) {
		const c = Math.cos(yaw), s = Math.sin(yaw);
		this.feet.forEach((f, i) => {
			const wx = f.x - body.x, wz = f.y - body.y;
			const x = wx * c - wz * s - HIPS[i].x, z = wx * s + wz * c - HIPS[i].y;
			const side = Math.asin(clamp(x / LEG, -0.95, 0.95));
			const fore = Math.asin(clamp(-z / (LEG * Math.cos(side)), -0.95, 0.95));
			legs[i].rotation.z = side;
			legs[i].rotation.x = fore;
		});
		this.drop = legsDrop(legs);
	}

	/** The next walking step: the foot farther behind lands one step ahead of the other, the last two closing together on the goal. */
	private plan(body: Vector2, walk: Walk, foot = this.feet[0].dot(walk.dir) <= this.feet[1].dot(walk.dir) ? 0 : 1): Step | null {
		// The planted foot's spot on the line the body walks, and the room left to the goal from there.
		const base = spot.copy(this.feet[1 - foot]).sub(home(off, ZERO, walk.heading, 1 - foot));
		let length = walk.stride; // with no goal (steered with keys) every step is a full one
		if (walk.goal) {
			const room = Math.max(0, walk.goal.clone().sub(base).dot(walk.dir));
			length = room < 0.5 ? 0 : room / Math.ceil(room / walk.stride);
		}
		const to = home(new Vector2(), base.clone().addScaledVector(walk.dir, length), walk.heading, foot);
		if (to.distanceTo(this.feet[foot]) < 0.05) return null; // the feet have closed on the goal
		// The step runs while the body goes from midway between the feet now to midway between them after.
		const back = off.copy(this.feet[foot]).sub(home(spot2, ZERO, walk.heading, foot));
		// A body already past that (the walk turned) starts the step from where it is.
		const start = Math.max((back.dot(walk.dir) + base.dot(walk.dir)) / 2, body.dot(walk.dir)), end = base.dot(walk.dir) + length / 2;
		// Feet that are not behind the body (after a turn, say) or left behind it get a quick step to where the hip will be.
		if (end - start < 0.5) return this.under(foot, body.clone().addScaledVector(walk.dir, length / 2), walk.heading);
		return { foot, from: this.feet[foot].clone(), to, u: 0, along: walk.dir.clone(), start, end, kick: null };
	}

	private under(foot: number, body: Vector2, yaw: number, kick: Vector2 | null = null): Step {
		return { foot, from: this.feet[foot].clone(), to: home(new Vector2(), body, yaw, foot), u: 0, along: null, start: 0, end: 0, kick: kick?.clone() ?? null };
	}
}
/**
 * How far legs (right, left) turned as they are lift the feet (units). The straighter leg holds the hips up; the other one,
 * spread wider, clears the ground. Walking, that is always the planted leg (the stepping foot trails and then leads it);
 * stepping on the spot, the hips rise smoothly as the foot comes home.
 */
export function legsDrop(legs: Object3D[]) {
	return LEG * (1 - Math.max(...legs.map((l) => Math.cos(l.rotation.z) * Math.cos(l.rotation.x)))); // a sole's height under its hip, in legs
}

const spot = new Vector2();
const spot2 = new Vector2();
const off = new Vector2();
const ZERO = new Vector2();
